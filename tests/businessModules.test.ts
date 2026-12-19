import { describe, expect, it } from 'vitest';
import {
  BUSINESS_CATEGORIES,
  getCategoryOption,
  validateBusinessProfileInput,
} from '../src/utils/businessModules';

describe('Business categories and profile validation', () => {
  it('includes all required business workflows and recommended modules', () => {
    expect(BUSINESS_CATEGORIES.length).toBeGreaterThanOrEqual(13);
    expect(getCategoryOption('pharmacy').recommendedModules).toContain('pharmacy_rx');
    expect(getCategoryOption('restaurant').recommendedModules).toContain('restaurant_tables');
    expect(getCategoryOption('hotel').recommendedModules).toContain('hotel_rooms');
    expect(getCategoryOption('wholesaler').recommendedModules).toContain('wholesale_pricing');
  });

  it('rejects empty required fields and invalid emails', () => {
    const result = validateBusinessProfileInput({
      businessName: 'A',
      category: 'other',
      customCategoryLabel: '',
      branchName: '',
      country: '',
      address: '',
      phone: '',
      email: 'not-an-email',
      taxId: '',
      baseCurrencyCode: 'USD',
      receiptFooter: '',
      enabledModules: [],
    });

    expect(result.valid).toBe(false);
    expect(result.errors.businessName).toBeDefined();
    expect(result.errors.branchName).toBeDefined();
    expect(result.errors.country).toBeDefined();
    expect(result.errors.customCategoryLabel).toBeDefined();
    expect(result.errors.email).toBeDefined();
  });

  it('accepts valid business onboarding input', () => {
    const result = validateBusinessProfileInput({
      businessName: 'Nairobi Fresh Mart',
      category: 'supermarket',
      customCategoryLabel: '',
      branchName: 'Westlands Branch',
      country: 'Kenya',
      address: '',
      phone: '',
      email: 'ops@freshmart.example',
      taxId: '',
      baseCurrencyCode: 'KES',
      receiptFooter: 'Thank you',
      enabledModules: ['retail_pos'],
    });

    expect(result.valid).toBe(true);
    expect(result.errors).toEqual({});
  });
});
