// @vitest-environment node
import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApiApp } from '../server/src/app';
import { createSqliteDatabase } from '../server/src/database/sqlite';
import { createBarcodeInputController } from '../src/services/hardware/barcodeInputService';
import {
  computeEanUpcCheckDigit,
  detectBarcodeFormat,
  generateCode128Value,
  generateEan13Barcode,
  isDuplicateBarcodeInBusiness,
  validateBarcodeValue,
  verifyEanUpcCheckDigit,
} from '../src/services/hardware/barcodeScannerService';
import { DEFAULT_PRINTER_SETTINGS, DEFAULT_SCANNER_SETTINGS } from '../src/services/hardware/hardwareSettingsService';
import {
  buildEscposReceiptBytes,
  formatReceiptTextLines,
  type EscposReceiptPayloadInput,
} from '../src/services/hardware/printerService';
import {
  buildTestReceiptEscposInput,
  printSaleReceipt,
  verifySalePaymentsSafeForPaidReceipt,
} from '../src/services/hardware/receiptPrintService';
import type { ProductRecord, SaleRecord } from '../src/types/pos';
import { findProductByScanCode } from '../src/utils/posCheckout';

describe('Barcode Scanner, ESC/POS Formatting & Payment Safety Unit Tests', () => {
  it('validates and detects EAN-13, EAN-8, UPC-A, Code 128, Code 39, and rejects malformed inputs', () => {
    const generatedEan = generateEan13Barcode('SKU1042');
    expect(generatedEan).toMatch(/^\d{13}$/);
    expect(verifyEanUpcCheckDigit(generatedEan)).toBe(true);
    expect(detectBarcodeFormat(generatedEan)).toBe('EAN13');

    const badEan = `${generatedEan.slice(0, 12)}${(Number(generatedEan[12]) + 1) % 10}`;
    expect(validateBarcodeValue(badEan, 'EAN13').valid).toBe(false);

    const ean8Body = '9638507';
    const ean8 = `${ean8Body}${computeEanUpcCheckDigit(ean8Body)}`;
    expect(validateBarcodeValue(ean8, 'EAN8').valid).toBe(true);

    const upcaBody = '03600029145';
    const upca = `${upcaBody}${computeEanUpcCheckDigit(upcaBody)}`;
    expect(validateBarcodeValue(upca, 'UPCA').valid).toBe(true);

    const code128 = generateCode128Value('coffee-250g');
    expect(code128.startsWith('MB-COFFEE-250G-')).toBe(true);
    expect(validateBarcodeValue(code128, 'CODE128').valid).toBe(true);

    expect(validateBarcodeValue('A', 'AUTO', 3).valid).toBe(false);
    expect(validateBarcodeValue('BAD\x00CODE', 'AUTO', 3).valid).toBe(true);
    expect(validateBarcodeValue('   ', 'AUTO', 3).valid).toBe(false);
    expect(validateBarcodeValue('non-ascii-é', 'AUTO', 3).valid).toBe(false);
  });

  it('processes fast HID scanner bursts with Enter or Tab suffix, enforces cooldown, and preserves normal input typing', () => {
    const scans: string[] = [];
    const invalid: string[] = [];

    const controller = createBarcodeInputController({
      settings: {
        ...DEFAULT_SCANNER_SETTINGS,
        suffixMode: 'EnterOrTab',
        maxInterKeyDelayMs: 65,
        minBarcodeLength: 4,
        duplicateCooldownMs: 500,
      },
      attachGlobalListener: false,
      onScan: (payload) => scans.push(payload.code),
      onInvalidScan: (_raw, reason) => invalid.push(reason),
    });

    const simulateScan = (
      code: string,
      suffix: 'Enter' | 'Tab',
      stepMs: number,
      target?: EventTarget | null
    ) => {
      let t = 1000;
      for (const ch of code) {
        controller.processKeyEvent({ key: ch, timeStamp: t, target });
        t += stepMs;
      }
      return controller.processKeyEvent({
        key: suffix,
        timeStamp: t,
        target,
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
      });
    };

    const handled1 = simulateScan('616110000101', 'Enter', 10);
    expect(handled1).toBe(true);
    expect(scans).toEqual(['616110000101']);

    const handledDup = simulateScan('616110000101', 'Enter', 10);
    expect(handledDup).toBe(true);
    expect(scans).toEqual(['616110000101']);

    const handled2 = simulateScan('MB-TAB-9988', 'Tab', 12);
    expect(handled2).toBe(true);
    expect(scans).toEqual(['616110000101', 'MB-TAB-9988']);

    const fakeNormalInput = { tagName: 'INPUT', dataset: {}, isContentEditable: false };
    const prevHtmlElement = (globalThis as Record<string, unknown>).HTMLElement;
    class FakeHtmlElement {
      tagName = 'INPUT';
      dataset: Record<string, string> = {};
      isContentEditable = false;
    }
    (globalThis as Record<string, unknown>).HTMLElement = FakeHtmlElement;
    try {
      const normalTarget = new FakeHtmlElement() as unknown as EventTarget;
      const handledHuman = simulateScan('customer-note', 'Enter', 180, normalTarget);
      expect(handledHuman).toBe(false);
      expect(scans).toHaveLength(2);

      const scannerFake = new FakeHtmlElement();
      scannerFake.dataset.barcodeInput = 'true';
      const handledScannerInput = simulateScan(
        '8901234567893',
        'Enter',
        15,
        scannerFake as unknown as EventTarget
      );
      expect(handledScannerInput).toBe(true);
      expect(scans).toEqual(['616110000101', 'MB-TAB-9988', '8901234567893']);

      simulateScan('12', 'Enter', 10);
      expect(invalid.length).toBeGreaterThan(0);
    } finally {
      if (prevHtmlElement === undefined) {
        delete (globalThis as Record<string, unknown>).HTMLElement;
      } else {
        (globalThis as Record<string, unknown>).HTMLElement = prevHtmlElement;
      }
      controller.dispose();
    }
    void fakeNormalInput;
  });

  it('matches primary, variation, and additional multi-barcodes and detects duplicates', () => {
    const products: ProductRecord[] = [
      {
        id: 'prod_1',
        name: 'Fresh Milk',
        sku: 'MLK-500',
        barcode: '616100000001',
        categoryId: null,
        categoryName: 'Dairy',
        supplierId: null,
        supplierName: '',
        unit: 'pack',
        description: '',
        costMinor: 4000,
        sellingPriceMinor: 6500,
        wholesalePriceMinor: 5500,
        taxRateBps: 1600,
        taxCategory: 'standard',
        reorderLevel: 10,
        trackBatches: false,
        hasVariations: true,
        variants: [
          {
            id: 'var_500',
            variantName: '500ml Pouch',
            sku: 'MLK-500-PCH',
            barcode: '616100000002',
            costMinor: 4000,
            sellingPriceMinor: 6500,
            wholesalePriceMinor: 5500,
          },
        ],
        additionalBarcodes: [
          {
            id: 'pb_1',
            productId: 'prod_1',
            variantId: 'var_500',
            barcode: 'CASE-MLK-12X500',
            format: 'CODE128',
            label: 'Carton 12-pack',
            isPrimary: false,
            createdAt: new Date().toISOString(),
          },
        ],
        branchStocks: [],
        totalStock: 20,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ];

    const extraMatch = findProductByScanCode(products, 'CASE-MLK-12X500');
    expect(extraMatch?.product.id).toBe('prod_1');
    expect(extraMatch?.variant?.id).toBe('var_500');

    expect(isDuplicateBarcodeInBusiness(products, 'CASE-MLK-12X500').duplicate).toBe(true);
    expect(isDuplicateBarcodeInBusiness(products, '616100000002', 'prod_1').duplicate).toBe(false);
    expect(isDuplicateBarcodeInBusiness(products, '999999999999').duplicate).toBe(false);
  });

  it('builds valid 58mm and 80mm ESC/POS byte streams with cut and optional cash drawer commands', () => {
    const basePayload: EscposReceiptPayloadInput = {
      headerTitle: 'CASH SALE RECEIPT',
      businessName: 'Savanna Mart Ltd',
      businessContactLines: ['Kimathi Street, Nairobi', '+254700111222'],
      branchName: 'CBD Flagship',
      documentTitle: 'CASH SALE RECEIPT',
      documentNumber: 'RCP-10045',
      controlUnitInvoiceNumber: 'CU-INV-202600145',
      qrVerificationCode: 'QR-VERIFY-87431',
      dateTimeLabel: '2026-12-15 10:15',
      cashierName: 'Jane Wanjiku',
      customerName: 'Daniel Mwangi',
      customerPhone: '+254722333444',
      items: [
        {
          name: 'Arabica Roast Coffee Beans 500g',
          quantity: 2,
          unitPriceFormatted: 'KES 450.00',
          lineTotalFormatted: 'KES 900.00',
          discountFormatted: 'KES 50.00',
        },
      ],
      summaryLines: [
        { label: 'Subtotal:', value: 'KES 900.00' },
        { label: 'Tax:', value: 'KES 124.14' },
        { label: 'TOTAL:', value: 'KES 850.00', emphasized: true },
        { label: 'Change Given:', value: 'KES 150.00' },
      ],
      paymentLines: [
        { label: 'MPESA', value: 'KES 500.00', reference: 'UA49XYZ90' },
        { label: 'CASH', value: 'KES 500.00' },
      ],
      footerText: 'Goods once sold are subject to return policy.',
      paperWidth: '58mm',
      openCashDrawer: true,
    };

    const lines58 = formatReceiptTextLines(basePayload);
    expect(lines58.every((line) => line.length <= 32)).toBe(true);

    const lines80 = formatReceiptTextLines({ ...basePayload, paperWidth: '80mm' });
    expect(lines80.every((line) => line.length <= 42)).toBe(true);
    expect(lines80.some((l) => l.includes('RCP-10045'))).toBe(true);
    expect(lines80.some((l) => l.includes('UA49XYZ90'))).toBe(true);
    expect(lines80.some((l) => l.includes('CU-INV-202600145'))).toBe(true);
    expect(lines80.some((l) => l.includes('QR-VERIFY-87431'))).toBe(true);

    const largeReceipt = formatReceiptTextLines({
      ...basePayload,
      businessName: 'Savanna Mart',
      fontSize: 'large',
      headerAlignment: 'right',
    });
    expect(largeReceipt.every((line) => line.length <= 16)).toBe(true);
    expect(largeReceipt[0].trim()).toBe('SAVANNA MART');
    expect(largeReceipt[0].indexOf('SAVANNA')).toBeGreaterThan(0);

    const bytes = buildEscposReceiptBytes({ ...basePayload, paperWidth: '80mm' });

    expect(bytes[0]).toBe(0x1b);
    expect(bytes[1]).toBe(0x40);

    const len = bytes.length;
    expect(Array.from(bytes.slice(len - 5))).toEqual([0x1b, 0x70, 0x00, 0x19, 0xfa]);
    expect(Array.from(bytes.slice(len - 9, len - 5))).toEqual([0x1d, 0x56, 0x42, 0x00]);
  });

  it('blocks paid receipt printing when M-Pesa or payment verification is pending or failed', async () => {
    const pendingSale: SaleRecord = {
      id: 'sale_pending_1',
      branchId: 'brn_1',
      branchName: 'CBD',
      shiftId: null,
      cashierUserId: 'usr_1',
      cashierName: 'Cashier',
      customerName: 'Walk-in Customer',
      customerPhone: '',
      receiptNumber: 'RCP-PENDING-1',
      idempotencyKey: 'idem_pending_1',
      controlUnitInvoiceNumber: '',
      qrVerificationCode: '',
      status: 'completed',
      pricingTier: 'retail',
      currencyCode: 'KES',
      subtotalMinor: 50000,
      itemDiscountTotalMinor: 0,
      cartDiscountMinor: 0,
      serviceChargeMinor: 0,
      taxTotalMinor: 0,
      totalMinor: 50000,
      costTotalMinor: 30000,
      paidMinor: 50000,
      creditDueMinor: 0,
      changeMinor: 0,
      refundedTotalMinor: 0,
      notes: '',
      voidReason: '',
      items: [],
      payments: [
        {
          id: 'pay_1',
          method: 'mpesa',
          currencyCode: 'KES',
          amountMinor: 50000,
          exchangeRate: 1,
          baseEquivalentMinor: 50000,
          referenceCode: 'STK-WAIT',
          status: 'pending',
          createdAt: new Date().toISOString(),
        },
      ],
      refunds: [],
      createdAt: new Date().toISOString(),
    };

    const check = verifySalePaymentsSafeForPaidReceipt(pendingSale);
    expect(check.safe).toBe(false);
    expect(check.reason).toContain('pending');

    const res = await printSaleReceipt(pendingSale, {
      businessId: 'biz_test',
      businessProfile: null,
      currencyCode: 'KES',
      settings: { ...DEFAULT_PRINTER_SETTINGS, defaultPrinterName: 'EPSON-TM-T20' },
    });
    expect(res.ok).toBe(false);
    expect(res.error).toContain('pending');
  });

  it('applies receipt display settings to the test receipt preview', () => {
    const input = buildTestReceiptEscposInput({
      businessId: 'biz_test',
      businessProfile: null,
      currencyCode: 'KES',
      settings: {
        ...DEFAULT_PRINTER_SETTINGS,
        showCashier: false,
        showCustomer: false,
        showTaxBreakdown: false,
        showPaymentDetails: false,
        showAmountReceived: false,
        showChange: true,
        returnPolicyText: 'Keep your receipt for returns.',
      },
    });
    const lines = formatReceiptTextLines(input);
    expect(lines.some((line) => line.includes('Cashier:'))).toBe(false);
    expect(lines.some((line) => line.includes('Customer:'))).toBe(false);
    expect(lines.some((line) => line.includes('Tax (16%)'))).toBe(false);
    expect(lines.some((line) => line.includes('Amount Received'))).toBe(false);
    expect(lines.some((line) => line.includes('Change Given'))).toBe(true);
    expect(lines.some((line) => line.includes('Keep your receipt'))).toBe(true);
  });
});

describe('Hardware Settings, Multi-Barcode & Print Safety API Integration', () => {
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

  it('enforces business-scoped duplicate barcodes, multi-barcode preservation, hardware settings persistence, and print-failure safety', async () => {

    const regA = await api('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({
        email: 'hw-owner@morbil.test',
        fullName: 'Hardware Owner',
        password: 'Password123',
        pin: '8642',
        businessName: 'Apex Hardware Mart',
        category: 'supermarket',
        branchName: 'HQ Branch',
        country: 'Kenya',
        baseCurrencyCode: 'KES',
        enabledModules: ['retail_pos'],
      }),
    });
    expect(regA.status).toBe(201);
    const ownerToken = regA.body.token as string;
    const bizAId = regA.body.activeBusinessId as string;
    const branchId = regA.body.businesses[0].branches[0].id as string;

    const regB = await api('/api/businesses', {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        businessName: 'Coastal Traders',
        category: 'retail',
        branchName: 'Mombasa',
        country: 'Kenya',
        baseCurrencyCode: 'KES',
        enabledModules: ['retail_pos'],
      }),
    });
    expect(regB.status).toBe(201);
    const otherToken = ownerToken;
    const bizBId = regB.body.business.businessId as string;
    const branchBId = regB.body.business.branches[0].id as string;

    await api(`/api/businesses/${bizAId}/members`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        email: 'hw-cashier@morbil.test',
        fullName: 'Grace Cashier',
        password: 'Password123',
        pin: '1234',
        roleId: 'role_cashier',
        branchId,
      }),
    });
    const loginCashier = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'hw-cashier@morbil.test', password: 'Password123' }),
    });
    const cashierToken = loginCashier.body.token as string;

    const prod1 = await api(`/api/businesses/${bizAId}/inventory/products`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        name: 'Thermal Paper Roll',
        sku: 'THM-80MM',
        barcode: '6164000000105',
        costMinor: 10000,
        sellingPriceMinor: 18000,
        wholesalePriceMinor: 15000,
        taxRateBps: 1600,
        reorderLevel: 5,
        openingQuantity: 15,
        openingBranchId: branchId,
        variants: [
          {
            variantName: 'Box of 10',
            sku: 'THM-80MM-B10',
            barcode: '6164000000112',
            costMinor: 90000,
            sellingPriceMinor: 150000,
            wholesalePriceMinor: 135000,
          },
        ],
      }),
    });
    expect(prod1.status).toBe(201);
    const prod1Id = prod1.body.productId as string;

    const dupProd = await api(`/api/businesses/${bizAId}/inventory/products`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        name: 'Duplicate Barcode Item',
        sku: 'DUP-001',
        barcode: '6164000000105',
        costMinor: 1000,
        sellingPriceMinor: 2000,
      }),
    });
    expect(dupProd.status).toBe(409);

    const bizBProd = await api(`/api/businesses/${bizBId}/inventory/products`, {
      method: 'POST',
      token: otherToken,
      body: JSON.stringify({
        name: 'Other Store Paper Roll',
        sku: 'OTM-80',
        barcode: '6164000000105',
        costMinor: 10000,
        sellingPriceMinor: 18000,
        openingQuantity: 5,
        openingBranchId: branchBId,
      }),
    });
    expect(bizBProd.status).toBe(201);

    const addBarcode = await api(
      `/api/businesses/${bizAId}/inventory/products/${prod1Id}/barcodes`,
      {
        method: 'POST',
        token: ownerToken,
        body: JSON.stringify({
          barcode: 'CARTON-THM-2026',
          format: 'CODE128',
          label: 'Outer Carton',
        }),
      }
    );
    expect(addBarcode.status).toBe(201);

    const lookupExtra = await api(
      `/api/businesses/${bizAId}/inventory/barcodes/lookup?code=CARTON-THM-2026`,
      { token: cashierToken }
    );
    expect(lookupExtra.status).toBe(200);
    expect(lookupExtra.body.found).toBe(true);
    expect(lookupExtra.body.productId).toBe(prod1Id);
    expect(lookupExtra.body.matchedBarcode).toBe('CARTON-THM-2026');

    const importRes = await api(`/api/businesses/${bizAId}/inventory/barcodes/import`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        rows: [
          {
            sku: 'THM-80MM',
            barcode: 'SUPPLIER-ALT-80',
            format: 'CODE128',
            label: 'Alt Supplier Code',
          },
          {
            sku: 'THM-80MM',
            barcode: '6164000000105',
            format: 'EAN13',
          },
          {
            sku: 'MISSING-SKU',
            barcode: 'NO-SUCH-SKU-CODE',
            format: 'CODE128',
          },
        ],
      }),
    });
    expect(importRes.status).toBe(201);
    expect(importRes.body.importedCount).toBe(1);
    expect(importRes.body.skippedDuplicates).toContain('6164000000105');
    expect(importRes.body.notFoundSkus).toContain('MISSING-SKU');

    const listProds = await api(`/api/businesses/${bizAId}/inventory/products`, {
      token: ownerToken,
    });
    const hydrated = listProds.body.products.find((p: ProductRecord) => p.id === prod1Id);
    expect(hydrated.barcode).toBe('6164000000105');
    expect(hydrated.additionalBarcodes.some((b: { barcode: string }) => b.barcode === 'SUPPLIER-ALT-80')).toBe(
      true
    );

    const cashierWriteSettings = await api(`/api/businesses/${bizAId}/hardware/settings`, {
      method: 'PUT',
      token: cashierToken,
      body: JSON.stringify({ branchId, scanner: DEFAULT_SCANNER_SETTINGS, printer: DEFAULT_PRINTER_SETTINGS }),
    });
    expect(cashierWriteSettings.status).toBe(403);

    const saveSettings = await api(`/api/businesses/${bizAId}/hardware/settings`, {
      method: 'PUT',
      token: ownerToken,
      body: JSON.stringify({
        branchId,
        scanner: {
          ...DEFAULT_SCANNER_SETTINGS,
          suffixMode: 'Tab',
          maxInterKeyDelayMs: 90,
          minBarcodeLength: 4,
        },
        printer: {
          ...DEFAULT_PRINTER_SETTINGS,
          defaultPrinterName: 'EPSON-TM-T88V',
          printMethod: 'windows_driver',
          paperWidth: '58mm',
          autoPrintAfterPayment: true,
          copies: 2,
          openCashDrawer: true,
          headerAlignment: 'right',
          fontSize: 'large',
          duplicateMarking: 'duplicate',
          showCustomer: false,
          returnPolicyText: 'Returns accepted within 7 days.',
        },
      }),
    });
    expect(saveSettings.status).toBe(200);
    expect(saveSettings.body.scanner.suffixMode).toBe('Tab');
    expect(saveSettings.body.printer.defaultPrinterName).toBe('EPSON-TM-T88V');
    expect(saveSettings.body.printer.paperWidth).toBe('58mm');
    expect(saveSettings.body.printer.headerAlignment).toBe('right');
    expect(saveSettings.body.printer.fontSize).toBe('large');
    expect(saveSettings.body.printer.duplicateMarking).toBe('duplicate');
    expect(saveSettings.body.printer.showCustomer).toBe(false);
    expect(saveSettings.body.printer.returnPolicyText).toBe('Returns accepted within 7 days.');

    const readSettings = await api(
      `/api/businesses/${bizAId}/hardware/settings?branchId=${branchId}`,
      { token: cashierToken }
    );
    expect(readSettings.status).toBe(200);
    expect(readSettings.body.printer.defaultPrinterName).toBe('EPSON-TM-T88V');
    expect(readSettings.body.printer.copies).toBe(2);
    expect(readSettings.body.printer.fontSize).toBe('large');
    expect(readSettings.body.printer.returnPolicyText).toBe('Returns accepted within 7 days.');

    const printersRes = await api(`/api/businesses/${bizAId}/hardware/printers`, {
      token: cashierToken,
    });
    expect([200, 502]).toContain(printersRes.status);
    if (printersRes.status === 200) {
      expect(Array.isArray(printersRes.body.printers)).toBe(true);
    } else {
      expect(printersRes.body.error).toContain('Windows Print Spooler');
    }

    const openShiftRes = await api(`/api/businesses/${bizAId}/pos/shifts/open`, {
      method: 'POST',
      token: cashierToken,
      body: JSON.stringify({
        branchId,
        openingFloatMinor: 0,
        notes: 'Hardware integration shift',
      }),
    });
    expect(openShiftRes.status).toBe(201);
    const shiftId = openShiftRes.body.shift.id as string;

    const checkoutRes = await api(`/api/businesses/${bizAId}/pos/checkout`, {
      method: 'POST',
      token: cashierToken,
      body: JSON.stringify({
        branchId,
        shiftId,
        idempotencyKey: 'hw-safe-sale-001',
        pricingTier: 'retail',
        customerName: 'Walk-in Customer',
        payments: [
          {
            method: 'cash',
            currencyCode: 'KES',
            amountMinor: 200000,
            exchangeRate: 1,
            baseEquivalentMinor: 200000,
          },
        ],
        items: [
          {
            productId: prod1Id,
            variantId: hydrated.variants[0].id,
            quantity: 1,
            discountMinor: 0,
          },
        ],
      }),
    });
    expect(checkoutRes.status).toBe(201);
    const completedSaleId = checkoutRes.body.sale.id as string;

    const failLog = await api(`/api/businesses/${bizAId}/hardware/print-logs`, {
      method: 'POST',
      token: cashierToken,
      body: JSON.stringify({
        branchId,
        documentType: 'sale',
        documentId: completedSaleId,
        documentNumber: checkoutRes.body.sale.receiptNumber,
        printerName: 'EPSON-TM-T88V',
        printMethod: 'windows_driver',
        paperWidth: '58mm',
        copies: 2,
        status: 'failed',
        errorMessage: 'Printer cover open or offline',
      }),
    });
    expect(failLog.status).toBe(201);

    const logsRes = await api(`/api/businesses/${bizAId}/hardware/print-logs`, {
      token: ownerToken,
    });
    expect(logsRes.status).toBe(200);
    expect(logsRes.body.logs[0].status).toBe('failed');

    const salesRes = await api(`/api/businesses/${bizAId}/pos/sales`, { token: cashierToken });
    expect(salesRes.status).toBe(200);
    expect(salesRes.body.sales).toHaveLength(1);
    expect(salesRes.body.sales[0].id).toBe(completedSaleId);
  });
});
