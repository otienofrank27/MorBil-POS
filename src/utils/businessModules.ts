import type { BusinessCategory, BusinessModuleKey } from '../types/pos';

export interface BusinessCategoryOption {
  id: BusinessCategory;
  label: string;
  summary: string;
  recommendedModules: BusinessModuleKey[];
}

export interface BusinessModuleOption {
  key: BusinessModuleKey;
  label: string;
  description: string;
  phase: string;
}

export const BUSINESS_MODULES: readonly BusinessModuleOption[] = [
  {
    key: 'retail_pos',
    label: 'Retail Checkout & Barcode POS',
    description: 'Fast keyboard & scanner checkout, receipts, and register shifts.',
    phase: 'Active',
  },
  {
    key: 'inventory_batches',
    label: 'Batch, Lot & Expiry Tracking',
    description: 'Warehouse movements, batch numbers, and expiry alert thresholds.',
    phase: 'Active',
  },
  {
    key: 'restaurant_tables',
    label: 'Restaurant Tables & Kitchen Orders',
    description: 'Floor tables, waiter assignments, split bills, and kitchen display.',
    phase: 'Active',
  },
  {
    key: 'hotel_rooms',
    label: 'Hotel Rooms & Guest Folio',
    description: 'Room reservations, check-in/out, and guest room charges.',
    phase: 'Active',
  },
  {
    key: 'pharmacy_rx',
    label: 'Pharmacy Catalog & Traceability',
    description: 'Generic/brand catalog, prescription references, and batch recall logs.',
    phase: 'Active',
  },
  {
    key: 'wholesale_pricing',
    label: 'Wholesale & Tiered Pricing',
    description: 'Retail vs. wholesale price tiers and bulk purchase orders.',
    phase: 'Active',
  },
  {
    key: 'credit_accounts',
    label: 'Customer Credit & Statements',
    description: 'Credit limits, partial repayments, and overdue aging schedules.',
    phase: 'Active',
  },
  {
    key: 'multi_currency',
    label: 'Multi-Currency Acceptance',
    description: 'Preserve original transaction currency and historical exchange rates.',
    phase: 'Active',
  },
] as const;

export const BUSINESS_CATEGORIES: readonly BusinessCategoryOption[] = [
  {
    id: 'supermarket',
    label: 'Supermarket',
    summary: 'High-volume multi-lane checkout, barcode scanning, and multi-warehouse replenishment.',
    recommendedModules: ['retail_pos', 'inventory_batches', 'multi_currency'],
  },
  {
    id: 'retail',
    label: 'Retail Shop',
    summary: 'General retail storefront with variants, SKU lookup, and thermal receipt printing.',
    recommendedModules: ['retail_pos', 'credit_accounts'],
  },
  {
    id: 'restaurant',
    label: 'Restaurant',
    summary: 'Table service, kitchen order routing, split checks, and takeaway workflows.',
    recommendedModules: ['retail_pos', 'restaurant_tables'],
  },
  {
    id: 'hotel',
    label: 'Hotel & Hospitality',
    summary: 'Room reservations, check-in/out billing, and linked dining folios.',
    recommendedModules: ['retail_pos', 'hotel_rooms', 'restaurant_tables', 'multi_currency'],
  },
  {
    id: 'pharmacy',
    label: 'Pharmacy',
    summary: 'Batch and expiry traceability, generic/brand lookup, and prescription references.',
    recommendedModules: ['retail_pos', 'inventory_batches', 'pharmacy_rx'],
  },
  {
    id: 'wholesaler',
    label: 'Wholesaler',
    summary: 'Volume pricing tiers, supplier procurement, and customer credit accounts.',
    recommendedModules: ['retail_pos', 'wholesale_pricing', 'credit_accounts', 'multi_currency'],
  },
  {
    id: 'boutique',
    label: 'Boutique & Apparel',
    summary: 'Size/color variations, seasonal pricing, and personalized customer history.',
    recommendedModules: ['retail_pos'],
  },
  {
    id: 'electronics',
    label: 'Electronics Shop',
    summary: 'Serial-tracked inventory, warranty receipts, and multi-payment checkout.',
    recommendedModules: ['retail_pos', 'inventory_batches', 'credit_accounts'],
  },
  {
    id: 'hardware',
    label: 'Hardware Store',
    summary: 'Bulk unit conversions, contractor credit lines, and multi-branch stock.',
    recommendedModules: ['retail_pos', 'wholesale_pricing', 'credit_accounts'],
  },
  {
    id: 'beauty',
    label: 'Beauty & Cosmetics',
    summary: 'Batch expiry alerts, product bundles, and customer loyalty tracking.',
    recommendedModules: ['retail_pos', 'inventory_batches'],
  },
  {
    id: 'grocery',
    label: 'Grocery Store',
    summary: 'Weighted items, fast barcode lanes, and daily supplier receipts.',
    recommendedModules: ['retail_pos', 'inventory_batches'],
  },
  {
    id: 'distribution',
    label: 'Distribution Business',
    summary: 'Warehouse-to-branch transfers, fleet procurement, and B2B credit ledgers.',
    recommendedModules: ['retail_pos', 'wholesale_pricing', 'credit_accounts', 'inventory_batches'],
  },
  {
    id: 'other',
    label: 'Other Business Type',
    summary: 'Custom configurable workspace tailored to your operational modules.',
    recommendedModules: ['retail_pos', 'multi_currency'],
  },
] as const;

export function getCategoryOption(category: BusinessCategory): BusinessCategoryOption {
  return (
    BUSINESS_CATEGORIES.find((c) => c.id === category) ?? BUSINESS_CATEGORIES[BUSINESS_CATEGORIES.length - 1]
  );
}

export interface OnboardingInput {
  businessName: string;
  category: BusinessCategory;
  customCategoryLabel: string;
  branchName: string;
  country: string;
  address: string;
  phone: string;
  email: string;
  taxId: string;
  baseCurrencyCode: string;
  receiptFooter: string;
  enabledModules: BusinessModuleKey[];
}

export interface ValidationErrors {
  businessName?: string;
  branchName?: string;
  country?: string;
  customCategoryLabel?: string;
  email?: string;
}

export function validateBusinessProfileInput(input: OnboardingInput): {
  valid: boolean;
  errors: ValidationErrors;
} {
  const errors: ValidationErrors = {};

  if (input.businessName.trim().length < 2) {
    errors.businessName = 'Business name must be at least 2 characters.';
  }
  if (input.branchName.trim().length < 2) {
    errors.branchName = 'Primary branch name must be at least 2 characters.';
  }
  if (input.country.trim().length < 2) {
    errors.country = 'Country or region is required.';
  }
  if (input.category === 'other' && input.customCategoryLabel.trim().length < 2) {
    errors.customCategoryLabel = 'Specify your business category name.';
  }
  if (input.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) {
    errors.email = 'Enter a valid business email address.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}
