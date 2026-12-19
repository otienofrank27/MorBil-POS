import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateProductMargin,
  classifyExpiryHealth,
  classifyStockHealth,
  normalizeBarcode,
  normalizeSku,
  parseProductsCsv,
  sanitizeCsvCell,
  serializeProductsToCsv,
} from './inventory.ts';

test('normalizes SKU and barcode strings deterministically', () => {
  assert.equal(normalizeSku('  milk 500ml '), 'MILK-500ML');
  assert.equal(normalizeBarcode(' 6161 1001 00501 '), '6161100100501');
});

test('classifies stock health against reorder thresholds', () => {
  assert.equal(classifyStockHealth(0, 10), 'out_of_stock');
  assert.equal(classifyStockHealth(10, 10), 'low_stock');
  assert.equal(classifyStockHealth(11, 10), 'in_stock');
});

test('classifies batch expiry relative to reference date', () => {
  const ref = new Date('2026-12-14T00:00:00.000Z');
  assert.equal(classifyExpiryHealth('2026-12-13', ref), 'expired');
  assert.equal(classifyExpiryHealth('2026-12-25', ref), 'expiring_soon');
  assert.equal(classifyExpiryHealth('2027-03-01', ref), 'valid');
  assert.equal(classifyExpiryHealth(null, ref), 'none');
});

test('computes product gross profit and margin in integer minor units', () => {
  const margin = calculateProductMargin(4500, 8000);
  assert.equal(margin.profitMinor, 3500);
  assert.equal(margin.marginPercent, 43.8);
});

test('escapes CSV formula injection and round-trips valid import CSV', () => {
  assert.equal(sanitizeCsvCell('=cmd|calc'), "'=cmd|calc");
  const csvOut = serializeProductsToCsv([
    {
      name: 'Sparkling Water, 500ml',
      sku: 'SW-500',
      barcode: '6161100100501',
      categoryName: 'Beverages',
      unit: 'bottle',
      costFormatted: '45.00',
      sellingFormatted: '80.00',
      wholesaleFormatted: '65.00',
      reorderLevel: 20,
      totalStock: 50,
    },
  ]);
  assert.match(csvOut, /"Sparkling Water, 500ml"/);

  const parsed = parseProductsCsv(
    'name,sku,barcode,category,unit,cost,selling_price,wholesale_price,reorder_level,opening_stock\n' +
      '"Sparkling Water, 500ml",sw 500,6161100100501,Beverages,bottle,45.00,80.00,65.00,20,50'
  );
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].sku, 'SW-500');
  assert.equal(parsed.rows[0].openingQuantity, 50);
});
