export type StockHealthStatus = 'in_stock' | 'low_stock' | 'out_of_stock';
export type ExpiryHealthStatus = 'valid' | 'expiring_soon' | 'expired' | 'none';

export interface ProductMarginResult {
  profitMinor: number;
  marginPercent: number | null;
}

export interface CsvProductImportRow {
  name: string;
  brand: string;
  sku: string;
  barcode: string;
  categoryName: string;
  unit: string;
  costDecimal: string;
  sellingDecimal: string;
  wholesaleDecimal: string;
  reorderLevel: number;
  openingQuantity: number;
}

export function normalizeSku(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '-');
}

export function normalizeBarcode(raw: string): string {
  return raw.trim().replace(/\s+/g, '');
}

export function classifyStockHealth(totalQuantity: number, reorderLevel: number): StockHealthStatus {
  if (totalQuantity <= 0) return 'out_of_stock';
  if (totalQuantity <= reorderLevel) return 'low_stock';
  return 'in_stock';
}

export function classifyExpiryHealth(
  expiryDateIso: string | null | undefined,
  referenceDate: Date = new Date(),
  warningDays: number = 30
): ExpiryHealthStatus {
  if (!expiryDateIso || !expiryDateIso.trim()) return 'none';
  const parsed = new Date(expiryDateIso);
  if (Number.isNaN(parsed.getTime())) return 'none';

  const startOfToday = Date.UTC(
    referenceDate.getUTCFullYear(),
    referenceDate.getUTCMonth(),
    referenceDate.getUTCDate()
  );
  const expiryUtc = Date.UTC(
    parsed.getUTCFullYear(),
    parsed.getUTCMonth(),
    parsed.getUTCDate()
  );

  const diffDays = Math.floor((expiryUtc - startOfToday) / 86_400_000);
  if (diffDays < 0) return 'expired';
  if (diffDays <= warningDays) return 'expiring_soon';
  return 'valid';
}

export function calculateProductMargin(
  costMinor: number,
  sellingPriceMinor: number
): ProductMarginResult {
  const profitMinor = sellingPriceMinor - costMinor;
  if (sellingPriceMinor <= 0) {
    return { profitMinor, marginPercent: null };
  }
  const marginPercent = Math.round((profitMinor / sellingPriceMinor) * 1000) / 10;
  return { profitMinor, marginPercent };
}

export function sanitizeCsvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const dangerousPrefix = /^[=+\-@\t\r]/;
  const safe = dangerousPrefix.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function serializeProductsToCsv(
  rows: Array<{
    name: string;
    sku: string;
    barcode: string;
    categoryName: string;
    unit: string;
    costFormatted: string;
    sellingFormatted: string;
    wholesaleFormatted: string;
    reorderLevel: number;
    totalStock: number;
  }>
): string {
  const headers = [
    'name',
    'sku',
    'barcode',
    'category',
    'unit',
    'cost',
    'selling_price',
    'wholesale_price',
    'reorder_level',
    'total_stock',
  ];
  const lines = [headers.join(',')];
  for (const row of rows) {
    lines.push(
      [
        sanitizeCsvCell(row.name),
        sanitizeCsvCell(row.sku),
        sanitizeCsvCell(row.barcode),
        sanitizeCsvCell(row.categoryName),
        sanitizeCsvCell(row.unit),
        sanitizeCsvCell(row.costFormatted),
        sanitizeCsvCell(row.sellingFormatted),
        sanitizeCsvCell(row.wholesaleFormatted),
        sanitizeCsvCell(row.reorderLevel),
        sanitizeCsvCell(row.totalStock),
      ].join(',')
    );
  }
  return lines.join('\n');
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === ',' && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  cells.push(current.trim());
  return cells;
}

