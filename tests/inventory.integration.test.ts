// @vitest-environment node
import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiApp } from '../server/src/app';
import { createSqliteDatabase } from '../server/src/database/sqlite';

describe('Phase 3 Products, Variations, Stock Transfers, Batches, and Inventory RBAC API integration', () => {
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
      'Content-Type': 'application/json',
    };
    if (options.token) {
      headers.Authorization = `Bearer ${options.token}`;
    }
    const res = await fetch(`${baseUrl}${path}`, {
      ...options,
      headers,
    });
    const body = await res.json();
    return { status: res.status, body };
  }

  it('supports multi-branch products, batches, stock transfers, CSV import, ledger, and strict RBAC/tenant isolation', async () => {

    const regOwner = await api('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({
        email: 'inv-owner@morbil.test',
        fullName: 'Grace Muthoni',
        password: 'Password123',
        pin: '8642',
        businessName: 'Urban Pantry',
        category: 'supermarket',
        branchName: 'CBD Flagship',
        country: 'Kenya',
        baseCurrencyCode: 'KES',
        enabledModules: ['retail_pos', 'inventory_batches'],
      }),
    });
    expect(regOwner.status).toBe(201);
    const ownerToken = regOwner.body.token as string;
    const bizAId = regOwner.body.activeBusinessId as string;
    const branch1Id = regOwner.body.businesses[0].branches[0].id as string;

    const addBranchRes = await api(`/api/businesses/${bizAId}/branches`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({ branchName: 'Westlands Hub' }),
    });
    expect(addBranchRes.status).toBe(201);
    const branch2Id = addBranchRes.body.branchId as string;

    const createBizB = await api('/api/businesses', {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        businessName: 'Separate Hardware',
        category: 'hardware',
        branchName: 'Industrial Area',
        country: 'Kenya',
        baseCurrencyCode: 'KES',
        enabledModules: ['retail_pos'],
      }),
    });
    expect(createBizB.status).toBe(201);
    const bizBId = createBizB.body.business.businessId as string;

    const catRes = await api(`/api/businesses/${bizAId}/inventory/categories`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({ name: 'Beverages', description: 'Cold drinks and water' }),
    });
    expect(catRes.status).toBe(201);
    const categoryId = catRes.body.category.id as string;

    const dupCatRes = await api(`/api/businesses/${bizAId}/inventory/categories`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({ name: 'beverages' }),
    });
    expect(dupCatRes.status).toBe(409);

    const supRes = await api(`/api/businesses/${bizAId}/inventory/suppliers`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        name: 'Rift Distributors',
        contactPerson: 'Kamau',
        phone: '+254711000111',
      }),
    });
    expect(supRes.status).toBe(201);
    const supplierId = supRes.body.supplier.id as string;

    const createProdRes = await api(`/api/businesses/${bizAId}/inventory/products`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        name: 'Sparkling Water 500ml',
        brand: 'Aqua Kivu',
        imageDataUrl: 'data:image/png;base64,AAAA',
        sku: 'bev wat 500',
        barcode: '616110000101',
        categoryId,
        supplierId,
        unit: 'bottle',
        costMinor: 2500,
        sellingPriceMinor: 5000,
        wholesalePriceMinor: 4000,
        taxRateBps: 1600,
        reorderLevel: 10,
        openingQuantity: 30,
        openingBranchId: branch1Id,
        trackBatches: true,
        batchNumber: 'LOT-2026-A',
        expiryDate: '2027-06-30',
      }),
    });
    expect(createProdRes.status).toBe(201);
    const productId = createProdRes.body.productId as string;
    const productsAfterCreate = await api(`/api/businesses/${bizAId}/inventory/products`, {
      token: ownerToken,
    });
    const registeredProduct = productsAfterCreate.body.products.find(
      (product: { id: string }) => product.id === productId
    );
    expect(registeredProduct.brand).toBe('Aqua Kivu');
    expect(registeredProduct.imageDataUrl).toBe('data:image/png;base64,AAAA');

    const invalidImageProduct = await api(`/api/businesses/${bizAId}/inventory/products`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        name: 'Invalid Image Item',
        sku: 'INVALID-IMAGE',
        imageDataUrl: 'data:image/svg+xml;base64,PHN2Zz4=',
        costMinor: 100,
        sellingPriceMinor: 200,
      }),
    });
    expect(invalidImageProduct.status).toBe(400);

    const oldBarcodeLookup = await api(
      `/api/businesses/${bizAId}/inventory/barcodes/lookup?code=616110000101`,
      { token: ownerToken }
    );
    expect(oldBarcodeLookup.body.found).toBe(true);

    const updateBarcode = await api(`/api/businesses/${bizAId}/inventory/products/${productId}`, {
      method: 'PATCH',
      token: ownerToken,
      body: JSON.stringify({ barcode: '616110000303' }),
    });
    expect(updateBarcode.status).toBe(200);
    const replacedBarcodeLookup = await api(
      `/api/businesses/${bizAId}/inventory/barcodes/lookup?code=616110000101`,
      { token: ownerToken }
    );
    expect(replacedBarcodeLookup.body.found).toBe(false);
    const currentBarcodeLookup = await api(
      `/api/businesses/${bizAId}/inventory/barcodes/lookup?code=616110000303`,
      { token: ownerToken }
    );
    expect(currentBarcodeLookup.body.found).toBe(true);

    const overDeduct = await api(`/api/businesses/${bizAId}/inventory/stock/adjust`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        productId,
        branchId: branch1Id,
        movementType: 'damage_loss',
        quantity: 99,
        reason: 'Expired stock test',
      }),
    });
    expect(overDeduct.status).toBe(409);

    const transferRes = await api(`/api/businesses/${bizAId}/inventory/stock/transfer`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        productId,
        fromBranchId: branch1Id,
        toBranchId: branch2Id,
        quantity: 10,
        reason: 'Westlands opening allocation',
      }),
    });
    expect(transferRes.status).toBe(201);
    expect(transferRes.body.fromBalanceAfter).toBe(20);
    expect(transferRes.body.toBalanceAfter).toBe(10);

    const importRes = await api(`/api/businesses/${bizAId}/inventory/products/import`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        branchId: branch1Id,
        rows: [
          {
            name: 'Sparkling Water 500ml',
            sku: 'BEV-WAT-500',
            barcode: '616110000303',
            categoryName: 'Beverages',
            unit: 'bottle',
            costMinor: 2500,
            sellingPriceMinor: 5000,
            wholesalePriceMinor: 4000,
            reorderLevel: 10,
            openingQuantity: 5,
          },
          {
            name: 'Arabica Coffee 250g',
            sku: 'BEV-COF-250',
            barcode: '616110000202',
            categoryName: 'Hot Drinks',
            unit: 'pack',
            costMinor: 30000,
            sellingPriceMinor: 48000,
            wholesalePriceMinor: 42000,
            reorderLevel: 12,
            openingQuantity: 8,
          },
        ],
      }),
    });
    expect(importRes.status).toBe(201);
    expect(importRes.body.importedCount).toBe(1);
    expect(importRes.body.skippedSkus).toEqual(['BEV-WAT-500']);

    const invalidMixedImport = await api(`/api/businesses/${bizAId}/inventory/products/import`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        branchId: branch1Id,
        rows: [
          {
            name: 'Must Not Partially Import',
            sku: 'ATOMIC-IMPORT-1',
            costMinor: 100,
            sellingPriceMinor: 200,
            reorderLevel: 1,
            openingQuantity: 0,
          },
          {
            name: 'Invalid Row',
            sku: 'ATOMIC-IMPORT-2',
            costMinor: -1,
            sellingPriceMinor: 200,
            reorderLevel: 1,
            openingQuantity: 0,
          },
        ],
      }),
    });
    expect(invalidMixedImport.status).toBe(400);

    const summaryRes = await api(`/api/businesses/${bizAId}/inventory/summary`, { token: ownerToken });
    expect(summaryRes.status).toBe(200);
    expect(summaryRes.body.totalProducts).toBe(2);
    expect(summaryRes.body.totalStockUnits).toBe(38);
    expect(summaryRes.body.lowStockProducts).toBe(1);
    expect(summaryRes.body.totalStockValuationMinor).toBe(30 * 2500 + 8 * 30000);

    const movementsRes = await api(`/api/businesses/${bizAId}/inventory/movements`, { token: ownerToken });
    expect(movementsRes.status).toBe(200);
    expect(movementsRes.body.movements.length).toBe(4);

    const bizBSummary = await api(`/api/businesses/${bizBId}/inventory/summary`, { token: ownerToken });
    expect(bizBSummary.status).toBe(200);
    expect(bizBSummary.body.totalProducts).toBe(0);

    await api(`/api/businesses/${bizAId}/members`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        email: 'cashier-inv@morbil.test',
        fullName: 'Cashier User',
        password: 'CashierPass1',
        pin: '1234',
        roleId: 'role_cashier',
        branchId: branch1Id,
      }),
    });

    await api(`/api/businesses/${bizAId}/members`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        email: 'storekeeper@morbil.test',
        fullName: 'Storekeeper User',
        password: 'StorePass1',
        pin: '5678',
        roleId: 'role_business_administrator',
        branchId: branch1Id,
      }),
    });

    const cashierLogin = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'cashier-inv@morbil.test', password: 'CashierPass1' }),
    });
    const cashierToken = cashierLogin.body.token as string;

    const cashierRead = await api(`/api/businesses/${bizAId}/inventory/products`, { token: cashierToken });
    expect(cashierRead.status).toBe(200);
    expect(cashierRead.body.products.length).toBe(2);

    const cashierCreate = await api(`/api/businesses/${bizAId}/inventory/products`, {
      method: 'POST',
      token: cashierToken,
      body: JSON.stringify({ name: 'Blocked', sku: 'BLK-1', costMinor: 100, sellingPriceMinor: 200 }),
    });
    expect(cashierCreate.status).toBe(403);

    const cashierAdjust = await api(`/api/businesses/${bizAId}/inventory/stock/adjust`, {
      method: 'POST',
      token: cashierToken,
      body: JSON.stringify({
        productId,
        branchId: branch1Id,
        movementType: 'adjustment_in',
        quantity: 2,
      }),
    });
    expect(cashierAdjust.status).toBe(403);

    const cashierCrossTenant = await api(`/api/businesses/${bizBId}/inventory/products`, { token: cashierToken });
    expect(cashierCrossTenant.status).toBe(403);

    const storeLogin = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'storekeeper@morbil.test', password: 'StorePass1' }),
    });
    const storeToken = storeLogin.body.token as string;

    const storeAdjust = await api(`/api/businesses/${bizAId}/inventory/stock/adjust`, {
      method: 'POST',
      token: storeToken,
      body: JSON.stringify({
        productId,
        branchId: branch1Id,
        movementType: 'purchase_receipt',
        quantity: 5,
        reason: 'Storekeeper restock',
      }),
    });
    expect(storeAdjust.status).toBe(201);
    expect(storeAdjust.body.balanceAfter).toBe(25);

    const storeCatalogEdit = await api(`/api/businesses/${bizAId}/inventory/products/${productId}`, {
      method: 'PATCH',
      token: storeToken,
      body: JSON.stringify({ sellingPriceMinor: 9999 }),
    });
    expect(storeCatalogEdit.status).toBe(200);

    const archiveRes = await api(`/api/businesses/${bizAId}/inventory/products/${productId}`, {
      method: 'DELETE',
      token: ownerToken,
    });
    expect(archiveRes.status).toBe(200);

    const afterArchiveList = await api(`/api/businesses/${bizAId}/inventory/products`, { token: ownerToken });
    expect(afterArchiveList.body.products.length).toBe(1);

    const afterArchiveMovements = await api(`/api/businesses/${bizAId}/inventory/movements`, { token: ownerToken });
    expect(afterArchiveMovements.body.movements.length).toBe(5);
  });
});
