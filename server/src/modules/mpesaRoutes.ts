import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { createAuthMiddleware } from '../middleware/authMiddleware.ts';
import { createRateLimit } from '../middleware/rateLimit.ts';
import { recordAuditLog } from '../services/auditService.ts';
import { darajaReady, getDarajaConfig, initiateDarajaStkPush, normalizeKenyanPhone, queryDarajaStkStatus } from '../services/darajaService.ts';
import { newId, timingSafeSecretMatch } from '../services/security.ts';

interface MpesaRequestRow {
  id: string;
  business_id: string;
  sale_id: string;
  payment_id: string;
  checkout_request_id: string;
  merchant_request_id: string;
  phone_number: string;
  amount_minor: number;
  status: string;
}

function callbackValue(items: unknown, key: string): unknown {
  if (!Array.isArray(items)) return undefined;
  const row = items.find(
    (item) => item && typeof item === 'object' && (item as Record<string, unknown>).Name === key
  ) as Record<string, unknown> | undefined;
  return row?.Value;
}

function verifyProviderMetadata(
  amountMinor: number,
  storedPhone: string,
  receipt: string,
  providerAmountMinor: number | null,
  providerPhone: string
): boolean {
  const normalizedPhone = normalizeKenyanPhone(providerPhone);
  return Boolean(
    receipt &&
    providerAmountMinor === amountMinor &&
    normalizedPhone &&
    normalizedPhone === storedPhone
  );
}