export function parseProductsCsv(csvText: string): {
  rows: CsvProductImportRow[];
  errors: string[];
} {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) {
    return {
      rows: [],
      errors: ['CSV must include a header row and at least one product row.'],
    };
  }

  const headerCells = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
  const nameIdx = headerCells.indexOf('name');
  const skuIdx = headerCells.indexOf('sku');
  if (nameIdx === -1 || skuIdx === -1) {
    return {
      rows: [],
      errors: ['CSV header must include at least "name" and "sku" columns.'],
    };
  }

  const barcodeIdx = headerCells.indexOf('barcode');
  const brandIdx = headerCells.indexOf('brand');
  const categoryIdx = headerCells.indexOf('category');
  const unitIdx = headerCells.indexOf('unit');
  const costIdx = headerCells.indexOf('cost');
  const sellingIdx = headerCells.indexOf('selling_price');
  const wholesaleIdx = headerCells.indexOf('wholesale_price');
  const reorderIdx = headerCells.indexOf('reorder_level');
  const qtyIdx = headerCells.indexOf('opening_stock');

  const rows: CsvProductImportRow[] = [];
  const errors: string[] = [];
  const seenSkus = new Set<string>();
  const seenBarcodes = new Set<string>();

  for (let i = 1; i < lines.length; i += 1) {
    const cells = splitCsvLine(lines[i]);
    const name = (cells[nameIdx] ?? '').trim();
    const sku = normalizeSku(cells[skuIdx] ?? '');
    if (!name || !sku) {
      errors.push(`Row ${i + 1}: missing required product name or SKU.`);
      continue;
    }

    if (seenSkus.has(sku)) {
      errors.push(`Row ${i + 1}: SKU "${sku}" is duplicated in this file.`);
      continue;
    }

    const barcode = barcodeIdx >= 0 ? normalizeBarcode(cells[barcodeIdx] ?? '') : '';
    if (barcode && seenBarcodes.has(barcode)) {
      errors.push(`Row ${i + 1}: barcode "${barcode}" is duplicated in this file.`);
      continue;
    }

    const costDecimal = costIdx >= 0 && cells[costIdx]?.trim() ? cells[costIdx].trim() : '0';
    const sellingDecimal =
      sellingIdx >= 0 && cells[sellingIdx]?.trim() ? cells[sellingIdx].trim() : '0';
    const wholesaleDecimal =
      wholesaleIdx >= 0 && cells[wholesaleIdx]?.trim() ? cells[wholesaleIdx].trim() : '0';
    if (![costDecimal, sellingDecimal, wholesaleDecimal].every((v) => /^\d+(?:\.\d{1,4})?$/.test(v))) {
      errors.push(`Row ${i + 1}: prices must be non-negative decimal amounts.`);
      continue;
    }

    const reorderRaw = reorderIdx >= 0 ? Number(cells[reorderIdx] ?? '5') : 5;
    const qtyRaw = qtyIdx >= 0 ? Number(cells[qtyIdx] ?? '0') : 0;

    if (!Number.isInteger(reorderRaw) || reorderRaw < 0) {
      errors.push(`Row ${i + 1}: reorder_level must be a non-negative integer.`);
      continue;
    }
    if (!Number.isInteger(qtyRaw) || qtyRaw < 0) {
      errors.push(`Row ${i + 1}: opening_stock must be a non-negative integer.`);
      continue;
    }

    seenSkus.add(sku);
    if (barcode) seenBarcodes.add(barcode);
    rows.push({
      name,
      brand: brandIdx >= 0 ? (cells[brandIdx] ?? '').trim() : '',
      sku,
      barcode,
      categoryName: categoryIdx >= 0 ? (cells[categoryIdx] ?? '').trim() : '',
      unit: unitIdx >= 0 && cells[unitIdx]?.trim() ? cells[unitIdx].trim() : 'pcs',
      costDecimal,
      sellingDecimal,
      wholesaleDecimal,
      reorderLevel: reorderRaw,
      openingQuantity: qtyRaw,
    });
  }

  return { rows, errors };
}
