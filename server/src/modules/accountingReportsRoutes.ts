import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { createAuthMiddleware } from '../middleware/authMiddleware.ts';
import {
  ensureBusinessSubscription,
  ensureChartOfAccounts,
  postBalancedJournalEntry,
  postExpenseJournal,
  postSaleJournal,
  type AccountType,
} from '../services/accountingService.ts';
import { recordAuditLog } from '../services/auditService.ts';
import { newId } from '../services/security.ts';
import {
  calculateCartTotals,
  reconcileSplitPayments,
  type PosPaymentMethod,
  type PosPricingTier,
  type SplitPaymentInput,
} from '../../../src/utils/posCheckout.ts';

function csvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

function isIsoDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

const BACKUP_ARRAY_KEYS = [
  'branches',
  'productCategories',
  'suppliers',
  'products',
  'productVariants',
  'productBarcodes',
  'branchInventory',
  'inventoryBatches',
  'stockMovements',
  'customers',
  'customerCreditTransactions',
  'posShifts',
  'posHeldCarts',
  'sales',
  'saleItems',
  'salePayments',
  'saleRefunds',
  'saleRefundItems',
  'employeeAttendance',
  'cashRegisters',
  'warehouses',
  'expenseCategories',
  'expenses',
  'accountingAccounts',
  'journalEntries',
  'journalLines',
  'hardwareSettings',
  'restaurantTables',
  'restaurantReservations',
  'kitchenOrders',
  'hotelRooms',
  'hotelReservations',
  'hotelFolioCharges',
  'pharmacyMedicines',
  'pharmacyPrescriptions',
] as const;

