import { Router } from 'express';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { createAuthMiddleware } from '../middleware/authMiddleware.ts';
import { createRateLimit } from '../middleware/rateLimit.ts';
import { postRefundJournal, postSaleJournal, postVoidJournal } from '../services/accountingService.ts';
import { recordAuditLog } from '../services/auditService.ts';
import { newId } from '../services/security.ts';
import {
  calculateCartTotals,
  reconcileSplitPayments,
  type ComputedCartLine,
  type PosPaymentMethod,
  type PosPricingTier,
  type SplitPaymentInput,
} from '../../../src/utils/posCheckout.ts';

function parseNonNegInt(value: unknown, fallback = 0): number | null {
  if (value === undefined || value === null || value === '') return fallback;
  const num = Number(value);
  if (!Number.isInteger(num) || num < 0) return null;
  return num;
}

function parsePosInt(value: unknown): number | null {
  const num = Number(value);
  if (!Number.isInteger(num) || num <= 0) return null;
  return num;
}

function generateDocumentNumber(prefix: string): string {
  const now = new Date();
  const ymd = now.toISOString().slice(2, 10).replace(/-/g, '');
  const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
  return `${prefix}-${ymd}-${rand}`;
}

function hashOverrideToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function isOverrideTokenValid(
  db: DatabaseSync,
  businessId: string,
  userId: string,
  token: string,
  action: 'discount' | 'refund' | 'void',
  reference: string
): boolean {
  if (!token) return false;
  const now = new Date().toISOString();
  return Boolean(
    db.prepare(`
      SELECT id FROM pos_admin_overrides
      WHERE business_id = ? AND user_id = ? AND token_hash = ?
        AND action = ? AND reference = ? AND used_at IS NULL AND expires_at > ?
    `).get(businessId, userId, hashOverrideToken(token), action, reference, now)
  );
}

function consumeOverrideToken(
  db: DatabaseSync,
  businessId: string,
  userId: string,
  token: string,
  action: 'discount' | 'refund' | 'void',
  reference: string
): boolean {
  if (!isOverrideTokenValid(db, businessId, userId, token, action, reference)) return false;
  const result = db.prepare(`
    UPDATE pos_admin_overrides SET used_at = ?
    WHERE business_id = ? AND user_id = ? AND token_hash = ?
      AND action = ? AND reference = ? AND used_at IS NULL AND expires_at > ?
  `).run(
    new Date().toISOString(),
    businessId,
    userId,
    hashOverrideToken(token),
    action,
    reference,
    new Date().toISOString()
  );
  return result.changes === 1;
}

interface HydratedSaleRow {
  id: string;
  business_id: string;
  branch_id: string;
  branch_name: string;
  shift_id: string | null;
  receipt_number: string;
  idempotency_key: string;
  control_unit_invoice_number: string;
  qr_verification_code: string;
  cashier_user_id: string | null;
  cashier_name: string;
  customer_name: string;
  customer_phone: string;
  pricing_tier: PosPricingTier;
  currency_code: string;
  subtotal_minor: number;
  item_discount_total_minor: number;
  cart_discount_minor: number;
  service_charge_minor: number;
  tax_total_minor: number;
  total_minor: number;
  paid_minor: number;
  credit_due_minor: number;
  change_minor: number;
  cost_total_minor: number;
  refunded_total_minor: number;
  status: 'completed' | 'partially_refunded' | 'refunded' | 'voided';
  notes: string;
  void_reason: string;
  created_at: string;
}

function hydrateSales(
  db: DatabaseSync,
  businessId: string,
  rows: HydratedSaleRow[],
  redactCosts = false
) {
  if (rows.length === 0) return [];
  const saleIds = rows.map((r) => r.id);
  const placeholders = saleIds.map(() => '?').join(', ');

  const itemRows = db
    .prepare(`
      SELECT
        id, sale_id, product_id, variant_id, product_name, variant_name, sku,
        quantity, refunded_quantity, unit_price_minor, unit_cost_minor,
        discount_minor, tax_rate_bps, tax_category, tax_minor, line_total_minor
      FROM sale_items
      WHERE business_id = ? AND sale_id IN (${placeholders})
      ORDER BY rowid ASC
    `)
    .all(businessId, ...saleIds) as Array<{
    id: string;
    sale_id: string;
    product_id: string;
    variant_id: string | null;
    product_name: string;
    variant_name: string;
    sku: string;
    quantity: number;
    refunded_quantity: number;
    unit_price_minor: number;
    unit_cost_minor: number;
    discount_minor: number;
    tax_rate_bps: number;
    tax_category: 'standard' | 'zero_rated' | 'exempt' | 'custom';
    tax_minor: number;
    line_total_minor: number;
  }>;

  const paymentRows = db
    .prepare(`
      SELECT
        id, sale_id, method, currency_code, amount_minor, exchange_rate,
        base_equivalent_minor, reference_code, status, created_at
      FROM sale_payments
      WHERE business_id = ? AND sale_id IN (${placeholders})
      ORDER BY rowid ASC
    `)
    .all(businessId, ...saleIds) as Array<{
    id: string;
    sale_id: string;
    method: PosPaymentMethod;
    currency_code: string;
    amount_minor: number;
    exchange_rate: number;
    base_equivalent_minor: number;
    reference_code: string;
    status: string;
    created_at: string;
  }>;

  const refundRows = db
    .prepare(`
      SELECT
        id, sale_id, refund_number, refund_type, refund_amount_minor,
        payment_method, reason, restock_items, processed_by_name, created_at
      FROM sale_refunds
      WHERE business_id = ? AND sale_id IN (${placeholders})
      ORDER BY created_at DESC
    `)
    .all(businessId, ...saleIds) as Array<{
    id: string;
    sale_id: string;
    refund_number: string;
    refund_type: 'refund' | 'exchange';
    refund_amount_minor: number;
    payment_method: string;
    reason: string;
    restock_items: number;
    processed_by_name: string;
    created_at: string;
  }>;

  const itemsBySale = new Map<string, typeof itemRows>();
  for (const item of itemRows) {
    const arr = itemsBySale.get(item.sale_id) ?? [];
    arr.push(item);
    itemsBySale.set(item.sale_id, arr);
  }

  const paymentsBySale = new Map<string, typeof paymentRows>();
  for (const p of paymentRows) {
    const arr = paymentsBySale.get(p.sale_id) ?? [];
    arr.push(p);
    paymentsBySale.set(p.sale_id, arr);
  }

  const refundsBySale = new Map<string, typeof refundRows>();
  for (const rf of refundRows) {
    const arr = refundsBySale.get(rf.sale_id) ?? [];
    arr.push(rf);
    refundsBySale.set(rf.sale_id, arr);
  }

  return rows.map((row) => ({
    id: row.id,
    branchId: row.branch_id,
    branchName: row.branch_name,
    shiftId: row.shift_id,
    receiptNumber: row.receipt_number,
    idempotencyKey: row.idempotency_key,
    controlUnitInvoiceNumber: row.control_unit_invoice_number,
    qrVerificationCode: row.qr_verification_code,
    cashierUserId: row.cashier_user_id,
    cashierName: row.cashier_name,
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    pricingTier: row.pricing_tier,
    currencyCode: row.currency_code,
    subtotalMinor: row.subtotal_minor,
    itemDiscountTotalMinor: row.item_discount_total_minor,
    cartDiscountMinor: row.cart_discount_minor,
    serviceChargeMinor: row.service_charge_minor,
    taxTotalMinor: row.tax_total_minor,
    totalMinor: row.total_minor,
    paidMinor: row.paid_minor,
    creditDueMinor: row.credit_due_minor,
    changeMinor: row.change_minor,
    costTotalMinor: redactCosts ? 0 : row.cost_total_minor,
    refundedTotalMinor: row.refunded_total_minor,
    status: row.status,
    notes: row.notes,
    voidReason: row.void_reason,
    createdAt: row.created_at,
    items: (itemsBySale.get(row.id) ?? []).map((it) => ({
      id: it.id,
      productId: it.product_id,
      variantId: it.variant_id,
      productName: it.product_name,
      variantName: it.variant_name,
      sku: it.sku,
      quantity: it.quantity,
      refundedQuantity: it.refunded_quantity,
      unitPriceMinor: it.unit_price_minor,
      unitCostMinor: redactCosts ? 0 : it.unit_cost_minor,
      discountMinor: it.discount_minor,
      taxRateBps: it.tax_rate_bps,
      taxCategory: it.tax_category,
      taxMinor: it.tax_minor,
      lineTotalMinor: it.line_total_minor,
    })),
    payments: (paymentsBySale.get(row.id) ?? []).map((p) => ({
      id: p.id,
      method: p.method,
      currencyCode: p.currency_code,
      amountMinor: p.amount_minor,
      exchangeRate: p.exchange_rate,
      baseEquivalentMinor: p.base_equivalent_minor,
      referenceCode: p.reference_code,
      status: p.status,
      createdAt: p.created_at,
    })),
    refunds: (refundsBySale.get(row.id) ?? []).map((rf) => ({
      id: rf.id,
      refundNumber: rf.refund_number,
      refundType: rf.refund_type,
      refundAmountMinor: rf.refund_amount_minor,
      paymentMethod: rf.payment_method,
      reason: rf.reason,
      restockItems: rf.restock_items === 1,
      processedByName: rf.processed_by_name,
      createdAt: rf.created_at,
    })),
  }));
}

