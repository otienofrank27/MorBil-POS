// @vitest-environment node
import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiApp } from '../server/src/app';
import { createSqliteDatabase } from '../server/src/database/sqlite';

describe('Phase 5 Business Operations, Hospitality, Pharmacy & RBAC API integration', () => {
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

  it('verifies customers, credit checkout, repayments, expenses->net profit, branches/warehouses, staff attendance/registers/reset, restaurant/hotel/pharmacy & RBAC', async () => {

    const regOwner = await api('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({
        email: 'p5-owner@morbil.test',
        fullName: 'Grace Njeri',
        password: 'Password123',
        pin: '8642',
        businessName: 'Apex Multi-Ops',
        category: 'other',
        branchName: 'HQ Branch',
        country: 'Kenya',
        baseCurrencyCode: 'KES',
        enabledModules: [
          'retail_pos',
          'restaurant_tables',
          'hotel_rooms',
          'pharmacy_rx',
          'credit_accounts',
        ],
      }),
    });
    expect(regOwner.status).toBe(201);
    const ownerToken = regOwner.body.token as string;
    const ownerUserId = regOwner.body.user.id as string;
    const bizId = regOwner.body.activeBusinessId as string;
    const hqBranchId = regOwner.body.businesses[0].branches[0].id as string;

    const regOtherBusiness = await api('/api/businesses', {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        businessName: 'Rival Corp',
        category: 'retail',
        branchName: 'Main',
        country: 'Kenya',
        baseCurrencyCode: 'KES',
        enabledModules: ['retail_pos'],
      }),
    });
    expect(regOtherBusiness.status).toBe(201);
    const otherBizId = regOtherBusiness.body.business.businessId as string;
    const otherBranchId = regOtherBusiness.body.business.branches[0].id as string;
    const addOtherAdmin = await api(`/api/businesses/${otherBizId}/members`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        email: 'p5-other@morbil.test',
        fullName: 'Rival Admin',
        password: 'Password123',
        pin: '8765',
        roleId: 'role_business_administrator',
        branchId: otherBranchId,
      }),
    });
    expect(addOtherAdmin.status).toBe(201);
    const otherLogin = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'p5-other@morbil.test', password: 'Password123' }),
    });
    expect(otherLogin.status).toBe(200);
    const otherToken = otherLogin.body.token as string;

    const addCashier = await api(`/api/businesses/${bizId}/members`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        email: 'p5-cashier@morbil.test',
        fullName: 'Peter Kamau',
        password: 'Password123',
        pin: '1234',
        roleId: 'role_cashier',
        branchId: hqBranchId,
      }),
    });
    expect(addCashier.status).toBe(201);
    const cashierMemberId = addCashier.body.memberId as string;
    const cashierUserId = addCashier.body.userId as string;

    const loginCashier = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'p5-cashier@morbil.test', password: 'Password123' }),
    });
    expect(loginCashier.status).toBe(200);
    const cashierToken = loginCashier.body.token as string;

    const addBranch = await api(`/api/businesses/${bizId}/branches`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({ branchName: 'Westlands Annex', address: 'Waiyaki Way' }),
    });
    expect(addBranch.status).toBe(201);
    const annexBranchId = addBranch.body.branchId as string;

    const editBranch = await api(`/api/businesses/${bizId}/branches/${annexBranchId}`, {
      method: 'PATCH',
      token: ownerToken,
      body: JSON.stringify({
        branchName: 'Westlands Flagship',
        managerUserId: ownerUserId,
        phone: '+254700111222',
      }),
    });
    expect(editBranch.status).toBe(200);

    const createWh = await api(`/api/businesses/${bizId}/operations/warehouses`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        warehouseName: 'Central Cold Room',
        warehouseCode: 'WH-COLD',
        branchId: hqBranchId,
      }),
    });
    expect(createWh.status).toBe(201);

    const reassign = await api(`/api/businesses/${bizId}/members/${cashierMemberId}`, {
      method: 'PATCH',
      token: ownerToken,
      body: JSON.stringify({ branchId: annexBranchId }),
    });
    expect(reassign.status).toBe(200);

    const clockIn = await api(`/api/businesses/${bizId}/operations/attendance/clock-in`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({ branchId: annexBranchId, notes: 'Morning opening' }),
    });
    expect(clockIn.status).toBe(201);
    const attId = clockIn.body.attendanceId as string;

    const clockOut = await api(`/api/businesses/${bizId}/operations/attendance/${attId}/clock-out`, {
      method: 'POST',
      token: ownerToken,
    });
    expect(clockOut.status).toBe(200);

    const createReg = await api(`/api/businesses/${bizId}/operations/registers`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        branchId: hqBranchId,
        registerName: 'Till Alpha',
        registerCode: 'REG-A1',
        assignedUserId: cashierUserId,
      }),
    });
    expect(createReg.status).toBe(201);

    const cashierResetDeny = await api(
      `/api/businesses/${bizId}/members/${cashierMemberId}/reset-password`,
      {
        method: 'POST',
        token: cashierToken,
        body: JSON.stringify({ newPassword: 'NewPassword99' }),
      }
    );
    expect(cashierResetDeny.status).toBe(403);

    const ownerReset = await api(
      `/api/businesses/${bizId}/members/${cashierMemberId}/reset-password`,
      {
        method: 'POST',
        token: ownerToken,
        body: JSON.stringify({ newPassword: 'NewPassword99' }),
      }
    );
    expect(ownerReset.status).toBe(200);

    const staleAttempt = await api(`/api/businesses/${bizId}/operations/customers`, {
      token: cashierToken,
    });
    expect(staleAttempt.status).toBe(401);

    const reloginCashier = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'p5-cashier@morbil.test', password: 'NewPassword99' }),
    });
    expect(reloginCashier.status).toBe(200);
    const freshCashierToken = reloginCashier.body.token as string;

    const cashierCreditDeny = await api(`/api/businesses/${bizId}/operations/customers`, {
      method: 'POST',
      token: freshCashierToken,
      body: JSON.stringify({ fullName: 'Denied Credit', creditLimitMinor: 10000 }),
    });
    expect(cashierCreditDeny.status).toBe(403);

    const createCus = await api(`/api/businesses/${bizId}/operations/customers`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        fullName: 'Amina Corporate Ltd',
        customerCode: 'CUS-VIP-1',
        phone: '+254712345678',
        category: 'vip',
        customerGroup: 'Trade Tier A',
        creditLimitMinor: 60000,
        defaultDiscountBps: 500,
      }),
    });
    expect(createCus.status).toBe(201);
    const customerId = createCus.body.customer.id as string;

    const crossCus = await api(`/api/businesses/${bizId}/operations/customers`, {
      token: otherToken,
    });
    expect(crossCus.status).toBe(403);

    const prodRes = await api(`/api/businesses/${bizId}/inventory/products`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        name: 'Amoxicillin 500mg Pack',
        sku: 'AMX-500',
        costMinor: 20000,
        sellingPriceMinor: 50000,
        taxRateBps: 0,
        openingQuantity: 20,
        openingBranchId: hqBranchId,
        trackBatches: true,
        batchNumber: 'BATCH-VALID-1',
        expiryDate: '2029-12-31',
      }),
    });
    expect(prodRes.status).toBe(201);
    const productId = prodRes.body.productId as string;

    const cashierReturnedToHq = await api(
      `/api/businesses/${bizId}/members/${cashierMemberId}`,
      {
        method: 'PATCH',
        token: ownerToken,
        body: JSON.stringify({ branchId: hqBranchId }),
      }
    );
    expect(cashierReturnedToHq.status).toBe(200);

    const cashierShift = await api(`/api/businesses/${bizId}/pos/shifts/open`, {
      method: 'POST',
      token: freshCashierToken,
      body: JSON.stringify({ branchId: hqBranchId, openingFloatMinor: 0 }),
    });
    expect(cashierShift.status).toBe(201);
    const shiftId = cashierShift.body.shift.id as string;

    const overLimitCheckout = await api(`/api/businesses/${bizId}/pos/checkout`, {
      method: 'POST',
      token: freshCashierToken,
      body: JSON.stringify({
        branchId: hqBranchId,
        shiftId,
        idempotencyKey: 'p5_over_limit_1',
        pricingTier: 'retail',
        customerId,
        items: [{ productId, quantity: 2 }],
        payments: [
          {
            method: 'customer_credit',
            currencyCode: 'KES',
            amountMinor: 100000,
          },
        ],
      }),
    });
    expect(overLimitCheckout.status).toBe(403);

    const creditSale = await api(`/api/businesses/${bizId}/pos/checkout`, {
      method: 'POST',
      token: freshCashierToken,
      body: JSON.stringify({
        branchId: hqBranchId,
        shiftId,
        idempotencyKey: 'p5_credit_sale_1',
        pricingTier: 'retail',
        customerId,
        items: [{ productId, quantity: 1 }],
        payments: [
          { method: 'cash', currencyCode: 'KES', amountMinor: 10000 },
          { method: 'customer_credit', currencyCode: 'KES', amountMinor: 40000 },
        ],
      }),
    });
    expect(creditSale.status).toBe(201);

    const stmt1 = await api(`/api/businesses/${bizId}/operations/customers/${customerId}/statement`, {
      token: ownerToken,
    });
    expect(stmt1.status).toBe(200);
    expect(stmt1.body.customer.outstandingBalanceMinor).toBe(40000);
    expect(stmt1.body.customer.loyaltyPoints).toBe(10);
    expect(stmt1.body.purchases.length).toBe(1);

    const repay = await api(
      `/api/businesses/${bizId}/operations/customers/${customerId}/repayments`,
      {
        method: 'POST',
        token: ownerToken,
        body: JSON.stringify({
          amountMinor: 15000,
          paymentMethod: 'mpesa',
          referenceCode: 'QWE998123',
        }),
      }
    );
    expect(repay.status).toBe(201);
    expect(repay.body.outstandingBalanceMinor).toBe(25000);

    const expCat = await api(`/api/businesses/${bizId}/operations/expense-categories`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({ name: 'Utilities' }),
    });
    expect(expCat.status).toBe(201);

    const createExp = await api(`/api/businesses/${bizId}/operations/expenses`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        branchId: hqBranchId,
        categoryId: expCat.body.category.id,
        title: 'Electricity Token',
        amountMinor: 10000,
        paymentMethod: 'mpesa',
        expenseDate: new Date().toISOString().slice(0, 10),
        autoApprove: false,
      }),
    });
    expect(createExp.status).toBe(201);
    expect(createExp.body.status).toBe('pending');

    const approveDeny = await api(
      `/api/businesses/${bizId}/operations/expenses/${createExp.body.expenseId}/decision`,
      {
        method: 'POST',
        token: freshCashierToken,
        body: JSON.stringify({ decision: 'approved' }),
      }
    );
    expect(approveDeny.status).toBe(403);

    const approveOk = await api(
      `/api/businesses/${bizId}/operations/expenses/${createExp.body.expenseId}/decision`,
      {
        method: 'POST',
        token: ownerToken,
        body: JSON.stringify({ decision: 'approved' }),
      }
    );
    expect(approveOk.status).toBe(200);

    const posOverview = await api(`/api/businesses/${bizId}/pos/overview`, {
      token: ownerToken,
    });
    expect(posOverview.status).toBe(200);
    expect(posOverview.body.grossProfitMinor).toBe(30000);
    expect(posOverview.body.totalExpensesMinor).toBe(10000);
    expect(posOverview.body.netProfitMinor).toBe(20000);
    expect(posOverview.body.pendingCustomerPaymentsMinor).toBe(25000);

    const branchOverview = await api(`/api/businesses/${bizId}/operations/branches/overview`, {
      token: ownerToken,
    });
    expect(branchOverview.status).toBe(200);
    expect(branchOverview.body.branches.length).toBe(2);
    expect(branchOverview.body.warehouses.length).toBe(1);

    const tblRes = await api(`/api/businesses/${bizId}/vertical/restaurant/tables`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        branchId: hqBranchId,
        tableNumber: 'T-01',
        area: 'Patio',
        capacity: 4,
        assignedWaiterUserId: cashierUserId,
      }),
    });
    expect(tblRes.status).toBe(201);
    const tableId = tblRes.body.tableId as string;

    const kdsOrder = await api(`/api/businesses/${bizId}/vertical/restaurant/orders`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        branchId: hqBranchId,
        orderType: 'dine_in',
        tableId,
        serviceChargeMinor: 5000,
        splitCount: 2,
        items: [{ name: 'Nyama Choma Platter', unitPriceMinor: 150000, quantity: 1 }],
      }),
    });
    expect(kdsOrder.status).toBe(201);
    expect(kdsOrder.body.totalMinor).toBe(155000);

    const billOrder = await api(
      `/api/businesses/${bizId}/vertical/restaurant/orders/${kdsOrder.body.orderId}`,
      {
        method: 'PATCH',
        token: ownerToken,
        body: JSON.stringify({ status: 'billed' }),
      }
    );
    expect(billOrder.status).toBe(200);

    const restOverview = await api(`/api/businesses/${bizId}/vertical/restaurant/overview`, {
      token: ownerToken,
    });
    expect(restOverview.body.tables[0].status).toBe('available');

    const roomRes = await api(`/api/businesses/${bizId}/vertical/hotel/rooms`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        branchId: hqBranchId,
        roomNumber: '204',
        roomType: 'Deluxe King',
        nightlyRateMinor: 800000,
      }),
    });
    expect(roomRes.status).toBe(201);
    const roomId = roomRes.body.roomId as string;

    const hResv = await api(`/api/businesses/${bizId}/vertical/hotel/reservations`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        branchId: hqBranchId,
        roomId,
        guestName: 'Dr. Collins Mwangi',
        checkInDate: '2026-06-01',
        checkOutDate: '2026-06-03',
      }),
    });
    expect(hResv.status).toBe(201);
    const hotelResvId = hResv.body.reservationId as string;

    const checkInRes = await api(
      `/api/businesses/${bizId}/vertical/hotel/reservations/${hotelResvId}/check-in`,
      { method: 'POST', token: ownerToken }
    );
    expect(checkInRes.status).toBe(200);
    expect(checkInRes.body.nights).toBe(2);
    expect(checkInRes.body.roomChargeMinor).toBe(1600000);

    const addFolio = await api(
      `/api/businesses/${bizId}/vertical/hotel/reservations/${hotelResvId}/charges`,
      {
        method: 'POST',
        token: ownerToken,
        body: JSON.stringify({
          description: 'Mini-bar water & snacks',
          chargeType: 'minibar',
          amountMinor: 50000,
        }),
      }
    );
    expect(addFolio.status).toBe(201);

    const unsettledOut = await api(
      `/api/businesses/${bizId}/vertical/hotel/reservations/${hotelResvId}/check-out`,
      {
        method: 'POST',
        token: ownerToken,
        body: JSON.stringify({ settlePaymentMinor: 100000 }),
      }
    );
    expect(unsettledOut.status).toBe(200);

    const settledOut = await api(
      `/api/businesses/${bizId}/vertical/hotel/reservations/${hotelResvId}/check-out`,
      {
        method: 'POST',
        token: ownerToken,
        body: JSON.stringify({ settlePaymentMinor: 1650000 }),
      }
    );
    expect(settledOut.status).toBe(409);

    const medRes = await api(`/api/businesses/${bizId}/vertical/pharmacy/medicines`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        productId,
        genericName: 'Amoxicillin Trihydrate',
        brandName: 'Amoxil',
        dosageForm: 'Capsule',
        strength: '500mg',
        requiresPrescription: true,
      }),
    });
    expect(medRes.status).toBe(201);

    const expiredBatchAdj = await api(`/api/businesses/${bizId}/inventory/stock/adjust`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        productId,
        branchId: hqBranchId,
        movementType: 'purchase_receipt',
        quantity: 5,
        batchNumber: 'BATCH-EXPIRED',
        expiryDate: '2020-01-01',
      }),
    });
    expect(expiredBatchAdj.status).toBe(201);

    const batchesRes = await api(`/api/businesses/${bizId}/inventory/batches`, {
      token: ownerToken,
    });
    const expiredBatch = batchesRes.body.batches.find(
      (b: { batchNumber: string }) => b.batchNumber === 'BATCH-EXPIRED'
    );
    const validBatch = batchesRes.body.batches.find(
      (b: { batchNumber: string }) => b.batchNumber === 'BATCH-VALID-1'
    );

    const blockedDispense = await api(
      `/api/businesses/${bizId}/vertical/pharmacy/prescriptions`,
      {
        method: 'POST',
        token: ownerToken,
        body: JSON.stringify({
          branchId: hqBranchId,
          patientName: 'Mary Wanjiku',
          prescriberName: 'Dr. Otieno',
          productId,
          batchId: expiredBatch.id,
          quantityDispensed: 2,
        }),
      }
    );
    expect(blockedDispense.status).toBe(409);

    const validDispense = await api(`/api/businesses/${bizId}/vertical/pharmacy/prescriptions`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        branchId: hqBranchId,
        rxNumber: 'RX-2026-001',
        patientName: 'Mary Wanjiku',
        prescriberName: 'Dr. Otieno',
        prescriberLicense: 'KMPDC-992',
        productId,
        batchId: validBatch.id,
        quantityDispensed: 3,
      }),
    });
    expect(validDispense.status).toBe(201);

    const prodsAfter = await api(`/api/businesses/${bizId}/inventory/products`, {
      token: ownerToken,
    });
    expect(prodsAfter.body.products[0].totalStock).toBe(21);
  });
});
