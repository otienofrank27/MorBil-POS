import type { ProductRecord, ProductVariantRecord } from '../types/pos';

export type PosPaymentMethod = 'cash' | 'mpesa' | 'card' | 'bank_transfer' | 'customer_credit';
export type PosPricingTier = 'retail' | 'wholesale';

export interface PosCheckoutLineInput {
  productId: string;
  variantId?: string | null;
  quantity: number;
  unitPriceMinor: number;
  unitCostMinor: number;
  discountMinor: number;
  taxRateBps: number;
}

export interface ComputedCartLine extends PosCheckoutLineInput {
  lineGrossMinor: number;
  effectiveDiscountMinor: number;
  lineNetMinor: number;
  taxMinor: number;
  lineTotalMinor: number;
  lineCostMinor: number;
}

export interface ComputedCartTotals {
  lines: ComputedCartLine[];
  subtotalMinor: number;
  itemDiscountTotalMinor: number;
  cartDiscountMinor: number;
  serviceChargeMinor: number;
  taxTotalMinor: number;
  totalMinor: number;
  costTotalMinor: number;
  totalUnits: number;
}

export interface SplitPaymentInput {
  method: PosPaymentMethod;
  currencyCode: string;
  amountMinor: number;
  exchangeRate: number;
  baseEquivalentMinor: number;
  referenceCode?: string;
}

export interface ReconciledPayments {
  valid: boolean;
  error?: string;
  paidNonCreditMinor: number;
  cashPaidMinor: number;
  creditDueMinor: number;
  changeMinor: number;
}

export interface ScanMatchResult {
  product: ProductRecord;
  variant: ProductVariantRecord | null;
}

export function calculateCartTotals(
  rawLines: PosCheckoutLineInput[],
  rawCartDiscountMinor = 0,
  rawServiceChargeMinor = 0
): ComputedCartTotals {
  const lines: ComputedCartLine[] = [];
  let subtotalMinor = 0;
  let itemDiscountTotalMinor = 0;
  let taxTotalMinor = 0;
  let preCartDiscountTotalMinor = 0;
  let costTotalMinor = 0;
  let totalUnits = 0;

  for (const item of rawLines) {
    const qty = Number.isInteger(item.quantity) && item.quantity > 0 ? item.quantity : 0;
    if (qty <= 0) continue;

    const unitPriceMinor = Math.max(0, Math.round(item.unitPriceMinor));
    const unitCostMinor = Math.max(0, Math.round(item.unitCostMinor));
    const taxRateBps = Math.min(10000, Math.max(0, Math.round(item.taxRateBps)));
    const lineGrossMinor = qty * unitPriceMinor;
    const effectiveDiscountMinor = Math.min(Math.max(0, Math.round(item.discountMinor)), lineGrossMinor);
    const lineNetMinor = lineGrossMinor - effectiveDiscountMinor;
    const taxMinor = Math.round((lineNetMinor * taxRateBps) / 10000);
    const lineTotalMinor = lineNetMinor + taxMinor;
    const lineCostMinor = qty * unitCostMinor;

    lines.push({
      ...item,
      quantity: qty,
      unitPriceMinor,
      unitCostMinor,
      discountMinor: effectiveDiscountMinor,
      taxRateBps,
      lineGrossMinor,
      effectiveDiscountMinor,
      lineNetMinor,
      taxMinor,
      lineTotalMinor,
      lineCostMinor,
    });

    subtotalMinor += lineGrossMinor;
    itemDiscountTotalMinor += effectiveDiscountMinor;
    taxTotalMinor += taxMinor;
    preCartDiscountTotalMinor += lineTotalMinor;
    costTotalMinor += lineCostMinor;
    totalUnits += qty;
  }

  const cartDiscountMinor = Math.min(
    Math.max(0, Math.round(rawCartDiscountMinor)),
    preCartDiscountTotalMinor
  );
  const serviceChargeMinor = Math.max(0, Math.round(rawServiceChargeMinor));
  const totalMinor = Math.max(0, preCartDiscountTotalMinor - cartDiscountMinor + serviceChargeMinor);

  return {
    lines,
    subtotalMinor,
    itemDiscountTotalMinor,
    cartDiscountMinor,
    serviceChargeMinor,
    taxTotalMinor,
    totalMinor,
    costTotalMinor,
    totalUnits,
  };
}

