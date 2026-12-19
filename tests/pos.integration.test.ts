// @vitest-environment node
import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiApp } from '../server/src/app';
import { createSqliteDatabase } from '../server/src/database/sqlite';

describe('Phase 4 POS Checkout, Split Payments, Shifts, Quotations, Refunds & RBAC API integration', () => {
  let server: http.Server;
  let baseUrl = '';
  let database: ReturnType<typeof createSqliteDatabase>;

  beforeAll(async () => {
    database = createSqliteDatabase(':memory:');
    const app = createApiApp(database);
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

  it('executes shift open/close, held carts/quotations, atomic split-payment checkout, idempotency, refunds, voids, and RBAC', async () => {

    const regOwner = await api('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({
        email: 'pos-owner@morbil.test',
        fullName: 'Samuel Ochieng',
        password: 'Password123',
        pin: '8642',
        businessName: 'Savanna Mart',
        category: 'supermarket',
        branchName: 'Nairobi CBD',
        country: 'Kenya',
        baseCurrencyCode: 'KES',
        enabledModules: ['retail_pos', 'wholesale_pricing'],
      }),
    });
    expect(regOwner.status).toBe(201);
    const ownerToken = regOwner.body.token as string;
    const bizAId = regOwner.body.activeBusinessId as string;
    const branchId = regOwner.body.businesses[0].branches[0].id as string;

    const otherBranch = await api(`/api/businesses/${bizAId}/branches`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({ branchName: 'Westlands Branch' }),
    });
    expect(otherBranch.status).toBe(201);
    const otherBranchId = otherBranch.body.branchId as string;

    const regOtherBusiness = await api('/api/businesses', {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        email: 'other-pos@morbil.test',
        businessName: 'Coast Shop',
        category: 'retail',
        branchName: 'Mombasa',
        country: 'Kenya',
        baseCurrencyCode: 'KES',
        enabledModules: ['retail_pos'],
      }),
    });
    expect(regOtherBusiness.status).toBe(201);
    const bizBId = regOtherBusiness.body.business.businessId as string;
    const branchBId = regOtherBusiness.body.business.branches[0].id as string;
    const addOtherAdmin = await api(`/api/businesses/${bizBId}/members`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        email: 'other-pos@morbil.test',
        fullName: 'Other Admin',
        password: 'Password123',
        pin: '8765',
        roleId: 'role_business_administrator',
        branchId: branchBId,
      }),
    });
    expect(addOtherAdmin.status).toBe(201);
    const otherLogin = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'other-pos@morbil.test', password: 'Password123' }),
    });
    expect(otherLogin.status).toBe(200);
    const otherToken = otherLogin.body.token as string;

    const addCashier = await api(`/api/businesses/${bizAId}/members`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        email: 'cashier-pos@morbil.test',
        fullName: 'Jane Cashier',
        password: 'Password123',
        pin: '1234',
        roleId: 'role_cashier',
        branchId,
      }),
    });
    expect(addCashier.status).toBe(201);

    const loginCashier = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: 'cashier-pos@morbil.test',
        password: 'Password123',
      }),
    });
    expect(loginCashier.status).toBe(200);
    const cashierToken = loginCashier.body.token as string;

    const createProd = await api(`/api/businesses/${bizAId}/inventory/products`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        name: 'Kenya AA Coffee 250g',
        sku: 'COF-AA-250',
        barcode: '6161100991122',
        costMinor: 25000,
        sellingPriceMinor: 50000,
        wholesalePriceMinor: 40000,
        taxRateBps: 1600,
        reorderLevel: 3,
        openingQuantity: 10,
        openingBranchId: branchId,
      }),
    });
    expect(createProd.status).toBe(201);
    const productId = createProd.body.productId as string;

    const wrongBranchSales = await api(
      `/api/businesses/${bizAId}/pos/sales?branchId=${otherBranchId}`,
      { token: cashierToken }
    );
    expect(wrongBranchSales.status).toBe(403);

    const wrongBranchCheckout = await api(`/api/businesses/${bizAId}/pos/checkout`, {
      method: 'POST',
      token: cashierToken,
      body: JSON.stringify({
        branchId: otherBranchId,
        idempotencyKey: 'cashier_wrong_branch',
        items: [{ productId, quantity: 1 }],
        payments: [{ method: 'cash', currencyCode: 'KES', amountMinor: 50000 }],
      }),
    });
    expect(wrongBranchCheckout.status).toBe(403);

    const checkoutWithoutShift = await api(`/api/businesses/${bizAId}/pos/checkout`, {
      method: 'POST',
      token: cashierToken,
      body: JSON.stringify({
        branchId,
        idempotencyKey: 'cashier_checkout_without_shift',
        items: [{ productId, quantity: 1 }],
        payments: [{ method: 'cash', currencyCode: 'KES', amountMinor: 50000 }],
      }),
    });
    expect(checkoutWithoutShift.status).toBe(409);

    const openShift = await api(`/api/businesses/${bizAId}/pos/shifts/open`, {
      method: 'POST',
      token: cashierToken,
      body: JSON.stringify({
        branchId,
        openingFloatMinor: 100000,
        notes: 'Morning Shift',
      }),
    });
    expect(openShift.status).toBe(201);
    const shiftId = openShift.body.shift.id as string;
    expect(openShift.body.shift.expectedCashMinor).toBeNull();

    const setAdminPin = await api(`/api/businesses/${bizAId}/pos/admin-pin`, {
      method: 'PUT',
      token: ownerToken,
      body: JSON.stringify({ pin: '2468' }),
    });
    expect(setAdminPin.status).toBe(200);

    const cashierShiftList = await api(`/api/businesses/${bizAId}/pos/shifts?branchId=${branchId}`, {
      token: cashierToken,
    });
    expect(cashierShiftList.body.shifts[0].expectedCashMinor).toBeNull();

    const cashIn = await api(`/api/businesses/${bizAId}/pos/shifts/${shiftId}/cash-movements`, {
      method: 'POST',
      token: cashierToken,
      body: JSON.stringify({ movementType: 'cash_in', amountMinor: 5000, reason: 'Petty cash returned' }),
    });
    expect(cashIn.status).toBe(201);
    const cashOut = await api(`/api/businesses/${bizAId}/pos/shifts/${shiftId}/cash-movements`, {
      method: 'POST',
      token: cashierToken,
      body: JSON.stringify({ movementType: 'cash_out', amountMinor: 2000, reason: 'Courier fare' }),
    });
    expect(cashOut.status).toBe(201);
    const invalidCashOut = await api(`/api/businesses/${bizAId}/pos/shifts/${shiftId}/cash-movements`, {
      method: 'POST',
      token: cashierToken,
      body: JSON.stringify({ movementType: 'cash_out', amountMinor: 200000, reason: 'Too much cash' }),
    });
    expect(invalidCashOut.status).toBe(409);

    const saveQuote = await api(`/api/businesses/${bizAId}/pos/held-carts`, {
      method: 'POST',
      token: cashierToken,
      body: JSON.stringify({
        branchId,
        recordType: 'quotation',
        customerName: 'Wanjiku Enterprises',
        customerPhone: '+254711000222',
        pricingTier: 'wholesale',
        items: [{ productId, quantity: 3, discountMinor: 0 }],
      }),
    });
    expect(saveQuote.status).toBe(201);
    const quoteId = saveQuote.body.record.id as string;

    expect(saveQuote.body.record.totalMinor).toBe(174000);

    const excessiveDisc = await api(`/api/businesses/${bizAId}/pos/checkout`, {
      method: 'POST',
      token: cashierToken,
      body: JSON.stringify({
        branchId,
        shiftId,
        idempotencyKey: 'idem_excess_disc_1',
        pricingTier: 'retail',
        items: [{ productId, quantity: 1, discountMinor: 25000 }],
        payments: [{ method: 'cash', currencyCode: 'KES', amountMinor: 50000 }],
      }),
    });
    expect(excessiveDisc.status).toBe(403);
    expect(excessiveDisc.body.error).toBe('ADMIN_PIN_REQUIRED:discount');

    const badPin = await api(`/api/businesses/${bizAId}/pos/admin-overrides/authorize`, {
      method: 'POST',
      token: cashierToken,
      body: JSON.stringify({ pin: '0000', action: 'discount', reference: 'idem_excess_disc_1' }),
    });
    expect(badPin.status).toBe(403);
    const discountAuthorization = await api(`/api/businesses/${bizAId}/pos/admin-overrides/authorize`, {
      method: 'POST',
      token: cashierToken,
      body: JSON.stringify({ pin: '2468', action: 'discount', reference: 'idem_excess_disc_1' }),
    });
    expect(discountAuthorization.status).toBe(200);
    const approvedDiscount = await api(`/api/businesses/${bizAId}/pos/checkout`, {
      method: 'POST',
      token: cashierToken,
      body: JSON.stringify({
        branchId,
        shiftId,
        idempotencyKey: 'idem_excess_disc_1',
        pricingTier: 'retail',
        items: [{ productId, quantity: 1, discountMinor: 25000 }],
        payments: [{ method: 'cash', currencyCode: 'KES', amountMinor: 50000 }],
        adminOverrideToken: discountAuthorization.body.token,
      }),
    });
    expect(approvedDiscount.status).toBe(201);
    expect(approvedDiscount.body.sale.paidMinor).toBe(50000);

    const overStock = await api(`/api/businesses/${bizAId}/pos/checkout`, {
      method: 'POST',
      token: cashierToken,
      body: JSON.stringify({
        branchId,
        shiftId,
        idempotencyKey: 'idem_overstock_1',
        pricingTier: 'retail',
        items: [{ productId, quantity: 25, discountMinor: 0 }],
        payments: [{ method: 'cash', currencyCode: 'KES', amountMinor: 2000000 }],
      }),
    });
    expect(overStock.status).toBe(409);

    const checkoutPayload = {
      branchId,
      shiftId,
      idempotencyKey: 'idem_quote_sale_001',
      pricingTier: 'wholesale',
      customerName: 'Wanjiku Enterprises',
      customerPhone: '+254711000222',
      items: [{ productId, quantity: 3, discountMinor: 0 }],
      payments: [
        {
          method: 'cash',
          currencyCode: 'KES',
          amountMinor: 200000,
        },
      ],
      heldCartId: quoteId,
    };

    const unverifiedDigitalPayment = await api(`/api/businesses/${bizAId}/pos/checkout`, {
      method: 'POST',
      token: cashierToken,
      body: JSON.stringify({
        ...checkoutPayload,
        idempotencyKey: 'idem_unverified_digital',
        payments: [
          { method: 'mpesa', currencyCode: 'KES', amountMinor: 150000, referenceCode: 'QWE998123' },
        ],
      }),
    });
    expect(unverifiedDigitalPayment.status).toBe(409);

    const saleRes = await api(`/api/businesses/${bizAId}/pos/checkout`, {
      method: 'POST',
      token: cashierToken,
      body: JSON.stringify(checkoutPayload),
    });
    expect(saleRes.status).toBe(201);
    expect(saleRes.body.duplicatePrevented).toBe(false);
    expect(saleRes.body.sale.totalMinor).toBe(174000);
    expect(saleRes.body.sale.changeMinor).toBe(26000);
    expect(saleRes.body.sale.items[0].taxCategory).toBe('standard');
    const sale1Id = saleRes.body.sale.id as string;
    const saleItem1Id = saleRes.body.sale.items[0].id as string;
    const stockMovement = database
      .prepare('SELECT id FROM stock_movements WHERE reference_code = ? LIMIT 1')
      .get(saleRes.body.sale.receiptNumber) as { id: string };
    expect(() =>
      database.prepare('UPDATE stock_movements SET reason = ? WHERE id = ?').run('tampered', stockMovement.id)
    ).toThrow(/immutable/i);
    expect(() =>
      database.prepare('DELETE FROM stock_movements WHERE id = ?').run(stockMovement.id)
    ).toThrow(/immutable/i);

    const replayRes = await api(`/api/businesses/${bizAId}/pos/checkout`, {
      method: 'POST',
      token: cashierToken,
      body: JSON.stringify(checkoutPayload),
    });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.duplicatePrevented).toBe(true);
    expect(replayRes.body.sale.id).toBe(sale1Id);

    const heldAfter = await api(`/api/businesses/${bizAId}/pos/held-carts`, {
      token: cashierToken,
    });
    expect(heldAfter.body.records).toHaveLength(0);

    const prodsAfterSale = await api(`/api/businesses/${bizAId}/inventory/products`, {
      token: ownerToken,
    });
    expect(prodsAfterSale.body.products[0].totalStock).toBe(6);

    const cashierRefund = await api(`/api/businesses/${bizAId}/pos/sales/${sale1Id}/refund`, {
      method: 'POST',
      token: cashierToken,
      body: JSON.stringify({
        refundType: 'refund',
        paymentMethod: 'cash',
        reason: 'Customer changed mind',
        restockItems: true,
        items: [{ saleItemId: saleItem1Id, quantity: 1 }],
      }),
    });
    expect(cashierRefund.status).toBe(403);

    const cashierVoid = await api(`/api/businesses/${bizAId}/pos/sales/${sale1Id}/void`, {
      method: 'POST',
      token: cashierToken,
      body: JSON.stringify({ reason: 'Test void attempt' }),
    });
    expect(cashierVoid.status).toBe(403);

    const ownerRefund = await api(`/api/businesses/${bizAId}/pos/sales/${sale1Id}/refund`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        refundType: 'refund',
        paymentMethod: 'cash',
        reason: '1 pack returned unopened',
        restockItems: true,
        items: [{ saleItemId: saleItem1Id, quantity: 1 }],
      }),
    });
    expect(ownerRefund.status).toBe(201);
    expect(ownerRefund.body.sale.status).toBe('partially_refunded');
    expect(ownerRefund.body.sale.refundedTotalMinor).toBe(58000);

    const prodsAfterRefund = await api(`/api/businesses/${bizAId}/inventory/products`, {
      token: ownerToken,
    });
    expect(prodsAfterRefund.body.products[0].totalStock).toBe(7);

    const overview = await api(`/api/businesses/${bizAId}/pos/overview`, {
      token: ownerToken,
    });
    expect(overview.status).toBe(200);
    expect(overview.body.transactionCount).toBe(2);
    expect(overview.body.totalSalesMinor).toBe(145000);
    expect(overview.body.topSellingProducts[0].unitsSold).toBe(3);
    expect(overview.body.branchPerformance[0].revenueMinor).toBe(145000);

    const closeShift = await api(`/api/businesses/${bizAId}/pos/shifts/${shiftId}/close`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        countedCashMinor: 248000,
        notes: 'Balanced drawer',
      }),
    });
    expect(closeShift.status).toBe(200);
    expect(closeShift.body.expectedCashMinor).toBe(248000);
    expect(closeShift.body.varianceMinor).toBe(0);
    expect(closeShift.body.report.cashInMinor).toBe(5000);
    expect(closeShift.body.report.cashOutMinor).toBe(2000);
    expect(closeShift.body.report.cashRefundsMinor).toBe(58000);

    const ownerShift = await api(`/api/businesses/${bizAId}/pos/shifts/open`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({ branchId, openingFloatMinor: 0 }),
    });
    expect(ownerShift.status).toBe(201);
    const sale2 = await api(`/api/businesses/${bizAId}/pos/checkout`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        branchId,
        shiftId: ownerShift.body.shift.id,
        idempotencyKey: 'idem_void_target_002',
        pricingTier: 'retail',
        items: [{ productId, quantity: 2, discountMinor: 0 }],
        payments: [{ method: 'cash', currencyCode: 'KES', amountMinor: 116000 }],
      }),
    });
    expect(sale2.status).toBe(201);
    const sale2Id = sale2.body.sale.id as string;

    const voidAuthorization = await api(`/api/businesses/${bizAId}/pos/admin-overrides/authorize`, {
      method: 'POST',
      token: cashierToken,
      body: JSON.stringify({ pin: '2468', action: 'void', reference: sale2Id }),
    });
    expect(voidAuthorization.status).toBe(200);
    const voidRes = await api(`/api/businesses/${bizAId}/pos/sales/${sale2Id}/void`, {
      method: 'POST',
      token: cashierToken,
      body: JSON.stringify({
        reason: 'Wrong item billed',
        adminOverrideToken: voidAuthorization.body.token,
      }),
    });
    expect(voidRes.status).toBe(200);
    expect(voidRes.body.sale.status).toBe('voided');

    const prodsAfterVoid = await api(`/api/businesses/${bizAId}/inventory/products`, {
      token: ownerToken,
    });
    expect(prodsAfterVoid.body.products[0].totalStock).toBe(7);

    const sale3 = await api(`/api/businesses/${bizAId}/pos/checkout`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        branchId,
        shiftId: ownerShift.body.shift.id,
        idempotencyKey: 'idem_refund_override_003',
        pricingTier: 'retail',
        items: [{ productId, quantity: 1 }],
        payments: [{ method: 'cash', currencyCode: 'KES', amountMinor: 58000 }],
      }),
    });
    expect(sale3.status).toBe(201);
    const sale3Id = sale3.body.sale.id as string;
    const refundAuthorization = await api(`/api/businesses/${bizAId}/pos/admin-overrides/authorize`, {
      method: 'POST',
      token: cashierToken,
      body: JSON.stringify({ pin: '2468', action: 'refund', reference: sale3Id }),
    });
    expect(refundAuthorization.status).toBe(200);
    const pinRefund = await api(`/api/businesses/${bizAId}/pos/sales/${sale3Id}/refund`, {
      method: 'POST',
      token: cashierToken,
      body: JSON.stringify({
        refundType: 'refund',
        paymentMethod: 'cash',
        reason: 'Supervisor approved return',
        restockItems: true,
        items: [{ saleItemId: sale3.body.sale.items[0].id, quantity: 1 }],
        adminOverrideToken: refundAuthorization.body.token,
      }),
    });
    expect(pinRefund.status).toBe(201);

    const crossTenantOverview = await api(`/api/businesses/${bizAId}/pos/overview`, {
      token: otherToken,
    });
    expect(crossTenantOverview.status).toBe(403);

    database.exec('SAVEPOINT mpesa_reference_uniqueness_test;');
    const insertMpesa = database.prepare(`
      INSERT INTO sale_payments (
        id, sale_id, business_id, method, currency_code, amount_minor,
        exchange_rate, base_equivalent_minor, reference_code, status, created_at
      ) VALUES (?, ?, ?, 'mpesa', 'KES', 1, 1, 1, ?, 'pending', ?)
    `);
    insertMpesa.run('mpesa_test_1', sale1Id, bizAId, 'UNIQUE-TEST-1', new Date().toISOString());
    expect(() =>
      insertMpesa.run('mpesa_test_2', sale1Id, bizAId, 'UNIQUE-TEST-1', new Date().toISOString())
    ).toThrow(/unique/i);
    database.exec('ROLLBACK TO mpesa_reference_uniqueness_test; RELEASE mpesa_reference_uniqueness_test;');
  });
});
