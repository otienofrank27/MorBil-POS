import { describe, expect, it } from 'vitest';
import {
  convertMinorUnits,
  formatMinorUnits,
  fromMinorUnits,
  toMinorUnits,
  validateExchangeRate,
} from '../src/utils/currency';

describe('ISO 4217 multi-currency minor-unit arithmetic', () => {
  it('avoids floating-point drift on decimal to minor unit conversion', () => {
    expect(toMinorUnits('19.99', 2)).toBe(1999);
    expect(toMinorUnits(19.99, 2)).toBe(1999);
    expect(toMinorUnits('100.555', 2)).toBe(10056);
    expect(toMinorUnits('1500', 0)).toBe(1500);
    expect(toMinorUnits('1.250', 3)).toBe(1250);
  });

  it('formats minor units cleanly with currency symbols and precision', () => {
    expect(formatMinorUnits(0, 'USD')).toBe('$0.00');
    expect(formatMinorUnits(125050, 'KES')).toBe('KES 1,250.50');
    expect(formatMinorUnits(5000, 'UGX')).toBe('UGX 5,000');
    expect(formatMinorUnits(-450, 'EUR')).toBe('-€4.50');
  });

  it('converts between currencies with differing decimal places accurately', () => {

    expect(convertMinorUnits(10000, 'USD', 'KES', 129.5)).toBe(1295000);

    expect(convertMinorUnits(1000, 'USD', 'JPY', 152.4)).toBe(1524);
    expect(fromMinorUnits(1295000, 2)).toBe('12950.00');
  });

  it('validates exchange rate inputs strictly', () => {
    expect(validateExchangeRate('')).toEqual({
      valid: false,
      error: 'Exchange rate is required.',
    });
    expect(validateExchangeRate('-5')).toEqual({
      valid: false,
      error: 'Enter a valid rate greater than 0.',
    });
    expect(validateExchangeRate('129.5')).toEqual({
      valid: true,
      value: 129.5,
    });
  });
});
