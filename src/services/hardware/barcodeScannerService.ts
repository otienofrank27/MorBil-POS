import type { BarcodeFormat, ProductRecord } from '../../types/pos';
import { findProductByScanCode, type ScanMatchResult } from '../../utils/posCheckout';

export interface BarcodeValidationOutcome {
  valid: boolean;
  normalized: string;
  format: BarcodeFormat;
  error?: string;
}

const OFFLINE_INDEX_PREFIX = 'morbil_offline_barcodes_v1';

export function normalizeBarcodeValue(raw: string): string {
  return raw.trim().replace(/[\r\n\t\x00-\x1F\x7F]+/g, '').replace(/\s+/g, '');
}

export function computeEanUpcCheckDigit(digitsWithoutCheck: string): string {
  let sum = 0;
  for (let idx = digitsWithoutCheck.length - 1, pos = 0; idx >= 0; idx -= 1, pos += 1) {
    const digit = Number(digitsWithoutCheck[idx]);
    if (!Number.isInteger(digit)) return '0';
    sum += digit * (pos % 2 === 0 ? 3 : 1);
  }
  return String((10 - (sum % 10)) % 10);
}

export function verifyEanUpcCheckDigit(digits: string): boolean {
  if (!/^\d+$/.test(digits) || digits.length < 2) return false;
  const payload = digits.slice(0, -1);
  const check = digits.slice(-1);
  return computeEanUpcCheckDigit(payload) === check;
}

export function detectBarcodeFormat(rawCode: string): BarcodeFormat {
  const code = normalizeBarcodeValue(rawCode);
  if (!code) return 'CODE128';

  if (/^\d{13}$/.test(code) && verifyEanUpcCheckDigit(code)) return 'EAN13';
  if (/^\d{8}$/.test(code) && verifyEanUpcCheckDigit(code)) return 'EAN8';
  if (/^\d{12}$/.test(code) && verifyEanUpcCheckDigit(code)) return 'UPCA';
  if (/^\d{6,8}$/.test(code)) return 'UPCE';
  if (/^[A-Z0-9\-.$/+% ]+$/.test(code)) return 'CODE39';
  if (code.startsWith('http://') || code.startsWith('https://') || code.length > 48) return 'QR';
  return 'CODE128';
}

export function validateBarcodeValue(
  rawCode: string,
  expectedFormat: BarcodeFormat = 'AUTO',
  minLength = 2
): BarcodeValidationOutcome {
  const normalized = normalizeBarcodeValue(rawCode);
  if (!normalized) {
    return { valid: false, normalized: '', format: 'AUTO', error: 'Barcode cannot be empty.' };
  }
  if (normalized.length < minLength || normalized.length > 128) {
    return {
      valid: false,
      normalized,
      format: 'AUTO',
      error: `Barcode must be between ${minLength} and 128 characters.`,
    };
  }
  if (!/^[\x21-\x7E]+$/.test(normalized)) {
    return {
      valid: false,
      normalized,
      format: 'AUTO',
      error: 'Barcode contains unsupported characters. Use printable ASCII characters only.',
    };
  }

  const detected = expectedFormat === 'AUTO' ? detectBarcodeFormat(normalized) : expectedFormat;
  if (expectedFormat === 'EAN13' && (!/^\d{13}$/.test(normalized) || !verifyEanUpcCheckDigit(normalized))) {
    return {
      valid: false,
      normalized,
      format: 'EAN13',
      error: 'EAN-13 barcode must be 13 digits with a valid GS1 check digit.',
    };
  }
  if (expectedFormat === 'EAN8' && (!/^\d{8}$/.test(normalized) || !verifyEanUpcCheckDigit(normalized))) {
    return {
      valid: false,
      normalized,
      format: 'EAN8',
      error: 'EAN-8 barcode must be 8 digits with a valid check digit.',
    };
  }
  if (expectedFormat === 'UPCA' && (!/^\d{12}$/.test(normalized) || !verifyEanUpcCheckDigit(normalized))) {
    return {
      valid: false,
      normalized,
      format: 'UPCA',
      error: 'UPC-A barcode must be 12 digits with a valid check digit.',
    };
  }
  if (expectedFormat === 'CODE39' && !/^[A-Z0-9\-.$/+%]+$/.test(normalized)) {
    return {
      valid: false,
      normalized,
      format: 'CODE39',
      error: 'Code 39 supports uppercase A-Z, 0-9, and - . $ / + %.',
    };
  }

  return { valid: true, normalized, format: detected };
}