export function createMpesaRouter(db: DatabaseSync): Router {
  const router = Router();
  const { requireAuth, requireBusinessPermission, requireBusinessAdmin } = createAuthMiddleware(db);

  router.get('/status', requireAuth, (_req, res) => {
    res.json({
      enabled: darajaReady(),
      provider: 'Safaricom Daraja',
      verification: darajaReady() ? 'provider-confirmed-only' : 'disabled',
    });
  });

  router.post(
    '/:businessId/mpesa/stk-push',
    createRateLimit(5, 15 * 60 * 1000),
    requireAuth,
    requireBusinessPermission('create_records'),
    async (req, res) => {
      if (!darajaReady()) {
        res.status(503).json({
          error: 'Safaricom Daraja payments are disabled until valid server credentials and a public HTTPS callback are configured.',
          code: 'MPESA_DISABLED',
        });
        return;
      }
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const saleId = typeof body?.saleId === 'string' ? body.saleId.trim() : '';
      const paymentId = typeof body?.paymentId === 'string' ? body.paymentId.trim() : '';
      const phoneNumber = typeof body?.phoneNumber === 'string' ? body.phoneNumber.trim() : '';
      const normalizedPhone = normalizeKenyanPhone(phoneNumber);
      if (!saleId || !paymentId || !normalizedPhone) {
        res.status(400).json({ error: 'Sale, pending M-Pesa payment, and valid Kenyan phone number are required.' });
        return;
      }

      const payment = db.prepare(`
        SELECT p.id, p.amount_minor, p.status, s.id AS sale_id, s.receipt_number,
               s.branch_id, s.business_id
        FROM sale_payments p
        JOIN sales s ON s.id = p.sale_id AND s.business_id = p.business_id
        WHERE p.id = ? AND p.sale_id = ? AND p.business_id = ? AND p.method = 'mpesa'
      `).get(paymentId, saleId, businessId) as {
        id: string;
        amount_minor: number;
        status: string;
        sale_id: string;
        receipt_number: string;
        branch_id: string;
        business_id: string;
      } | undefined;
      if (!payment || payment.status !== 'pending') {
        res.status(404).json({ error: 'Pending M-Pesa payment not found for this business sale.' });
        return;
      }
      if (req.businessContext?.branchId && payment.branch_id !== req.businessContext.branchId) {
        res.status(403).json({ error: 'Access denied for this branch.' });
        return;
      }

      const existing = db.prepare(`
        SELECT id, checkout_request_id, status FROM mpesa_stk_requests
        WHERE payment_id = ? LIMIT 1
      `).get(paymentId) as { id: string; checkout_request_id: string; status: string } | undefined;
      if (existing) {
        res.status(200).json({
          requestId: existing.id,
          status: existing.status,
          checkoutRequestId: existing.checkout_request_id.startsWith('pending:')
            ? null
            : existing.checkout_request_id,
          message: 'An STK Push was already initiated or is being reconciled. A duplicate request was not sent.',
        });
        return;
      }

      const requestId = newId('mpq');
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO mpesa_stk_requests (
          id, business_id, sale_id, payment_id, checkout_request_id,
          phone_number, amount_minor, account_reference, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
      `).run(
        requestId,
        businessId,
        saleId,
        paymentId,
        `pending:${requestId}`,
        normalizedPhone,
        payment.amount_minor,
        payment.receipt_number.slice(-12),
        now,
        now
      );

      try {
        const provider = await initiateDarajaStkPush({
          phoneNumber: normalizedPhone,
          amountMinor: payment.amount_minor,
          accountReference: payment.receipt_number,
          transactionDescription: `Sale ${payment.receipt_number}`,
        });
        db.prepare(`
          UPDATE mpesa_stk_requests
          SET checkout_request_id = ?, merchant_request_id = ?, updated_at = ?
          WHERE id = ? AND status = 'pending'
        `).run(provider.checkoutRequestId, provider.merchantRequestId, new Date().toISOString(), requestId);
        recordAuditLog(db, {
          businessId,
          actorUserId: req.authUser!.id,
          action: 'payment.mpesa_stk_requested',
          entityType: 'sale_payment',
          entityId: paymentId,
          metadata: { requestId },
        });
        res.status(202).json({
          requestId,
          checkoutRequestId: provider.checkoutRequestId,
          status: 'pending',
          message: provider.customerMessage,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Safaricom Daraja request failed.';
        recordAuditLog(db, {
          businessId,
          actorUserId: req.authUser!.id,
          action: 'payment.mpesa_stk_request_error',
          entityType: 'sale_payment',
          entityId: paymentId,
          metadata: { requestId },
        });
        res.status(502).json({
          error: message,
          requestId,
          code: 'MPESA_PROVIDER_UNAVAILABLE',
          message: 'Payment remains pending. Do not retry until this request is reconciled.',
        });
      }
    }
  );

  router.post(
    '/:businessId/mpesa/reconcile/:requestId',
    requireAuth,
    requireBusinessPermission('approve_transactions'),
    requireBusinessAdmin,
    async (req, res) => {
      if (!darajaReady()) {
        res.status(503).json({ error: 'Safaricom Daraja reconciliation is disabled.' });
        return;
      }
      const request = db.prepare(`
        SELECT * FROM mpesa_stk_requests
        WHERE id = ? AND business_id = ? AND status = 'pending'
          AND checkout_request_id NOT LIKE 'pending:%'
      `).get(req.params.requestId, req.params.businessId) as MpesaRequestRow | undefined;
      if (!request) {
        res.status(404).json({ error: 'Pending provider request not found.' });
        return;
      }
      try {
        const provider = await queryDarajaStkStatus(request.checkout_request_id);
        if (provider.resultCode !== '0') {
          res.json({ status: 'pending', providerResult: provider.resultCode || 'unknown' });
          return;
        }
        if (
          !verifyProviderMetadata(
            request.amount_minor,
            request.phone_number,
            provider.receiptNumber,
            provider.amountMinor,
            provider.phoneNumber
          )
        ) {
          res.json({
            status: 'pending',
            message: 'Provider reports success but did not return verifiable receipt, amount, and phone metadata.',
          });
          return;
        }
        const result = finalizeVerifiedPayment(db, request, provider.receiptNumber);
        if (!result.ok) {
          res.status(409).json({ error: result.error });
          return;
        }
        recordAuditLog(db, {
          businessId: request.business_id,
          actorUserId: req.authUser!.id,
          action: 'payment.mpesa_reconciled',
          entityType: 'sale_payment',
          entityId: request.payment_id,
          metadata: { requestId: request.id },
        });
        res.json({ status: 'verified', receiptNumber: provider.receiptNumber });
      } catch {
        res.status(502).json({ error: 'Safaricom verification is unavailable; payment remains pending.' });
      }
    }
  );

  return router;
}

export function createMpesaCallbackRouter(db: DatabaseSync): Router {
  const router = Router();
  router.post('/callback', createRateLimit(60, 60_000), async (req, res) => {
    const config = getDarajaConfig();
    const providedToken = typeof req.query.token === 'string' ? req.query.token : '';
    if (!config || !timingSafeSecretMatch(providedToken, config.callbackToken)) {
      res.status(403).json({ error: 'Callback is not authorized.' });
      return;
    }
    const body = req.body as {
      Body?: {
        stkCallback?: {
          MerchantRequestID?: string;
          CheckoutRequestID?: string;
          ResultCode?: number | string;
          ResultDesc?: string;
          CallbackMetadata?: { Item?: unknown };
        };
      };
    };
    const callback = body?.Body?.stkCallback;
    const checkoutRequestId = typeof callback?.CheckoutRequestID === 'string'
      ? callback.CheckoutRequestID
      : '';
    const merchantRequestId = typeof callback?.MerchantRequestID === 'string'
      ? callback.MerchantRequestID
      : '';
    if (!checkoutRequestId || !merchantRequestId) {
      res.status(400).json({ error: 'Invalid Safaricom callback payload.' });
      return;
    }
    const request = db.prepare(`
      SELECT * FROM mpesa_stk_requests
      WHERE checkout_request_id = ? AND merchant_request_id = ? AND status = 'pending'
    `).get(checkoutRequestId, merchantRequestId) as MpesaRequestRow | undefined;
    if (!request) {
      res.status(200).json({ ResultCode: 0, ResultDesc: 'Callback already processed or request unknown.' });
      return;
    }
    if (String(callback?.ResultCode ?? '') !== '0') {
      db.exec('BEGIN IMMEDIATE;');
      try {
        db.prepare(`UPDATE mpesa_stk_requests SET status = 'failed', provider_result_code = ?, updated_at = ? WHERE id = ? AND status = 'pending'`)
          .run(String(callback?.ResultCode ?? 'unknown'), new Date().toISOString(), request.id);
        db.prepare(`UPDATE sale_payments SET status = 'failed' WHERE id = ? AND status = 'pending'`)
          .run(request.payment_id);
        recordAuditLog(db, {
          businessId: request.business_id,
          actorUserId: null,
          action: 'payment.mpesa_provider_failed',
          entityType: 'sale_payment',
          entityId: request.payment_id,
          metadata: { requestId: request.id },
        });
        db.exec('COMMIT;');
      } catch (error) {
        db.exec('ROLLBACK;');
        throw error;
      }
      res.status(200).json({ ResultCode: 0, ResultDesc: 'Payment failure recorded.' });
      return;
    }

    const items = callback?.CallbackMetadata?.Item;
    const receiptNumber = callbackValue(items, 'MpesaReceiptNumber');
    const amountMajor = callbackValue(items, 'Amount');
    const callbackPhone = callbackValue(items, 'PhoneNumber');
    const amountMinor = Number.isFinite(Number(amountMajor)) ? Math.round(Number(amountMajor) * 100) : null;
    const phoneNumber = typeof callbackPhone === 'string' || typeof callbackPhone === 'number'
      ? String(callbackPhone)
      : '';
    if (
      typeof receiptNumber !== 'string' ||
      !verifyProviderMetadata(request.amount_minor, request.phone_number, receiptNumber, amountMinor, phoneNumber)
    ) {
      res.status(400).json({ error: 'Provider success callback did not match the stored payment amount and phone.' });
      return;
    }

    try {
      const provider = await queryDarajaStkStatus(checkoutRequestId);
      if (provider.resultCode !== '0') {
        res.status(503).json({ error: 'Provider verification is pending; callback will be reconciled later.' });
        return;
      }
      const result = finalizeVerifiedPayment(db, request, receiptNumber);
      if (!result.ok) {
        res.status(409).json({ error: result.error });
        return;
      }
      recordAuditLog(db, {
        businessId: request.business_id,
        actorUserId: null,
        action: 'payment.mpesa_provider_verified',
        entityType: 'sale_payment',
        entityId: request.payment_id,
        metadata: { requestId: request.id },
      });
      res.status(200).json({ ResultCode: 0, ResultDesc: 'Provider verification recorded.' });
    } catch {
      res.status(503).json({ error: 'Provider verification is unavailable; payment remains pending.' });
    }
  });
  return router;
}

function finalizeVerifiedPayment(
  db: DatabaseSync,
  request: MpesaRequestRow,
  receiptNumber: string
): { ok: true } | { ok: false; error: string } {
  const now = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE;');
  try {
    const payment = db.prepare(`
      SELECT status FROM sale_payments
      WHERE id = ? AND business_id = ? AND sale_id = ? AND method = 'mpesa'
    `).get(request.payment_id, request.business_id, request.sale_id) as { status: string } | undefined;
    if (!payment || payment.status !== 'pending') {
      db.exec('ROLLBACK;');
      return { ok: false, error: 'Payment is no longer pending.' };
    }
    db.prepare(`
      UPDATE sale_payments
      SET status = 'verified', reference_code = ?
      WHERE id = ? AND business_id = ? AND status = 'pending'
    `).run(receiptNumber, request.payment_id, request.business_id);
    db.prepare(`
      UPDATE mpesa_stk_requests
      SET status = 'verified', provider_receipt = ?, provider_result_code = '0', updated_at = ?
      WHERE id = ? AND status = 'pending'
    `).run(receiptNumber, now, request.id);
    db.exec('COMMIT;');
    return { ok: true };
  } catch (error) {
    db.exec('ROLLBACK;');
    if (error instanceof Error && /unique|duplicate/i.test(error.message)) {
      return { ok: false, error: 'This Safaricom receipt reference has already been used.' };
    }
    throw error;
  }
}
