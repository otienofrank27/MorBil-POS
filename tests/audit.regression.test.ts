// @vitest-environment node
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApiApp } from '../server/src/app';
import { createSqliteDatabase } from '../server/src/database/sqlite';

describe('Audit Regression Suite: Security, Accounting, Inventory, Sync & Backup Recovery', () => {
  let server: http.Server;
  let baseUrl = '';
  let database: ReturnType<typeof createSqliteDatabase>;

  beforeEach(async () => {
    database = createSqliteDatabase(':memory:');
    const app = createApiApp(database);
    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    database.close();
  });

  async function api(path: string, options: RequestInit & { token?: string } = {}) {
    const headers: Record<string, string> = {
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

  it('blocks unsafe SSRF targets while allowing genuine local/LAN ESC/POS printers', async () => {
    const reg = await api('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({
        email: 'audit-hw@morbil.test',
        fullName: 'Hardware Owner',
        password: 'Password123',
        pin: '8642',
        businessName: 'Hardware Safe Mart',
        category: 'retail',
        branchName: 'Main Branch',
        country: 'Kenya',
        baseCurrencyCode: 'KES',
      }),
    });
    expect(reg.status).toBe(201);
    const token = reg.body.token as string;
    const bizId = reg.body.activeBusinessId as string;

    const payloadBase64 = Buffer.from('\x1b@MORBIL-TEST\n', 'utf8').toString('base64');

    for (const unsafeHost of ['169.254.169.254', '0.0.0.0', '224.0.0.1', '[fe80::1]', '::ffff:169.254.169.254']) {
      const blocked = await api(`/api/businesses/${bizId}/hardware/print-escpos`, {
        method: 'POST',
        token,
        body: JSON.stringify({
          targetType: 'network',
          host: unsafeHost,
          port: 9100,
          payloadBase64,
        }),
      });
      expect(blocked.status).toBe(400);
    }

    const receivedChunks: Buffer[] = [];
    let resolveSocketEnd!: () => void;
    const socketEnded = new Promise<void>((resolve) => {
      resolveSocketEnd = resolve;
    });
    const tcpPrinter = net.createServer((socket) => {
      socket.on('data', (chunk) => receivedChunks.push(chunk));
      socket.on('end', () => resolveSocketEnd());
    });
    await new Promise<void>((resolve) => {
      tcpPrinter.listen(9106, '127.0.0.1', () => resolve());
    });

    try {
      const okPrint = await api(`/api/businesses/${bizId}/hardware/print-escpos`, {
        method: 'POST',
        token,
        body: JSON.stringify({
          targetType: 'network',
          host: '127.0.0.1',
          port: 9106,
          payloadBase64,
        }),
      });
      expect(okPrint.status).toBe(200);
      expect(okPrint.body.ok).toBe(true);
      await socketEnded;
      expect(Buffer.concat(receivedChunks).toString('utf8')).toContain('MORBIL-TEST');
    } finally {
      await new Promise<void>((resolve) => tcpPrinter.close(() => resolve()));
    }
  });

  it('enforces cross-tenant branchId isolation across sync and vertical routes', async () => {
    const regA = await api('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({
        email: 'tenant-a@morbil.test',
        fullName: 'Owner Alpha',
        password: 'Password123',
        pin: '8642',
        businessName: 'Alpha Hospitality',
        category: 'hotel',
        branchName: 'Alpha HQ',
        country: 'Kenya',
        baseCurrencyCode: 'KES',
        enabledModules: ['retail_pos', 'restaurant_tables', 'hotel_rooms', 'pharmacy_rx'],
      }),
    });
    const createBizB = await api('/api/businesses', {
      method: 'POST',
      token: regA.body.token,
      body: JSON.stringify({
        businessName: 'Beta Ops',
        category: 'retail',
        branchName: 'Beta HQ',
        country: 'Kenya',
        baseCurrencyCode: 'KES',
      }),
    });
    expect(createBizB.status).toBe(201);

    const tokenA = regA.body.token as string;
    const bizA = regA.body.activeBusinessId as string;
    const rivalBranchB = createBizB.body.business.branches[0].id as string;

    const syncRes = await api(`/api/businesses/${bizA}/sync/queue`, {
      method: 'POST',
      token: tokenA,
      body: JSON.stringify({
        branchId: rivalBranchB,
        entityType: 'expense',
        idempotencyKey: 'cross_tenant_sync_key_1',
        payload: { title: 'Spoofed branch', amountMinor: 500 },
      }),
    });
    expect(syncRes.status).toBe(404);

    const restRes = await api(`/api/businesses/${bizA}/vertical/restaurant/reservations`, {
      method: 'POST',
      token: tokenA,
      body: JSON.stringify({
        branchId: rivalBranchB,
        guestName: 'Rival Guest',
        partySize: 2,
        reservedFor: '2026-12-20T18:00',
      }),
    });
    expect(restRes.status).toBe(404);

    const roomRes = await api(`/api/businesses/${bizA}/vertical/hotel/rooms`, {
      method: 'POST',
      token: tokenA,
      body: JSON.stringify({
        branchId: rivalBranchB,
        roomNumber: '101',
        nightlyRateMinor: 500000,
      }),
    });
    expect(roomRes.status).toBe(404);
  });

  it('computes accurate variant stock valuation, taxed refund accounting/reports, branch-filtered CSV, offline sync & full backup restore', async () => {
    const reg = await api('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({
        email: 'audit-fin@morbil.test',
        fullName: 'Finance Controller',
        password: 'Password123',
        pin: '8642',
        businessName: 'Precision Retail Ltd',
        category: 'supermarket',
        branchName: 'Nairobi West',
        country: 'Kenya',
        baseCurrencyCode: 'KES',
        enabledModules: ['retail_pos', 'credit_accounts', 'inventory_batches', 'multi_currency'],
      }),
    });
    expect(reg.status).toBe(201);
    const token = reg.body.token as string;
    const bizId = reg.body.activeBusinessId as string;
    const branch1Id = reg.body.businesses[0].branches[0].id as string;

    const br2 = await api(`/api/businesses/${bizId}/branches`, {
      method: 'POST',
      token,
      body: JSON.stringify({ branchName: 'Mombasa Outlet', phone: '+254700112233' }),
    });
    expect(br2.status).toBe(201);
    const branch2Id = br2.body.branchId as string;

    const prodRes = await api(`/api/businesses/${bizId}/inventory/products`, {
      method: 'POST',
      token,
      body: JSON.stringify({
        name: 'Artisan Coffee Beans',
        sku: 'COF-001',
        barcode: '5901234123457',
        costMinor: 1000,
        sellingPriceMinor: 10000,
        taxRateBps: 1600,
        openingQuantity: 0,
        variants: [
          {
            variantName: '1kg Reserve',
            sku: 'COF-001-1KG',
            barcode: '5901234123464',
            costMinor: 2500,
            sellingPriceMinor: 15000,
          },
        ],
      }),
    });
    expect(prodRes.status).toBe(201);
    const productId = prodRes.body.productId as string;

    const listProds = await api(`/api/businesses/${bizId}/inventory/products`, { token });
    const variantId = listProds.body.products[0].variants[0].id as string;

    const adjBase = await api(`/api/businesses/${bizId}/inventory/stock/adjust`, {
      method: 'POST',
      token,
      body: JSON.stringify({
        productId,
        branchId: branch1Id,
        movementType: 'opening_stock',
        quantity: 10,
        unitCostMinor: 1000,
      }),
    });
    expect(adjBase.status).toBe(201);

    const adjVar = await api(`/api/businesses/${bizId}/inventory/stock/adjust`, {
      method: 'POST',
      token,
      body: JSON.stringify({
        productId,
        variantId,
        branchId: branch2Id,
        movementType: 'opening_stock',
        quantity: 10,
        unitCostMinor: 2500,
      }),
    });
    expect(adjVar.status).toBe(201);

    const invSummary = await api(`/api/businesses/${bizId}/inventory/summary`, { token });
    expect(invSummary.status).toBe(200);
    expect(invSummary.body.totalStockValuationMinor).toBe(35000);

    const branchOverview = await api(`/api/businesses/${bizId}/operations/branches/overview`, { token });
    const b1Stats = branchOverview.body.branches.find((b: any) => b.id === branch1Id);
    const b2Stats = branchOverview.body.branches.find((b: any) => b.id === branch2Id);
    expect(b1Stats.stockValueMinor).toBe(10000);
    expect(b2Stats.stockValueMinor).toBe(25000);

    const shiftRes = await api(`/api/businesses/${bizId}/pos/shifts/open`, {
      method: 'POST',
      token,
      body: JSON.stringify({ branchId: branch1Id, openingFloatMinor: 0 }),
    });
    expect(shiftRes.status).toBe(201);

    const saleRes = await api(`/api/businesses/${bizId}/pos/checkout`, {
      method: 'POST',
      token,
      body: JSON.stringify({
        branchId: branch1Id,
        shiftId: shiftRes.body.shift.id,
        idempotencyKey: 'audit_tax_sale_001',
        items: [{ productId, quantity: 2 }],
        payments: [{ method: 'cash', amountMinor: 23200 }],
      }),
    });
    expect(saleRes.status).toBe(201);
    const saleId = saleRes.body.sale.id as string;
    const saleItemId = saleRes.body.sale.items[0].id as string;

    const refundRes = await api(`/api/businesses/${bizId}/pos/sales/${saleId}/refund`, {
      method: 'POST',
      token,
      body: JSON.stringify({
        refundType: 'refund',
        paymentMethod: 'cash',
        reason: 'Customer returned sealed pack',
        restockItems: true,
        items: [{ saleItemId, quantity: 1 }],
      }),
    });
    expect(refundRes.status).toBe(201);

    const rep = await api(`/api/businesses/${bizId}/reports/overview`, { token });
    expect(rep.status).toBe(200);
    expect(rep.body.summary.grossSalesMinor).toBe(23200);
    expect(rep.body.summary.refundsMinor).toBe(11600);
    expect(rep.body.summary.netSalesMinor).toBe(11600);
    expect(rep.body.summary.taxCollectedMinor).toBe(1600);
    expect(rep.body.summary.cogsMinor).toBe(1000);
    expect(rep.body.summary.grossProfitMinor).toBe(9000);
    expect(rep.body.inventoryValuation.costValuationMinor).toBe(34000);
    expect(rep.body.topProducts[0].netUnits).toBe(1);
    expect(rep.body.topProducts[0].revenueMinor).toBe(11600);
    expect(rep.body.topProducts[0].costMinor).toBe(1000);

    const acct = await api(`/api/businesses/${bizId}/accounting/overview`, { token });
    const taxAcc = acct.body.accounts.find((a: any) => a.accountCode === '2100');
    expect(taxAcc.balanceMinor).toBe(1600);

    const csvB1 = await api(
      `/api/businesses/${bizId}/reports/export.csv?type=inventory&branchId=${branch1Id}`,
      { token }
    );
    expect(csvB1.status).toBe(200);
    expect(csvB1.text).toContain('"9000"');

    const csvSalesB2 = await api(
      `/api/businesses/${bizId}/reports/export.csv?type=sales&branchId=${branch2Id}`,
      { token }
    );
    expect(csvSalesB2.status).toBe(200);
    expect(csvSalesB2.text).not.toContain('COF-001');
    expect(csvSalesB2.text.trim().split('\n').length).toBe(1);

    const importRes = await api(`/api/businesses/${bizId}/inventory/products/import`, {
      method: 'POST',
      token,
      body: JSON.stringify({
        branchId: branch1Id,
        rows: [
          {
            name: 'Imported Tea',
            sku: 'TEA-001',
            barcode: 'CSV-BAR-9001',
            costMinor: 400,
            sellingPriceMinor: 900,
            openingQuantity: 5,
          },
          {
            name: 'Dup Barcode Tea',
            sku: 'TEA-002',
            barcode: 'CSV-BAR-9001',
            costMinor: 400,
            sellingPriceMinor: 900,
          },
          {
            name: 'Bad Barcode Tea',
            sku: 'TEA-003',
            barcode: 'A',
            costMinor: 400,
            sellingPriceMinor: 900,
          },
        ],
      }),
    });
    expect(importRes.status).toBe(201);
    expect(importRes.body.importedCount).toBe(1);
    expect(importRes.body.skippedSkus).toEqual(['TEA-002', 'TEA-003']);

    const lookupCsv = await api(
      `/api/businesses/${bizId}/inventory/barcodes/lookup?code=CSV-BAR-9001`,
      { token }
    );
    expect(lookupCsv.status).toBe(200);
    expect(lookupCsv.body.found).toBe(true);
    expect(lookupCsv.body.matchedBarcode).toBe('CSV-BAR-9001');

    const offlineShift = await api(`/api/businesses/${bizId}/pos/shifts/open`, {
      method: 'POST',
      token,
      body: JSON.stringify({ branchId: branch2Id, openingFloatMinor: 0 }),
    });
    expect(offlineShift.status).toBe(201);
    await api(`/api/businesses/${bizId}/sync/queue`, {
      method: 'POST',
      token,
      body: JSON.stringify({
        branchId: branch2Id,
        entityType: 'sale',
        idempotencyKey: 'offline_var_sale_01',
        payload: {
          branchId: branch2Id,
          shiftId: offlineShift.body.shift.id,
          items: [{ productId, variantId, quantity: 2 }],
          payments: [{ method: 'cash', amountMinor: 34800 }],
        },
      }),
    });
    await api(`/api/businesses/${bizId}/sync/queue`, {
      method: 'POST',
      token,
      body: JSON.stringify({
        branchId: branch1Id,
        entityType: 'stock_adjustment',
        idempotencyKey: 'offline_stk_adj_01',
        payload: {
          branchId: branch1Id,
          productId,
          movementType: 'adjustment_in',
          quantity: 3,
          reason: 'Offline restock',
        },
      }),
    });
    await api(`/api/businesses/${bizId}/sync/queue`, {
      method: 'POST',
      token,
      body: JSON.stringify({
        branchId: branch1Id,
        entityType: 'stock_adjustment',
        idempotencyKey: 'offline_stk_conflict_01',
        payload: {
          branchId: branch1Id,
          productId,
          movementType: 'damage_loss',
          quantity: 500,
        },
      }),
    });
    await api(`/api/businesses/${bizId}/sync/queue`, {
      method: 'POST',
      token,
      body: JSON.stringify({
        entityType: 'customer',
        idempotencyKey: 'offline_cust_create_01',
        payload: { fullName: 'Synced Customer', customerCode: 'SYNC-C1', creditLimitMinor: 50000 },
      }),
    });
    await api(`/api/businesses/${bizId}/sync/queue`, {
      method: 'POST',
      token,
      body: JSON.stringify({
        branchId: branch1Id,
        entityType: 'attendance',
        idempotencyKey: 'offline_att_in_01',
        payload: { branchId: branch1Id, action: 'clock_in' },
      }),
    });

    const syncPush = await api(`/api/businesses/${bizId}/sync/push`, {
      method: 'POST',
      token,
    });
    expect(syncPush.status).toBe(200);
    expect(syncPush.body.synced).toBe(4);
    expect(syncPush.body.conflicts).toBe(1);

    const exportRes = await api(`/api/businesses/${bizId}/backups/export`, { token });
    expect(exportRes.status).toBe(200);
    const archive = exportRes.body.archive;
    expect(archive.data.productVariants.length).toBeGreaterThanOrEqual(1);
    expect(archive.data.saleItems.length).toBeGreaterThanOrEqual(2);
    expect(archive.data.customers.length).toBeGreaterThanOrEqual(1);

    await api(`/api/businesses/${bizId}/inventory/products`, {
      method: 'POST',
      token,
      body: JSON.stringify({
        name: 'Post-Backup Ephemeral Item',
        sku: 'EPHEM-99',
        costMinor: 100,
        sellingPriceMinor: 200,
      }),
    });

    const tampered = structuredClone(archive);
    tampered.data.customers = [];
    const badRestore = await api(`/api/businesses/${bizId}/backups/restore`, {
      method: 'POST',
      token,
      body: JSON.stringify({ archive: tampered }),
    });
    expect(badRestore.status).toBe(400);

    const restoreRes = await api(`/api/businesses/${bizId}/backups/restore`, {
      method: 'POST',
      token,
      body: JSON.stringify({ archive, confirmRestore: true }),
    });
    expect(restoreRes.status).toBe(200);
    expect(restoreRes.body.ok).toBe(true);

    const postRestoreProducts = await api(`/api/businesses/${bizId}/inventory/products`, { token });
    const skusAfterRestore = postRestoreProducts.body.products.map((p: any) => p.sku);
    expect(skusAfterRestore).toContain('COF-001');
    expect(skusAfterRestore).toContain('TEA-001');
    expect(skusAfterRestore).not.toContain('EPHEM-99');
  });

  it('persists newly added items, variants, barcodes, stock, and sales across SQLite restarts', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'morbil-persist-'));
    const dbFile = path.join(tmpDir, 'morbil_pos.sqlite');

    try {
      const db1 = createSqliteDatabase(dbFile);
      const app1 = createApiApp(db1);
      const srv1 = http.createServer(app1);
      await new Promise<void>((resolve) => srv1.listen(0, '127.0.0.1', () => resolve()));
      const addr1 = srv1.address() as { port: number };
      const url1 = `http://127.0.0.1:${addr1.port}`;

      const regRes = await fetch(`${url1}/api/auth/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'persist-owner@morbil.test',
          fullName: 'Persist Owner',
          password: 'Password123',
          pin: '8642',
          businessName: 'Durable Mart',
          category: 'retail',
          branchName: 'Main Store',
          country: 'Kenya',
          baseCurrencyCode: 'KES',
        }),
      });
      expect(regRes.status).toBe(201);
      const regBody = (await regRes.json()) as any;
      const token1 = regBody.token as string;
      const bizId = regBody.activeBusinessId as string;
      const branchId = regBody.businesses[0].branches[0].id as string;

      const addProdRes = await fetch(`${url1}/api/businesses/${bizId}/inventory/products`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token1}`,
        },
        body: JSON.stringify({
          name: 'Whole Milk 1L',
          sku: 'MLK-100',
          barcode: '6161100110012',
          costMinor: 9000,
          sellingPriceMinor: 14000,
          wholesalePriceMinor: 12000,
          taxRateBps: 1600,
          reorderLevel: 10,
          openingQuantity: 25,
          openingBranchId: branchId,
          variants: [
            {
              variantName: 'Case of 12',
              sku: 'MLK-100-CASE',
              barcode: '6161100110029',
              costMinor: 100000,
              sellingPriceMinor: 155000,
              wholesalePriceMinor: 135000,
            },
          ],
        }),
      });
      expect(addProdRes.status).toBe(201);
      const createdProd = (await addProdRes.json()) as any;

      const preSaleListRes = await fetch(`${url1}/api/businesses/${bizId}/inventory/products`, {
        headers: { Authorization: `Bearer ${token1}` },
      });
      const preSaleList = (await preSaleListRes.json()) as any;
      const variantId = preSaleList.products[0].variants[0].id as string;
      const shiftRes = await fetch(`${url1}/api/businesses/${bizId}/pos/shifts/open`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token1}`,
        },
        body: JSON.stringify({ branchId, openingFloatMinor: 0 }),
      });
      expect(shiftRes.status).toBe(201);
      const shiftBody = (await shiftRes.json()) as any;

      const saleRes = await fetch(`${url1}/api/businesses/${bizId}/pos/checkout`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token1}`,
        },
        body: JSON.stringify({
          branchId,
          shiftId: shiftBody.shift.id,
          idempotencyKey: 'persist_sale_01',
          items: [{ productId: createdProd.productId, variantId, quantity: 3 }],
          payments: [{ method: 'cash', amountMinor: 539400 }],
        }),
      });
      expect(saleRes.status).toBe(201);

      await new Promise<void>((resolve) => srv1.close(() => resolve()));
      db1.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      db1.close();

      const db2 = createSqliteDatabase(dbFile);
      const app2 = createApiApp(db2);
      const srv2 = http.createServer(app2);
      await new Promise<void>((resolve) => srv2.listen(0, '127.0.0.1', () => resolve()));
      const addr2 = srv2.address() as { port: number };
      const url2 = `http://127.0.0.1:${addr2.port}`;

      const loginRes = await fetch(`${url2}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'persist-owner@morbil.test',
          password: 'Password123',
        }),
      });
      expect(loginRes.status).toBe(200);
      const loginBody = (await loginRes.json()) as any;
      const token2 = loginBody.token as string;

      const listRes = await fetch(`${url2}/api/businesses/${bizId}/inventory/products`, {
        headers: { Authorization: `Bearer ${token2}` },
      });
      expect(listRes.status).toBe(200);
      const listBody = (await listRes.json()) as any;
      expect(listBody.products).toHaveLength(1);
      expect(listBody.products[0].sku).toBe('MLK-100');
      expect(listBody.products[0].barcode).toBe('6161100110012');
      expect(listBody.products[0].totalStock).toBe(22);
      expect(listBody.products[0].variants).toHaveLength(1);
      expect(listBody.products[0].variants[0].sku).toBe('MLK-100-CASE');

      await new Promise<void>((resolve) => srv2.close(() => resolve()));
      db2.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('omits local recovery codes on forwarded requests and prevents managers from altering owner accounts', async () => {
    const regOwner = await api('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({
        email: 'sec-owner@morbil.test',
        fullName: 'Security Owner',
        password: 'Password123',
        pin: '8642',
        businessName: 'Secure Store Ltd',
        category: 'retail',
        branchName: 'HQ',
        country: 'Kenya',
        baseCurrencyCode: 'KES',
      }),
    });
    expect(regOwner.status).toBe(201);
    const ownerToken = regOwner.body.token as string;
    const bizId = regOwner.body.activeBusinessId as string;

    const remoteRecoveryRes = await fetch(`${baseUrl}/api/auth/password-recovery/request`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '203.0.113.10',
      },
      body: JSON.stringify({ email: 'sec-owner@morbil.test' }),
    });
    expect(remoteRecoveryRes.status).toBe(200);
    const remoteRecoveryBody = (await remoteRecoveryRes.json()) as any;
    expect(remoteRecoveryBody.localRecoveryCode).toBeUndefined();

    const addMgr = await api(`/api/businesses/${bizId}/members`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        email: 'sec-manager@morbil.test',
        fullName: 'Branch Manager',
        password: 'Password123',
        pin: '1234',
        roleId: 'role_cashier',
        branchId: regOwner.body.businesses[0].branches[0].id,
      }),
    });
    expect(addMgr.status).toBe(201);

    const mgrLogin = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: 'sec-manager@morbil.test',
        password: 'Password123',
      }),
    });
    expect(mgrLogin.status).toBe(200);
    const mgrToken = mgrLogin.body.token as string;

    const membersRes = await api(`/api/businesses/${bizId}/members`, { token: ownerToken });
    const ownerMember = membersRes.body.members.find((m: any) => m.email === 'sec-owner@morbil.test');
    expect(ownerMember).toBeTruthy();

    const resetOwnerRes = await api(
      `/api/businesses/${bizId}/members/${ownerMember.memberId}/reset-password`,
      {
        method: 'POST',
        token: mgrToken,
        body: JSON.stringify({ newPassword: 'HijackedPassword123' }),
      }
    );
    expect(resetOwnerRes.status).toBe(403);

    const suspendOwnerRes = await api(`/api/businesses/${bizId}/members/${ownerMember.memberId}`, {
      method: 'PATCH',
      token: mgrToken,
      body: JSON.stringify({ status: 'suspended' }),
    });
    expect(suspendOwnerRes.status).toBe(403);

    const escalateSelfRes = await api(`/api/businesses/${bizId}/members`, {
      method: 'POST',
      token: mgrToken,
      body: JSON.stringify({
        email: 'accomplice@morbil.test',
        fullName: 'Accomplice',
        password: 'Password123',
        roleId: 'role_business_owner',
      }),
    });
    expect(escalateSelfRes.status).toBe(403);
  });
});
