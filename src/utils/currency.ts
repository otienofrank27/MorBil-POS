import type { CurrencyDefinition } from '../types/pos';

export const ISO_CURRENCIES: readonly CurrencyDefinition[] = [
  { code: 'USD', name: 'US Dollar', symbol: '$', decimalPlaces: 2 },
  { code: 'EUR', name: 'Euro', symbol: '€', decimalPlaces: 2 },
  { code: 'GBP', name: 'British Pound', symbol: '£', decimalPlaces: 2 },
  { code: 'KES', name: 'Kenyan Shilling', symbol: 'KES', decimalPlaces: 2 },
  { code: 'NGN', name: 'Nigerian Naira', symbol: '₦', decimalPlaces: 2 },
  { code: 'ZAR', name: 'South African Rand', symbol: 'R', decimalPlaces: 2 },
  { code: 'UGX', name: 'Ugandan Shilling', symbol: 'UGX', decimalPlaces: 0 },
  { code: 'TZS', name: 'Tanzanian Shilling', symbol: 'TZS', decimalPlaces: 2 },
  { code: 'RWF', name: 'Rwandan Franc', symbol: 'RWF', decimalPlaces: 0 },
  { code: 'GHS', name: 'Ghanaian Cedi', symbol: 'GH₵', decimalPlaces: 2 },
  { code: 'INR', name: 'Indian Rupee', symbol: '₹', decimalPlaces: 2 },
  { code: 'AED', name: 'UAE Dirham', symbol: 'AED', decimalPlaces: 2 },
  { code: 'CAD', name: 'Canadian Dollar', symbol: 'CA$', decimalPlaces: 2 },
  { code: 'AUD', name: 'Australian Dollar', symbol: 'A$', decimalPlaces: 2 },
  { code: 'CHF', name: 'Swiss Franc', symbol: 'CHF', decimalPlaces: 2 },
  { code: 'JPY', name: 'Japanese Yen', symbol: '¥', decimalPlaces: 0 },
  { code: 'CNY', name: 'Chinese Yuan', symbol: '¥', decimalPlaces: 2 },
  { code: 'KWD', name: 'Kuwaiti Dinar', symbol: 'KWD', decimalPlaces: 3 },
] as const;

const CURRENCY_MAP = new Map<string, CurrencyDefinition>(
  ISO_CURRENCIES.map((c) => [c.code, c])
);

export function getCurrencyByCode(code: string): CurrencyDefinition {
  const normalized = code.trim().toUpperCase();
  return (
    CURRENCY_MAP.get(normalized) ?? {
      code: normalized || 'USD',
      name: normalized || 'US Dollar',
      symbol: normalized || '$',
      decimalPlaces: 2,
    }
  );
}

export function toMinorUnits(amount: string | number, decimalPlaces: 0 | 2 | 3): number {
  const raw = typeof amount === 'number' ? amount.toFixed(decimalPlaces) : amount.trim();
  if (!raw) {
    return 0;
  }

  const negative = raw.startsWith('-');
  const unsigned = raw.replace(/^[+-]/, '').replace(/,/g, '');
  if (!/^\d*(\.\d*)?$/.test(unsigned) || unsigned === '' || unsigned === '.') {
    throw new Error(`Invalid monetary amount: "${amount}"`);
  }

  const [wholePart = '0', fracPart = ''] = unsigned.split('.');
  const paddedFrac = (fracPart + '000').slice(0, decimalPlaces);
  const nextDigit = fracPart.length > decimalPlaces ? Number(fracPart[decimalPlaces]) : 0;

  let minor = Number(wholePart || '0') * 10 ** decimalPlaces + Number(paddedFrac || '0');
  if (nextDigit >= 5) {
    minor += 1;
  }
  return negative ? -minor : minor;
}

export function fromMinorUnits(minorUnits: number, decimalPlaces: 0 | 2 | 3): string {
  const safeMinor = Math.trunc(minorUnits);
  const negative = safeMinor < 0;
  const absMinor = Math.abs(safeMinor);

  if (decimalPlaces === 0) {
    return `${negative ? '-' : ''}${absMinor}`;
  }

  const factor = 10 ** decimalPlaces;
  const whole = Math.floor(absMinor / factor);
  const frac = String(absMinor % factor).padStart(decimalPlaces, '0');
  return `${negative ? '-' : ''}${whole}.${frac}`;
}

export function formatMinorUnits(minorUnits: number, currencyCode: string): string {
  const currency = getCurrencyByCode(currencyCode);
  const safeMinor = Math.trunc(minorUnits);
  const negative = safeMinor < 0;
  const absMinor = Math.abs(safeMinor);

  const factor = 10 ** currency.decimalPlaces;
  const whole = Math.floor(absMinor / factor);
  const frac =
    currency.decimalPlaces > 0
      ? '.' + String(absMinor % factor).padStart(currency.decimalPlaces, '0')
      : '';

  const formattedWhole = whole.toLocaleString('en-US');
  const sign = negative ? '-' : '';
  const needsSpace = currency.symbol.length > 2 || /^[A-Z]+$/.test(currency.symbol);
  return `${sign}${currency.symbol}${needsSpace ? ' ' : ''}${formattedWhole}${frac}`;
}

export function convertMinorUnits(
  minorUnits: number,
  fromCode: string,
  toCode: string,
  rate: number
): number {
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new Error('Exchange rate must be a positive finite number.');
  }
  if (fromCode.toUpperCase() === toCode.toUpperCase()) {
    return Math.trunc(minorUnits);
  }

  const fromCurrency = getCurrencyByCode(fromCode);
  const toCurrency = getCurrencyByCode(toCode);
  const fromFactor = 10 ** fromCurrency.decimalPlaces;
  const toFactor = 10 ** toCurrency.decimalPlaces;

  const rateMicros = Math.round(rate * 1_000_000);
  const converted = (Math.trunc(minorUnits) * rateMicros * toFactor) / (fromFactor * 1_000_000);
  return Math.round(converted);
}

export function validateExchangeRate(input: string): {
  valid: boolean;
  value?: number;
  error?: string;
} {
  const trimmed = input.trim();
  if (!trimmed) {
    return { valid: false, error: 'Exchange rate is required.' };
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return { valid: false, error: 'Enter a valid rate greater than 0.' };
  }
  if (parsed > 1_000_000) {
    return { valid: false, error: 'Exchange rate exceeds supported range (1,000,000).' };
  }
  return { valid: true, value: Number(parsed.toFixed(6)) };
}