export function generateEan13Barcode(seed = ''): string {
  const digitsFromSeed = seed.replace(/\D/g, '').slice(0, 5);
  const randomDigits = Math.floor(Math.random() * 1_000_000_000)
    .toString()
    .padStart(9, '0');
  const body12 = (`200${digitsFromSeed}${randomDigits}`).slice(0, 12);
  return `${body12}${computeEanUpcCheckDigit(body12)}`;
}

export function generateCode128Value(sku: string): string {
  const cleanSku = sku
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9\-]/g, '')
    .slice(0, 14);
  const stamp = Date.now().toString(36).toUpperCase().slice(-4);
  return cleanSku ? `MB-${cleanSku}-${stamp}` : `MB-${stamp}`;
}

export function isDuplicateBarcodeInBusiness(
  products: ProductRecord[],
  candidateBarcode: string,
  excludeProductId?: string
): { duplicate: boolean; productName?: string } {
  const normalized = normalizeBarcodeValue(candidateBarcode).toLowerCase();
  if (!normalized) return { duplicate: false };

  for (const product of products) {
    if (excludeProductId && product.id === excludeProductId) continue;

    if (product.barcode && product.barcode.trim().toLowerCase() === normalized) {
      return { duplicate: true, productName: product.name };
    }
    for (const v of product.variants) {
      if (v.barcode && v.barcode.trim().toLowerCase() === normalized) {
        return { duplicate: true, productName: `${product.name} (${v.variantName})` };
      }
    }
    if (Array.isArray(product.additionalBarcodes)) {
      const extra = product.additionalBarcodes.find(
        (b) => b.barcode.trim().toLowerCase() === normalized
      );
      if (extra) {
        return { duplicate: true, productName: product.name };
      }
    }
  }
  return { duplicate: false };
}

export function lookupBarcodeLocally(
  products: ProductRecord[],
  rawCode: string
): ScanMatchResult | null {
  const normalized = normalizeBarcodeValue(rawCode);
  if (!normalized) return null;
  return findProductByScanCode(products, normalized);
}

export function saveOfflineBarcodeIndex(businessId: string, products: ProductRecord[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const compact = products.map((p) => ({
      id: p.id,
      name: p.name,
      sku: p.sku,
      barcode: p.barcode,
      unit: p.unit,
      sellingPriceMinor: p.sellingPriceMinor,
      wholesalePriceMinor: p.wholesalePriceMinor,
      costMinor: p.costMinor,
      taxRateBps: p.taxRateBps,
      hasVariations: p.hasVariations,
      variants: p.variants,
      additionalBarcodes: p.additionalBarcodes ?? [],
    }));
    window.localStorage.setItem(`${OFFLINE_INDEX_PREFIX}:${businessId}`, JSON.stringify(compact));
  } catch {

  }
}

export function lookupBarcodeOffline(
  businessId: string,
  rawCode: string
): ScanMatchResult | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  const raw = window.localStorage.getItem(`${OFFLINE_INDEX_PREFIX}:${businessId}`);
  if (!raw) return null;
  try {
    const cached = JSON.parse(raw) as ProductRecord[];
    return lookupBarcodeLocally(cached, rawCode);
  } catch {
    return null;
  }
}

export function playScanBeep(success = true): void {
  if (typeof window === 'undefined') return;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;

  try {
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = success ? 1320 : 340;
    gain.gain.value = 0.06;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + (success ? 0.08 : 0.16));
    setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, 250);
  } catch {

  }
}