export function createAccountingReportsRouter(db: DatabaseSync): Router {
  const router = Router();
  const { requireAuth, requireBusinessPermission } = createAuthMiddleware(db);
  router.use(requireAuth);

  router.get(
    '/:businessId/accounting/overview',
    requireBusinessPermission('access_financials'),
    (req, res) => {
      const { businessId } = req.params;
      ensureChartOfAccounts(db, businessId);

      const accounts = db
        .prepare(`
          SELECT
            aa.id,
            aa.account_code,
            aa.account_name,
            aa.account_type,
            aa.normal_balance,
            aa.is_system,
            aa.is_active,
            COALESCE(SUM(CASE WHEN je.status = 'posted' THEN jl.debit_minor ELSE 0 END), 0) AS total_debits_minor,
            COALESCE(SUM(CASE WHEN je.status = 'posted' THEN jl.credit_minor ELSE 0 END), 0) AS total_credits_minor
          FROM accounting_accounts aa
          LEFT JOIN journal_lines jl ON jl.account_id = aa.id AND jl.business_id = aa.business_id
          LEFT JOIN journal_entries je ON je.id = jl.journal_entry_id
          WHERE aa.business_id = ?
          GROUP BY aa.id
          ORDER BY aa.account_code ASC
        `)
        .all(businessId) as Array<{
        id: string;
        account_code: string;
        account_name: string;
        account_type: AccountType;
        normal_balance: 'debit' | 'credit';
        is_system: number;
        is_active: number;
        total_debits_minor: number;
        total_credits_minor: number;
      }>;

      const entries = db
        .prepare(`
          SELECT je.*, b.branch_name
          FROM journal_entries je
          LEFT JOIN branches b ON b.id = je.branch_id
          WHERE je.business_id = ?
          ORDER BY je.entry_date DESC, je.created_at DESC
          LIMIT 60
        `)
        .all(businessId) as Array<{
        id: string;
        branch_id: string | null;
        branch_name: string | null;
        entry_number: string;
        entry_date: string;
        source_type: string;
        source_id: string | null;
        description: string;
        reference_code: string;
        status: string;
        created_by_name: string;
        created_at: string;
      }>;

      const entryIds = entries.map((e) => e.id);
      const linesByEntry = new Map<
        string,
        Array<{
          id: string;
          accountId: string;
          accountCode: string;
          accountName: string;
          debitMinor: number;
          creditMinor: number;
          memo: string;
        }>
      >();

      if (entryIds.length > 0) {
        const placeholders = entryIds.map(() => '?').join(',');
        const lineRows = db
          .prepare(`
            SELECT jl.id, jl.journal_entry_id, jl.account_id, jl.debit_minor, jl.credit_minor, jl.memo,
                   aa.account_code, aa.account_name
            FROM journal_lines jl
            JOIN accounting_accounts aa ON aa.id = jl.account_id
            WHERE jl.business_id = ? AND jl.journal_entry_id IN (${placeholders})
            ORDER BY jl.debit_minor DESC, aa.account_code ASC
          `)
          .all(businessId, ...entryIds) as Array<{
          id: string;
          journal_entry_id: string;
          account_id: string;
          debit_minor: number;
          credit_minor: number;
          memo: string;
          account_code: string;
          account_name: string;
        }>;

        for (const l of lineRows) {
          const arr = linesByEntry.get(l.journal_entry_id) ?? [];
          arr.push({
            id: l.id,
            accountId: l.account_id,
            accountCode: l.account_code,
            accountName: l.account_name,
            debitMinor: l.debit_minor,
            creditMinor: l.credit_minor,
            memo: l.memo,
          });
          linesByEntry.set(l.journal_entry_id, arr);
        }
      }

      let trialDebitsMinor = 0;
      let trialCreditsMinor = 0;
      let totalAssetsMinor = 0;
      let totalLiabilitiesMinor = 0;
      let totalEquityMinor = 0;
      let totalRevenueMinor = 0;
      let totalExpensesMinor = 0;

      const mappedAccounts = accounts.map((a) => {
        trialDebitsMinor += a.total_debits_minor;
        trialCreditsMinor += a.total_credits_minor;
        const netMinor =
          a.normal_balance === 'debit'
            ? a.total_debits_minor - a.total_credits_minor
            : a.total_credits_minor - a.total_debits_minor;

        if (a.account_type === 'asset') totalAssetsMinor += netMinor;
        else if (a.account_type === 'liability') totalLiabilitiesMinor += netMinor;
        else if (a.account_type === 'equity') totalEquityMinor += netMinor;
        else if (a.account_type === 'revenue') {
          totalRevenueMinor += a.total_credits_minor - a.total_debits_minor;
        } else if (a.account_type === 'expense') {
          totalExpensesMinor += a.total_debits_minor - a.total_credits_minor;
        }

        return {
          id: a.id,
          accountCode: a.account_code,
          accountName: a.account_name,
          accountType: a.account_type,
          normalBalance: a.normal_balance,
          isSystem: a.is_system === 1,
          isActive: a.is_active === 1,
          totalDebitsMinor: a.total_debits_minor,
          totalCreditsMinor: a.total_credits_minor,
          balanceMinor: netMinor,
        };
      });

      const netIncomeMinor = totalRevenueMinor - totalExpensesMinor;

      res.json({
        accounts: mappedAccounts,
        entries: entries.map((e) => ({
          id: e.id,
          branchId: e.branch_id,
          branchName: e.branch_name,
          entryNumber: e.entry_number,
          entryDate: e.entry_date,
          sourceType: e.source_type,
          sourceId: e.source_id,
          description: e.description,
          referenceCode: e.reference_code,
          status: e.status,
          createdByName: e.created_by_name,
          createdAt: e.created_at,
          lines: linesByEntry.get(e.id) ?? [],
        })),
        trialBalance: {
          totalDebitsMinor: trialDebitsMinor,
          totalCreditsMinor: trialCreditsMinor,
          isBalanced: trialDebitsMinor === trialCreditsMinor,
        },
        statements: {
          totalAssetsMinor,
          totalLiabilitiesMinor,
          totalEquityMinor,
          retainedNetIncomeMinor: netIncomeMinor,
          totalRevenueMinor,
          totalExpensesMinor,
          netIncomeMinor,
        },
      });
    }
  );

  router.post(
    '/:businessId/accounting/accounts',
    requireBusinessPermission('access_financials'),
    (req, res) => {
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const accountCode = typeof body?.accountCode === 'string' ? body.accountCode.trim() : '';
      const accountName = typeof body?.accountName === 'string' ? body.accountName.trim() : '';
      const accountType = typeof body?.accountType === 'string' ? body.accountType : '';

      if (
        !/^[0-9A-Za-z-]{3,16}$/.test(accountCode) ||
        accountName.length < 2 ||
        !['asset', 'liability', 'equity', 'revenue', 'expense'].includes(accountType)
      ) {
        res.status(400).json({ error: 'Valid account code, name, and type are required.' });
        return;
      }

      const dup = db
        .prepare('SELECT id FROM accounting_accounts WHERE business_id = ? AND account_code = ?')
        .get(businessId, accountCode);
      if (dup) {
        res.status(409).json({ error: `Account code ${accountCode} already exists.` });
        return;
      }

      const normalBalance =
        accountType === 'asset' || accountType === 'expense' ? 'debit' : 'credit';
      const id = newId('acc');
      const now = new Date().toISOString();

      db.prepare(`
        INSERT INTO accounting_accounts (
          id, business_id, account_code, account_name, account_type, normal_balance,
          is_system, is_active, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, 0, 1, ?)
      `).run(id, businessId, accountCode, accountName, accountType, normalBalance, now);

      recordAuditLog(db, {
        businessId,
        actorUserId: req.authUser!.id,
        action: 'accounting.account_created',
        entityType: 'accounting_account',
        entityId: id,
        metadata: { accountCode, accountName, accountType },
      });

      res.status(201).json({
        account: {
          id,
          accountCode,
          accountName,
          accountType,
          normalBalance,
          isSystem: false,
          isActive: true,
          totalDebitsMinor: 0,
          totalCreditsMinor: 0,
          balanceMinor: 0,
        },
      });
    }
  );

  router.post(
    '/:businessId/accounting/journals',
    requireBusinessPermission('access_financials'),
    (req, res) => {
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const description = typeof body?.description === 'string' ? body.description.trim() : '';
      const referenceCode = typeof body?.referenceCode === 'string' ? body.referenceCode.trim() : '';
      const entryDate = isIsoDate(body?.entryDate)
        ? body.entryDate
        : new Date().toISOString().slice(0, 10);
      const branchId =
        typeof body?.branchId === 'string' && body.branchId.trim() ? body.branchId.trim() : null;
      const rawLines = Array.isArray(body?.lines) ? body.lines : [];

      if (description.length < 3 || rawLines.length < 2) {
        res
          .status(400)
          .json({ error: 'Journal description and at least two lines are required.' });
        return;
      }

      ensureChartOfAccounts(db, businessId);

      const parsedLines: Array<{
        accountId: string;
        debitMinor: number;
        creditMinor: number;
        memo: string;
      }> = [];

      for (const item of rawLines) {
        const rec = item as Record<string, unknown>;
        const accountId = typeof rec.accountId === 'string' ? rec.accountId.trim() : '';
        const debitMinor = Number(rec.debitMinor ?? 0);
        const creditMinor = Number(rec.creditMinor ?? 0);
        const memo = typeof rec.memo === 'string' ? rec.memo.trim() : '';

        if (!accountId) {
          res.status(400).json({ error: 'Each line must select a valid account.' });
          return;
        }
        const acct = db
          .prepare('SELECT id FROM accounting_accounts WHERE id = ? AND business_id = ?')
          .get(accountId, businessId);
        if (!acct) {
          res.status(404).json({ error: 'Selected account does not belong to this business.' });
          return;
        }

        parsedLines.push({ accountId, debitMinor, creditMinor, memo });
      }

      db.exec('BEGIN IMMEDIATE;');
      try {
        const result = postBalancedJournalEntry(db, {
          businessId,
          branchId,
          entryDate,
          sourceType: 'manual',
          description,
          referenceCode,
          createdByUserId: req.authUser!.id,
          createdByName: req.authUser!.fullName,
          lines: parsedLines,
        });

        recordAuditLog(db, {
          businessId,
          actorUserId: req.authUser!.id,
          action: 'accounting.journal_posted',
          entityType: 'journal_entry',
          entityId: result.journalEntryId,
          metadata: { entryNumber: result.entryNumber, description },
        });

        db.exec('COMMIT;');
        res.status(201).json(result);
      } catch (err) {
        db.exec('ROLLBACK;');
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unable to post balanced journal entry.',
        });
      }
    }
  );

  router.get(
    '/:businessId/reports/overview',
    requireBusinessPermission('view_reports'),
    (req, res) => {
      const { businessId } = req.params;
      const todayIso = new Date().toISOString().slice(0, 10);
      const defaultFrom = new Date(Date.now() - 29 * 86_400_000).toISOString().slice(0, 10);
      const fromDate = isIsoDate(req.query.from) ? req.query.from : defaultFrom;
      const toDate = isIsoDate(req.query.to) ? req.query.to : todayIso;
      const branchId = typeof req.query.branchId === 'string' ? req.query.branchId.trim() : '';

      if (branchId) {
        const branchExists = db
          .prepare('SELECT id FROM branches WHERE id = ? AND business_id = ?')
          .get(branchId, businessId);
        if (!branchExists) {
          res.status(404).json({ error: 'Selected branch not found in this business.' });
          return;
        }
      }

      const saleClauses = [
        's.business_id = ?',
        "s.status != 'voided'",
        'substr(s.created_at, 1, 10) >= ?',
        'substr(s.created_at, 1, 10) <= ?',
      ];
      const saleParams: string[] = [businessId, fromDate, toDate];
      if (branchId) {
        saleClauses.push('s.branch_id = ?');
        saleParams.push(branchId);
      }

      const summaryRow = db
        .prepare(`
          SELECT
            COUNT(*) AS transaction_count,
            COALESCE(SUM(s.total_minor), 0) AS gross_sales_minor,
            COALESCE(SUM(s.refunded_total_minor), 0) AS refunds_minor,
            COALESCE(SUM(MAX(0, s.total_minor - s.refunded_total_minor)), 0) AS net_sales_minor,
            COALESCE(SUM(
              CASE
                WHEN s.total_minor <= 0 THEN 0
                WHEN s.refunded_total_minor >= s.total_minor THEN 0
                ELSE ROUND(s.tax_total_minor * (MAX(0, s.total_minor - s.refunded_total_minor) * 1.0 / s.total_minor))
              END
            ), 0) AS tax_collected_minor,
            COALESCE(SUM(MIN(s.credit_due_minor, MAX(0, s.total_minor - s.refunded_total_minor))), 0) AS credit_sales_minor
          FROM sales s
          WHERE ${saleClauses.join(' AND ')}
        `)
        .get(...saleParams) as {
        transaction_count: number;
        gross_sales_minor: number;
        refunds_minor: number;
        net_sales_minor: number;
        tax_collected_minor: number;
        credit_sales_minor: number;
      };

      const netCogsRow = db
        .prepare(`
          SELECT
            COALESCE(SUM(MAX(0, si.quantity - si.refunded_quantity) * si.unit_cost_minor), 0) AS cogs_minor
          FROM sale_items si
          JOIN sales s ON s.id = si.sale_id
          WHERE ${saleClauses.join(' AND ')}
        `)
        .get(...saleParams) as { cogs_minor: number };

      const expClauses = [
        'e.business_id = ?',
        "e.status = 'approved'",
        'e.expense_date >= ?',
        'e.expense_date <= ?',
      ];
      const expParams: string[] = [businessId, fromDate, toDate];
      if (branchId) {
        expClauses.push('e.branch_id = ?');
        expParams.push(branchId);
      }

      const expRow = db
        .prepare(`
          SELECT
            COUNT(*) AS expense_count,
            COALESCE(SUM(e.amount_minor), 0) AS total_expenses_minor
          FROM expenses e
          WHERE ${expClauses.join(' AND ')}
        `)
        .get(...expParams) as { expense_count: number; total_expenses_minor: number };

      const paymentRows = db
        .prepare(`
          SELECT sp.method, COUNT(*) AS payment_count, COALESCE(SUM(sp.base_equivalent_minor), 0) AS total_minor
          FROM sale_payments sp
          JOIN sales s ON s.id = sp.sale_id
          WHERE ${saleClauses.join(' AND ')}
          GROUP BY sp.method
          ORDER BY total_minor DESC
        `)
        .all(...saleParams) as Array<{
        method: string;
        payment_count: number;
        total_minor: number;
      }>;

      const cashierRows = db
        .prepare(`
          SELECT s.cashier_name, COUNT(*) AS sales_count,
                 COALESCE(SUM(MAX(0, s.total_minor - s.refunded_total_minor)), 0) AS net_revenue_minor
          FROM sales s
          WHERE ${saleClauses.join(' AND ')}
          GROUP BY s.cashier_name
          ORDER BY net_revenue_minor DESC
        `)
        .all(...saleParams) as Array<{
        cashier_name: string;
        sales_count: number;
        net_revenue_minor: number;
      }>;

      const branchRows = db
        .prepare(`
          SELECT
            b.id AS branch_id,
            b.branch_name,
            COALESCE((
              SELECT COUNT(*) FROM sales s
              WHERE s.business_id = b.business_id AND s.branch_id = b.id AND s.status != 'voided'
                AND substr(s.created_at, 1, 10) >= ? AND substr(s.created_at, 1, 10) <= ?
            ), 0) AS sales_count,
            COALESCE((
              SELECT SUM(MAX(0, s.total_minor - s.refunded_total_minor)) FROM sales s
              WHERE s.business_id = b.business_id AND s.branch_id = b.id AND s.status != 'voided'
                AND substr(s.created_at, 1, 10) >= ? AND substr(s.created_at, 1, 10) <= ?
            ), 0) AS net_revenue_minor,
            COALESCE((
              SELECT SUM(e.amount_minor) FROM expenses e
              WHERE e.business_id = b.business_id AND e.branch_id = b.id AND e.status = 'approved'
                AND e.expense_date >= ? AND e.expense_date <= ?
            ), 0) AS approved_expenses_minor
          FROM branches b
          WHERE b.business_id = ?
          ORDER BY net_revenue_minor DESC
        `)
        .all(fromDate, toDate, fromDate, toDate, fromDate, toDate, businessId) as Array<{
        branch_id: string;
        branch_name: string;
        sales_count: number;
        net_revenue_minor: number;
        approved_expenses_minor: number;
      }>;

      const topProducts = db
        .prepare(`
          SELECT
            si.product_id,
            si.product_name,
            si.sku,
            COALESCE(SUM(MAX(0, si.quantity - si.refunded_quantity)), 0) AS net_units,
            COALESCE(SUM(
              CASE
                WHEN si.quantity > 0 THEN ROUND(si.line_total_minor * (MAX(0, si.quantity - si.refunded_quantity) * 1.0 / si.quantity))
                ELSE 0
              END
            ), 0) AS revenue_minor,
            COALESCE(SUM(MAX(0, si.quantity - si.refunded_quantity) * si.unit_cost_minor), 0) AS cost_minor
          FROM sale_items si
          JOIN sales s ON s.id = si.sale_id
          WHERE ${saleClauses.join(' AND ')}
          GROUP BY si.product_id, si.product_name, si.sku
          HAVING net_units > 0
          ORDER BY revenue_minor DESC
          LIMIT 15
        `)
        .all(...saleParams) as Array<{
        product_id: string;
        product_name: string;
        sku: string;
        net_units: number;
        revenue_minor: number;
        cost_minor: number;
      }>;

      const inventoryValuation = db
        .prepare(`
          SELECT
            COUNT(DISTINCT p.id) AS total_skus,
            COALESCE(SUM(bi.quantity), 0) AS total_units,
            COALESCE(SUM(bi.quantity * COALESCE(pv.cost_minor, p.cost_minor)), 0) AS cost_valuation_minor,
            COALESCE(SUM(bi.quantity * COALESCE(pv.selling_price_minor, p.selling_price_minor)), 0) AS retail_valuation_minor
          FROM products p
          LEFT JOIN branch_inventory bi ON bi.product_id = p.id AND bi.business_id = p.business_id
            ${branchId ? 'AND bi.branch_id = ?' : ''}
          LEFT JOIN product_variants pv ON pv.id = bi.variant_id AND pv.business_id = p.business_id
          WHERE p.business_id = ? AND p.is_active = 1
        `)
        .get(...(branchId ? [branchId, businessId] : [businessId])) as {
        total_skus: number;
        total_units: number;
        cost_valuation_minor: number;
        retail_valuation_minor: number;
      };

      const lowStockRows = db
        .prepare(`
          SELECT
            p.id,
            p.name,
            p.sku,
            p.reorder_level,
            COALESCE(SUM(bi.quantity), 0) AS on_hand
          FROM products p
          LEFT JOIN branch_inventory bi ON bi.product_id = p.id AND bi.business_id = p.business_id
            ${branchId ? 'AND bi.branch_id = ?' : ''}
          WHERE p.business_id = ? AND p.is_active = 1
          GROUP BY p.id
          HAVING on_hand <= p.reorder_level
          ORDER BY on_hand ASC, p.name ASC
          LIMIT 15
        `)
        .all(...(branchId ? [branchId, businessId] : [businessId])) as Array<{
        id: string;
        name: string;
        sku: string;
        reorder_level: number;
        on_hand: number;
      }>;

      const cogsMinor = netCogsRow.cogs_minor ?? 0;
      const taxCollectedMinor = Math.round(summaryRow.tax_collected_minor ?? 0);
      const grossProfitMinor = summaryRow.net_sales_minor - taxCollectedMinor - cogsMinor;
      const netProfitMinor = grossProfitMinor - expRow.total_expenses_minor;
      const averageTicketMinor =
        summaryRow.transaction_count > 0
          ? Math.round(summaryRow.net_sales_minor / summaryRow.transaction_count)
          : 0;

      res.json({
        filters: { fromDate, toDate, branchId: branchId || null },
        summary: {
          transactionCount: summaryRow.transaction_count,
          grossSalesMinor: summaryRow.gross_sales_minor,
          refundsMinor: summaryRow.refunds_minor,
          netSalesMinor: summaryRow.net_sales_minor,
          taxCollectedMinor,
          cogsMinor,
          grossProfitMinor,
          approvedExpensesMinor: expRow.total_expenses_minor,
          expenseCount: expRow.expense_count,
          netProfitMinor,
          averageTicketMinor,
          creditSalesMinor: summaryRow.credit_sales_minor,
        },
        paymentBreakdown: paymentRows.map((p) => ({
          method: p.method,
          paymentCount: p.payment_count,
          totalMinor: p.total_minor,
        })),
        cashierPerformance: cashierRows.map((c) => ({
          cashierName: c.cashier_name,
          salesCount: c.sales_count,
          netRevenueMinor: c.net_revenue_minor,
          averageTicketMinor:
            c.sales_count > 0 ? Math.round(c.net_revenue_minor / c.sales_count) : 0,
        })),
        branchComparison: branchRows.map((b) => ({
          branchId: b.branch_id,
          branchName: b.branch_name,
          salesCount: b.sales_count,
          netRevenueMinor: b.net_revenue_minor,
          approvedExpensesMinor: b.approved_expenses_minor,
          netContributionMinor: b.net_revenue_minor - b.approved_expenses_minor,
        })),
        topProducts: topProducts.map((p) => ({
          productId: p.product_id,
          productName: p.product_name,
          sku: p.sku,
          netUnits: p.net_units,
          revenueMinor: p.revenue_minor,
          costMinor: p.cost_minor,
          profitMinor: p.revenue_minor - p.cost_minor,
        })),
        inventoryValuation: {
          totalSkus: inventoryValuation.total_skus,
          totalUnits: inventoryValuation.total_units,
          costValuationMinor: inventoryValuation.cost_valuation_minor,
          retailValuationMinor: inventoryValuation.retail_valuation_minor,
          potentialMarginMinor:
            inventoryValuation.retail_valuation_minor - inventoryValuation.cost_valuation_minor,
          lowStockItems: lowStockRows.map((r) => ({
            productId: r.id,
            name: r.name,
            sku: r.sku,
            reorderLevel: r.reorder_level,
            onHand: r.on_hand,
          })),
        },
      });
    }
  );

  router.get(
    '/:businessId/reports/export.csv',
    requireBusinessPermission('view_reports'),
    (req, res) => {
      const { businessId } = req.params;
      const reportType = typeof req.query.type === 'string' ? req.query.type : 'sales';
      const todayIso = new Date().toISOString().slice(0, 10);
      const defaultFrom = new Date(Date.now() - 29 * 86_400_000).toISOString().slice(0, 10);
      const fromDate = isIsoDate(req.query.from) ? req.query.from : defaultFrom;
      const toDate = isIsoDate(req.query.to) ? req.query.to : todayIso;
      const branchId = typeof req.query.branchId === 'string' ? req.query.branchId.trim() : '';

      if (branchId) {
        const branchExists = db
          .prepare('SELECT id FROM branches WHERE id = ? AND business_id = ?')
          .get(branchId, businessId);
        if (!branchExists) {
          res.status(404).json({ error: 'Selected branch not found in this business.' });
          return;
        }
      }

      if (
        reportType === 'trial_balance' &&
        !req.businessContext!.permissions.includes('access_financials')
      ) {
        res.status(403).json({ error: 'Trial balance export requires Access Financials permission.' });
        return;
      }

      const lines: string[] = [];

      if (reportType === 'expenses') {
        lines.push('Date,Branch,Category,Title,Method,Status,AmountMinor,Currency,RecordedBy');
        const params: string[] = [businessId, fromDate, toDate];
        if (branchId) params.push(branchId);
        const rows = db
          .prepare(`
            SELECT e.expense_date, b.branch_name, COALESCE(ec.name, 'General') AS cat_name,
                   e.title, e.payment_method, e.status, e.amount_minor, e.currency_code, e.recorded_by_name
            FROM expenses e
            JOIN branches b ON b.id = e.branch_id
            LEFT JOIN expense_categories ec ON ec.id = e.category_id
            WHERE e.business_id = ? AND e.expense_date >= ? AND e.expense_date <= ?
              ${branchId ? 'AND e.branch_id = ?' : ''}
            ORDER BY e.expense_date DESC
          `)
          .all(...params) as Array<Record<string, unknown>>;

        for (const r of rows) {
          lines.push(
            [
              csvCell(r.expense_date),
              csvCell(r.branch_name),
              csvCell(r.cat_name),
              csvCell(r.title),
              csvCell(r.payment_method),
              csvCell(r.status),
              csvCell(r.amount_minor),
              csvCell(r.currency_code),
              csvCell(r.recorded_by_name),
            ].join(',')
          );
        }
      } else if (reportType === 'inventory') {
        lines.push('SKU,ProductName,OnHand,ReorderLevel,CostMinor,SellingPriceMinor,CostValuationMinor');
        const rows = db
          .prepare(`
            SELECT p.sku, p.name, COALESCE(SUM(bi.quantity), 0) AS on_hand,
                   p.reorder_level, p.cost_minor, p.selling_price_minor,
                   COALESCE(SUM(bi.quantity * COALESCE(pv.cost_minor, p.cost_minor)), 0) AS cost_valuation
            FROM products p
            LEFT JOIN branch_inventory bi ON bi.product_id = p.id AND bi.business_id = p.business_id
              ${branchId ? 'AND bi.branch_id = ?' : ''}
            LEFT JOIN product_variants pv ON pv.id = bi.variant_id AND pv.business_id = p.business_id
            WHERE p.business_id = ? AND p.is_active = 1
            GROUP BY p.id
            ORDER BY p.name ASC
          `)
          .all(...(branchId ? [branchId, businessId] : [businessId])) as Array<Record<string, unknown>>;

        for (const r of rows) {
          lines.push(
            [
              csvCell(r.sku),
              csvCell(r.name),
              csvCell(r.on_hand),
              csvCell(r.reorder_level),
              csvCell(r.cost_minor),
              csvCell(r.selling_price_minor),
              csvCell(r.cost_valuation),
            ].join(',')
          );
        }
      } else if (reportType === 'trial_balance') {
        ensureChartOfAccounts(db, businessId);
        lines.push('AccountCode,AccountName,Type,NormalBalance,TotalDebitsMinor,TotalCreditsMinor');
        const tbParams: string[] = branchId ? [branchId, branchId, businessId] : [businessId];
        const branchCond = branchId ? 'AND je.branch_id = ?' : '';
        const rows = db
          .prepare(`
            SELECT aa.account_code, aa.account_name, aa.account_type, aa.normal_balance,
                   COALESCE(SUM(CASE WHEN je.status = 'posted' ${branchCond} THEN jl.debit_minor ELSE 0 END), 0) AS debits,
                   COALESCE(SUM(CASE WHEN je.status = 'posted' ${branchCond} THEN jl.credit_minor ELSE 0 END), 0) AS credits
            FROM accounting_accounts aa
            LEFT JOIN journal_lines jl ON jl.account_id = aa.id AND jl.business_id = aa.business_id
            LEFT JOIN journal_entries je ON je.id = jl.journal_entry_id
            WHERE aa.business_id = ?
            GROUP BY aa.id
            ORDER BY aa.account_code ASC
          `)
          .all(...tbParams) as Array<Record<string, unknown>>;

        for (const r of rows) {
          lines.push(
            [
              csvCell(r.account_code),
              csvCell(r.account_name),
              csvCell(r.account_type),
              csvCell(r.normal_balance),
              csvCell(r.debits),
              csvCell(r.credits),
            ].join(',')
          );
        }
      } else {
        lines.push(
          'ReceiptNumber,Date,Branch,Cashier,Customer,Status,Currency,TotalMinor,RefundedMinor,NetMinor'
        );
        const params: string[] = [businessId, fromDate, toDate];
        if (branchId) params.push(branchId);
        const rows = db
          .prepare(`
            SELECT s.receipt_number, substr(s.created_at, 1, 10) AS sale_date, b.branch_name,
                   s.cashier_name, s.customer_name, s.status, s.currency_code,
                   s.total_minor, s.refunded_total_minor,
                   MAX(0, s.total_minor - s.refunded_total_minor) AS net_minor
            FROM sales s
            JOIN branches b ON b.id = s.branch_id
            WHERE s.business_id = ? AND substr(s.created_at, 1, 10) >= ? AND substr(s.created_at, 1, 10) <= ?
              ${branchId ? 'AND s.branch_id = ?' : ''}
            ORDER BY s.created_at DESC
          `)
          .all(...params) as Array<Record<string, unknown>>;

        for (const r of rows) {
          lines.push(
            [
              csvCell(r.receipt_number),
              csvCell(r.sale_date),
              csvCell(r.branch_name),
              csvCell(r.cashier_name),
              csvCell(r.customer_name),
              csvCell(r.status),
              csvCell(r.currency_code),
              csvCell(r.total_minor),
              csvCell(r.refunded_total_minor),
              csvCell(r.net_minor),
            ].join(',')
          );
        }
      }

      const safeFilename = `morbil-${reportType.replace(/[^a-z_]/g, '')}-${fromDate}.csv`;
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
      res.send(lines.join('\n'));
    }
  );

  router.get(
    '/:businessId/sync/status',
    requireBusinessPermission('view_records'),
    (req, res) => {
      const { businessId } = req.params;

      const summary = db
        .prepare(`
          SELECT
            COALESCE(SUM(CASE WHEN sync_status = 'pending' THEN 1 ELSE 0 END), 0) AS pending_count,
            COALESCE(SUM(CASE WHEN sync_status = 'synced' THEN 1 ELSE 0 END), 0) AS synced_count,
            COALESCE(SUM(CASE WHEN sync_status = 'conflict' THEN 1 ELSE 0 END), 0) AS conflict_count,
            COALESCE(SUM(CASE WHEN sync_status = 'failed' THEN 1 ELSE 0 END), 0) AS failed_count,
            MAX(synced_at) AS last_synced_at
          FROM sync_queue
          WHERE business_id = ?
        `)
        .get(businessId) as {
        pending_count: number;
        synced_count: number;
        conflict_count: number;
        failed_count: number;
        last_synced_at: string | null;
      };

      const items = db
        .prepare(`
          SELECT sq.*, b.branch_name
          FROM sync_queue sq
          LEFT JOIN branches b ON b.id = sq.branch_id
          WHERE sq.business_id = ?
          ORDER BY sq.created_at DESC
          LIMIT 50
        `)
        .all(businessId) as Array<{
        id: string;
        branch_id: string | null;
        branch_name: string | null;
        client_device_id: string;
        entity_type: string;
        idempotency_key: string;
        sync_status: 'pending' | 'synced' | 'conflict' | 'failed';
        server_entity_id: string | null;
        conflict_reason: string;
        attempts: number;
        created_at: string;
        synced_at: string | null;
      }>;

      res.json({
        summary: {
          pendingCount: summary.pending_count,
          syncedCount: summary.synced_count,
          conflictCount: summary.conflict_count,
          failedCount: summary.failed_count,
          lastSyncedAt: summary.last_synced_at,
        },
        items: items.map((i) => ({
          id: i.id,
          branchId: i.branch_id,
          branchName: i.branch_name,
          clientDeviceId: i.client_device_id,
          entityType: i.entity_type,
          idempotencyKey: i.idempotency_key,
          syncStatus: i.sync_status,
          serverEntityId: i.server_entity_id,
          conflictReason: i.conflict_reason,
          attempts: i.attempts,
          createdAt: i.created_at,
          syncedAt: i.synced_at,
        })),
      });
    }
  );

  router.post(
    '/:businessId/sync/queue',
    requireBusinessPermission('create_records'),
    (req, res) => {
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const branchId =
        typeof body?.branchId === 'string' && body.branchId.trim() ? body.branchId.trim() : null;
      const clientDeviceId =
        typeof body?.clientDeviceId === 'string' && body.clientDeviceId.trim()
          ? body.clientDeviceId.trim()
          : 'desktop-pos';
      const entityType =
        typeof body?.entityType === 'string' &&
        ['sale', 'expense', 'customer', 'attendance', 'stock_adjustment'].includes(body.entityType)
          ? body.entityType
          : '';
      const idempotencyKey =
        typeof body?.idempotencyKey === 'string' && body.idempotencyKey.trim().length >= 8
          ? body.idempotencyKey.trim()
          : '';
      const payload = body?.payload;

      if (!entityType || !idempotencyKey || !payload || typeof payload !== 'object') {
        res
          .status(400)
          .json({ error: 'Valid entityType, idempotencyKey (min 8 chars), and payload are required.' });
        return;
      }

      if (
        req.businessContext?.roleSlug === 'cashier' &&
        (entityType !== 'sale' || branchId !== req.businessContext.branchId)
      ) {
        res.status(403).json({ error: 'Cashiers can only sync sales for their assigned branch.' });
        return;
      }

      if (branchId) {
        const branchExists = db
          .prepare('SELECT id FROM branches WHERE id = ? AND business_id = ?')
          .get(branchId, businessId);
        if (!branchExists) {
          res.status(404).json({ error: 'Branch does not belong to this business.' });
          return;
        }
      }

      const existing = db
        .prepare('SELECT id, sync_status FROM sync_queue WHERE business_id = ? AND idempotency_key = ?')
        .get(businessId, idempotencyKey) as { id: string; sync_status: string } | undefined;

      if (existing) {
        res.status(200).json({ queueId: existing.id, syncStatus: existing.sync_status, duplicateSkipped: true });
        return;
      }

      const queueId = newId('syn');
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO sync_queue (
          id, business_id, branch_id, client_device_id, entity_type,
          idempotency_key, payload_json, sync_status, attempts, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?)
      `).run(
        queueId,
        businessId,
        branchId,
        clientDeviceId,
        entityType,
        idempotencyKey,
        JSON.stringify(payload),
        now
      );

      res.status(201).json({ queueId, syncStatus: 'pending', duplicateSkipped: false });
    }
  );

  router.post(
    '/:businessId/sync/push',
    requireBusinessPermission('create_records'),
    (req, res) => {
      const { businessId } = req.params;
      const isCashier = req.businessContext?.roleSlug === 'cashier';
      const pendingRows = db
        .prepare(`
          SELECT * FROM sync_queue
          WHERE business_id = ? AND sync_status IN ('pending', 'failed')
            ${isCashier ? "AND entity_type = 'sale' AND branch_id = ?" : ''}
          ORDER BY created_at ASC
          LIMIT 50
        `)
        .all(...(isCashier ? [businessId, req.businessContext?.branchId ?? ''] : [businessId])) as Array<{
        id: string;
        branch_id: string | null;
        entity_type: string;
        idempotency_key: string;
        payload_json: string;
        attempts: number;
      }>;

      const business = db
        .prepare('SELECT base_currency_code FROM businesses WHERE id = ?')
        .get(businessId) as { base_currency_code: string };

      const markConflict = (queueId: string, reason: string) => {
        db.prepare(`
          UPDATE sync_queue
          SET sync_status = 'conflict', conflict_reason = ?, attempts = attempts + 1
          WHERE id = ?
        `).run(reason, queueId);
        conflicts++;
      };

      const markSynced = (queueId: string, serverEntityId: string | null) => {
        db.prepare(`
          UPDATE sync_queue
          SET sync_status = 'synced', server_entity_id = ?, conflict_reason = '',
              attempts = attempts + 1, synced_at = ?
          WHERE id = ?
        `).run(serverEntityId, now, queueId);
      };

      let synced = 0;
      let conflicts = 0;
      const now = new Date().toISOString();

      for (const row of pendingRows) {
        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(row.payload_json) as Record<string, unknown>;
        } catch {
          markConflict(row.id, 'Corrupt payload JSON');
          continue;
        }

        if (row.entity_type === 'sale') {
          const existingSale = db
            .prepare('SELECT id FROM sales WHERE business_id = ? AND idempotency_key = ?')
            .get(businessId, row.idempotency_key) as { id: string } | undefined;

          if (existingSale) {
            markSynced(row.id, existingSale.id);
            synced++;
            continue;
          }

          const branchId =
            (typeof parsed.branchId === 'string' && parsed.branchId.trim()) || row.branch_id || '';
          const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
          const rawPayments = Array.isArray(parsed.payments) ? parsed.payments : [];
          const pricingTier: PosPricingTier =
            parsed.pricingTier === 'wholesale' ? 'wholesale' : 'retail';
          const cartDiscountMinor =
            Number.isInteger(Number(parsed.cartDiscountMinor ?? 0)) && Number(parsed.cartDiscountMinor ?? 0) >= 0
              ? Number(parsed.cartDiscountMinor ?? 0)
              : 0;
          const serviceChargeMinor =
            Number.isInteger(Number(parsed.serviceChargeMinor ?? 0)) && Number(parsed.serviceChargeMinor ?? 0) >= 0
              ? Number(parsed.serviceChargeMinor ?? 0)
              : 0;
          const requestedCustomerId =
            typeof parsed.customerId === 'string' && parsed.customerId.trim()
              ? parsed.customerId.trim()
              : null;
          const requestedShiftId =
            typeof parsed.shiftId === 'string' && parsed.shiftId.trim() ? parsed.shiftId.trim() : null;

          if (!branchId || rawItems.length === 0 || rawPayments.length === 0) {
            markConflict(row.id, 'Missing branch, items, or payment entries.');
            continue;
          }
          if (req.businessContext!.branchId && branchId !== req.businessContext!.branchId) {
            markConflict(row.id, 'The assigned user is not authorized for the target branch.');
            continue;
          }

          const branch = db
            .prepare('SELECT id FROM branches WHERE id = ? AND business_id = ? AND is_active = 1')
            .get(branchId, businessId) as { id: string } | undefined;
          if (!branch) {
            markConflict(row.id, 'Target branch not found or inactive in this business.');
            continue;
          }

          let customer:
            | {
                id: string;
                full_name: string;
                phone: string;
                credit_limit_minor: number;
                outstanding_balance_minor: number;
              }
            | undefined;
          if (requestedCustomerId) {
            customer = db
              .prepare(`
                SELECT id, full_name, phone, credit_limit_minor, outstanding_balance_minor
                FROM customers
                WHERE id = ? AND business_id = ? AND is_active = 1
              `)
              .get(requestedCustomerId, businessId) as typeof customer;
            if (!customer) {
              markConflict(row.id, 'Selected offline customer does not exist or is inactive.');
              continue;
            }
          }

          if (!requestedShiftId) {
            markConflict(row.id, 'Offline sale is missing the cashier shift reference.');
            continue;
          }
          const shift = db
            .prepare(`
              SELECT id FROM pos_shifts
              WHERE id = ? AND business_id = ? AND branch_id = ?
                AND cashier_user_id = ? AND status = 'open'
            `)
            .get(requestedShiftId, businessId, branchId, req.authUser!.id) as { id: string } | undefined;
          if (!shift) {
            markConflict(row.id, 'Offline sale requires the cashier’s own open shift; it may need supervisor reconciliation.');
            continue;
          }
          const shiftId: string = shift.id;

          const resolvedLines: Array<{
            productId: string;
            variantId: string | null;
            variantKey: string;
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
          let conflictMsg = '';

          for (const item of rawItems) {
            const rec = item as Record<string, unknown>;
            const productId = typeof rec.productId === 'string' ? rec.productId.trim() : '';
            const variantId =
              typeof rec.variantId === 'string' && rec.variantId.trim() ? rec.variantId.trim() : null;
            const quantity = Number(rec.quantity);
            const discountMinor = Number(rec.discountMinor ?? 0);
            if (!productId || !Number.isInteger(quantity) || quantity <= 0) {
              conflictMsg = 'Invalid offline line item.';
              break;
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
              conflictMsg = `Product ${productId} no longer exists or is inactive.`;
              break;
            }

            let variant:
              | {
                  id: string;
                  variant_name: string;
                  sku: string;
                  cost_minor: number;
                  selling_price_minor: number;
                  wholesale_price_minor: number;
                }
              | undefined;
            if (variantId) {
              variant = db
                .prepare(`
                  SELECT id, variant_name, sku, cost_minor, selling_price_minor, wholesale_price_minor
                  FROM product_variants
                  WHERE id = ? AND product_id = ? AND business_id = ? AND is_active = 1
                `)
                .get(variantId, productId, businessId) as typeof variant;
              if (!variant) {
                conflictMsg = `Product variant ${variantId} for ${prod.name} is inactive or missing.`;
                break;
              }
            }

            const variantKey = variant?.id ?? '';
            const inv = db
              .prepare(`
                SELECT id, quantity FROM branch_inventory
                WHERE business_id = ? AND branch_id = ? AND product_id = ? AND variant_key = ?
              `)
              .get(businessId, branchId, productId, variantKey) as
              | { id: string; quantity: number }
              | undefined;
            if (!inv || inv.quantity < quantity) {
              conflictMsg = `Stock conflict for ${prod.name}${variant ? ` (${variant.variant_name})` : ''}: available ${inv?.quantity ?? 0}, offline requested ${quantity}.`;
              break;
            }

            const baseSell = variant ? variant.selling_price_minor : prod.selling_price_minor;
            const baseWholesale = variant ? variant.wholesale_price_minor : prod.wholesale_price_minor;
            const baseCost = variant ? variant.cost_minor : prod.cost_minor;

            resolvedLines.push({
              productId: prod.id,
              variantId: variant?.id ?? null,
              variantKey,
              productName: prod.name,
              variantName: variant?.variant_name ?? '',
              sku: variant?.sku ?? prod.sku,
              quantity,
              unitPriceMinor:
                pricingTier === 'wholesale' && baseWholesale > 0 ? baseWholesale : baseSell,
              unitCostMinor: baseCost,
              discountMinor: Number.isInteger(discountMinor) && discountMinor >= 0 ? discountMinor : 0,
              taxRateBps: prod.tax_rate_bps,
              taxCategory: prod.tax_category,
            });
          }

          if (conflictMsg) {
            markConflict(row.id, conflictMsg);
            continue;
          }

          const totals = calculateCartTotals(resolvedLines, cartDiscountMinor, serviceChargeMinor);
          const customerName =
            customer?.full_name ||
            (typeof parsed.customerName === 'string' && parsed.customerName.trim()) ||
            'Walk-in Customer';
          const customerPhone =
            customer?.phone ||
            (typeof parsed.customerPhone === 'string' ? parsed.customerPhone.trim() : '');

          const normalizedPayments: SplitPaymentInput[] = rawPayments.map((p) => {
            const rec = p as Record<string, unknown>;
            const amountMinor = Number(rec.amountMinor ?? 0);
            const rawRate = Number(rec.exchangeRate ?? 1);
            const exchangeRate = Number.isFinite(rawRate) && rawRate > 0 ? rawRate : 1;
            const explicitBase = Number(rec.baseEquivalentMinor);
            const baseEquivalentMinor =
              Number.isInteger(explicitBase) && explicitBase >= 0
                ? explicitBase
                : Math.round(amountMinor * exchangeRate);
            return {
              method: (rec.method as PosPaymentMethod) ?? 'cash',
              currencyCode:
                typeof rec.currencyCode === 'string' && rec.currencyCode
                  ? rec.currencyCode
                  : business.base_currency_code,
              amountMinor,
              exchangeRate,
              baseEquivalentMinor,
              referenceCode: typeof rec.referenceCode === 'string' ? rec.referenceCode : '',
            };
          });

          if (
            normalizedPayments.some(
              (payment) => payment.method !== 'cash' && payment.method !== 'customer_credit'
            )
          ) {
            markConflict(row.id, 'Digital payments require provider confirmation before offline sales can sync.');
            continue;
          }

          const reconciled = reconcileSplitPayments(
            totals.totalMinor,
            normalizedPayments,
            customerName
          );
          if (!reconciled.valid) {
            markConflict(row.id, reconciled.error || 'Payment reconciliation mismatch.');
            continue;
          }

          if (reconciled.creditDueMinor > 0 && customer) {
            const projectedBalance = customer.outstanding_balance_minor + reconciled.creditDueMinor;
            if (
              projectedBalance > customer.credit_limit_minor &&
              !req.businessContext!.permissions.includes('approve_transactions')
            ) {
              markConflict(
                row.id,
                `Credit limit exceeded for ${customer.full_name} (limit ${customer.credit_limit_minor}, projected ${projectedBalance}).`
              );
              continue;
            }
          }

          const saleId = newId('sal');
          const receiptNumber = `RCT-SYNC-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;

          db.exec('BEGIN IMMEDIATE;');
          try {
            const activeShift = db.prepare(`
              SELECT id FROM pos_shifts
              WHERE id = ? AND business_id = ? AND branch_id = ?
                AND cashier_user_id = ? AND status = 'open'
            `).get(shiftId, businessId, branchId, req.authUser!.id);
            if (!activeShift) {
              db.exec('ROLLBACK;');
              markConflict(row.id, 'Cashier shift closed before offline sale sync could complete.');
              continue;
            }
            for (const line of resolvedLines) {
              const inv = db
                .prepare(`
                  SELECT id, quantity FROM branch_inventory
                  WHERE business_id = ? AND branch_id = ? AND product_id = ? AND variant_key = ?
                `)
                .get(businessId, branchId, line.productId, line.variantKey) as {
                id: string;
                quantity: number;
              };
              const nextQty = inv.quantity - line.quantity;
              db.prepare(
                'UPDATE branch_inventory SET quantity = ?, updated_at = ? WHERE id = ? AND business_id = ?'
              ).run(nextQty, now, inv.id, businessId);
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
                line.productId,
                line.variantId,
                -line.quantity,
                nextQty,
                line.unitCostMinor,
                receiptNumber,
                `Offline Sync Sale ${receiptNumber}`,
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
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'completed', 'Synced from offline queue', ?)
            `).run(
              saleId,
              businessId,
              branchId,
              shiftId,
              customer?.id ?? null,
              receiptNumber,
              row.idempotency_key,
              req.authUser!.id,
              req.authUser!.fullName,
              customerName,
              customerPhone,
              pricingTier,
              business.base_currency_code,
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
              now
            );

            totals.lines.forEach((line, idx) => {
              const meta = resolvedLines[idx];
              db.prepare(`
                INSERT INTO sale_items (
                  id, sale_id, business_id, product_id, variant_id, product_name, variant_name, sku,
                  quantity, refunded_quantity, unit_price_minor, unit_cost_minor, discount_minor,
                  tax_rate_bps, tax_category, tax_minor, line_total_minor
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)
              `).run(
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

            for (const p of normalizedPayments) {
              db.prepare(`
                INSERT INTO sale_payments (
                  id, sale_id, business_id, method, currency_code, amount_minor,
                  exchange_rate, base_equivalent_minor, reference_code, status, created_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              `).run(
                newId('pay'),
                saleId,
                businessId,
                p.method,
                p.currencyCode,
                p.amountMinor,
                p.exchangeRate ?? 1,
                p.baseEquivalentMinor,
                p.referenceCode ?? '',
                p.method === 'cash' ? 'verified' : 'pending',
                now
              );
            }

            if (customer) {
              const earnedPoints = Math.floor(reconciled.paidNonCreditMinor / 10000);
              const nextBalance = customer.outstanding_balance_minor + reconciled.creditDueMinor;
              db.prepare(`
                UPDATE customers
                SET outstanding_balance_minor = ?, loyalty_points = loyalty_points + ?, updated_at = ?
                WHERE id = ? AND business_id = ?
              `).run(nextBalance, earnedPoints, now, customer.id, businessId);

              if (reconciled.creditDueMinor > 0) {
                db.prepare(`
                  INSERT INTO customer_credit_transactions (
                    id, business_id, customer_id, sale_id, tx_type, amount_minor,
                    balance_after_minor, payment_method, reference_code, due_date, notes, actor_user_id, created_at
                  )
                  VALUES (?, ?, ?, ?, 'credit_charge', ?, ?, 'customer_credit', ?, NULL, ?, ?, ?)
                `).run(
                  newId('ctx'),
                  businessId,
                  customer.id,
                  saleId,
                  reconciled.creditDueMinor,
                  nextBalance,
                  receiptNumber,
                  `Offline credit sale ${receiptNumber}`,
                  req.authUser!.id,
                  now
                );
              }
            }

            const cashNet = Math.max(0, reconciled.cashPaidMinor - reconciled.changeMinor);
            const nonCash = Math.max(0, reconciled.paidNonCreditMinor - reconciled.cashPaidMinor);

            if (shiftId && cashNet > 0) {
              db.prepare(`
                UPDATE pos_shifts
                SET expected_cash_minor = expected_cash_minor + ?
                WHERE id = ? AND business_id = ? AND status = 'open'
              `).run(cashNet, shiftId, businessId);
            }

            postSaleJournal(db, {
              businessId,
              branchId,
              saleId,
              receiptNumber,
              cashReceivedNetMinor: cashNet,
              nonCashPaidMinor: nonCash,
              creditDueMinor: reconciled.creditDueMinor,
              totalMinor: totals.totalMinor,
              taxTotalMinor: totals.taxTotalMinor,
              costTotalMinor: totals.costTotalMinor,
              actorUserId: req.authUser!.id,
              actorName: req.authUser!.fullName,
            });

            markSynced(row.id, saleId);
            db.exec('COMMIT;');
            synced++;
          } catch (err) {
            db.exec('ROLLBACK;');
            markConflict(row.id, err instanceof Error ? err.message : 'Sync commit failure');
          }
        } else if (row.entity_type === 'expense') {
          const branchId =
            (typeof parsed.branchId === 'string' && parsed.branchId.trim()) || row.branch_id || '';
          const title = typeof parsed.title === 'string' ? parsed.title.trim() : '';
          const amountMinor = Number(parsed.amountMinor ?? 0);
          const paymentMethod =
            typeof parsed.paymentMethod === 'string' &&
            ['cash', 'mpesa', 'card', 'bank_transfer'].includes(parsed.paymentMethod)
              ? parsed.paymentMethod
              : 'cash';

          if (!branchId || title.length < 2 || !Number.isInteger(amountMinor) || amountMinor <= 0) {
            markConflict(row.id, 'Invalid offline expense fields.');
            continue;
          }

          const branch = db
            .prepare('SELECT id FROM branches WHERE id = ? AND business_id = ? AND is_active = 1')
            .get(branchId, businessId);
          if (!branch) {
            markConflict(row.id, 'Expense branch not found or inactive.');
            continue;
          }

          const expenseId = newId('exp');
          const expenseDate = isIsoDate(parsed.expenseDate) ? parsed.expenseDate : now.slice(0, 10);
          const canApprove = req.businessContext!.permissions.includes('approve_transactions');
          const status = canApprove ? 'approved' : 'pending';

          db.exec('BEGIN IMMEDIATE;');
          try {
            db.prepare(`
              INSERT INTO expenses (
                id, business_id, branch_id, category_id, title, description,
                amount_minor, currency_code, payment_method, expense_date, attachment_name,
                status, recorded_by_user_id, recorded_by_name,
                approved_by_user_id, approved_by_name, approved_at, created_at
              )
              VALUES (?, ?, ?, NULL, ?, 'Synced offline expense', ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?)
            `).run(
              expenseId,
              businessId,
              branchId,
              title,
              amountMinor,
              business.base_currency_code,
              paymentMethod,
              expenseDate,
              status,
              req.authUser!.id,
              req.authUser!.fullName,
              status === 'approved' ? req.authUser!.id : null,
              status === 'approved' ? req.authUser!.fullName : '',
              status === 'approved' ? now : null,
              now
            );

            if (status === 'approved') {
              postExpenseJournal(db, {
                businessId,
                branchId,
                expenseId,
                title,
                amountMinor,
                paymentMethod,
                expenseDate,
                actorUserId: req.authUser!.id,
                actorName: req.authUser!.fullName,
              });
            }

            markSynced(row.id, expenseId);
            db.exec('COMMIT;');
            synced++;
          } catch (err) {
            db.exec('ROLLBACK;');
            markConflict(row.id, err instanceof Error ? err.message : 'Expense sync error');
          }
        } else if (row.entity_type === 'stock_adjustment') {
          if (!req.businessContext!.permissions.includes('manage_stock')) {
            markConflict(row.id, 'Insufficient permission (manage_stock) to sync stock adjustment.');
            continue;
          }

          const branchId =
            (typeof parsed.branchId === 'string' && parsed.branchId.trim()) || row.branch_id || '';
          const productId = typeof parsed.productId === 'string' ? parsed.productId.trim() : '';
          const variantId =
            typeof parsed.variantId === 'string' && parsed.variantId.trim() ? parsed.variantId.trim() : null;
          const movementType = typeof parsed.movementType === 'string' ? parsed.movementType.trim() : '';
          const quantity = Number(parsed.quantity ?? 0);
          const reason = typeof parsed.reason === 'string' ? parsed.reason.trim() : 'Offline stock adjustment';
          const validTypes = new Set([
            'opening_stock',
            'purchase_receipt',
            'adjustment_in',
            'adjustment_out',
            'damage_loss',
            'return_restock',
          ]);

          if (
            !branchId ||
            !productId ||
            !validTypes.has(movementType) ||
            !Number.isInteger(quantity) ||
            quantity <= 0
          ) {
            markConflict(row.id, 'Invalid offline stock adjustment payload.');
            continue;
          }

          const branch = db
            .prepare('SELECT id FROM branches WHERE id = ? AND business_id = ? AND is_active = 1')
            .get(branchId, businessId);
          const product = db
            .prepare('SELECT id, name, cost_minor FROM products WHERE id = ? AND business_id = ? AND is_active = 1')
            .get(productId, businessId) as { id: string; name: string; cost_minor: number } | undefined;

          if (!branch || !product) {
            markConflict(row.id, 'Stock adjustment product or branch not found.');
            continue;
          }

          let variantCostMinor: number | null = null;
          if (variantId) {
            const v = db
              .prepare('SELECT id, cost_minor FROM product_variants WHERE id = ? AND product_id = ? AND business_id = ? AND is_active = 1')
              .get(variantId, productId, businessId) as { id: string; cost_minor: number } | undefined;
            if (!v) {
              markConflict(row.id, 'Stock adjustment variant not found.');
              continue;
            }
            variantCostMinor = v.cost_minor;
          }

          const isInbound =
            movementType === 'opening_stock' ||
            movementType === 'purchase_receipt' ||
            movementType === 'adjustment_in' ||
            movementType === 'return_restock';
          const delta = isInbound ? quantity : -quantity;
          const variantKey = variantId ?? '';

          db.exec('BEGIN IMMEDIATE;');
          try {
            const currentInv = db
              .prepare(`
                SELECT id, quantity FROM branch_inventory
                WHERE business_id = ? AND branch_id = ? AND product_id = ? AND variant_key = ?
              `)
              .get(businessId, branchId, productId, variantKey) as
              | { id: string; quantity: number }
              | undefined;
            const currentQty = currentInv?.quantity ?? 0;
            const nextQty = currentQty + delta;

            if (nextQty < 0) {
              db.exec('ROLLBACK;');
              markConflict(
                row.id,
                `Stock conflict for ${product.name}: available ${currentQty}, offline deduction ${quantity}.`
              );
              continue;
            }

            if (currentInv) {
              db.prepare(
                'UPDATE branch_inventory SET quantity = ?, updated_at = ? WHERE id = ? AND business_id = ?'
              ).run(nextQty, now, currentInv.id, businessId);
            } else {
              db.prepare(`
                INSERT INTO branch_inventory (id, business_id, branch_id, product_id, variant_id, variant_key, quantity, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
              `).run(newId('inv'), businessId, branchId, productId, variantId, variantKey, nextQty, now);
            }

            const movementId = newId('mov');
            db.prepare(`
              INSERT INTO stock_movements (
                id, business_id, branch_id, product_id, variant_id, batch_id,
                movement_type, quantity_delta, balance_after, unit_cost_minor,
                reference_code, reason, actor_user_id, created_at
              )
              VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
              movementId,
              businessId,
              branchId,
              productId,
              variantId,
              movementType,
              delta,
              nextQty,
              variantCostMinor ?? product.cost_minor,
              row.idempotency_key,
              reason,
              req.authUser!.id,
              now
            );

            markSynced(row.id, movementId);
            db.exec('COMMIT;');
            synced++;
          } catch (err) {
            db.exec('ROLLBACK;');
            markConflict(row.id, err instanceof Error ? err.message : 'Stock adjustment sync error');
          }
        } else if (row.entity_type === 'customer') {
          const fullName = typeof parsed.fullName === 'string' ? parsed.fullName.trim() : '';
          const rawCode = typeof parsed.customerCode === 'string' ? parsed.customerCode.trim() : '';
          const customerCode = rawCode.toUpperCase() || `CUST-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
          const phone = typeof parsed.phone === 'string' ? parsed.phone.trim() : '';
          const email = typeof parsed.email === 'string' ? parsed.email.trim() : '';
          const address = typeof parsed.address === 'string' ? parsed.address.trim() : '';
          const creditLimitMinor = Number(parsed.creditLimitMinor ?? 0);

          if (fullName.length < 2 || !Number.isInteger(creditLimitMinor) || creditLimitMinor < 0) {
            markConflict(row.id, 'Invalid offline customer fields.');
            continue;
          }
          if (creditLimitMinor > 0 && !req.businessContext!.permissions.includes('approve_transactions')) {
            markConflict(row.id, 'Assigning customer credit limits requires Approve Transactions permission.');
            continue;
          }

          const dupCust = db
            .prepare('SELECT id FROM customers WHERE business_id = ? AND customer_code = ?')
            .get(businessId, customerCode);
          if (dupCust) {
            markConflict(row.id, `Customer code "${customerCode}" already exists.`);
            continue;
          }

          const customerId = newId('cus');
          db.exec('BEGIN IMMEDIATE;');
          try {
            db.prepare(`
              INSERT INTO customers (
                id, business_id, customer_code, full_name, phone, email, address,
                category, customer_group, credit_limit_minor, outstanding_balance_minor,
                loyalty_points, default_discount_bps, notes, is_active, created_at, updated_at
              )
              VALUES (?, ?, ?, ?, ?, ?, ?, 'regular', '', ?, 0, 0, 0, 'Synced offline', 1, ?, ?)
            `).run(customerId, businessId, customerCode, fullName, phone, email, address, creditLimitMinor, now, now);

            markSynced(row.id, customerId);
            db.exec('COMMIT;');
            synced++;
          } catch (err) {
            db.exec('ROLLBACK;');
            markConflict(row.id, err instanceof Error ? err.message : 'Customer sync error');
          }
        } else if (row.entity_type === 'attendance') {
          const branchId =
            (typeof parsed.branchId === 'string' && parsed.branchId.trim()) || row.branch_id || '';
          const action = parsed.action === 'clock_out' ? 'clock_out' : 'clock_in';
          const notes = typeof parsed.notes === 'string' ? parsed.notes.trim() : 'Offline attendance';

          const member = db
            .prepare("SELECT id FROM business_members WHERE business_id = ? AND user_id = ? AND status = 'active'")
            .get(businessId, req.authUser!.id) as { id: string } | undefined;
          const branch = branchId
            ? db
                .prepare('SELECT id FROM branches WHERE id = ? AND business_id = ? AND is_active = 1')
                .get(branchId, businessId)
            : undefined;

          if (!member || !branch) {
            markConflict(row.id, 'Active staff membership and valid branch are required for attendance sync.');
            continue;
          }

          db.exec('BEGIN IMMEDIATE;');
          try {
            if (action === 'clock_in') {
              const open = db
                .prepare("SELECT id FROM employee_attendance WHERE business_id = ? AND user_id = ? AND status = 'clocked_in'")
                .get(businessId, req.authUser!.id);
              if (open) {
                db.exec('ROLLBACK;');
                markConflict(row.id, 'Staff member is already clocked in.');
                continue;
              }
              const attId = newId('att');
              db.prepare(`
                INSERT INTO employee_attendance (
                  id, business_id, branch_id, member_id, user_id, clock_in_at, status, notes, created_at
                )
                VALUES (?, ?, ?, ?, ?, ?, 'clocked_in', ?, ?)
              `).run(attId, businessId, branchId, member.id, req.authUser!.id, now, notes, now);
              markSynced(row.id, attId);
            } else {
              const open = db
                .prepare("SELECT id FROM employee_attendance WHERE business_id = ? AND user_id = ? AND status = 'clocked_in' ORDER BY clock_in_at DESC LIMIT 1")
                .get(businessId, req.authUser!.id) as { id: string } | undefined;
              if (!open) {
                db.exec('ROLLBACK;');
                markConflict(row.id, 'No active clock-in record found to clock out.');
                continue;
              }
              db.prepare(
                "UPDATE employee_attendance SET status = 'clocked_out', clock_out_at = ?, notes = CASE WHEN ? != '' THEN ? ELSE notes END WHERE id = ? AND business_id = ?"
              ).run(now, notes, notes, open.id, businessId);
              markSynced(row.id, open.id);
            }
            db.exec('COMMIT;');
            synced++;
          } catch (err) {
            db.exec('ROLLBACK;');
            markConflict(row.id, err instanceof Error ? err.message : 'Attendance sync error');
          }
        } else {
          markConflict(row.id, `Unsupported sync entity type: ${row.entity_type}`);
        }
      }

      res.json({ processed: pendingRows.length, synced, conflicts });
    }
  );

  router.get(
    '/:businessId/subscription',
    requireBusinessPermission('view_records'),
    (req, res) => {
      const { businessId } = req.params;
      const sub = ensureBusinessSubscription(db, businessId);
      if (!sub) {
        res.status(404).json({ error: 'Subscription plans are not configured.' });
        return;
      }

      const usage = db
        .prepare(`
          SELECT
            (SELECT COUNT(*) FROM branches WHERE business_id = ? AND is_active = 1) AS branches_used,
            (SELECT COUNT(*) FROM business_members WHERE business_id = ? AND status = 'active') AS staff_used,
            (SELECT COUNT(*) FROM products WHERE business_id = ? AND is_active = 1) AS products_used
        `)
        .get(businessId, businessId, businessId) as {
        branches_used: number;
        staff_used: number;
        products_used: number;
      };

      const invoices = db
        .prepare(`
          SELECT id, invoice_number, plan_name, amount_minor, currency_code, status, reference_code, issued_at, paid_at
          FROM subscription_invoices
          WHERE business_id = ?
          ORDER BY issued_at DESC
          LIMIT 24
        `)
        .all(businessId) as Array<{
        id: string;
        invoice_number: string;
        plan_name: string;
        amount_minor: number;
        currency_code: string;
        status: string;
        reference_code: string;
        issued_at: string;
        paid_at: string | null;
      }>;

      res.json({
        subscription: {
          id: sub.id,
          planId: sub.plan_id,
          planCode: sub.plan_code,
          planName: sub.plan_name,
          planDescription: sub.plan_description,
          billingCycle: sub.billing_cycle,
          status: sub.status,
          currentPeriodStart: sub.current_period_start,
          currentPeriodEnd: sub.current_period_end,
          amountMinor: sub.amount_minor,
          currencyCode: sub.currency_code,
          lastPaymentRef: sub.last_payment_ref,
          notes: sub.notes,
          limits: {
            maxBranches: sub.max_branches,
            maxStaff: sub.max_staff,
            maxProducts: sub.max_products,
          },
          usage: {
            branchesUsed: usage.branches_used,
            staffUsed: usage.staff_used,
            productsUsed: usage.products_used,
          },
        },
        invoices: invoices.map((i) => ({
          id: i.id,
          invoiceNumber: i.invoice_number,
          planName: i.plan_name,
          amountMinor: i.amount_minor,
          currencyCode: i.currency_code,
          status: i.status,
          referenceCode: i.reference_code,
          issuedAt: i.issued_at,
          paidAt: i.paid_at,
        })),
      });
    }
  );

  router.get(
    '/:businessId/backups/history',
    requireBusinessPermission('view_records'),
    (req, res) => {
      const { businessId } = req.params;
      const rows = db
        .prepare(`
          SELECT id, snapshot_type, record_counts_json, checksum_sha256, created_by_name, created_at
          FROM backup_snapshots
          WHERE business_id = ?
          ORDER BY created_at DESC
          LIMIT 25
        `)
        .all(businessId) as Array<{
        id: string;
        snapshot_type: string;
        record_counts_json: string;
        checksum_sha256: string;
        created_by_name: string;
        created_at: string;
      }>;

      res.json({
        snapshots: rows.map((r) => ({
          id: r.id,
          snapshotType: r.snapshot_type,
          recordCounts: JSON.parse(r.record_counts_json) as Record<string, number>,
          checksumSha256: r.checksum_sha256,
          createdByName: r.created_by_name,
          createdAt: r.created_at,
        })),
      });
    }
  );

  router.get(
    '/:businessId/backups/export',
    requireBusinessPermission('change_business_settings'),
    (req, res) => {
      const { businessId } = req.params;

      const business = db.prepare('SELECT * FROM businesses WHERE id = ?').get(businessId);
      const branches = db.prepare('SELECT * FROM branches WHERE business_id = ?').all(businessId);
      const productCategories = db
        .prepare('SELECT * FROM product_categories WHERE business_id = ?')
        .all(businessId);
      const suppliers = db.prepare('SELECT * FROM suppliers WHERE business_id = ?').all(businessId);
      const products = db.prepare('SELECT * FROM products WHERE business_id = ?').all(businessId);
      const productVariants = db
        .prepare('SELECT * FROM product_variants WHERE business_id = ?')
        .all(businessId);
      const productBarcodes = db
        .prepare('SELECT * FROM product_barcodes WHERE business_id = ?')
        .all(businessId);
      const branchInventory = db
        .prepare('SELECT * FROM branch_inventory WHERE business_id = ?')
        .all(businessId);
      const inventoryBatches = db
        .prepare('SELECT * FROM inventory_batches WHERE business_id = ?')
        .all(businessId);
      const stockMovements = db
        .prepare('SELECT * FROM stock_movements WHERE business_id = ?')
        .all(businessId);
      const customers = db.prepare('SELECT * FROM customers WHERE business_id = ?').all(businessId);
      const customerCreditTransactions = db
        .prepare('SELECT * FROM customer_credit_transactions WHERE business_id = ?')
        .all(businessId);
      const posShifts = db.prepare('SELECT * FROM pos_shifts WHERE business_id = ?').all(businessId);
      const shiftCashMovements = db
        .prepare('SELECT * FROM pos_shift_cash_movements WHERE business_id = ?')
        .all(businessId);
      const posHeldCarts = db
        .prepare('SELECT * FROM pos_held_carts WHERE business_id = ?')
        .all(businessId);
      const sales = db.prepare('SELECT * FROM sales WHERE business_id = ?').all(businessId);
      const saleItems = db.prepare('SELECT * FROM sale_items WHERE business_id = ?').all(businessId);
      const salePayments = db
        .prepare('SELECT * FROM sale_payments WHERE business_id = ?')
        .all(businessId);
      const saleRefunds = db
        .prepare('SELECT * FROM sale_refunds WHERE business_id = ?')
        .all(businessId);
      const saleRefundItems = db
        .prepare(`
          SELECT sri.* FROM sale_refund_items sri
          JOIN sale_refunds sr ON sr.id = sri.refund_id
          WHERE sr.business_id = ?
        `)
        .all(businessId);
      const employeeAttendance = db
        .prepare('SELECT * FROM employee_attendance WHERE business_id = ?')
        .all(businessId);
      const cashRegisters = db
        .prepare('SELECT * FROM cash_registers WHERE business_id = ?')
        .all(businessId);
      const warehouses = db.prepare('SELECT * FROM warehouses WHERE business_id = ?').all(businessId);
      const expenseCategories = db
        .prepare('SELECT * FROM expense_categories WHERE business_id = ?')
        .all(businessId);
      const expenses = db.prepare('SELECT * FROM expenses WHERE business_id = ?').all(businessId);
      const accountingAccounts = db
        .prepare('SELECT * FROM accounting_accounts WHERE business_id = ?')
        .all(businessId);
      const journalEntries = db
        .prepare('SELECT * FROM journal_entries WHERE business_id = ?')
        .all(businessId);
      const journalLines = db
        .prepare('SELECT * FROM journal_lines WHERE business_id = ?')
        .all(businessId);
      const hardwareSettings = db
        .prepare('SELECT * FROM hardware_settings WHERE business_id = ?')
        .all(businessId);
      const restaurantTables = db
        .prepare('SELECT * FROM restaurant_tables WHERE business_id = ?')
        .all(businessId);
      const restaurantReservations = db
        .prepare('SELECT * FROM restaurant_reservations WHERE business_id = ?')
        .all(businessId);
      const kitchenOrders = db
        .prepare('SELECT * FROM kitchen_orders WHERE business_id = ?')
        .all(businessId);
      const hotelRooms = db
        .prepare('SELECT * FROM hotel_rooms WHERE business_id = ?')
        .all(businessId);
      const hotelReservations = db
        .prepare('SELECT * FROM hotel_reservations WHERE business_id = ?')
        .all(businessId);
      const hotelFolioCharges = db
        .prepare('SELECT * FROM hotel_folio_charges WHERE business_id = ?')
        .all(businessId);
      const pharmacyMedicines = db
        .prepare('SELECT * FROM pharmacy_medicines WHERE business_id = ?')
        .all(businessId);
      const pharmacyPrescriptions = db
        .prepare('SELECT * FROM pharmacy_prescriptions WHERE business_id = ?')
        .all(businessId);

      const dataPayload = {
        schemaVersion: 'morbil-pos-backup-v1',
        businessId,
        exportedAt: new Date().toISOString(),
        data: {
          business,
          branches,
          productCategories,
          suppliers,
          products,
          productVariants,
          productBarcodes,
          branchInventory,
          inventoryBatches,
          stockMovements,
          customers,
          customerCreditTransactions,
          posShifts,
          shiftCashMovements,
          posHeldCarts,
          sales,
          saleItems,
          salePayments,
          saleRefunds,
          saleRefundItems,
          employeeAttendance,
          cashRegisters,
          warehouses,
          expenseCategories,
          expenses,
          accountingAccounts,
          journalEntries,
          journalLines,
          hardwareSettings,
          restaurantTables,
          restaurantReservations,
          kitchenOrders,
          hotelRooms,
          hotelReservations,
          hotelFolioCharges,
          pharmacyMedicines,
          pharmacyPrescriptions,
        },
      };

      const canonical = JSON.stringify(dataPayload.data);
      const checksumSha256 = crypto.createHash('sha256').update(canonical).digest('hex');
      const recordCounts = {
        branches: branches.length,
        products: products.length,
        productVariants: productVariants.length,
        inventoryRows: branchInventory.length,
        customers: customers.length,
        suppliers: suppliers.length,
        sales: sales.length,
        expenses: expenses.length,
        journalEntries: journalEntries.length,
      };

      const snapshotId = newId('bkp');
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO backup_snapshots (
          id, business_id, snapshot_type, record_counts_json, checksum_sha256,
          created_by_user_id, created_by_name, created_at
        )
        VALUES (?, ?, 'business_archive', ?, ?, ?, ?, ?)
      `).run(
        snapshotId,
        businessId,
        JSON.stringify(recordCounts),
        checksumSha256,
        req.authUser!.id,
        req.authUser!.fullName,
        now
      );

      recordAuditLog(db, {
        businessId,
        actorUserId: req.authUser!.id,
        action: 'backup.exported',
        entityType: 'backup_snapshot',
        entityId: snapshotId,
        metadata: { checksumSha256, recordCounts },
      });

      res.json({
        snapshotId,
        checksumSha256,
        recordCounts,
        archive: {
          ...dataPayload,
          checksumSha256,
        },
      });
    }
  );

  router.post(
    '/:businessId/backups/verify',
    requireBusinessPermission('change_business_settings'),
    (req, res) => {
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const archive = body?.archive as Record<string, unknown> | undefined;

      if (!archive || archive.schemaVersion !== 'morbil-pos-backup-v1' || !archive.data) {
        res.status(400).json({ error: 'Invalid MorBil POS backup archive format.' });
        return;
      }
      if (archive.businessId !== businessId) {
        res.status(403).json({
          error: 'Tenant mismatch: this backup belongs to a different business identifier.',
        });
        return;
      }

      const expected = typeof archive.checksumSha256 === 'string' ? archive.checksumSha256 : '';
      const computed = crypto
        .createHash('sha256')
        .update(JSON.stringify(archive.data))
        .digest('hex');

      const valid = expected.length === 64 && expected === computed;
      res.json({
        valid,
        expectedChecksum: expected,
        computedChecksum: computed,
        message: valid
          ? 'Backup SHA-256 integrity and tenant ownership verified.'
          : 'Checksum verification failed — backup file may have been modified.',
      });
    }
  );

  router.post(
    '/:businessId/backups/restore',
    requireBusinessPermission('change_business_settings'),
    (req, res) => {
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const archive = body?.archive as Record<string, unknown> | undefined;

      if (!archive || archive.schemaVersion !== 'morbil-pos-backup-v1' || !archive.data || typeof archive.data !== 'object') {
        res.status(400).json({ error: 'Invalid MorBil POS backup archive format.' });
        return;
      }
      if (body?.confirmRestore !== true) {
        res.status(400).json({ error: 'Explicit confirmation is required before restoring a backup.' });
        return;
      }
      if (archive.businessId !== businessId) {
        res.status(403).json({
          error: 'Tenant mismatch: this backup belongs to a different business identifier.',
        });
        return;
      }

      const expected = typeof archive.checksumSha256 === 'string' ? archive.checksumSha256 : '';
      const computed = crypto
        .createHash('sha256')
        .update(JSON.stringify(archive.data))
        .digest('hex');
      if (expected.length !== 64 || expected !== computed) {
        res.status(400).json({
          error: 'Backup checksum verification failed — archive is tampered or corrupted.',
        });
        return;
      }

      const data = archive.data as Record<string, unknown>;
      if (
        Array.isArray(data) ||
        !data.business ||
        typeof data.business !== 'object' ||
        Array.isArray(data.business) ||
        (data.business as Record<string, unknown>).id !== businessId ||
        BACKUP_ARRAY_KEYS.some(
          (key) =>
            !Array.isArray(data[key]) ||
            (data[key] as unknown[]).some(
              (row) =>
                !row ||
                typeof row !== 'object' ||
                Array.isArray(row) ||
                (Object.hasOwn(row as Record<string, unknown>, 'business_id') &&
                  (row as Record<string, unknown>).business_id !== businessId)
            )
        )
      ) {
        res.status(400).json({
          error: 'Backup archive is incomplete or contains invalid business records.',
        });
        return;
      }

      const backupDirectory = path.resolve(
        process.env.MORBIL_BACKUP_DIR?.trim() || path.join(process.cwd(), 'data', 'backups')
      );
      fs.mkdirSync(backupDirectory, { recursive: true, mode: 0o700 });
      const backupId = `pre-restore-${businessId.replace(/[^A-Za-z0-9_-]/g, '_')}-${Date.now()}-${crypto.randomUUID()}.sqlite`;
      const backupPath = path.join(backupDirectory, backupId);
      db.exec(`VACUUM INTO '${backupPath.replace(/'/g, "''")}'`);
      fs.chmodSync(backupPath, 0o600);

      const asRows = (key: string): Array<Record<string, unknown>> => {
        const val = data[key];
        return Array.isArray(val)
          ? (val.filter((r) => Boolean(r && typeof r === 'object')) as Array<Record<string, unknown>>)
          : [];
      };

      const existingUsers = new Set(
        (db.prepare('SELECT id FROM users').all() as Array<{ id: string }>).map((u) => u.id)
      );
      const existingMembers = new Set(
        (
          db
            .prepare('SELECT id FROM business_members WHERE business_id = ?')
            .all(businessId) as Array<{ id: string }>
        ).map((m) => m.id)
      );

      const safeUserRef = (val: unknown): string | null =>
        typeof val === 'string' && existingUsers.has(val) ? val : null;

      const insertRowsForTable = (
        tableName: string,
        columns: string[],
        rows: Array<Record<string, unknown>>,
        userColumns: string[] = []
      ) => {
        if (rows.length === 0) return;
        const placeholders = columns.map(() => '?').join(', ');
        const stmt = db.prepare(
          `INSERT OR REPLACE INTO ${tableName} (${columns.join(', ')}) VALUES (${placeholders})`
        );
        for (const row of rows) {
          if (columns.includes('business_id') && row.business_id !== businessId) {
            throw new Error(`Cross-tenant row rejected in ${tableName}.`);
          }
          const vals = columns.map((col) => {
            if (userColumns.includes(col)) {
              return safeUserRef(row[col]);
            }
            const raw = row[col];
            return raw === undefined ? null : (raw as string | number | null);
          });
          stmt.run(...vals);
        }
      };

      const branches = asRows('branches');
      const productCategories = asRows('productCategories');
      const suppliers = asRows('suppliers');
      const products = asRows('products').map((row) => ({
        ...row,
        tax_category:
          row.tax_category ??
          (Number(row.tax_rate_bps ?? 0) === 0
            ? 'exempt'
            : Number(row.tax_rate_bps) === 1600
              ? 'standard'
              : 'custom'),
      }));
      const productVariants = asRows('productVariants');
      const productBarcodes = asRows('productBarcodes');
      const branchInventory = asRows('branchInventory');
      const inventoryBatches = asRows('inventoryBatches');
      const stockMovements = asRows('stockMovements');
      const customers = asRows('customers');
      const customerCreditTransactions = asRows('customerCreditTransactions');
      const posShifts = asRows('posShifts');
      const shiftCashMovements = asRows('shiftCashMovements');
      const posHeldCarts = asRows('posHeldCarts');
      const sales = asRows('sales').map((row) => ({
        ...row,
        control_unit_invoice_number: row.control_unit_invoice_number ?? '',
        qr_verification_code: row.qr_verification_code ?? '',
      }));
      const saleItems = asRows('saleItems').map((row) => ({
        ...row,
        tax_category:
          row.tax_category ??
          (Number(row.tax_rate_bps ?? 0) === 0
            ? 'exempt'
            : Number(row.tax_rate_bps) === 1600
              ? 'standard'
              : 'custom'),
      }));
      const salePayments = asRows('salePayments');
      const saleRefunds = asRows('saleRefunds');
      const saleRefundItems = asRows('saleRefundItems');
      const employeeAttendance = asRows('employeeAttendance').filter(
        (a) => typeof a.member_id === 'string' && existingMembers.has(a.member_id) && typeof a.user_id === 'string' && existingUsers.has(a.user_id)
      );
      const cashRegisters = asRows('cashRegisters');
      const warehouses = asRows('warehouses');
      const expenseCategories = asRows('expenseCategories');
      const expenses = asRows('expenses');
      const accountingAccounts = asRows('accountingAccounts');
      const journalEntries = asRows('journalEntries');
      const journalLines = asRows('journalLines');
      const hardwareSettings = asRows('hardwareSettings');
      const restaurantTables = asRows('restaurantTables');
      const restaurantReservations = asRows('restaurantReservations');
      const kitchenOrders = asRows('kitchenOrders');
      const hotelRooms = asRows('hotelRooms');
      const hotelReservations = asRows('hotelReservations');
      const hotelFolioCharges = asRows('hotelFolioCharges');
      const pharmacyMedicines = asRows('pharmacyMedicines');
      const pharmacyPrescriptions = asRows('pharmacyPrescriptions');

      db.exec('BEGIN IMMEDIATE;');
      try {
        db.exec(`
          DROP TRIGGER IF EXISTS trg_stock_movements_no_update;
          DROP TRIGGER IF EXISTS trg_stock_movements_no_delete;
          DROP TRIGGER IF EXISTS trg_sale_payments_unique_mpesa_insert;
          DROP TRIGGER IF EXISTS trg_sale_payments_unique_mpesa_update;
        `);

        db.prepare(
          'DELETE FROM sale_refund_items WHERE refund_id IN (SELECT id FROM sale_refunds WHERE business_id = ?)'
        ).run(businessId);
        db.prepare('DELETE FROM sale_refunds WHERE business_id = ?').run(businessId);
        db.prepare('DELETE FROM sale_payments WHERE business_id = ?').run(businessId);
        db.prepare('DELETE FROM sale_items WHERE business_id = ?').run(businessId);
        db.prepare('DELETE FROM customer_credit_transactions WHERE business_id = ?').run(businessId);
        db.prepare('DELETE FROM sales WHERE business_id = ?').run(businessId);
        db.prepare('DELETE FROM pos_held_carts WHERE business_id = ?').run(businessId);
        db.prepare('DELETE FROM pos_shift_cash_movements WHERE business_id = ?').run(businessId);
        db.prepare('DELETE FROM pos_shifts WHERE business_id = ?').run(businessId);
        db.prepare('DELETE FROM hotel_folio_charges WHERE business_id = ?').run(businessId);
        db.prepare('DELETE FROM hotel_reservations WHERE business_id = ?').run(businessId);
        db.prepare('DELETE FROM hotel_rooms WHERE business_id = ?').run(businessId);
        db.prepare('DELETE FROM kitchen_orders WHERE business_id = ?').run(businessId);
        db.prepare('DELETE FROM restaurant_reservations WHERE business_id = ?').run(businessId);
        db.prepare('DELETE FROM restaurant_tables WHERE business_id = ?').run(businessId);
        db.prepare('DELETE FROM pharmacy_prescriptions WHERE business_id = ?').run(businessId);
        db.prepare('DELETE FROM pharmacy_medicines WHERE business_id = ?').run(businessId);
        db.prepare('DELETE FROM journal_lines WHERE business_id = ?').run(businessId);
        db.prepare('DELETE FROM journal_entries WHERE business_id = ?').run(businessId);
        db.prepare('DELETE FROM accounting_accounts WHERE business_id = ?').run(businessId);
        db.prepare('DELETE FROM expenses WHERE business_id = ?').run(businessId);
        db.prepare('DELETE FROM expense_categories WHERE business_id = ?').run(businessId);
        db.prepare('DELETE FROM stock_movements WHERE business_id = ?').run(businessId);
        db.prepare('DELETE FROM inventory_batches WHERE business_id = ?').run(businessId);
        db.prepare('DELETE FROM branch_inventory WHERE business_id = ?').run(businessId);
        db.prepare('DELETE FROM product_barcodes WHERE business_id = ?').run(businessId);
        db.prepare('DELETE FROM product_variants WHERE business_id = ?').run(businessId);
        db.prepare('DELETE FROM products WHERE business_id = ?').run(businessId);
        db.prepare('DELETE FROM product_categories WHERE business_id = ?').run(businessId);
        db.prepare('DELETE FROM suppliers WHERE business_id = ?').run(businessId);
        db.prepare('DELETE FROM customers WHERE business_id = ?').run(businessId);
        db.prepare('DELETE FROM employee_attendance WHERE business_id = ?').run(businessId);
        db.prepare('DELETE FROM cash_registers WHERE business_id = ?').run(businessId);
        db.prepare('DELETE FROM warehouses WHERE business_id = ?').run(businessId);
        db.prepare('DELETE FROM hardware_settings WHERE business_id = ?').run(businessId);

        const sqlScalar = (val: unknown, fallback: string | number | null = null): string | number | null =>
          typeof val === 'string' || typeof val === 'number' ? val : fallback;

        if (data.business && typeof data.business === 'object') {
          const b = data.business as Record<string, unknown>;
          if (b.id === businessId) {
            db.prepare(`
              UPDATE businesses
              SET business_name = COALESCE(?, business_name),
                  category = COALESCE(?, category),
                  custom_category_label = COALESCE(?, custom_category_label),
                  country = COALESCE(?, country),
                  address = COALESCE(?, address),
                  phone = COALESCE(?, phone),
                  email = COALESCE(?, email),
                  tax_id = COALESCE(?, tax_id),
                  base_currency_code = COALESCE(?, base_currency_code),
                  accepted_currency_codes = COALESCE(?, accepted_currency_codes),
                  receipt_footer = COALESCE(?, receipt_footer),
                  enabled_modules = COALESCE(?, enabled_modules),
                  updated_at = ?
              WHERE id = ?
            `).run(
              sqlScalar(b.business_name),
              sqlScalar(b.category),
              sqlScalar(b.custom_category_label),
              sqlScalar(b.country),
              sqlScalar(b.address),
              sqlScalar(b.phone),
              sqlScalar(b.email),
              sqlScalar(b.tax_id),
              sqlScalar(b.base_currency_code),
              sqlScalar(b.accepted_currency_codes),
              sqlScalar(b.receipt_footer),
              sqlScalar(b.enabled_modules),
              new Date().toISOString(),
              businessId
            );
          }
        }

        for (const br of branches) {
          if (br.business_id !== businessId || typeof br.id !== 'string' || !br.id) {
            throw new Error('Cross-tenant or invalid branch row rejected.');
          }
          db.prepare(`
            INSERT INTO branches (id, business_id, branch_name, address, phone, is_primary, is_active, created_at, manager_user_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              branch_name = excluded.branch_name,
              address = excluded.address,
              phone = excluded.phone,
              is_primary = excluded.is_primary,
              is_active = excluded.is_active,
              manager_user_id = excluded.manager_user_id
          `).run(
            br.id,
            businessId,
            sqlScalar(br.branch_name, 'Main Branch'),
            sqlScalar(br.address, ''),
            sqlScalar(br.phone, ''),
            sqlScalar(br.is_primary, 0),
            sqlScalar(br.is_active, 1),
            sqlScalar(br.created_at, new Date().toISOString()),
            safeUserRef(br.manager_user_id)
          );
        }

        insertRowsForTable(
          'product_categories',
          ['id', 'business_id', 'name', 'description', 'is_active', 'created_at'],
          productCategories
        );
        insertRowsForTable(
          'suppliers',
          ['id', 'business_id', 'name', 'contact_person', 'phone', 'email', 'address', 'balance_minor', 'is_active', 'created_at'],
          suppliers
        );
        insertRowsForTable(
          'products',
          [
            'id', 'business_id', 'category_id', 'supplier_id', 'name', 'sku', 'barcode', 'unit',
            'description', 'cost_minor', 'selling_price_minor', 'wholesale_price_minor', 'tax_rate_bps', 'tax_category',
            'reorder_level', 'track_batches', 'has_variations', 'is_active', 'created_at', 'updated_at',
          ],
          products
        );
        insertRowsForTable(
          'product_variants',
          [
            'id', 'business_id', 'product_id', 'variant_name', 'sku', 'barcode',
            'cost_minor', 'selling_price_minor', 'wholesale_price_minor', 'is_active', 'created_at',
          ],
          productVariants
        );
        insertRowsForTable(
          'product_barcodes',
          ['id', 'business_id', 'product_id', 'variant_id', 'barcode', 'format', 'is_primary', 'label', 'created_at'],
          productBarcodes
        );
        insertRowsForTable(
          'branch_inventory',
          ['id', 'business_id', 'branch_id', 'product_id', 'variant_id', 'variant_key', 'quantity', 'updated_at'],
          branchInventory
        );
        insertRowsForTable(
          'inventory_batches',
          ['id', 'business_id', 'branch_id', 'product_id', 'variant_id', 'supplier_id', 'batch_number', 'expiry_date', 'quantity', 'unit_cost_minor', 'received_at'],
          inventoryBatches
        );
        insertRowsForTable(
          'stock_movements',
          ['id', 'business_id', 'branch_id', 'product_id', 'variant_id', 'batch_id', 'movement_type', 'quantity_delta', 'balance_after', 'unit_cost_minor', 'reference_code', 'reason', 'actor_user_id', 'created_at'],
          stockMovements,
          ['actor_user_id']
        );
        insertRowsForTable(
          'customers',
          ['id', 'business_id', 'customer_code', 'full_name', 'phone', 'email', 'address', 'category', 'customer_group', 'credit_limit_minor', 'outstanding_balance_minor', 'loyalty_points', 'default_discount_bps', 'notes', 'is_active', 'created_at', 'updated_at'],
          customers
        );
        insertRowsForTable(
          'pos_shifts',
          ['id', 'business_id', 'branch_id', 'cashier_user_id', 'cashier_name', 'opening_float_minor', 'expected_cash_minor', 'counted_cash_minor', 'variance_minor', 'status', 'notes', 'opened_at', 'closed_at'],
          posShifts,
          ['cashier_user_id']
        );
        insertRowsForTable(
          'pos_shift_cash_movements',
          ['id', 'business_id', 'branch_id', 'shift_id', 'cashier_user_id', 'movement_type', 'amount_minor', 'reason', 'created_at'],
          shiftCashMovements,
          ['cashier_user_id']
        );
        insertRowsForTable(
          'pos_held_carts',
          ['id', 'business_id', 'branch_id', 'record_type', 'reference_number', 'cashier_user_id', 'cashier_name', 'customer_name', 'customer_phone', 'pricing_tier', 'items_json', 'cart_discount_minor', 'service_charge_minor', 'total_minor', 'notes', 'valid_until', 'created_at', 'updated_at'],
          posHeldCarts,
          ['cashier_user_id']
        );
        insertRowsForTable(
          'sales',
          ['id', 'business_id', 'branch_id', 'shift_id', 'customer_id', 'receipt_number', 'idempotency_key', 'cashier_user_id', 'cashier_name', 'customer_name', 'customer_phone', 'pricing_tier', 'currency_code', 'subtotal_minor', 'item_discount_total_minor', 'cart_discount_minor', 'service_charge_minor', 'tax_total_minor', 'total_minor', 'paid_minor', 'credit_due_minor', 'change_minor', 'cost_total_minor', 'refunded_total_minor', 'status', 'notes', 'void_reason', 'voided_by', 'voided_at', 'control_unit_invoice_number', 'qr_verification_code', 'created_at'],
          sales,
          ['cashier_user_id', 'voided_by']
        );
        insertRowsForTable(
          'sale_items',
          ['id', 'sale_id', 'business_id', 'product_id', 'variant_id', 'product_name', 'variant_name', 'sku', 'quantity', 'refunded_quantity', 'unit_price_minor', 'unit_cost_minor', 'discount_minor', 'tax_rate_bps', 'tax_category', 'tax_minor', 'line_total_minor'],
          saleItems
        );
        insertRowsForTable(
          'sale_payments',
          ['id', 'sale_id', 'business_id', 'method', 'currency_code', 'amount_minor', 'exchange_rate', 'base_equivalent_minor', 'reference_code', 'status', 'created_at'],
          salePayments
        );
        insertRowsForTable(
          'sale_refunds',
          ['id', 'business_id', 'sale_id', 'branch_id', 'refund_number', 'refund_type', 'refund_amount_minor', 'payment_method', 'reason', 'restock_items', 'processed_by_user_id', 'processed_by_name', 'created_at'],
          saleRefunds,
          ['processed_by_user_id']
        );
        insertRowsForTable(
          'sale_refund_items',
          ['id', 'refund_id', 'sale_item_id', 'product_id', 'variant_id', 'quantity', 'refund_minor', 'restocked'],
          saleRefundItems
        );
        insertRowsForTable(
          'customer_credit_transactions',
          ['id', 'business_id', 'customer_id', 'sale_id', 'tx_type', 'amount_minor', 'balance_after_minor', 'payment_method', 'reference_code', 'due_date', 'notes', 'actor_user_id', 'created_at'],
          customerCreditTransactions,
          ['actor_user_id']
        );
        insertRowsForTable(
          'employee_attendance',
          ['id', 'business_id', 'branch_id', 'member_id', 'user_id', 'clock_in_at', 'clock_out_at', 'status', 'notes', 'created_at'],
          employeeAttendance
        );
        insertRowsForTable(
          'cash_registers',
          ['id', 'business_id', 'branch_id', 'register_name', 'register_code', 'assigned_user_id', 'is_active', 'created_at'],
          cashRegisters,
          ['assigned_user_id']
        );
        insertRowsForTable(
          'warehouses',
          ['id', 'business_id', 'branch_id', 'warehouse_name', 'warehouse_code', 'address', 'is_primary', 'is_active', 'created_at'],
          warehouses
        );
        insertRowsForTable(
          'expense_categories',
          ['id', 'business_id', 'name', 'description', 'is_active', 'created_at'],
          expenseCategories
        );
        insertRowsForTable(
          'expenses',
          ['id', 'business_id', 'branch_id', 'category_id', 'title', 'description', 'amount_minor', 'currency_code', 'payment_method', 'expense_date', 'attachment_name', 'status', 'recorded_by_user_id', 'recorded_by_name', 'approved_by_user_id', 'approved_by_name', 'approved_at', 'created_at'],
          expenses,
          ['recorded_by_user_id', 'approved_by_user_id']
        );
        insertRowsForTable(
          'accounting_accounts',
          ['id', 'business_id', 'account_code', 'account_name', 'account_type', 'normal_balance', 'is_system', 'is_active', 'created_at'],
          accountingAccounts
        );
        insertRowsForTable(
          'journal_entries',
          ['id', 'business_id', 'branch_id', 'entry_number', 'entry_date', 'source_type', 'source_id', 'description', 'reference_code', 'status', 'created_by_user_id', 'created_by_name', 'created_at'],
          journalEntries,
          ['created_by_user_id']
        );
        insertRowsForTable(
          'journal_lines',
          ['id', 'journal_entry_id', 'business_id', 'account_id', 'debit_minor', 'credit_minor', 'memo'],
          journalLines
        );
        insertRowsForTable(
          'hardware_settings',
          ['id', 'business_id', 'branch_id', 'scope_key', 'scanner_settings_json', 'printer_settings_json', 'updated_by_user_id', 'updated_at'],
          hardwareSettings,
          ['updated_by_user_id']
        );
        insertRowsForTable(
          'restaurant_tables',
          ['id', 'business_id', 'branch_id', 'table_number', 'area', 'capacity', 'status', 'assigned_waiter_user_id', 'assigned_waiter_name', 'created_at'],
          restaurantTables,
          ['assigned_waiter_user_id']
        );
        insertRowsForTable(
          'restaurant_reservations',
          ['id', 'business_id', 'branch_id', 'table_id', 'guest_name', 'guest_phone', 'party_size', 'reserved_for', 'status', 'notes', 'created_at'],
          restaurantReservations
        );
        insertRowsForTable(
          'kitchen_orders',
          ['id', 'business_id', 'branch_id', 'order_number', 'order_type', 'table_id', 'waiter_user_id', 'waiter_name', 'customer_name', 'customer_phone', 'delivery_address', 'items_json', 'subtotal_minor', 'service_charge_minor', 'total_minor', 'split_count', 'status', 'notes', 'created_at', 'updated_at'],
          kitchenOrders,
          ['waiter_user_id']
        );
        insertRowsForTable(
          'hotel_rooms',
          ['id', 'business_id', 'branch_id', 'room_number', 'room_type', 'floor_label', 'nightly_rate_minor', 'status', 'created_at'],
          hotelRooms
        );
        insertRowsForTable(
          'hotel_reservations',
          ['id', 'business_id', 'branch_id', 'room_id', 'guest_name', 'guest_phone', 'guest_email', 'guest_id_number', 'check_in_date', 'check_out_date', 'nightly_rate_minor', 'status', 'notes', 'checked_in_at', 'checked_out_at', 'created_at'],
          hotelReservations
        );
        insertRowsForTable(
          'hotel_folio_charges',
          ['id', 'business_id', 'reservation_id', 'description', 'charge_type', 'amount_minor', 'created_by_name', 'created_at'],
          hotelFolioCharges
        );
        insertRowsForTable(
          'pharmacy_medicines',
          ['id', 'business_id', 'product_id', 'generic_name', 'brand_name', 'dosage_form', 'strength', 'requires_prescription', 'controlled_schedule', 'storage_instructions', 'clinical_notes', 'created_at', 'updated_at'],
          pharmacyMedicines
        );
        insertRowsForTable(
          'pharmacy_prescriptions',
          ['id', 'business_id', 'branch_id', 'rx_number', 'patient_name', 'patient_phone', 'prescriber_name', 'prescriber_license', 'medicine_id', 'product_id', 'batch_id', 'batch_number', 'quantity_dispensed', 'dispensed_by_name', 'notes', 'dispensed_at'],
          pharmacyPrescriptions
        );

        ensureChartOfAccounts(db, businessId);

        const restoredCounts = {
          branches: branches.length,
          products: products.length,
          productVariants: productVariants.length,
          inventoryRows: branchInventory.length,
          customers: customers.length,
          suppliers: suppliers.length,
          sales: sales.length,
          expenses: expenses.length,
          journalEntries: journalEntries.length,
        };

        recordAuditLog(db, {
          businessId,
          actorUserId: req.authUser!.id,
          action: 'backup.restored',
          entityType: 'business',
          entityId: businessId,
          metadata: { checksumSha256: computed, restoredCounts },
        });

        db.exec(`
          CREATE TRIGGER trg_stock_movements_no_update
          BEFORE UPDATE ON stock_movements
          BEGIN
            SELECT RAISE(ABORT, 'Stock movement ledger entries are immutable.');
          END;
          CREATE TRIGGER trg_stock_movements_no_delete
          BEFORE DELETE ON stock_movements
          WHEN EXISTS (SELECT 1 FROM businesses WHERE id = OLD.business_id)
            AND EXISTS (SELECT 1 FROM branches WHERE id = OLD.branch_id)
            AND EXISTS (SELECT 1 FROM products WHERE id = OLD.product_id)
          BEGIN
            SELECT RAISE(ABORT, 'Stock movement ledger entries are immutable.');
          END;
          CREATE TRIGGER trg_sale_payments_unique_mpesa_insert
          BEFORE INSERT ON sale_payments
          WHEN NEW.method = 'mpesa'
            AND (trim(NEW.reference_code) = '' OR EXISTS (
              SELECT 1 FROM sale_payments
              WHERE business_id = NEW.business_id AND method = 'mpesa'
                AND upper(trim(reference_code)) = upper(trim(NEW.reference_code))
            ))
          BEGIN
            SELECT RAISE(ABORT, 'M-Pesa transaction references must be present and unique.');
          END;
          CREATE TRIGGER trg_sale_payments_unique_mpesa_update
          BEFORE UPDATE OF method, reference_code ON sale_payments
          WHEN NEW.method = 'mpesa'
            AND (trim(NEW.reference_code) = '' OR EXISTS (
              SELECT 1 FROM sale_payments
              WHERE business_id = NEW.business_id AND method = 'mpesa'
                AND upper(trim(reference_code)) = upper(trim(NEW.reference_code)) AND id != OLD.id
            ))
          BEGIN
            SELECT RAISE(ABORT, 'M-Pesa transaction references must be present and unique.');
          END;
        `);
        db.exec('COMMIT;');
        res.json({
          ok: true,
          checksumSha256: computed,
          preRestoreBackupId: backupId,
          restoredCounts,
          message: 'Backup archive verified and restored cleanly into the SQLite database.',
        });
      } catch (err) {
        db.exec('ROLLBACK;');
        console.error('Backup restore transaction failed:', err);
        res.status(500).json({
          error: 'Restore failed and the existing business data was preserved. A pre-restore backup was saved.',
        });
      }
    }
  );

  return router;
}
