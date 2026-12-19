import { describe, expect, it } from 'vitest';
import { parseProductsCsv } from '../src/utils/inventory';

describe('product CSV import validation', () => {
  it('reports duplicate SKUs, barcodes, and invalid prices before import', () => {
    const parsed = parseProductsCsv([
      'name,sku,barcode,cost,selling_price',
      'First,SKU-1,123456,10,20',
      'Duplicate SKU,SKU-1,234567,10,20',
      'Duplicate barcode,SKU-3,123456,10,20',
      'Invalid price,SKU-4,345678,-1,20',
    ].join('\n'));

    expect(parsed.rows.map((row) => row.sku)).toEqual(['SKU-1']);
    expect(parsed.errors).toEqual([
      'Row 3: SKU "SKU-1" is duplicated in this file.',
      'Row 4: barcode "123456" is duplicated in this file.',
      'Row 5: prices must be non-negative decimal amounts.',
    ]);
  });
});