export function reconcileSplitPayments(
  totalMinor: number,
  payments: SplitPaymentInput[],
  customerName = ''
): ReconciledPayments {
  if (totalMinor < 0 || !Number.isInteger(totalMinor)) {
    return {
      valid: false,
      error: 'Invalid order total.',
      paidNonCreditMinor: 0,
      cashPaidMinor: 0,
      creditDueMinor: 0,
      changeMinor: 0,
    };
  }

  if (totalMinor === 0 && payments.length === 0) {
    return {
      valid: true,
      paidNonCreditMinor: 0,
      cashPaidMinor: 0,
      creditDueMinor: 0,
      changeMinor: 0,
    };
  }

  if (!Array.isArray(payments) || payments.length === 0) {
    return {
      valid: false,
      error: 'At least one payment entry is required.',
      paidNonCreditMinor: 0,
      cashPaidMinor: 0,
      creditDueMinor: 0,
      changeMinor: 0,
    };
  }

  let cashPaidMinor = 0;
  let nonCashVerifiedMinor = 0;
  let creditDueMinor = 0;
  let firstValidationError: string | undefined;

  for (const p of payments) {
    if (!Number.isInteger(p.amountMinor) || p.amountMinor <= 0 || !Number.isInteger(p.baseEquivalentMinor) || p.baseEquivalentMinor <= 0) {
      if (!firstValidationError) {
        firstValidationError = 'Every payment line must have a positive amount.';
      }
      continue;
    }

    const ref = (p.referenceCode ?? '').trim();
    if ((p.method === 'mpesa' || p.method === 'card' || p.method === 'bank_transfer') && ref.length < 3) {
      if (!firstValidationError) {
        firstValidationError = `${p.method.toUpperCase().replace('_', ' ')} payment requires a transaction reference (min 3 characters).`;
      }
    }

    if (p.method === 'customer_credit') {
      if (customerName.trim().length < 2 || customerName.trim().toLowerCase() === 'walk-in customer') {
        if (!firstValidationError) {
          firstValidationError = 'Customer credit requires a named customer.';
        }
      }
      creditDueMinor += p.baseEquivalentMinor;
    } else if (p.method === 'cash') {
      cashPaidMinor += p.baseEquivalentMinor;
    } else {
      nonCashVerifiedMinor += p.baseEquivalentMinor;
    }
  }

  if (firstValidationError) {
    const paidNonCreditMinor = cashPaidMinor + nonCashVerifiedMinor;
    const remainingForCash = Math.max(0, totalMinor - nonCashVerifiedMinor - creditDueMinor);
    const changeMinor = Math.max(0, cashPaidMinor - remainingForCash);
    return {
      valid: false,
      error: firstValidationError,
      paidNonCreditMinor,
      cashPaidMinor,
      creditDueMinor,
      changeMinor,
    };
  }

  const paidNonCreditMinor = cashPaidMinor + nonCashVerifiedMinor;
  const coveredMinor = paidNonCreditMinor + creditDueMinor;

  if (coveredMinor < totalMinor) {
    return {
      valid: false,
      error: 'Payment total is less than the order total.',
      paidNonCreditMinor,
      cashPaidMinor,
      creditDueMinor,
      changeMinor: 0,
    };
  }

  if (nonCashVerifiedMinor + creditDueMinor > totalMinor) {
    return {
      valid: false,
      error: 'Digital, card, bank, or credit allocations cannot exceed the order total.',
      paidNonCreditMinor,
      cashPaidMinor,
      creditDueMinor,
      changeMinor: 0,
    };
  }

  const remainingForCash = Math.max(0, totalMinor - nonCashVerifiedMinor - creditDueMinor);
  const changeMinor = Math.max(0, cashPaidMinor - remainingForCash);

  return {
    valid: true,
    paidNonCreditMinor,
    cashPaidMinor,
    creditDueMinor,
    changeMinor,
  };
}

export function findProductByScanCode(
  products: ProductRecord[],
  rawCode: string
): ScanMatchResult | null {
  const normalized = rawCode.trim().toLowerCase();
  if (!normalized) return null;

  for (const product of products) {
    for (const variant of product.variants) {
      if (
        (variant.barcode && variant.barcode.trim().toLowerCase() === normalized) ||
        variant.sku.trim().toLowerCase() === normalized
      ) {
        return { product, variant };
      }
    }
  }

  for (const product of products) {
    if (Array.isArray(product.additionalBarcodes)) {
      const extra = product.additionalBarcodes.find(
        (b) => b.barcode && b.barcode.trim().toLowerCase() === normalized
      );
      if (extra) {
        const matchedVariant = extra.variantId
          ? product.variants.find((v) => v.id === extra.variantId) ?? null
          : product.hasVariations && product.variants.length > 0
            ? product.variants[0]
            : null;
        return { product, variant: matchedVariant };
      }
    }
  }

  for (const product of products) {
    if (
      (product.barcode && product.barcode.trim().toLowerCase() === normalized) ||
      product.sku.trim().toLowerCase() === normalized
    ) {
      return {
        product,
        variant: product.hasVariations && product.variants.length > 0 ? product.variants[0] : null,
      };
    }
  }

  return null;
}

export function getBranchStockForItem(
  product: ProductRecord,
  branchId: string,
  variantId: string | null
): number {
  if (!branchId) return 0;
  const match = product.branchStocks.find(
    (bs) => bs.branchId === branchId && (bs.variantId ?? null) === (variantId ?? null)
  );
  return match ? match.quantity : 0;
}
