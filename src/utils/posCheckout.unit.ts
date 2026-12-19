import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateCartTotals,
  findProductByScanCode,
  reconcileSplitPayments,
} from './posCheckout.ts';
import type { ProductRecord } from '../types/pos.ts';

test('calculates integer minor-unit line totals, item discounts, tax, cart discount, and service charge', () => {
  const result = calculateCartTotals(
    [
      {
        productId: 'prod_1',
        variantId: null,
        quantity: 2,
        unitPriceMinor: 15000,
        unitCostMinor: 9000,
        discountMinor: 2000,
        taxRateBps: 1600,
      },
      {
        productId: 'prod_2',
        variantId: null,
        quantity: 1,
        unitPriceMinor: 5000,
        unitCostMinor: 3000,
        discountMinor: 0,
        taxRateBps: 0,
      },
    ],
    1000,
    500
  );

  assert.equal(result.subtotalMinor, 35000);
  assert.equal(result.itemDiscountTotalMinor, 2000);
  assert.equal(result.taxTotalMinor, 4480);
  assert.equal(result.cartDiscountMinor, 1000);
  assert.equal(result.serviceChargeMinor, 500);
  assert.equal(result.totalMinor, 36980);
  assert.equal(result.costTotalMinor, 21000);
  assert.equal(result.totalUnits, 3);
});

test('caps excessive item and cart discounts safely at zero floor', () => {
  const result = calculateCartTotals(
    [
      {
        productId: 'prod_1',
        quantity: 1,
        unitPriceMinor: 5000,
        unitCostMinor: 2000,
        discountMinor: 99999,
        taxRateBps: 1600,
      },
    ],
    50000,
    0
  );

  assert.equal(result.itemDiscountTotalMinor, 5000);
  assert.equal(result.taxTotalMinor, 0);
  assert.equal(result.cartDiscountMinor, 0);
  assert.equal(result.totalMinor, 0);
});

test('reconciles split Cash + M-Pesa payments with cash change and validates missing references', () => {
  const missingRef = reconcileSplitPayments(30000, [
    {
      method: 'mpesa',
      currencyCode: 'KES',
      amountMinor: 30000,
      exchangeRate: 1,
      baseEquivalentMinor: 30000,
      referenceCode: 'AB',
    },
  ]);
  assert.equal(missingRef.valid, false);
  assert.equal(missingRef.paidNonCreditMinor, 30000);

  const splitValid = reconcileSplitPayments(30000, [
    {
      method: 'mpesa',
      currencyCode: 'KES',
      amountMinor: 20000,
      exchangeRate: 1,
      baseEquivalentMinor: 20000,
      referenceCode: 'QWE123XYZ',
    },
    {
      method: 'cash',
      currencyCode: 'KES',
      amountMinor: 15000,
      exchangeRate: 1,
      baseEquivalentMinor: 15000,
    },
  ]);
  assert.equal(splitValid.valid, true);
  assert.equal(splitValid.paidNonCreditMinor, 35000);
  assert.equal(splitValid.cashPaidMinor, 15000);
  assert.equal(splitValid.changeMinor, 5000);
  assert.equal(splitValid.creditDueMinor, 0);
});

test('requires named customer for customer_credit payment and rejects non-cash overpayment', () => {
  const walkInCredit = reconcileSplitPayments(
    10000,
    [
      {
        method: 'customer_credit',
        currencyCode: 'KES',
        amountMinor: 10000,
        exchangeRate: 1,
        baseEquivalentMinor: 10000,
      },
    ],
    'Walk-in Customer'
  );
  assert.equal(walkInCredit.valid, false);

  const namedCredit = reconcileSplitPayments(
    10000,
    [
      {
        method: 'customer_credit',
        currencyCode: 'KES',
        amountMinor: 10000,
        exchangeRate: 1,
        baseEquivalentMinor: 10000,
      },
    ],
    'Wanjiku Traders'
  );
  assert.equal(namedCredit.valid, true);
  assert.equal(namedCredit.creditDueMinor, 10000);

  const cardOverpay = reconcileSplitPayments(10000, [
    {
      method: 'card',
      currencyCode: 'KES',
      amountMinor: 12000,
      exchangeRate: 1,
      baseEquivalentMinor: 12000,
      referenceCode: 'AUTH-9912',
    },
  ]);
  assert.equal(cardOverpay.valid, false);
});

test('matches barcode scanner input against variant barcode before product SKU/barcode', () => {
  const products: ProductRecord[] = [
    {
      id: 'p1',
      categoryId: null,
      categoryName: 'Beverages',
      supplierId: null,
      supplierName: '',
      name: 'House Coffee',
      sku: 'COF-001',
      barcode: '616110001',
      unit: 'pack',
      description: '',
      costMinor: 10000,
      sellingPriceMinor: 15000,
      wholesalePriceMinor: 13000,
      taxRateBps: 1600,
      taxCategory: 'standard',
      reorderLevel: 5,
      trackBatches: false,
      hasVariations: true,
      totalStock: 20,
      variants: [
        {
          id: 'v1',
          variantName: '250g',
          sku: 'COF-250',
          barcode: '616110002',
          costMinor: 10000,
          sellingPriceMinor: 15000,
          wholesalePriceMinor: 13000,
        },
        {
          id: 'v2',
          variantName: '500g',
          sku: 'COF-500',
          barcode: '616110003',
          costMinor: 18000,
          sellingPriceMinor: 27000,
          wholesalePriceMinor: 24000,
        },
      ],
      branchStocks: [],
      createdAt: '',
      updatedAt: '',
    },
  ];

  const varMatch = findProductByScanCode(products, '616110003');
  assert.ok(varMatch);
  assert.equal(varMatch.variant?.id, 'v2');

  const prodMatch = findProductByScanCode(products, 'COF-001');
  assert.ok(prodMatch);
  assert.equal(prodMatch.product.id, 'p1');
  assert.equal(prodMatch.variant?.id, 'v1');
});
