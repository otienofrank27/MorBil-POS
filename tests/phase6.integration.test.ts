// @vitest-environment node
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiApp } from '../server/src/app';
import { createSqliteDatabase } from '../server/src/database/sqlite';

describe('Phase 6 Accounting, Reports, Offline Sync, Subscriptions, Backups & Security API integration', () => {
  let server: http.Server;
  let baseUrl = '';

  beforeAll(async () => {
    const db = createSqliteDatabase(':memory:');
    const app = createApiApp(db);
    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  });

  async function api(path: string, options: RequestInit & { token?: string } = {}) {
    const headers: Record<string, string> = {
      ...Object.fromEntries(new Headers(options.headers).entries()),
      'Content-Type': 'application/json',
    };
    if (options.token) {
      headers.Authorization = `Bearer ${options.token}`;
    }
    const res = await fetch(`${baseUrl}${path}`, {
      ...options,
      headers,
    });
    const text = await res.text();
    let body: any = text;
    try {
      body = JSON.parse(text);
    } catch {

    }
    return { status: res.status, body, text };
  }

  it('verifies balanced double-entry accounting, financial reports & safe CSV, offline sync conflict/idempotency, backups & Super Admin SaaS billing', async () => {

    const regOwner = await api('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({
        email: 'p6-owner@morbil.test',
        fullName: 'Daniel Mwangi',
        password: 'Password123',
        pin: '8642',
        businessName: 'Savanna Commerce Ltd',
        category: 'supermarket',
        branchName: 'Central Store',
        country: 'Kenya',
        baseCurrencyCode: 'KES',
        enabledModules: ['retail_pos', 'credit_accounts'],
      }),
    });
    expect(regOwner.status).toBe(201);
    const ownerToken = regOwner.body.token as string;
    const bizId = regOwner.body.activeBusinessId as string;
    const branchId = regOwner.body.businesses[0].branches[0].id as string;

    const previousBootstrapSecret = process.env.SUPER_ADMIN_BOOTSTRAP_SECRET;
    process.env.SUPER_ADMIN_BOOTSTRAP_SECRET = 'test-only-phase-six-bootstrap-secret';
    let platformToken = '';
    try {
      const platformBootstrap = await api('/api/auth/super-admin/bootstrap', {
        method: 'POST',
        headers: { 'x-bootstrap-secret': 'test-only-phase-six-bootstrap-secret' },
        body: JSON.stringify({
          email: 'p6-platform@morbil.test',
          fullName: 'Platform Owner',
          password: 'PlatformStrong2026',
        }),
      });
      expect(platformBootstrap.status).toBe(201);
      const platformLogin = await api('/api/auth/super-admin/login', {
        method: 'POST',
        body: JSON.stringify({
          email: 'p6-platform@morbil.test',
          password: 'PlatformStrong2026',
        }),
      });
      expect(platformLogin.status).toBe(200);
      platformToken = platformLogin.body.token as string;
    } finally {
      if (previousBootstrapSecret === undefined) {
        delete process.env.SUPER_ADMIN_BOOTSTRAP_SECRET;
      } else {
        process.env.SUPER_ADMIN_BOOTSTRAP_SECRET = previousBootstrapSecret;
      }
    }

    const regOtherBusiness = await api('/api/businesses', {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        businessName: 'Other Retail',
        category: 'retail',
        branchName: 'Main',
        country: 'Kenya',
        baseCurrencyCode: 'KES',
      }),
    });
    expect(regOtherBusiness.status).toBe(201);
    const otherBizId = regOtherBusiness.body.business.businessId as string;
    const otherBranchId = regOtherBusiness.body.business.branches[0].id as string;
    const otherStaff = await api(`/api/businesses/${otherBizId}/members`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        email: 'p6-rival@morbil.test',
        fullName: 'Other Admin',
        password: 'Password123',
        pin: '8765',
        roleId: 'role_business_administrator',
        branchId: otherBranchId,
      }),
    });
    expect(otherStaff.status).toBe(201);
    const rivalLogin = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'p6-rival@morbil.test', password: 'Password123' }),
    });
    expect(rivalLogin.status).toBe(200);
    const otherToken = rivalLogin.body.token as string;

    const createCashier = await api(`/api/businesses/${bizId}/members`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        email: 'p6-cashier@morbil.test',
        fullName: 'Cashier Alice',
        password: 'Password123',
        pin: '1234',
        roleId: 'role_cashier',
        branchId,
      }),
    });
    expect(createCashier.status).toBe(201);

    const cashierLogin = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: 'p6-cashier@morbil.test',
        password: 'Password123',
      }),
    });
    expect(cashierLogin.status).toBe(200);
    const cashierToken = cashierLogin.body.token as string;

    const cashierAccDenied = await api(`/api/businesses/${bizId}/accounting/overview`, {
      token: cashierToken,
    });
    expect(cashierAccDenied.status).toBe(403);

    const cashierRepDenied = await api(`/api/businesses/${bizId}/reports/overview`, {
      token: cashierToken,
    });
    expect(cashierRepDenied.status).toBe(403);

    const prod = await api(`/api/businesses/${bizId}/inventory/products`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        name: 'Coffee Beans 1kg',
        sku: 'COF-1KG',
        costMinor: 80000,
        sellingPriceMinor: 150000,
        taxRateBps: 0,
        reorderLevel: 5,
        openingBranchId: branchId,
        openingQuantity: 10,
      }),
    });
    expect(prod.status).toBe(201);
    const productId = prod.body.productId as string;

    const cust = await api(`/api/businesses/${bizId}/operations/customers`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        fullName: 'Westlands Cafe',
        category: 'corporate',
        creditLimitMinor: 500000,
      }),
    });
    expect(cust.status).toBe(201);
    const customerId = cust.body.customer.id as string;

    const shiftRes = await api(`/api/businesses/${bizId}/pos/shifts/open`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({ branchId, openingFloatMinor: 0 }),
    });
    expect(shiftRes.status).toBe(201);

    const sale = await api(`/api/businesses/${bizId}/pos/checkout`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        branchId,
        shiftId: shiftRes.body.shift.id,
        idempotencyKey: 'p6_sale_001',
        pricingTier: 'retail',
        customerId,
        items: [{ productId, quantity: 2 }],
        payments: [
          { method: 'cash', currencyCode: 'KES', amountMinor: 100000 },
          { method: 'customer_credit', currencyCode: 'KES', amountMinor: 200000 },
        ],
      }),
    });
    expect(sale.status).toBe(201);

    const repay = await api(
      `/api/businesses/${bizId}/operations/customers/${customerId}/repayments`,
      {
        method: 'POST',
        token: ownerToken,
        body: JSON.stringify({
          amountMinor: 50000,
          paymentMethod: 'mpesa',
          referenceCode: 'MPESA-P6',
        }),
      }
    );
    expect(repay.status).toBe(201);

    const exp = await api(`/api/businesses/${bizId}/operations/expenses`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        branchId,
        title: '=SUM(A1:A2) Electricity',
        amountMinor: 30000,
        paymentMethod: 'cash',
        autoApprove: true,
      }),
    });
    expect(exp.status).toBe(201);
    expect(exp.body.status).toBe('approved');

    const accRes = await api(`/api/businesses/${bizId}/accounting/overview`, {
      token: ownerToken,
    });
    expect(accRes.status).toBe(200);
    expect(accRes.body.trialBalance.isBalanced).toBe(true);
    expect(accRes.body.trialBalance.totalDebitsMinor).toBe(
      accRes.body.trialBalance.totalCreditsMinor
    );
    expect(accRes.body.entries.length).toBeGreaterThanOrEqual(3);
    expect(accRes.body.statements.totalRevenueMinor).toBe(300000);

    expect(accRes.body.statements.totalExpensesMinor).toBe(190000);
    expect(accRes.body.statements.netIncomeMinor).toBe(110000);

    const cashAcc = accRes.body.accounts.find((a: any) => a.accountCode === '1000');
    const equityAcc = accRes.body.accounts.find((a: any) => a.accountCode === '3000');
    const badJournal = await api(`/api/businesses/${bizId}/accounting/journals`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        description: 'Unbalanced test',
        lines: [
          { accountId: cashAcc.id, debitMinor: 10000, creditMinor: 0 },
          { accountId: equityAcc.id, debitMinor: 0, creditMinor: 5000 },
        ],
      }),
    });
    expect(badJournal.status).toBe(400);

    const goodJournal = await api(`/api/businesses/${bizId}/accounting/journals`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        description: 'Owner capital deposit',
        referenceCode: 'CAP-01',
        lines: [
          { accountId: cashAcc.id, debitMinor: 500000, creditMinor: 0 },
          { accountId: equityAcc.id, debitMinor: 0, creditMinor: 500000 },
        ],
      }),
    });
    expect(goodJournal.status).toBe(201);
    expect(goodJournal.body.entryNumber).toMatch(/^JRN-/);

    const repRes = await api(`/api/businesses/${bizId}/reports/overview`, {
      token: ownerToken,
    });
    expect(repRes.status).toBe(200);
    expect(repRes.body.summary.netSalesMinor).toBe(300000);
    expect(repRes.body.summary.grossProfitMinor).toBe(140000);
    expect(repRes.body.summary.approvedExpensesMinor).toBe(30000);
    expect(repRes.body.summary.netProfitMinor).toBe(110000);
    expect(repRes.body.inventoryValuation.totalUnits).toBe(8);

    const expCsv = await api(`/api/businesses/${bizId}/reports/export.csv?type=expenses`, {
      token: ownerToken,
    });
    expect(expCsv.status).toBe(200);
    expect(expCsv.text).toContain("'=SUM(A1:A2) Electricity");

    const cashierShift = await api(`/api/businesses/${bizId}/pos/shifts/open`, {
      method: 'POST',
      token: cashierToken,
      body: JSON.stringify({ branchId, openingFloatMinor: 0 }),
    });
    expect(cashierShift.status).toBe(201);
    const offlineShiftId = cashierShift.body.shift.id as string;

    const queue1 = await api(`/api/businesses/${bizId}/sync/queue`, {
      method: 'POST',
      token: cashierToken,
      body: JSON.stringify({
        branchId,
        entityType: 'sale',
        idempotencyKey: 'offline_sale_sync_1',
        payload: {
          branchId,
          shiftId: offlineShiftId,
          items: [{ productId, quantity: 1 }],
          payments: [{ method: 'cash', currencyCode: 'KES', amountMinor: 150000 }],
        },
      }),
    });
    expect(queue1.status).toBe(201);

    const queueDup = await api(`/api/businesses/${bizId}/sync/queue`, {
      method: 'POST',
      token: cashierToken,
      body: JSON.stringify({
        branchId,
        entityType: 'sale',
        idempotencyKey: 'offline_sale_sync_1',
        payload: {
          branchId,
          shiftId: offlineShiftId,
          items: [{ productId, quantity: 1 }],
          payments: [{ method: 'cash', currencyCode: 'KES', amountMinor: 150000 }],
        },
      }),
    });
    expect(queueDup.status).toBe(200);
    expect(queueDup.body.duplicateSkipped).toBe(true);

    const queueConflict = await api(`/api/businesses/${bizId}/sync/queue`, {
      method: 'POST',
      token: cashierToken,
      body: JSON.stringify({
        branchId,
        entityType: 'sale',
        idempotencyKey: 'offline_sale_conflict_1',
        payload: {
          branchId,
          shiftId: offlineShiftId,
          items: [{ productId, quantity: 50 }],
          payments: [{ method: 'cash', currencyCode: 'KES', amountMinor: 7500000 }],
        },
      }),
    });
    expect(queueConflict.status).toBe(201);

    const queueUnverifiedDigital = await api(`/api/businesses/${bizId}/sync/queue`, {
      method: 'POST',
      token: cashierToken,
      body: JSON.stringify({
        branchId,
        entityType: 'sale',
        idempotencyKey: 'offline_sale_unverified_digital',
        payload: {
          branchId,
          shiftId: offlineShiftId,
          items: [{ productId, quantity: 1 }],
          payments: [{ method: 'mpesa', currencyCode: 'KES', amountMinor: 150000, referenceCode: 'MPESA-1' }],
        },
      }),
    });
    expect(queueUnverifiedDigital.status).toBe(201);

    const pushRes = await api(`/api/businesses/${bizId}/sync/push`, {
      method: 'POST',
      token: cashierToken,
    });
    expect(pushRes.status).toBe(200);
    expect(pushRes.body.synced).toBe(1);
    expect(pushRes.body.conflicts).toBe(2);

    const bkpRes = await api(`/api/businesses/${bizId}/backups/export`, {
      token: ownerToken,
    });
    expect(bkpRes.status).toBe(200);
    expect(bkpRes.body.checksumSha256).toHaveLength(64);

    const verifyValid = await api(`/api/businesses/${bizId}/backups/verify`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({ archive: bkpRes.body.archive }),
    });
    expect(verifyValid.status).toBe(200);
    expect(verifyValid.body.valid).toBe(true);

    const incompleteArchive = structuredClone(bkpRes.body.archive);
    delete incompleteArchive.data.salePayments;
    incompleteArchive.checksumSha256 = crypto
      .createHash('sha256')
      .update(JSON.stringify(incompleteArchive.data))
      .digest('hex');
    const salesBeforeInvalidRestore = await api(`/api/businesses/${bizId}/pos/sales`, {
      token: ownerToken,
    });
    const unconfirmedRestore = await api(`/api/businesses/${bizId}/backups/restore`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({ archive: bkpRes.body.archive }),
    });
    expect(unconfirmedRestore.status).toBe(400);
    const invalidRestore = await api(`/api/businesses/${bizId}/backups/restore`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({ archive: incompleteArchive, confirmRestore: true }),
    });
    expect(invalidRestore.status).toBe(400);
    const salesAfterInvalidRestore = await api(`/api/businesses/${bizId}/pos/sales`, {
      token: ownerToken,
    });
    expect(salesAfterInvalidRestore.body.sales).toHaveLength(salesBeforeInvalidRestore.body.sales.length);

    const previousBackupDir = process.env.MORBIL_BACKUP_DIR;
    const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'morbil-pre-restore-'));
    process.env.MORBIL_BACKUP_DIR = backupDir;
    try {
      const restoreRes = await api(`/api/businesses/${bizId}/backups/restore`, {
        method: 'POST',
        token: ownerToken,
        body: JSON.stringify({ archive: bkpRes.body.archive, confirmRestore: true }),
      });
      expect(restoreRes.status).toBe(200);
      expect(restoreRes.body.preRestoreBackupId).toMatch(/^pre-restore-/);
      const preRestorePath = path.join(backupDir, restoreRes.body.preRestoreBackupId);
      expect(fs.statSync(preRestorePath).size).toBeGreaterThan(0);
    } finally {
      if (previousBackupDir === undefined) {
        delete process.env.MORBIL_BACKUP_DIR;
      } else {
        process.env.MORBIL_BACKUP_DIR = previousBackupDir;
      }
      fs.rmSync(backupDir, { recursive: true, force: true });
    }

    const tampered = structuredClone(bkpRes.body.archive);
    tampered.data.sales = [];
    const verifyTampered = await api(`/api/businesses/${bizId}/backups/verify`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({ archive: tampered }),
    });
    expect(verifyTampered.status).toBe(200);
    expect(verifyTampered.body.valid).toBe(false);

    const crossTenantVerify = await api(`/api/businesses/${otherBizId}/backups/verify`, {
      method: 'POST',
      token: otherToken,
      body: JSON.stringify({ archive: bkpRes.body.archive }),
    });
    expect(crossTenantVerify.status).toBe(403);

    const subUpdate = await api(`/api/admin/businesses/${bizId}/subscription`, {
      method: 'PATCH',
      token: platformToken,
      body: JSON.stringify({
        planCode: 'enterprise',
        billingCycle: 'annual',
        status: 'active',
        paymentRef: 'STRIPE-ENT-2026',
      }),
    });
    expect(subUpdate.status).toBe(200);

    const bizSub = await api(`/api/businesses/${bizId}/subscription`, {
      token: ownerToken,
    });
    expect(bizSub.status).toBe(200);
    expect(bizSub.body.subscription.planCode).toBe('enterprise');
    expect(bizSub.body.subscription.status).toBe('active');
    expect(bizSub.body.invoices.length).toBe(1);

    const secAudit = await api('/api/admin/security-audit', {
      token: platformToken,
    });
    expect(secAudit.status).toBe(200);
    expect(secAudit.body.posture.migrationsApplied).toBe(14);
    expect(secAudit.body.posture.backupSnapshotsCount).toBe(1);
    expect(secAudit.body.posture.syncConflictsCount).toBe(2);
  });

  it('posts balanced double-entry reversals on POS refunds and voids including customer credit restoration', async () => {
    const rootLogin = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'p6-owner@morbil.test', password: 'Password123' }),
    });
    expect(rootLogin.status).toBe(200);
    const rootToken = rootLogin.body.token as string;
    const newBusiness = await api('/api/businesses', {
      method: 'POST',
      token: rootToken,
      body: JSON.stringify({
        businessName: 'Rift Traders',
        category: 'retail',
        branchName: 'Main',
        country: 'Kenya',
        baseCurrencyCode: 'KES',
        enabledModules: ['retail_pos', 'credit_accounts'],
      }),
    });
    expect(newBusiness.status).toBe(201);
    const bizId = newBusiness.body.business.businessId as string;
    const branchId = newBusiness.body.business.branches[0].id as string;
    const newAdmin = await api(`/api/businesses/${bizId}/members`, {
      method: 'POST',
      token: rootToken,
      body: JSON.stringify({
        email: 'p6-reversal@morbil.test',
        fullName: 'Grace Njeri',
        password: 'Password123',
        pin: '4321',
        roleId: 'role_business_administrator',
        branchId,
      }),
    });
    expect(newAdmin.status).toBe(201);
    const adminLogin = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'p6-reversal@morbil.test', password: 'Password123' }),
    });
    expect(adminLogin.status).toBe(200);
    const token = adminLogin.body.token as string;

    const prod = await api(`/api/businesses/${bizId}/inventory/products`, {
      method: 'POST',
      token,
      body: JSON.stringify({
        name: 'Tea Leaves 500g',
        sku: 'TEA-500',
        costMinor: 20000,
        sellingPriceMinor: 50000,
        taxRateBps: 0,
        openingBranchId: branchId,
        openingQuantity: 10,
      }),
    });
    expect(prod.status).toBe(201);
    const productId = prod.body.productId as string;

    const cust = await api(`/api/businesses/${bizId}/operations/customers`, {
      method: 'POST',
      token,
      body: JSON.stringify({
        fullName: 'Nakuru Shop',
        category: 'wholesale',
        creditLimitMinor: 300000,
      }),
    });
    expect(cust.status).toBe(201);
    const customerId = cust.body.customer.id as string;

    const shiftRes = await api(`/api/businesses/${bizId}/pos/shifts/open`, {
      method: 'POST',
      token,
      body: JSON.stringify({ branchId, openingFloatMinor: 0 }),
    });
    expect(shiftRes.status).toBe(201);
    const shiftId = shiftRes.body.shift.id as string;

    const sale1 = await api(`/api/businesses/${bizId}/pos/checkout`, {
      method: 'POST',
      token,
      body: JSON.stringify({
        branchId,
        shiftId,
        idempotencyKey: 'rev_sale_001',
        pricingTier: 'retail',
        items: [{ productId, quantity: 2 }],
        payments: [{ method: 'cash', currencyCode: 'KES', amountMinor: 100000 }],
      }),
    });
    expect(sale1.status).toBe(201);
    const sale1Id = sale1.body.sale.id as string;
    const sale1ItemId = sale1.body.sale.items[0].id as string;

    const refundRes = await api(`/api/businesses/${bizId}/pos/sales/${sale1Id}/refund`, {
      method: 'POST',
      token,
      body: JSON.stringify({
        refundType: 'refund',
        paymentMethod: 'cash',
        reason: 'Customer returned 1 pack',
        restockItems: true,
        items: [{ saleItemId: sale1ItemId, quantity: 1 }],
      }),
    });
    expect(refundRes.status).toBe(201);

    const sale2 = await api(`/api/businesses/${bizId}/pos/checkout`, {
      method: 'POST',
      token,
      body: JSON.stringify({
        branchId,
        shiftId,
        idempotencyKey: 'rev_sale_002',
        pricingTier: 'retail',
        customerId,
        items: [{ productId, quantity: 1 }],
        payments: [{ method: 'customer_credit', currencyCode: 'KES', amountMinor: 50000 }],
      }),
    });
    expect(sale2.status).toBe(201);
    const sale2Id = sale2.body.sale.id as string;

    const voidRes = await api(`/api/businesses/${bizId}/pos/sales/${sale2Id}/void`, {
      method: 'POST',
      token,
      body: JSON.stringify({ reason: 'Entered wrong account' }),
    });
    expect(voidRes.status).toBe(200);

    const custList = await api(`/api/businesses/${bizId}/operations/customers`, { token });
    expect(custList.status).toBe(200);
    expect(custList.body.customers[0].outstandingBalanceMinor).toBe(0);

    const accRes = await api(`/api/businesses/${bizId}/accounting/overview`, { token });
    expect(accRes.status).toBe(200);
    expect(accRes.body.trialBalance.isBalanced).toBe(true);
    expect(accRes.body.statements.totalRevenueMinor).toBe(50000);
    expect(accRes.body.statements.totalExpensesMinor).toBe(20000);
    expect(accRes.body.statements.netIncomeMinor).toBe(30000);
  });
});