export function createPosRouter(db: DatabaseSync): Router {
  const router = Router();
  const { requireAuth, requireBusinessAdmin, requireBusinessPermission } = createAuthMiddleware(db);
  const adminPinRateLimit = createRateLimit(5, 60_000);

  router.use(requireAuth);

  router.put(
    '/:businessId/pos/admin-pin',
    requireBusinessPermission('approve_transactions'),
    requireBusinessAdmin,
    (req, res) => {
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const pin = typeof body?.pin === 'string' ? body.pin : '';
      if (!/^\d{4}$/.test(pin)) {
        res.status(400).json({ error: 'Admin PIN must contain exactly four digits.' });
        return;
      }

      const assignedPins = db.prepare(`
        SELECT DISTINCT u.id, u.pin_salt, u.pin_hash
        FROM users u
        JOIN business_members bm ON bm.user_id = u.id
        WHERE bm.business_id = ?
          AND u.id != ? AND u.pin_hash IS NOT NULL AND u.pin_salt IS NOT NULL
      `).all(businessId, req.authUser!.id) as Array<{
        id: string;
        pin_salt: string;
        pin_hash: string;
      }>;
      if (assignedPins.some((row) => {
        const candidate = scryptSync(pin, row.pin_salt, 64);
        const expected = Buffer.from(row.pin_hash, 'hex');
        return candidate.length === expected.length && timingSafeEqual(candidate, expected);
      })) {
        res.status(409).json({ error: 'This PIN is already assigned to an active staff account.' });
        return;
      }
      const salt = randomBytes(16).toString('hex');
      const pinHash = scryptSync(pin, salt, 64).toString('hex');
      const now = new Date().toISOString();
      db.prepare(`
        UPDATE users SET pin_salt = ?, pin_hash = ?, updated_at = ? WHERE id = ?
      `).run(salt, pinHash, now, req.authUser!.id);
      recordAuditLog(db, {
        businessId,
        actorUserId: req.authUser!.id,
        action: 'pos.admin_pin_updated',
        entityType: 'pos_admin_pin',
        entityId: businessId,
        metadata: {},
      });
      res.json({ ok: true });
    }
  );

  router.post(
    '/:businessId/pos/admin-overrides/authorize',
    requireBusinessPermission('view_records'),
    adminPinRateLimit,
    (req, res) => {
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const pin = typeof body?.pin === 'string' ? body.pin : '';
      const action = body?.action;
      const validAction =
        action === 'discount' || action === 'refund' || action === 'void' ? action : null;
      const reference = typeof body?.reference === 'string' ? body.reference.trim() : '';
      if (
        !/^\d{4}$/.test(pin) ||
        !validAction ||
        reference.length < 3 ||
        reference.length > 128
      ) {
        res.status(400).json({ error: 'Valid PIN, action, and action reference are required.' });
        return;
      }

      const configured = db
        .prepare(`
          SELECT DISTINCT u.id, u.pin_salt, u.pin_hash
          FROM users u
          JOIN business_members bm ON bm.user_id = u.id
          JOIN roles r ON r.id = bm.role_id
          WHERE bm.business_id = ? AND bm.status = 'active' AND u.is_active = 1
            AND r.slug IN ('business_owner', 'business_administrator')
            AND u.pin_salt IS NOT NULL AND u.pin_hash IS NOT NULL
        `)
        .all(businessId) as Array<{ id: string; pin_salt: string; pin_hash: string }>;
      const authorizedAdmin = configured.find((row) => {
        const candidate = scryptSync(pin, row.pin_salt, 64);
        const expected = Buffer.from(row.pin_hash, 'hex');
        return candidate.length === expected.length && timingSafeEqual(candidate, expected);
      });
      if (!authorizedAdmin) {
        res.status(403).json({ error: 'Admin PIN is incorrect.' });
        return;
      }

      const token = randomBytes(32).toString('base64url');
      const tokenId = newId('ovr');
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 2 * 60_000).toISOString();
      db.prepare(`
        INSERT INTO pos_admin_overrides (
          id, business_id, user_id, token_hash, action, reference, expires_at,
          authorized_by_user_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        tokenId,
        businessId,
        req.authUser!.id,
        hashOverrideToken(token),
        validAction,
        reference,
        expiresAt,
        authorizedAdmin.id,
        now.toISOString()
      );
      recordAuditLog(db, {
        businessId,
        actorUserId: authorizedAdmin.id,
        action: 'pos.admin_override_authorized',
        entityType: 'pos_admin_override',
        entityId: tokenId,
        metadata: {
          overrideAction: validAction,
          cashierUserId: req.authUser!.id,
          actionReference: reference,
        },
      });
      res.json({ token, expiresAt });
    }
  );

  router.get(
    '/:businessId/pos/overview',
    requireBusinessPermission('view_records'),
    (req, res) => {
      const { businessId } = req.params;
      const todayIso = new Date().toISOString().slice(0, 10);

      const salesSummary = db
        .prepare(`
          SELECT
            COUNT(*) AS tx_count,
            COALESCE(SUM(MAX(0, total_minor - refunded_total_minor)), 0) AS total_sales_minor,
            COALESCE(SUM(CASE WHEN substr(created_at, 1, 10) = ? THEN MAX(0, total_minor - refunded_total_minor) ELSE 0 END), 0) AS today_revenue_minor,
            COALESCE(SUM(CASE
              WHEN total_minor > 0 THEN ROUND(tax_total_minor * (MAX(0, total_minor - refunded_total_minor) * 1.0 / total_minor))
              ELSE 0
            END), 0) AS net_tax_minor,
            COALESCE(SUM(MIN(credit_due_minor, MAX(0, total_minor - refunded_total_minor))), 0) AS pending_credit_minor
          FROM sales
          WHERE business_id = ? AND status != 'voided'
        `)
        .get(todayIso, businessId) as {
        tx_count: number;
        total_sales_minor: number;
        today_revenue_minor: number;
        net_tax_minor: number;
        pending_credit_minor: number;
      };

      const netCogsRow = db
        .prepare(`
          SELECT
            COALESCE(SUM(MAX(0, si.quantity - si.refunded_quantity) * si.unit_cost_minor), 0) AS net_cogs_minor
          FROM sale_items si
          JOIN sales s ON s.id = si.sale_id
          WHERE s.business_id = ? AND s.status != 'voided'
        `)
        .get(businessId) as { net_cogs_minor: number };

      const supplierRow = db
        .prepare(`
          SELECT COALESCE(SUM(balance_minor), 0) AS balance_minor
          FROM suppliers
          WHERE business_id = ? AND is_active = 1
        `)
        .get(businessId) as { balance_minor: number };

      const expenseRow = db
        .prepare(`
          SELECT COALESCE(SUM(amount_minor), 0) AS total_expenses_minor
          FROM expenses
          WHERE business_id = ? AND status = 'approved'
        `)
        .get(businessId) as { total_expenses_minor: number };

      const customerCreditRow = db
        .prepare(`
          SELECT COALESCE(SUM(outstanding_balance_minor), 0) AS customer_balance_minor
          FROM customers
          WHERE business_id = ? AND is_active = 1
        `)
        .get(businessId) as { customer_balance_minor: number };

      const unlinkedSalesCreditRow = db
        .prepare(`
          SELECT COALESCE(SUM(MIN(credit_due_minor, MAX(0, total_minor - refunded_total_minor))), 0) AS unlinked_credit_minor
          FROM sales
          WHERE business_id = ? AND status != 'voided' AND customer_id IS NULL
        `)
        .get(businessId) as { unlinked_credit_minor: number };

      const transactionCount = salesSummary.tx_count ?? 0;
      const totalSalesMinor = salesSummary.total_sales_minor ?? 0;
      const todayRevenueMinor = salesSummary.today_revenue_minor ?? 0;
      const grossProfitMinor =
        transactionCount > 0
          ? totalSalesMinor - (salesSummary.net_tax_minor ?? 0) - (netCogsRow.net_cogs_minor ?? 0)
          : 0;
      const totalExpensesMinor = expenseRow.total_expenses_minor ?? 0;
      const pendingCustomerPaymentsMinor =
        (customerCreditRow.customer_balance_minor ?? 0) +
        (unlinkedSalesCreditRow.unlinked_credit_minor ?? 0);

      const recentSaleRows = db
        .prepare(`
          SELECT
            s.id,
            s.receipt_number,
            b.branch_name,
            s.cashier_name,
            s.customer_name,
            s.total_minor,
            s.refunded_total_minor,
            s.status,
            s.created_at
          FROM sales s
          JOIN branches b ON b.id = s.branch_id
          WHERE s.business_id = ?
          ORDER BY s.created_at DESC
          LIMIT 8
        `)
        .all(businessId) as Array<{
        id: string;
        receipt_number: string;
        branch_name: string;
        cashier_name: string;
        customer_name: string;
        total_minor: number;
        refunded_total_minor: number;
        status: string;
        created_at: string;
      }>;

      const topProductRows = db
        .prepare(`
          SELECT
            si.product_id,
            si.product_name,
            si.sku,
            SUM(si.quantity - si.refunded_quantity) AS units_sold,
            SUM(
              CASE
                WHEN si.quantity > 0 THEN ROUND(si.line_total_minor * ((si.quantity - si.refunded_quantity) * 1.0 / si.quantity))
                ELSE 0
              END
            ) AS revenue_minor
          FROM sale_items si
          JOIN sales s ON s.id = si.sale_id
          WHERE s.business_id = ? AND s.status != 'voided'
          GROUP BY si.product_id, si.product_name, si.sku
          HAVING units_sold > 0
          ORDER BY units_sold DESC, revenue_minor DESC
          LIMIT 5
        `)
        .all(businessId) as Array<{
        product_id: string;
        product_name: string;
        sku: string;
        units_sold: number;
        revenue_minor: number;
      }>;

      const branchRows = db
        .prepare(`
          SELECT
            b.id AS branch_id,
            b.branch_name,
            COUNT(s.id) AS transaction_count,
            COALESCE(SUM(MAX(0, s.total_minor - s.refunded_total_minor)), 0) AS revenue_minor
          FROM branches b
          LEFT JOIN sales s ON s.branch_id = b.id AND s.business_id = b.business_id AND s.status != 'voided'
          WHERE b.business_id = ? AND b.is_active = 1
          GROUP BY b.id, b.branch_name
          ORDER BY revenue_minor DESC, b.is_primary DESC, b.branch_name ASC
        `)
        .all(businessId) as Array<{
        branch_id: string;
        branch_name: string;
        transaction_count: number;
        revenue_minor: number;
      }>;

      const trendBuckets = db
        .prepare(`
          SELECT
            substr(created_at, 1, 10) AS day_iso,
            COUNT(*) AS tx_count,
            COALESCE(SUM(MAX(0, total_minor - refunded_total_minor)), 0) AS revenue_minor
          FROM sales
          WHERE business_id = ? AND status != 'voided'
            AND substr(created_at, 1, 10) >= date('now', '-6 days')
          GROUP BY day_iso
          ORDER BY day_iso ASC
        `)
        .all(businessId) as Array<{
        day_iso: string;
        tx_count: number;
        revenue_minor: number;
      }>;

      const trendMap = new Map(trendBuckets.map((b) => [b.day_iso, b]));
      const salesTrend: Array<{ date: string; transactionCount: number; revenueMinor: number }> = [];
      for (let i = 6; i >= 0; i--) {
        const d = new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10);
        const match = trendMap.get(d);
        salesTrend.push({
          date: d,
          transactionCount: match?.tx_count ?? 0,
          revenueMinor: match?.revenue_minor ?? 0,
        });
      }

      res.json({
        totalSalesMinor,
        todayRevenueMinor,
        grossProfitMinor,
        netProfitMinor:
          transactionCount > 0 || totalExpensesMinor > 0
            ? grossProfitMinor - totalExpensesMinor
            : null,
        transactionCount,
        pendingCustomerPaymentsMinor,
        outstandingSupplierBalancesMinor: supplierRow.balance_minor ?? 0,
        totalExpensesMinor,
        hasRecordedTransactions: transactionCount > 0,
        recentSales: recentSaleRows.map((r) => ({
          id: r.id,
          receiptNumber: r.receipt_number,
          branchName: r.branch_name,
          cashierName: r.cashier_name,
          customerName: r.customer_name,
          totalMinor: r.total_minor,
          netMinor: Math.max(0, r.total_minor - r.refunded_total_minor),
          status: r.status,
          createdAt: r.created_at,
        })),
        topSellingProducts: topProductRows.map((p) => ({
          productId: p.product_id,
          productName: p.product_name,
          sku: p.sku,
          unitsSold: p.units_sold,
          revenueMinor: p.revenue_minor,
        })),
        branchPerformance: branchRows.map((b) => ({
          branchId: b.branch_id,
          branchName: b.branch_name,
          transactionCount: b.transaction_count,
          revenueMinor: b.revenue_minor,
        })),
        salesTrend,
      });
    }
  );

  router.get(
    '/:businessId/pos/shifts',
    requireBusinessPermission('view_records'),
    (req, res) => {
      const { businessId } = req.params;
      const branchId = typeof req.query.branchId === 'string' ? req.query.branchId : '';

      const isCashier = req.businessContext!.roleSlug === 'cashier';
      const cashierUserId = isCashier ? req.authUser!.id : null;
      const rows = (branchId
        ? db
            .prepare(`
              SELECT s.*, b.branch_name
              FROM pos_shifts s
              JOIN branches b ON b.id = s.branch_id
              WHERE s.business_id = ? AND s.branch_id = ?
                AND (? IS NULL OR s.cashier_user_id = ?)
              ORDER BY CASE WHEN s.status = 'open' THEN 0 ELSE 1 END, s.opened_at DESC
              LIMIT 25
            `)
            .all(businessId, branchId, cashierUserId, cashierUserId)
        : db
            .prepare(`
              SELECT s.*, b.branch_name
              FROM pos_shifts s
              JOIN branches b ON b.id = s.branch_id
              WHERE s.business_id = ? AND (? IS NULL OR s.cashier_user_id = ?)
              ORDER BY CASE WHEN s.status = 'open' THEN 0 ELSE 1 END, s.opened_at DESC
              LIMIT 25
            `)
            .all(businessId, cashierUserId, cashierUserId)) as Array<{
        id: string;
        branch_id: string;
        branch_name: string;
        cashier_user_id: string | null;
        cashier_name: string;
        opening_float_minor: number;
        expected_cash_minor: number;
        counted_cash_minor: number | null;
        variance_minor: number | null;
        status: 'open' | 'closed';
        notes: string;
        opened_at: string;
        closed_at: string | null;
      }>;
      const canViewExpectedCash = req.businessContext!.permissions.includes('approve_transactions');

      res.json({
        shifts: rows.map((r) => ({
          id: r.id,
          branchId: r.branch_id,
          branchName: r.branch_name,
          cashierUserId: r.cashier_user_id,
          isOwnShift: r.cashier_user_id === req.authUser!.id,
          cashierName: r.cashier_name,
          openingFloatMinor: r.opening_float_minor,
          expectedCashMinor:
            r.status === 'open' && !canViewExpectedCash ? null : r.expected_cash_minor,
          countedCashMinor: r.counted_cash_minor,
          varianceMinor: r.variance_minor,
          status: r.status,
          notes: r.notes,
          openedAt: r.opened_at,
          closedAt: r.closed_at,
        })),
      });
    }
  );

  router.post(
    '/:businessId/pos/shifts/open',
    requireBusinessPermission('create_records'),
    (req, res) => {
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const branchId = typeof body?.branchId === 'string' ? body.branchId.trim() : '';
      const openingFloatMinor = parseNonNegInt(body?.openingFloatMinor, 0);
      const notes = typeof body?.notes === 'string' ? body.notes.trim() : '';

      if (!branchId) {
        res.status(400).json({ error: 'Branch ID is required to open a shift.' });
        return;
      }
      if (openingFloatMinor === null) {
        res.status(400).json({ error: 'Opening float must be a non-negative integer in minor units.' });
        return;
      }

      const branch = db
        .prepare('SELECT id, branch_name FROM branches WHERE id = ? AND business_id = ? AND is_active = 1')
        .get(branchId, businessId) as { id: string; branch_name: string } | undefined;
      if (!branch) {
        res.status(404).json({ error: 'Active branch not found for this business.' });
        return;
      }

      const existingOpen = db
        .prepare(`
          SELECT id FROM pos_shifts
          WHERE business_id = ? AND branch_id = ? AND cashier_user_id = ? AND status = 'open'
        `)
        .get(businessId, branchId, req.authUser!.id) as { id: string } | undefined;

      if (existingOpen) {
        res.status(409).json({ error: 'You already have an open shift on this branch.' });
        return;
      }

      const shiftId = newId('shf');
      const now = new Date().toISOString();

      db.prepare(`
        INSERT INTO pos_shifts (
          id, business_id, branch_id, cashier_user_id, cashier_name,
          opening_float_minor, expected_cash_minor, status, notes, opened_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)
      `).run(
        shiftId,
        businessId,
        branchId,
        req.authUser!.id,
        req.authUser!.fullName,
        openingFloatMinor,
        openingFloatMinor,
        notes,
        now
      );

      recordAuditLog(db, {
        businessId,
        actorUserId: req.authUser!.id,
        action: 'pos.shift_opened',
        entityType: 'pos_shift',
        entityId: shiftId,
        metadata: { branchId, branchName: branch.branch_name, openingFloatMinor },
      });

      res.status(201).json({
        shift: {
          id: shiftId,
          branchId,
          branchName: branch.branch_name,
          cashierUserId: req.authUser!.id,
          isOwnShift: true,
          cashierName: req.authUser!.fullName,
          openingFloatMinor,
          expectedCashMinor: null,
          countedCashMinor: null,
          varianceMinor: null,
          status: 'open',
          notes,
          openedAt: now,
          closedAt: null,
        },
      });
    }
  );

  router.post(
    '/:businessId/pos/shifts/:shiftId/cash-movements',
    requireBusinessPermission('create_records'),
    (req, res) => {
      const { businessId, shiftId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const movementType = body?.movementType === 'cash_in' || body?.movementType === 'cash_out'
        ? body.movementType
        : null;
      const amountMinor = parsePosInt(body?.amountMinor);
      const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';

      if (!movementType || amountMinor === null || reason.length < 3) {
        res.status(400).json({
          error: 'Cash movement type, positive amount, and reason (min 3 characters) are required.',
        });
        return;
      }

      db.exec('BEGIN IMMEDIATE;');
      try {
        const shift = db
          .prepare('SELECT * FROM pos_shifts WHERE id = ? AND business_id = ?')
          .get(shiftId, businessId) as
          | { id: string; branch_id: string; cashier_user_id: string | null; expected_cash_minor: number; status: string }
          | undefined;
        if (!shift) {
          db.exec('ROLLBACK;');
          res.status(404).json({ error: 'Shift not found.' });
          return;
        }
        if (shift.status !== 'open') {
          db.exec('ROLLBACK;');
          res.status(409).json({ error: 'Cash movements can only be recorded on an open shift.' });
          return;
        }
        if (shift.cashier_user_id !== req.authUser!.id) {
          db.exec('ROLLBACK;');
          res.status(403).json({ error: 'Only the shift owner may record cash movements.' });
          return;
        }
        if (
          req.businessContext!.branchId &&
          req.businessContext!.branchId !== shift.branch_id
        ) {
          db.exec('ROLLBACK;');
          res.status(403).json({ error: 'Access denied for this branch.' });
          return;
        }
        if (movementType === 'cash_out' && amountMinor > shift.expected_cash_minor) {
          db.exec('ROLLBACK;');
          res.status(409).json({ error: 'Cash out exceeds the expected drawer balance.' });
          return;
        }

        const movementId = newId('scm');
        const now = new Date().toISOString();
        const nextExpected =
          shift.expected_cash_minor + (movementType === 'cash_in' ? amountMinor : -amountMinor);
        db.prepare(`
          INSERT INTO pos_shift_cash_movements (
            id, business_id, branch_id, shift_id, cashier_user_id,
            movement_type, amount_minor, reason, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          movementId,
          businessId,
          shift.branch_id,
          shiftId,
          req.authUser!.id,
          movementType,
          amountMinor,
          reason,
          now
        );
        db.prepare(`
          UPDATE pos_shifts SET expected_cash_minor = ?
          WHERE id = ? AND business_id = ? AND status = 'open'
        `).run(nextExpected, shiftId, businessId);
        recordAuditLog(db, {
          businessId,
          actorUserId: req.authUser!.id,
          action: `pos.shift_${movementType}`,
          entityType: 'pos_shift_cash_movement',
          entityId: movementId,
          metadata: { shiftId, amountMinor, reason, expectedCashMinor: nextExpected },
        });
        db.exec('COMMIT;');
        res.status(201).json({
          movement: { id: movementId, movementType, amountMinor, reason, createdAt: now },
        });
      } catch (error) {
        db.exec('ROLLBACK;');
        throw error;
      }
    }
  );

  router.post(
    '/:businessId/pos/shifts/:shiftId/close',
    requireBusinessPermission('create_records'),
    (req, res) => {
      const { businessId, shiftId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const countedCashMinor = parseNonNegInt(body?.countedCashMinor, -1);
      const notes = typeof body?.notes === 'string' ? body.notes.trim() : '';

      if (countedCashMinor === null || countedCashMinor < 0) {
        res.status(400).json({ error: 'Counted cash must be a non-negative integer in minor units.' });
        return;
      }

      const shift = db
        .prepare('SELECT * FROM pos_shifts WHERE id = ? AND business_id = ?')
        .get(shiftId, businessId) as
        | {
            id: string;
            branch_id: string;
            cashier_user_id: string | null;
            cashier_name: string;
            opening_float_minor: number;
            expected_cash_minor: number;
            status: string;
            notes: string;
            opened_at: string;
          }
        | undefined;

      if (!shift) {
        res.status(404).json({ error: 'Shift not found.' });
        return;
      }
      if (shift.status !== 'open') {
        res.status(409).json({ error: 'Shift is already closed.' });
        return;
      }

      const canApprove = req.businessContext!.permissions.includes('approve_transactions');
      if (shift.cashier_user_id !== req.authUser!.id && !canApprove) {
        res.status(403).json({ error: 'Only the shift owner or a supervisor can close this shift.' });
        return;
      }

      db.exec('BEGIN IMMEDIATE;');
      try {
        const current = db
          .prepare('SELECT * FROM pos_shifts WHERE id = ? AND business_id = ?')
          .get(shiftId, businessId) as typeof shift;
        if (!current || current.status !== 'open') {
          db.exec('ROLLBACK;');
          res.status(409).json({ error: 'Shift is already closed.' });
          return;
        }

        const varianceMinor = countedCashMinor - current.expected_cash_minor;
        const now = new Date().toISOString();
        db.prepare(`
          UPDATE pos_shifts
          SET status = 'closed',
              counted_cash_minor = ?,
              variance_minor = ?,
              notes = CASE WHEN ? != '' THEN ? ELSE notes END,
              closed_at = ?
          WHERE id = ? AND business_id = ? AND status = 'open'
        `).run(countedCashMinor, varianceMinor, notes, notes, now, shiftId, businessId);

        const cashSales = db.prepare(`
          SELECT
            COUNT(DISTINCT s.id) AS transaction_count,
            COALESCE(SUM(MAX(0, p.cash_total - s.change_minor)), 0) AS cash_sales_minor
          FROM sales s
          LEFT JOIN (
            SELECT sale_id, SUM(base_equivalent_minor) AS cash_total
            FROM sale_payments WHERE method = 'cash' AND status = 'verified'
            GROUP BY sale_id
          ) p ON p.sale_id = s.id
          WHERE s.business_id = ? AND s.shift_id = ? AND s.status != 'voided'
        `).get(businessId, shiftId) as { transaction_count: number; cash_sales_minor: number };
        const cashRefunds = db.prepare(`
          SELECT COALESCE(SUM(refund_amount_minor), 0) AS amount
          FROM sale_refunds WHERE business_id = ? AND sale_id IN (
            SELECT id FROM sales WHERE business_id = ? AND shift_id = ?
          ) AND payment_method = 'cash'
        `).get(businessId, businessId, shiftId) as { amount: number };
        const cashVoids = db.prepare(`
          SELECT COALESCE(SUM(MAX(0, p.cash_total - s.change_minor)), 0) AS amount
          FROM sales s
          LEFT JOIN (
            SELECT sale_id, SUM(base_equivalent_minor) AS cash_total
            FROM sale_payments WHERE method = 'cash' AND status = 'verified'
            GROUP BY sale_id
          ) p ON p.sale_id = s.id
          WHERE s.business_id = ? AND s.shift_id = ? AND s.status = 'voided'
        `).get(businessId, shiftId) as { amount: number };
        const drawerMovements = db.prepare(`
          SELECT
            COALESCE(SUM(CASE WHEN movement_type = 'cash_in' THEN amount_minor ELSE 0 END), 0) AS cash_in_minor,
            COALESCE(SUM(CASE WHEN movement_type = 'cash_out' THEN amount_minor ELSE 0 END), 0) AS cash_out_minor
          FROM pos_shift_cash_movements WHERE business_id = ? AND shift_id = ?
        `).get(businessId, shiftId) as { cash_in_minor: number; cash_out_minor: number };
        const branch = db
          .prepare('SELECT branch_name FROM branches WHERE id = ? AND business_id = ?')
          .get(current.branch_id, businessId) as { branch_name: string };

        recordAuditLog(db, {
          businessId,
          actorUserId: req.authUser!.id,
          action: 'pos.shift_closed',
          entityType: 'pos_shift',
          entityId: shiftId,
          metadata: { expectedCashMinor: current.expected_cash_minor, countedCashMinor, varianceMinor },
        });
        db.exec('COMMIT;');
        res.json({
          ok: true,
          countedCashMinor,
          expectedCashMinor: current.expected_cash_minor,
          varianceMinor,
          closedAt: now,
          report: {
            shiftId,
            branchName: branch.branch_name,
            cashierName: current.cashier_name,
            openedAt: current.opened_at,
            closedAt: now,
            openingFloatMinor: current.opening_float_minor,
            cashSalesMinor: cashSales.cash_sales_minor,
            cashRefundsMinor: cashRefunds.amount,
            cashVoidsMinor: cashVoids.amount,
            cashInMinor: drawerMovements.cash_in_minor,
            cashOutMinor: drawerMovements.cash_out_minor,
            transactionCount: cashSales.transaction_count,
            expectedCashMinor: current.expected_cash_minor,
            countedCashMinor,
            varianceMinor,
            notes: notes || current.notes,
          },
        });
      } catch (error) {
        db.exec('ROLLBACK;');
        throw error;
      }
    }
  );

  router.get(
    '/:businessId/pos/held-carts',
    requireBusinessPermission('view_records'),
    (req, res) => {
      const { businessId } = req.params;
      const rows = db
        .prepare(`
          SELECT hc.*, b.branch_name
          FROM pos_held_carts hc
          JOIN branches b ON b.id = hc.branch_id
          WHERE hc.business_id = ? AND (? IS NULL OR hc.cashier_user_id = ?)
          ORDER BY hc.created_at DESC
          LIMIT 50
        `)
        .all(
          businessId,
          req.businessContext!.roleSlug === 'cashier' ? req.authUser!.id : null,
          req.businessContext!.roleSlug === 'cashier' ? req.authUser!.id : null
        ) as Array<{
        id: string;
        branch_id: string;
        branch_name: string;
        record_type: 'held_cart' | 'quotation';
        reference_number: string;
        cashier_user_id: string | null;
        cashier_name: string;
        customer_name: string;
        customer_phone: string;
        pricing_tier: PosPricingTier;
        items_json: string;
        cart_discount_minor: number;
        service_charge_minor: number;
        total_minor: number;
        notes: string;
        valid_until: string | null;
        created_at: string;
      }>;

      res.json({
        records: rows.map((r) => {
          let items: unknown[] = [];
          try {
            items = JSON.parse(r.items_json) as unknown[];
          } catch {
            items = [];
          }
          return {
            id: r.id,
            branchId: r.branch_id,
            branchName: r.branch_name,
            recordType: r.record_type,
            referenceNumber: r.reference_number,
            cashierName: r.cashier_name,
            customerName: r.customer_name,
            customerPhone: r.customer_phone,
            pricingTier: r.pricing_tier,
            items,
            cartDiscountMinor: r.cart_discount_minor,
            serviceChargeMinor: r.service_charge_minor,
            totalMinor: r.total_minor,
            notes: r.notes,
            validUntil: r.valid_until,
            createdAt: r.created_at,
          };
        }),
      });
    }
  );

  router.post(
    '/:businessId/pos/held-carts',
    requireBusinessPermission('create_records'),
    (req, res) => {
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const branchId = typeof body?.branchId === 'string' ? body.branchId.trim() : '';
      const recordType = body?.recordType === 'quotation' ? 'quotation' : 'held_cart';
      const pricingTier: PosPricingTier =
        req.businessContext!.roleSlug !== 'cashier' && body?.pricingTier === 'wholesale'
          ? 'wholesale'
          : 'retail';
      const customerName = typeof body?.customerName === 'string' ? body.customerName.trim() : '';
      const customerPhone = typeof body?.customerPhone === 'string' ? body.customerPhone.trim() : '';
      const cartDiscountMinor = parseNonNegInt(body?.cartDiscountMinor, 0);
      const serviceChargeMinor = parseNonNegInt(body?.serviceChargeMinor, 0);
      const notes = typeof body?.notes === 'string' ? body.notes.trim() : '';
      const validUntil = typeof body?.validUntil === 'string' ? body.validUntil.trim() : null;
      const rawItems = Array.isArray(body?.items) ? body.items : [];

      if (!branchId || rawItems.length === 0) {
        res.status(400).json({ error: 'Branch and at least one cart item are required.' });
        return;
      }
      if (cartDiscountMinor === null || serviceChargeMinor === null) {
        res.status(400).json({ error: 'Discounts and service charges must be non-negative integers.' });
        return;
      }

      const branch = db
        .prepare('SELECT id, branch_name FROM branches WHERE id = ? AND business_id = ? AND is_active = 1')
        .get(branchId, businessId) as { id: string; branch_name: string } | undefined;
      if (!branch) {
        res.status(404).json({ error: 'Branch not found.' });
        return;
      }

      const lineInputs: Array<{
        productId: string;
        variantId: string | null;
        productName: string;
        variantName: string;
        sku: string;
        quantity: number;
        unitPriceMinor: number;
        unitCostMinor: number;
        discountMinor: number;
        taxRateBps: number;
        taxCategory: 'standard' | 'zero_rated' | 'exempt' | 'custom';
      }> = [];

      for (const entry of rawItems) {
        const rec = entry as Record<string, unknown>;
        const productId = typeof rec.productId === 'string' ? rec.productId : '';
        const variantId = typeof rec.variantId === 'string' && rec.variantId ? rec.variantId : null;
        const quantity = parsePosInt(rec.quantity);
        const discountMinor = parseNonNegInt(rec.discountMinor, 0);
        if (!productId || !quantity || discountMinor === null) {
          res.status(400).json({ error: 'Invalid item entry in held cart.' });
          return;
        }

        const prod = db
          .prepare('SELECT * FROM products WHERE id = ? AND business_id = ? AND is_active = 1')
          .get(productId, businessId) as
          | {
              id: string;
              name: string;
              sku: string;
              cost_minor: number;
              selling_price_minor: number;
              wholesale_price_minor: number;
              tax_rate_bps: number;
              tax_category: 'standard' | 'zero_rated' | 'exempt' | 'custom';
            }
          | undefined;
        if (!prod) {
          res.status(404).json({ error: `Product ${productId} not found.` });
          return;
        }

        let unitPriceMinor =
          pricingTier === 'wholesale' && prod.wholesale_price_minor > 0
            ? prod.wholesale_price_minor
            : prod.selling_price_minor;
        let unitCostMinor = prod.cost_minor;
        let variantName = '';
        let sku = prod.sku;

        if (variantId) {
          const variant = db
            .prepare('SELECT * FROM product_variants WHERE id = ? AND product_id = ? AND business_id = ? AND is_active = 1')
            .get(variantId, productId, businessId) as
            | {
                id: string;
                variant_name: string;
                sku: string;
                cost_minor: number;
                selling_price_minor: number;
                wholesale_price_minor: number;
              }
            | undefined;
          if (!variant) {
            res.status(404).json({ error: 'Selected product variant was not found.' });
            return;
          }
          variantName = variant.variant_name;
          sku = variant.sku;
          unitCostMinor = variant.cost_minor;
          unitPriceMinor =
            pricingTier === 'wholesale' && variant.wholesale_price_minor > 0
              ? variant.wholesale_price_minor
              : variant.selling_price_minor;
        }

        lineInputs.push({
          productId: prod.id,
          variantId,
          productName: prod.name,
          variantName,
          sku,
          quantity,
          unitPriceMinor,
          unitCostMinor,
          discountMinor,
          taxRateBps: prod.tax_rate_bps,
          taxCategory: prod.tax_category,
        });
      }

      const totals = calculateCartTotals(lineInputs, cartDiscountMinor, serviceChargeMinor);
      const id = newId(recordType === 'quotation' ? 'qte' : 'hld');
      const referenceNumber = generateDocumentNumber(recordType === 'quotation' ? 'QTE' : 'HLD');
      const now = new Date().toISOString();

      db.prepare(`
        INSERT INTO pos_held_carts (
          id, business_id, branch_id, record_type, reference_number,
          cashier_user_id, cashier_name, customer_name, customer_phone,
          pricing_tier, items_json, cart_discount_minor, service_charge_minor,
          total_minor, notes, valid_until, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        businessId,
        branchId,
        recordType,
        referenceNumber,
        req.authUser!.id,
        req.authUser!.fullName,
        customerName,
        customerPhone,
        pricingTier,
        JSON.stringify(lineInputs),
        totals.cartDiscountMinor,
        totals.serviceChargeMinor,
        totals.totalMinor,
        notes,
        validUntil,
        now,
        now
      );

      recordAuditLog(db, {
        businessId,
        actorUserId: req.authUser!.id,
        action: recordType === 'quotation' ? 'pos.quotation_saved' : 'pos.cart_held',
        entityType: 'pos_held_cart',
        entityId: id,
        metadata: { referenceNumber, totalMinor: totals.totalMinor },
      });

      res.status(201).json({
        record: {
          id,
          branchId,
          branchName: branch.branch_name,
          recordType,
          referenceNumber,
          cashierName: req.authUser!.fullName,
          customerName,
          customerPhone,
          pricingTier,
          items: lineInputs,
          cartDiscountMinor: totals.cartDiscountMinor,
          serviceChargeMinor: totals.serviceChargeMinor,
          totalMinor: totals.totalMinor,
          notes,
          validUntil,
          createdAt: now,
        },
      });
    }
  );

  router.delete(
    '/:businessId/pos/held-carts/:heldId',
    requireBusinessPermission('create_records'),
    (req, res) => {
      const { businessId, heldId } = req.params;
      const existing = db
        .prepare(`
          SELECT id FROM pos_held_carts
          WHERE id = ? AND business_id = ? AND (? IS NULL OR cashier_user_id = ?)
        `)
        .get(
          heldId,
          businessId,
          req.businessContext!.roleSlug === 'cashier' ? req.authUser!.id : null,
          req.businessContext!.roleSlug === 'cashier' ? req.authUser!.id : null
        ) as { id: string } | undefined;

      if (!existing) {
        res.status(404).json({ error: 'Held cart or quotation not found.' });
        return;
      }

      db.prepare('DELETE FROM pos_held_carts WHERE id = ? AND business_id = ?').run(heldId, businessId);
      res.json({ ok: true });
    }
  );

  router.get(
    '/:businessId/pos/sales',
    requireBusinessPermission('view_records'),
    (req, res) => {
      const { businessId } = req.params;
      const search = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
      const branchId = typeof req.query.branchId === 'string' ? req.query.branchId.trim() : '';
      const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';

      const clauses = ['s.business_id = ?'];
      const params: Array<string> = [businessId];

      if (req.businessContext!.roleSlug === 'cashier') {
        clauses.push('s.cashier_user_id = ?');
        params.push(req.authUser!.id);
      }

      const assignedBranchId = req.businessContext!.branchId;
      if (assignedBranchId && branchId && branchId !== assignedBranchId) {
        res.status(403).json({ error: 'Access denied for this branch.' });
        return;
      }
      if (branchId) {
        clauses.push('s.branch_id = ?');
        params.push(branchId);
      } else if (assignedBranchId) {
        clauses.push('s.branch_id = ?');
        params.push(assignedBranchId);
      }
      if (status && ['completed', 'partially_refunded', 'refunded', 'voided'].includes(status)) {
        clauses.push('s.status = ?');
        params.push(status);
      }
      if (search) {
        clauses.push(
          '(LOWER(s.receipt_number) LIKE ? OR LOWER(s.customer_name) LIKE ? OR LOWER(s.customer_phone) LIKE ? OR LOWER(s.cashier_name) LIKE ?)'
        );
        const like = `%${search}%`;
        params.push(like, like, like, like);
      }

      const rows = db
        .prepare(`
          SELECT s.*, b.branch_name
          FROM sales s
          JOIN branches b ON b.id = s.branch_id
          WHERE ${clauses.join(' AND ')}
          ORDER BY s.created_at DESC
          LIMIT 100
        `)
        .all(...params) as unknown as HydratedSaleRow[];

      res.json({
        sales: hydrateSales(db, businessId, rows, req.businessContext!.roleSlug === 'cashier'),
      });
    }
  );

  router.post(
    '/:businessId/pos/checkout',
    requireBusinessPermission('create_records'),
    (req, res) => {
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;

      const branchId = typeof body?.branchId === 'string' ? body.branchId.trim() : '';
      const shiftId = typeof body?.shiftId === 'string' && body.shiftId.trim() ? body.shiftId.trim() : null;
      const customerId =
        typeof body?.customerId === 'string' && body.customerId.trim()
          ? body.customerId.trim()
          : null;
      const idempotencyKey =
        typeof body?.idempotencyKey === 'string' && body.idempotencyKey.trim().length >= 8
          ? body.idempotencyKey.trim()
          : newId('idem');
      const adminOverrideToken =
        typeof body?.adminOverrideToken === 'string' ? body.adminOverrideToken : '';
      const pricingTier: PosPricingTier =
        req.businessContext!.roleSlug !== 'cashier' && body?.pricingTier === 'wholesale'
          ? 'wholesale'
          : 'retail';
      let customerName =
        typeof body?.customerName === 'string' && body.customerName.trim()
          ? body.customerName.trim()
          : 'Walk-in Customer';
      let customerPhone = typeof body?.customerPhone === 'string' ? body.customerPhone.trim() : '';
      const cartDiscountMinor = parseNonNegInt(body?.cartDiscountMinor, 0);
      const serviceChargeMinor = parseNonNegInt(body?.serviceChargeMinor, 0);
      const heldCartId = typeof body?.heldCartId === 'string' && body.heldCartId.trim() ? body.heldCartId.trim() : null;
      const notes = typeof body?.notes === 'string' ? body.notes.trim() : '';
      const rawItems = Array.isArray(body?.items) ? body.items : [];
      const rawPayments = Array.isArray(body?.payments) ? body.payments : [];

      let linkedCustomer:
        | {
            id: string;
            full_name: string;
            phone: string;
            credit_limit_minor: number;
            outstanding_balance_minor: number;
          }
        | undefined;
      if (customerId) {
        linkedCustomer = db
          .prepare(`
            SELECT id, full_name, phone, credit_limit_minor, outstanding_balance_minor
            FROM customers
            WHERE id = ? AND business_id = ? AND is_active = 1
          `)
          .get(customerId, businessId) as typeof linkedCustomer;
        if (!linkedCustomer) {
          res.status(404).json({ error: 'Selected customer profile was not found.' });
          return;
        }
        customerName = linkedCustomer.full_name;
        if (!customerPhone) {
          customerPhone = linkedCustomer.phone;
        }
      }

      if (!branchId) {
        res.status(400).json({ error: 'Active branch is required to complete checkout.' });
        return;
      }
      if (req.businessContext!.branchId && branchId !== req.businessContext!.branchId) {
        res.status(403).json({ error: 'Access denied for this branch.' });
        return;
      }
      if (rawItems.length === 0) {
        res.status(400).json({ error: 'Cart cannot be empty.' });
        return;
      }
      if (cartDiscountMinor === null || serviceChargeMinor === null) {
        res.status(400).json({ error: 'Discounts and service charges must be valid minor-unit integers.' });
        return;
      }

      const existingSale = db
        .prepare(`
          SELECT s.*, b.branch_name
          FROM sales s
          JOIN branches b ON b.id = s.branch_id
          WHERE s.business_id = ? AND s.idempotency_key = ?
        `)
        .get(businessId, idempotencyKey) as HydratedSaleRow | undefined;

      if (existingSale) {
        const [hydrated] = hydrateSales(db, businessId, [existingSale], req.businessContext!.roleSlug === 'cashier');
        res.status(200).json({ sale: hydrated, duplicatePrevented: true });
        return;
      }

      const business = db
        .prepare('SELECT base_currency_code FROM businesses WHERE id = ?')
        .get(businessId) as { base_currency_code: string } | undefined;
      const baseCurrencyCode = business?.base_currency_code ?? 'USD';

      const branch = db
        .prepare('SELECT id, branch_name FROM branches WHERE id = ? AND business_id = ? AND is_active = 1')
        .get(branchId, businessId) as { id: string; branch_name: string } | undefined;
      if (!branch) {
        res.status(404).json({ error: 'Active branch not found for this business.' });
        return;
      }

      if (!shiftId) {
        res.status(409).json({ error: 'Open your register shift before processing a sale.' });
        return;
      }
      const shift = db
        .prepare(`
          SELECT id, cashier_user_id FROM pos_shifts
          WHERE id = ? AND business_id = ? AND branch_id = ? AND status = 'open'
        `)
        .get(shiftId, businessId, branchId) as
        | { id: string; cashier_user_id: string | null }
        | undefined;
      if (!shift || shift.cashier_user_id !== req.authUser!.id) {
        res.status(409).json({
          error: 'A sale must be linked to your own open register shift at this branch.',
        });
        return;
      }

      const resolvedLines: Array<{
        productId: string;
        variantId: string | null;
        productName: string;
        variantName: string;
        sku: string;
        quantity: number;
        unitPriceMinor: number;
        unitCostMinor: number;
        discountMinor: number;
        taxRateBps: number;
        taxCategory: 'standard' | 'zero_rated' | 'exempt' | 'custom';
      }> = [];

      for (const entry of rawItems) {
        const rec = entry as Record<string, unknown>;
        const productId = typeof rec.productId === 'string' ? rec.productId.trim() : '';
        const variantId = typeof rec.variantId === 'string' && rec.variantId.trim() ? rec.variantId.trim() : null;
        const quantity = parsePosInt(rec.quantity);
        const discountMinor = parseNonNegInt(rec.discountMinor, 0);

        if (!productId || !quantity || discountMinor === null) {
          res.status(400).json({ error: 'Each cart line requires a valid product and positive quantity.' });
          return;
        }

        const prod = db
          .prepare('SELECT * FROM products WHERE id = ? AND business_id = ? AND is_active = 1')
          .get(productId, businessId) as
          | {
              id: string;
              name: string;
              sku: string;
              cost_minor: number;
              selling_price_minor: number;
              wholesale_price_minor: number;
              tax_rate_bps: number;
              tax_category: 'standard' | 'zero_rated' | 'exempt' | 'custom';
            }
          | undefined;

        if (!prod) {
          res.status(404).json({ error: `Product ${productId} is inactive or does not exist.` });
          return;
        }

        let unitPriceMinor =
          pricingTier === 'wholesale' && prod.wholesale_price_minor > 0
            ? prod.wholesale_price_minor
            : prod.selling_price_minor;
        let unitCostMinor = prod.cost_minor;
        let variantName = '';
        let sku = prod.sku;

        if (variantId) {
          const variant = db
            .prepare(`
              SELECT * FROM product_variants
              WHERE id = ? AND product_id = ? AND business_id = ? AND is_active = 1
            `)
            .get(variantId, productId, businessId) as
            | {
                id: string;
                variant_name: string;
                sku: string;
                cost_minor: number;
                selling_price_minor: number;
                wholesale_price_minor: number;
              }
            | undefined;
          if (!variant) {
            res.status(404).json({ error: `Variant for ${prod.name} not found.` });
            return;
          }
          variantName = variant.variant_name;
          sku = variant.sku;
          unitCostMinor = variant.cost_minor;
          unitPriceMinor =
            pricingTier === 'wholesale' && variant.wholesale_price_minor > 0
              ? variant.wholesale_price_minor
              : variant.selling_price_minor;
        }

        resolvedLines.push({
          productId: prod.id,
          variantId,
          productName: prod.name,
          variantName,
          sku,
          quantity,
          unitPriceMinor,
          unitCostMinor,
          discountMinor,
          taxRateBps: prod.tax_rate_bps,
          taxCategory: prod.tax_category,
        });
      }

      const totals = calculateCartTotals(resolvedLines, cartDiscountMinor, serviceChargeMinor);

      const canApprove = req.businessContext!.permissions.includes('approve_transactions');
      const maxUnapprovedCartDiscount = Math.floor(totals.subtotalMinor * 0.25);
      const hasExcessiveItemDiscount = totals.lines.some(
        (l: ComputedCartLine) => l.effectiveDiscountMinor > Math.floor(l.lineGrossMinor * 0.25)
      );
      const requiresDiscountOverride =
        (totals.cartDiscountMinor > maxUnapprovedCartDiscount || hasExcessiveItemDiscount) &&
        !canApprove;
      if (
        requiresDiscountOverride &&
        !isOverrideTokenValid(
          db,
          businessId,
          req.authUser!.id,
          adminOverrideToken,
          'discount',
          idempotencyKey
        )
      ) {
        res.status(403).json({ error: 'ADMIN_PIN_REQUIRED:discount' });
        return;
      }

      const validMethods = new Set<PosPaymentMethod>([
        'cash',
        'mpesa',
        'card',
        'bank_transfer',
        'customer_credit',
      ]);
      const normalizedPayments: SplitPaymentInput[] = [];
      for (const p of rawPayments) {
        const rec = p as Record<string, unknown>;
        const method = rec.method as PosPaymentMethod;
        if (!validMethods.has(method)) {
          res.status(400).json({ error: 'Unsupported payment method in split payment list.' });
          return;
        }
        if (method === 'mpesa' || method === 'card' || method === 'bank_transfer') {
          const referenceCode =
            typeof rec.referenceCode === 'string' ? rec.referenceCode.trim() : '';
          if (method === 'mpesa') {
            if (referenceCode.length < 3) {
              res.status(400).json({ error: 'M-Pesa payment requires a transaction reference (min 3 characters).' });
              return;
            }
            const duplicateReference = db
              .prepare(`
                SELECT id FROM sale_payments
                WHERE business_id = ? AND method = 'mpesa'
                  AND upper(trim(reference_code)) = upper(trim(?))
                LIMIT 1
              `)
              .get(businessId, referenceCode);
            if (duplicateReference) {
              res.status(409).json({ error: 'This M-Pesa transaction reference was already used.' });
              return;
            }
          }
          res.status(409).json({
            error: 'This payment method cannot be accepted until a payment provider confirms settlement.',
          });
          return;
        }
        const amountMinor = parsePosInt(rec.amountMinor);
        const exchangeRate = typeof rec.exchangeRate === 'number' && rec.exchangeRate > 0 ? rec.exchangeRate : 1;
        const baseEqRaw =
          rec.baseEquivalentMinor !== undefined
            ? parsePosInt(rec.baseEquivalentMinor)
            : amountMinor !== null
              ? Math.round(amountMinor * exchangeRate)
              : null;
        if (amountMinor === null || baseEqRaw === null) {
          res.status(400).json({ error: 'Payment amounts must be positive integer minor units.' });
          return;
        }
        normalizedPayments.push({
          method,
          currencyCode:
            typeof rec.currencyCode === 'string' && rec.currencyCode.trim()
              ? rec.currencyCode.trim().toUpperCase()
              : baseCurrencyCode,
          amountMinor,
          exchangeRate,
          baseEquivalentMinor: baseEqRaw,
          referenceCode: typeof rec.referenceCode === 'string' ? rec.referenceCode.trim() : '',
        });
      }

      const reconciled = reconcileSplitPayments(totals.totalMinor, normalizedPayments, customerName);
      if (!reconciled.valid) {
        res.status(400).json({ error: reconciled.error || 'Payment reconciliation failed.' });
        return;
      }

      if (linkedCustomer && reconciled.creditDueMinor > 0) {
        const projectedBalance =
          linkedCustomer.outstanding_balance_minor + reconciled.creditDueMinor;
        if (projectedBalance > linkedCustomer.credit_limit_minor && !canApprove) {
          res.status(403).json({
            error: `Credit limit exceeded for ${linkedCustomer.full_name} (Limit: ${linkedCustomer.credit_limit_minor}, Projected: ${projectedBalance}). Requires Approve Transactions permission.`,
          });
          return;
        }
      }

      const saleId = newId('sal');
      const receiptNumber = generateDocumentNumber('RCT');
      const now = new Date().toISOString();

      const stockNeeds = new Map<
        string,
        {
          productId: string;
          variantId: string | null;
          variantKey: string;
          productName: string;
          quantity: number;
          unitCostMinor: number;
        }
      >();
      for (const line of resolvedLines) {
        const variantKey = line.variantId ?? '';
        const mapKey = `${line.productId}::${variantKey}`;
        const prev = stockNeeds.get(mapKey);
        if (prev) {
          prev.quantity += line.quantity;
        } else {
          stockNeeds.set(mapKey, {
            productId: line.productId,
            variantId: line.variantId,
            variantKey,
            productName: line.variantName ? `${line.productName} (${line.variantName})` : line.productName,
            quantity: line.quantity,
            unitCostMinor: line.unitCostMinor,
          });
        }
      }

      db.exec('BEGIN IMMEDIATE;');
      try {
        const activeShift = db
          .prepare(`
            SELECT id FROM pos_shifts
            WHERE id = ? AND business_id = ? AND branch_id = ?
              AND cashier_user_id = ? AND status = 'open'
          `)
          .get(shiftId, businessId, branchId, req.authUser!.id);
        if (!activeShift) {
          db.exec('ROLLBACK;');
          res.status(409).json({ error: 'Your register shift was closed before checkout could complete.' });
          return;
        }
        if (
          requiresDiscountOverride &&
          !consumeOverrideToken(
            db,
            businessId,
            req.authUser!.id,
            adminOverrideToken,
            'discount',
            idempotencyKey
          )
        ) {
          db.exec('ROLLBACK;');
          res.status(403).json({ error: 'Admin PIN authorization expired or was already used.' });
          return;
        }
        for (const reqItem of stockNeeds.values()) {
          const invRow = db
            .prepare(`
              SELECT id, quantity FROM branch_inventory
              WHERE business_id = ? AND branch_id = ? AND product_id = ? AND variant_key = ?
            `)
            .get(businessId, branchId, reqItem.productId, reqItem.variantKey) as
            | { id: string; quantity: number }
            | undefined;

          const available = invRow?.quantity ?? 0;
          if (!invRow || available < reqItem.quantity) {
            db.exec('ROLLBACK;');
            res.status(409).json({
              error: `Insufficient stock in ${branch.branch_name} for ${reqItem.productName}. Available: ${available}, Requested: ${reqItem.quantity}.`,
            });
            return;
          }

          const balanceAfter = available - reqItem.quantity;
          db.prepare(`
            UPDATE branch_inventory
            SET quantity = ?, updated_at = ?
            WHERE id = ?
          `).run(balanceAfter, now, invRow.id);

          db.prepare(`
            INSERT INTO stock_movements (
              id, business_id, branch_id, product_id, variant_id, batch_id,
              movement_type, quantity_delta, balance_after, unit_cost_minor,
              reference_code, reason, actor_user_id, created_at
            )
            VALUES (?, ?, ?, ?, ?, NULL, 'sale_deduction', ?, ?, ?, ?, ?, ?, ?)
          `).run(
            newId('mov'),
            businessId,
            branchId,
            reqItem.productId,
            reqItem.variantId,
            -reqItem.quantity,
            balanceAfter,
            reqItem.unitCostMinor,
            receiptNumber,
            `POS Sale ${receiptNumber}`,
            req.authUser!.id,
            now
          );
        }

        db.prepare(`
          INSERT INTO sales (
            id, business_id, branch_id, shift_id, customer_id, receipt_number, idempotency_key,
            cashier_user_id, cashier_name, customer_name, customer_phone, pricing_tier,
            currency_code, subtotal_minor, item_discount_total_minor, cart_discount_minor,
            service_charge_minor, tax_total_minor, total_minor, paid_minor, credit_due_minor,
            change_minor, cost_total_minor, refunded_total_minor, status, notes, created_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'completed', ?, ?)
        `).run(
          saleId,
          businessId,
          branchId,
          shiftId,
          customerId,
          receiptNumber,
          idempotencyKey,
          req.authUser!.id,
          req.authUser!.fullName,
          customerName,
          customerPhone,
          pricingTier,
          baseCurrencyCode,
          totals.subtotalMinor,
          totals.itemDiscountTotalMinor,
          totals.cartDiscountMinor,
          totals.serviceChargeMinor,
          totals.taxTotalMinor,
          totals.totalMinor,
          reconciled.paidNonCreditMinor,
          reconciled.creditDueMinor,
          reconciled.changeMinor,
          totals.costTotalMinor,
          notes,
          now
        );

        const insertItem = db.prepare(`
          INSERT INTO sale_items (
            id, sale_id, business_id, product_id, variant_id, product_name, variant_name, sku,
            quantity, refunded_quantity, unit_price_minor, unit_cost_minor, discount_minor,
            tax_rate_bps, tax_category, tax_minor, line_total_minor
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)
        `);

        totals.lines.forEach((line: ComputedCartLine, idx: number) => {
          const meta = resolvedLines[idx];
          insertItem.run(
            newId('sit'),
            saleId,
            businessId,
            meta.productId,
            meta.variantId,
            meta.productName,
            meta.variantName,
            meta.sku,
            line.quantity,
            line.unitPriceMinor,
            line.unitCostMinor,
            line.effectiveDiscountMinor,
            line.taxRateBps,
            meta.taxCategory,
            line.taxMinor,
            line.lineTotalMinor
          );
        });

        const insertPayment = db.prepare(`
          INSERT INTO sale_payments (
            id, sale_id, business_id, method, currency_code, amount_minor,
            exchange_rate, base_equivalent_minor, reference_code, status, created_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        for (const p of normalizedPayments) {
          insertPayment.run(
            newId('pay'),
            saleId,
            businessId,
            p.method,
            p.currencyCode,
            p.amountMinor,
            p.exchangeRate,
            p.baseEquivalentMinor,
            p.referenceCode ?? '',
            p.method === 'cash' ? 'verified' : 'pending',
            now
          );
        }

        const netCashIntoDrawer = Math.max(0, reconciled.cashPaidMinor - reconciled.changeMinor);
        if (shiftId && netCashIntoDrawer > 0) {
          db.prepare(`
            UPDATE pos_shifts
            SET expected_cash_minor = expected_cash_minor + ?
            WHERE id = ? AND business_id = ? AND status = 'open'
          `).run(netCashIntoDrawer, shiftId, businessId);
        }

        if (linkedCustomer) {
          const earnedPoints = Math.max(0, Math.floor(reconciled.paidNonCreditMinor / 1000));
          const nextBalance = linkedCustomer.outstanding_balance_minor + reconciled.creditDueMinor;
          db.prepare(`
            UPDATE customers
            SET outstanding_balance_minor = ?,
                loyalty_points = loyalty_points + ?,
                updated_at = ?
            WHERE id = ? AND business_id = ?
          `).run(nextBalance, earnedPoints, now, linkedCustomer.id, businessId);

          if (reconciled.creditDueMinor > 0) {
            const dueDate = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
            db.prepare(`
              INSERT INTO customer_credit_transactions (
                id, business_id, customer_id, sale_id, tx_type, amount_minor, balance_after_minor,
                payment_method, reference_code, due_date, notes, actor_user_id, created_at
              )
              VALUES (?, ?, ?, ?, 'credit_charge', ?, ?, 'customer_credit', ?, ?, ?, ?, ?)
            `).run(
              newId('ctx'),
              businessId,
              linkedCustomer.id,
              saleId,
              reconciled.creditDueMinor,
              nextBalance,
              receiptNumber,
              dueDate,
              `POS Credit Sale ${receiptNumber}`,
              req.authUser!.id,
              now
            );
          }
        }

        if (heldCartId) {
          db.prepare('DELETE FROM pos_held_carts WHERE id = ? AND business_id = ?').run(
            heldCartId,
            businessId
          );
        }

        const nonCashPaidMinor = Math.max(0, reconciled.paidNonCreditMinor - reconciled.cashPaidMinor);
        postSaleJournal(db, {
          businessId,
          branchId,
          saleId,
          receiptNumber,
          cashReceivedNetMinor: netCashIntoDrawer,
          nonCashPaidMinor,
          creditDueMinor: reconciled.creditDueMinor,
          totalMinor: totals.totalMinor,
          taxTotalMinor: totals.taxTotalMinor,
          costTotalMinor: totals.costTotalMinor,
          actorUserId: req.authUser!.id,
          actorName: req.authUser!.fullName,
        });

        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      recordAuditLog(db, {
        businessId,
        actorUserId: req.authUser!.id,
        action: 'pos.sale_completed',
        entityType: 'sale',
        entityId: saleId,
        metadata: {
          receiptNumber,
          branchId,
          totalMinor: totals.totalMinor,
          paidMinor: reconciled.paidNonCreditMinor,
          creditDueMinor: reconciled.creditDueMinor,
        },
      });

      const createdRow = db
        .prepare(`
          SELECT s.*, b.branch_name
          FROM sales s
          JOIN branches b ON b.id = s.branch_id
          WHERE s.id = ?
        `)
        .get(saleId) as unknown as HydratedSaleRow;

      const [hydrated] = hydrateSales(db, businessId, [createdRow], req.businessContext!.roleSlug === 'cashier');
      res.status(201).json({ sale: hydrated, duplicatePrevented: false });
    }
  );

  router.post(
    '/:businessId/pos/sales/:saleId/refund',
    requireBusinessPermission('view_records'),
    (req, res) => {
      const { businessId, saleId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const adminOverrideToken =
        typeof body?.adminOverrideToken === 'string' ? body.adminOverrideToken : '';
      const canProcessRefund = req.businessContext!.permissions.includes('process_refunds');
      const requiresRefundOverride = !canProcessRefund;
      if (
        requiresRefundOverride &&
        !isOverrideTokenValid(
          db,
          businessId,
          req.authUser!.id,
          adminOverrideToken,
          'refund',
          saleId
        )
      ) {
        res.status(403).json({ error: 'ADMIN_PIN_REQUIRED:refund' });
        return;
      }

      const refundType = body?.refundType === 'exchange' ? 'exchange' : 'refund';
      const paymentMethod =
        typeof body?.paymentMethod === 'string' &&
        ['cash', 'mpesa', 'card', 'bank_transfer'].includes(body.paymentMethod)
          ? body.paymentMethod
          : 'cash';
      const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
      const restockItems = body?.restockItems !== false;
      const rawItems = Array.isArray(body?.items) ? body.items : [];

      if (reason.length < 3) {
        res.status(400).json({ error: 'A refund or exchange reason (min 3 characters) is required.' });
        return;
      }
      if (rawItems.length === 0) {
        res.status(400).json({ error: 'Select at least one item quantity to refund.' });
        return;
      }

      const sale = db
        .prepare('SELECT * FROM sales WHERE id = ? AND business_id = ?')
        .get(saleId, businessId) as
          | {
              id: string;
              branch_id: string;
              shift_id: string | null;
              receipt_number: string;
              tax_total_minor: number;
              total_minor: number;
              refunded_total_minor: number;
              status: string;
            }
          | undefined;

      if (!sale) {
        res.status(404).json({ error: 'Sale receipt not found.' });
        return;
      }
      if (req.businessContext!.branchId && sale.branch_id !== req.businessContext!.branchId) {
        res.status(403).json({ error: 'Access denied for this branch.' });
        return;
      }
      if (sale.status === 'voided') {
        res.status(409).json({ error: 'Voided sales cannot be refunded.' });
        return;
      }
      if (sale.status === 'refunded') {
        res.status(409).json({ error: 'This sale has already been fully refunded.' });
        return;
      }

      const saleItems = db
        .prepare('SELECT * FROM sale_items WHERE sale_id = ? AND business_id = ?')
        .all(saleId, businessId) as Array<{
        id: string;
        product_id: string;
        variant_id: string | null;
        product_name: string;
        quantity: number;
        refunded_quantity: number;
        unit_cost_minor: number;
        line_total_minor: number;
      }>;
      const itemMap = new Map(saleItems.map((it) => [it.id, it]));

      const refundEntries: Array<{
        saleItem: (typeof saleItems)[number];
        quantity: number;
        refundMinor: number;
      }> = [];

      let computedRefundTotal = 0;

      for (const reqEntry of rawItems) {
        const rec = reqEntry as Record<string, unknown>;
        const saleItemId = typeof rec.saleItemId === 'string' ? rec.saleItemId : '';
        const quantity = parsePosInt(rec.quantity);
        const saleItem = itemMap.get(saleItemId);

        if (!saleItem || !quantity) {
          res.status(400).json({ error: 'Invalid sale item or refund quantity.' });
          return;
        }
        const remainingQty = saleItem.quantity - saleItem.refunded_quantity;
        if (quantity > remainingQty) {
          res.status(409).json({
            error: `Cannot refund ${quantity} of ${saleItem.product_name}; only ${remainingQty} remaining.`,
          });
          return;
        }

        const alreadyRefundedMinor =
          saleItem.refunded_quantity === 0
            ? 0
            : Math.round((saleItem.line_total_minor * saleItem.refunded_quantity) / saleItem.quantity);
        const cumulativeAfterMinor = Math.round(
          (saleItem.line_total_minor * (saleItem.refunded_quantity + quantity)) / saleItem.quantity
        );
        const refundMinor = Math.max(0, cumulativeAfterMinor - alreadyRefundedMinor);

        refundEntries.push({ saleItem, quantity, refundMinor });
        computedRefundTotal += refundMinor;
      }

      const remainingRefundableSaleMinor = Math.max(0, sale.total_minor - sale.refunded_total_minor);
      const effectiveRefundTotal = Math.min(computedRefundTotal, remainingRefundableSaleMinor);

      const refundId = newId('rfd');
      const refundNumber = generateDocumentNumber(refundType === 'exchange' ? 'EXC' : 'RFD');
      const now = new Date().toISOString();

      db.exec('BEGIN IMMEDIATE;');
      try {
        if (
          requiresRefundOverride &&
          !consumeOverrideToken(
            db,
            businessId,
            req.authUser!.id,
            adminOverrideToken,
            'refund',
            saleId
          )
        ) {
          db.exec('ROLLBACK;');
          res.status(403).json({ error: 'Admin PIN authorization expired or was already used.' });
          return;
        }
        db.prepare(`
          INSERT INTO sale_refunds (
            id, business_id, sale_id, branch_id, refund_number, refund_type,
            refund_amount_minor, payment_method, reason, restock_items,
            processed_by_user_id, processed_by_name, created_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          refundId,
          businessId,
          saleId,
          sale.branch_id,
          refundNumber,
          refundType,
          effectiveRefundTotal,
          paymentMethod,
          reason,
          restockItems ? 1 : 0,
          req.authUser!.id,
          req.authUser!.fullName,
          now
        );

        for (const entry of refundEntries) {
          db.prepare(`
            INSERT INTO sale_refund_items (
              id, refund_id, sale_item_id, product_id, variant_id, quantity, refund_minor, restocked
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            newId('rfi'),
            refundId,
            entry.saleItem.id,
            entry.saleItem.product_id,
            entry.saleItem.variant_id,
            entry.quantity,
            entry.refundMinor,
            restockItems ? 1 : 0
          );

          db.prepare(`
            UPDATE sale_items
            SET refunded_quantity = refunded_quantity + ?
            WHERE id = ?
          `).run(entry.quantity, entry.saleItem.id);

          if (restockItems) {
            const variantKey = entry.saleItem.variant_id ?? '';
            const existingInv = db
              .prepare(`
                SELECT id, quantity FROM branch_inventory
                WHERE business_id = ? AND branch_id = ? AND product_id = ? AND variant_key = ?
              `)
              .get(businessId, sale.branch_id, entry.saleItem.product_id, variantKey) as
              | { id: string; quantity: number }
              | undefined;

            const newBalance = (existingInv?.quantity ?? 0) + entry.quantity;
            if (existingInv) {
              db.prepare('UPDATE branch_inventory SET quantity = ?, updated_at = ? WHERE id = ?').run(
                newBalance,
                now,
                existingInv.id
              );
            } else {
              db.prepare(`
                INSERT INTO branch_inventory (id, business_id, branch_id, product_id, variant_id, variant_key, quantity, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
              `).run(
                newId('binv'),
                businessId,
                sale.branch_id,
                entry.saleItem.product_id,
                entry.saleItem.variant_id,
                variantKey,
                newBalance,
                now
              );
            }

            db.prepare(`
              INSERT INTO stock_movements (
                id, business_id, branch_id, product_id, variant_id, batch_id,
                movement_type, quantity_delta, balance_after, unit_cost_minor,
                reference_code, reason, actor_user_id, created_at
              )
              VALUES (?, ?, ?, ?, ?, NULL, 'return_restock', ?, ?, ?, ?, ?, ?, ?)
            `).run(
              newId('mov'),
              businessId,
              sale.branch_id,
              entry.saleItem.product_id,
              entry.saleItem.variant_id,
              entry.quantity,
              newBalance,
              entry.saleItem.unit_cost_minor,
              refundNumber,
              `${refundType === 'exchange' ? 'Exchange' : 'Refund'} ${refundNumber}: ${reason}`,
              req.authUser!.id,
              now
            );
          }
        }

        const updatedItems = db
          .prepare('SELECT quantity, refunded_quantity FROM sale_items WHERE sale_id = ?')
          .all(saleId) as Array<{ quantity: number; refunded_quantity: number }>;
        const allItemsRefunded = updatedItems.every((it) => it.refunded_quantity >= it.quantity);
        const newRefundedTotal = sale.refunded_total_minor + effectiveRefundTotal;
        const newStatus =
          allItemsRefunded || newRefundedTotal >= sale.total_minor
            ? 'refunded'
            : 'partially_refunded';

        db.prepare(`
          UPDATE sales
          SET refunded_total_minor = ?, status = ?
          WHERE id = ? AND business_id = ?
        `).run(newRefundedTotal, newStatus, saleId, businessId);

        if (paymentMethod === 'cash' && sale.shift_id && effectiveRefundTotal > 0) {
          db.prepare(`
            UPDATE pos_shifts
            SET expected_cash_minor = MAX(0, expected_cash_minor - ?)
            WHERE id = ? AND business_id = ? AND status = 'open'
          `).run(effectiveRefundTotal, sale.shift_id, businessId);
        }

        const restockedCostMinor = restockItems
          ? refundEntries.reduce((sum, entry) => sum + entry.quantity * entry.saleItem.unit_cost_minor, 0)
          : 0;

        const alreadyRefundedTaxMinor =
          sale.total_minor > 0 && sale.tax_total_minor > 0
            ? Math.round((sale.tax_total_minor * sale.refunded_total_minor) / sale.total_minor)
            : 0;
        const cumulativeRefundedTaxAfter =
          sale.total_minor > 0 && sale.tax_total_minor > 0
            ? Math.round((sale.tax_total_minor * newRefundedTotal) / sale.total_minor)
            : 0;
        const refundTaxMinor = Math.max(0, cumulativeRefundedTaxAfter - alreadyRefundedTaxMinor);

        postRefundJournal(db, {
          businessId,
          branchId: sale.branch_id,
          saleId,
          refundNumber,
          refundAmountMinor: effectiveRefundTotal,
          refundTaxMinor,
          paymentMethod,
          restockedCostMinor,
          actorUserId: req.authUser!.id,
          actorName: req.authUser!.fullName,
        });

        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      recordAuditLog(db, {
        businessId,
        actorUserId: req.authUser!.id,
        action: refundType === 'exchange' ? 'pos.sale_exchanged' : 'pos.sale_refunded',
        entityType: 'sale',
        entityId: saleId,
        metadata: {
          refundNumber,
          refundAmountMinor: effectiveRefundTotal,
          restockItems,
          reason,
        },
      });

      const updatedRow = db
        .prepare(`
          SELECT s.*, b.branch_name
          FROM sales s
          JOIN branches b ON b.id = s.branch_id
          WHERE s.id = ?
        `)
        .get(saleId) as unknown as HydratedSaleRow;

      const [hydrated] = hydrateSales(db, businessId, [updatedRow], req.businessContext!.roleSlug === 'cashier');
      res.status(201).json({ sale: hydrated, refundNumber });
    }
  );

  router.post(
    '/:businessId/pos/sales/:saleId/void',
    requireBusinessPermission('view_records'),
    (req, res) => {
      const { businessId, saleId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const adminOverrideToken =
        typeof body?.adminOverrideToken === 'string' ? body.adminOverrideToken : '';
      const canApproveVoid = req.businessContext!.permissions.includes('approve_transactions');
      const requiresVoidOverride = !canApproveVoid;
      if (
        requiresVoidOverride &&
        !isOverrideTokenValid(
          db,
          businessId,
          req.authUser!.id,
          adminOverrideToken,
          'void',
          saleId
        )
      ) {
        res.status(403).json({ error: 'ADMIN_PIN_REQUIRED:void' });
        return;
      }
      const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';

      if (reason.length < 3) {
        res.status(400).json({ error: 'A cancellation reason (min 3 characters) is required.' });
        return;
      }

      const sale = db
        .prepare('SELECT * FROM sales WHERE id = ? AND business_id = ?')
        .get(saleId, businessId) as
        | {
            id: string;
            branch_id: string;
            shift_id: string | null;
            customer_id: string | null;
            receipt_number: string;
            total_minor: number;
            tax_total_minor: number;
            cost_total_minor: number;
            credit_due_minor: number;
            refunded_total_minor: number;
            change_minor: number;
            status: string;
          }
        | undefined;

      if (!sale) {
        res.status(404).json({ error: 'Sale receipt not found.' });
        return;
      }
      if (req.businessContext!.branchId && sale.branch_id !== req.businessContext!.branchId) {
        res.status(403).json({ error: 'Access denied for this branch.' });
        return;
      }
      if (sale.status === 'voided') {
        res.status(409).json({ error: 'Sale is already voided.' });
        return;
      }
      if (sale.refunded_total_minor > 0) {
        res.status(409).json({ error: 'Sales with partial refunds cannot be voided; process remaining refund instead.' });
        return;
      }

      const items = db
        .prepare('SELECT * FROM sale_items WHERE sale_id = ? AND business_id = ?')
        .all(saleId, businessId) as Array<{
        product_id: string;
        variant_id: string | null;
        quantity: number;
        unit_cost_minor: number;
      }>;

      const paymentBreakdown = db
        .prepare(`
          SELECT
            COALESCE(SUM(CASE WHEN method = 'cash' THEN base_equivalent_minor ELSE 0 END), 0) AS cash_total,
            COALESCE(SUM(CASE WHEN method = 'customer_credit' THEN base_equivalent_minor ELSE 0 END), 0) AS credit_total,
            COALESCE(SUM(CASE WHEN method NOT IN ('cash', 'customer_credit') THEN base_equivalent_minor ELSE 0 END), 0) AS non_cash_total
          FROM sale_payments
          WHERE sale_id = ? AND business_id = ?
        `)
        .get(saleId, businessId) as {
        cash_total: number;
        credit_total: number;
        non_cash_total: number;
      };

      const now = new Date().toISOString();

      db.exec('BEGIN IMMEDIATE;');
      try {
        if (
          requiresVoidOverride &&
          !consumeOverrideToken(
            db,
            businessId,
            req.authUser!.id,
            adminOverrideToken,
            'void',
            saleId
          )
        ) {
          db.exec('ROLLBACK;');
          res.status(403).json({ error: 'Admin PIN authorization expired or was already used.' });
          return;
        }
        for (const item of items) {
          const variantKey = item.variant_id ?? '';
          const existingInv = db
            .prepare(`
              SELECT id, quantity FROM branch_inventory
              WHERE business_id = ? AND branch_id = ? AND product_id = ? AND variant_key = ?
            `)
            .get(businessId, sale.branch_id, item.product_id, variantKey) as
            | { id: string; quantity: number }
            | undefined;

          const newBalance = (existingInv?.quantity ?? 0) + item.quantity;
          if (existingInv) {
            db.prepare('UPDATE branch_inventory SET quantity = ?, updated_at = ? WHERE id = ?').run(
              newBalance,
              now,
              existingInv.id
            );
          } else {
            db.prepare(`
              INSERT INTO branch_inventory (id, business_id, branch_id, product_id, variant_id, variant_key, quantity, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
              newId('binv'),
              businessId,
              sale.branch_id,
              item.product_id,
              item.variant_id,
              variantKey,
              newBalance,
              now
            );
          }

          db.prepare(`
            INSERT INTO stock_movements (
              id, business_id, branch_id, product_id, variant_id, batch_id,
              movement_type, quantity_delta, balance_after, unit_cost_minor,
              reference_code, reason, actor_user_id, created_at
            )
            VALUES (?, ?, ?, ?, ?, NULL, 'return_restock', ?, ?, ?, ?, ?, ?, ?)
          `).run(
            newId('mov'),
            businessId,
            sale.branch_id,
            item.product_id,
            item.variant_id,
            item.quantity,
            newBalance,
            item.unit_cost_minor,
            sale.receipt_number,
            `Sale Voided: ${reason}`,
            req.authUser!.id,
            now
          );
        }

        db.prepare(`
          UPDATE sales
          SET status = 'voided', void_reason = ?, voided_by = ?, voided_at = ?
          WHERE id = ? AND business_id = ?
        `).run(reason, req.authUser!.id, now, saleId, businessId);

        const netCashTaken = Math.max(0, (paymentBreakdown.cash_total ?? 0) - sale.change_minor);
        if (sale.shift_id && netCashTaken > 0) {
          db.prepare(`
            UPDATE pos_shifts
            SET expected_cash_minor = MAX(0, expected_cash_minor - ?)
            WHERE id = ? AND business_id = ? AND status = 'open'
          `).run(netCashTaken, sale.shift_id, businessId);
        }

        if (sale.customer_id && sale.credit_due_minor > 0) {
          const customer = db
            .prepare('SELECT outstanding_balance_minor FROM customers WHERE id = ? AND business_id = ?')
            .get(sale.customer_id, businessId) as { outstanding_balance_minor: number } | undefined;
          if (customer) {
            const nextBalance = Math.max(0, customer.outstanding_balance_minor - sale.credit_due_minor);
            db.prepare(`
              UPDATE customers
              SET outstanding_balance_minor = ?, updated_at = ?
              WHERE id = ? AND business_id = ?
            `).run(nextBalance, now, sale.customer_id, businessId);

            db.prepare(`
              INSERT INTO customer_credit_transactions (
                id, business_id, customer_id, sale_id, tx_type, amount_minor, balance_after_minor,
                payment_method, reference_code, due_date, notes, actor_user_id, created_at
              )
              VALUES (?, ?, ?, ?, 'adjustment', ?, ?, 'customer_credit', ?, NULL, ?, ?, ?)
            `).run(
              newId('ctx'),
              businessId,
              sale.customer_id,
              saleId,
              -sale.credit_due_minor,
              nextBalance,
              sale.receipt_number,
              `Sale Voided (${sale.receipt_number}): ${reason}`,
              req.authUser!.id,
              now
            );
          }
        }

        postVoidJournal(db, {
          businessId,
          branchId: sale.branch_id,
          saleId,
          receiptNumber: sale.receipt_number,
          cashReversedMinor: netCashTaken,
          nonCashReversedMinor: paymentBreakdown.non_cash_total ?? 0,
          creditReversedMinor: paymentBreakdown.credit_total ?? 0,
          totalMinor: sale.total_minor,
          taxTotalMinor: sale.tax_total_minor,
          costTotalMinor: sale.cost_total_minor,
          actorUserId: req.authUser!.id,
          actorName: req.authUser!.fullName,
        });

        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      recordAuditLog(db, {
        businessId,
        actorUserId: req.authUser!.id,
        action: 'pos.sale_voided',
        entityType: 'sale',
        entityId: saleId,
        metadata: { receiptNumber: sale.receipt_number, reason },
      });

      const updatedRow = db
        .prepare(`
          SELECT s.*, b.branch_name
          FROM sales s
          JOIN branches b ON b.id = s.branch_id
          WHERE s.id = ?
        `)
        .get(saleId) as unknown as HydratedSaleRow;

      const [hydrated] = hydrateSales(db, businessId, [updatedRow], req.businessContext!.roleSlug === 'cashier');
      res.json({ sale: hydrated });
    }
  );

  return router;
}
