import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Barcode,
  Camera,
  CreditCard,
  FileText,
  Minus,
  PauseCircle,
  Plus,
  Search,
  ShoppingBag,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BarcodeScannerSettings,
  CurrencyPreferences,
  CustomerRecord,
  ProductCategoryRecord,
  ProductRecord,
  ProductVariantRecord,
} from '../../types/pos';
import {
  convertMinorUnits,
  formatMinorUnits,
  fromMinorUnits,
  getCurrencyByCode,
  toMinorUnits,
} from '../../utils/currency';
import {
  calculateCartTotals,
  findProductByScanCode,
  getBranchStockForItem,
  reconcileSplitPayments,
  type PosPaymentMethod,
  type PosPricingTier,
} from '../../utils/posCheckout';
import { useBarcodeScanner } from '../../hooks/useBarcodeScanner';
import {
  lookupBarcodeOffline,
  saveOfflineBarcodeIndex,
} from '../../services/hardware/barcodeScannerService';
import { DEFAULT_SCANNER_SETTINGS } from '../../services/hardware/hardwareSettingsService';
import { CameraBarcodeModal } from '../../components/hardware/CameraBarcodeModal';

export interface ActiveCartItem {
  key: string;
  productId: string;
  variantId: string | null;
  productName: string;
  variantName: string;
  sku: string;
  quantity: number;
  maxStock: number;
  unitPriceMinor: number;
  unitCostMinor: number;
  discountMinor: number;
  taxRateBps: number;
}

interface PaymentTenderDraft {
  id: string;
  method: PosPaymentMethod;
  currencyCode: string;
  amountMajor: string;
  referenceCode: string;
}

interface CheckoutPanelProps {
  businessId?: string;
  branchId: string;
  branchName: string;
  products: ProductRecord[];
  categories: ProductCategoryRecord[];
  currencyPreferences: CurrencyPreferences;
  soundEffectsEnabled: boolean;
  scannerSettings?: BarcodeScannerSettings;
  cartItems: ActiveCartItem[];
  pricingTier: PosPricingTier;
  customers: CustomerRecord[];
  selectedCustomerId: string | null;
  customerName: string;
  customerPhone: string;
  cartDiscountMajor: string;
  serviceChargeMajor: string;
  notes: string;
  convertingRecordRef: string | null;
  canCheckout: boolean;
  onChangePricingTier: (tier: PosPricingTier) => void;
  onSelectCustomer: (customerId: string | null) => void;
  onChangeCustomerName: (value: string) => void;
  onChangeCustomerPhone: (value: string) => void;
  onChangeCartDiscountMajor: (value: string) => void;
  onChangeServiceChargeMajor: (value: string) => void;
  onChangeNotes: (value: string) => void;
  onAddCartItem: (product: ProductRecord, variant: ProductVariantRecord | null) => void;
  onUpdateCartQty: (key: string, nextQty: number) => void;
  onUpdateCartItemDiscount: (key: string, discountMinor: number) => void;
  onRemoveCartItem: (key: string) => void;
  onClearCart: () => void;
  onUnknownBarcode?: (barcode: string) => void;
  onHoldOrQuote: (recordType: 'held_cart' | 'quotation') => Promise<void>;
  onAuthorizeAdminPin: (
    pin: string,
    action: 'discount' | 'refund' | 'void',
    reference: string
  ) => Promise<string>;
  onCheckoutSubmit: (payload: {
    idempotencyKey: string;
    adminOverrideToken?: string;
    payments: Array<{
      method: PosPaymentMethod;
      currencyCode: string;
      amountMinor: number;
      exchangeRate: number;
      baseEquivalentMinor: number;
      referenceCode: string;
    }>;
  }) => Promise<void>;
}

function safeToMinorUnits(raw: string, decimalPlaces: 0 | 2 | 3): number {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '.') return 0;
  try {
    return Math.max(0, toMinorUnits(trimmed, decimalPlaces));
  } catch {
    return 0;
  }
}

function playScanBeep(enabled: boolean): void {
  if (!enabled || typeof window === 'undefined') return;
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 1040;
    gain.gain.value = 0.03;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.06);
  } catch {

  }
}

export const CheckoutPanel: React.FC<CheckoutPanelProps> = ({
  businessId,
  branchId,
  branchName,
  products,
  categories,
  currencyPreferences,
  soundEffectsEnabled,
  scannerSettings,
  cartItems,
  pricingTier,
  customers,
  selectedCustomerId,
  customerName,
  customerPhone,
  cartDiscountMajor,
  serviceChargeMajor,
  notes,
  convertingRecordRef,
  canCheckout,
  onChangePricingTier,
  onSelectCustomer,
  onChangeCustomerName,
  onChangeCustomerPhone,
  onChangeCartDiscountMajor,
  onChangeServiceChargeMajor,
  onChangeNotes,
  onAddCartItem,
  onUpdateCartQty,
  onUpdateCartItemDiscount,
  onRemoveCartItem,
  onClearCart,
  onUnknownBarcode,
  onHoldOrQuote,
  onAuthorizeAdminPin,
  onCheckoutSubmit,
}) => {
  const baseCurrency = currencyPreferences.baseCurrencyCode;
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
  const [variantPickerProduct, setVariantPickerProduct] = useState<ProductRecord | null>(null);
  const [scanNotice, setScanNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(
    null
  );
  const [cameraModalOpen, setCameraModalOpen] = useState(false);

  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [tenders, setTenders] = useState<PaymentTenderDraft[]>([]);
  const [paymentError, setPaymentError] = useState('');
  const [adminPinOpen, setAdminPinOpen] = useState(false);
  const [adminPin, setAdminPin] = useState('');
  const [adminPinError, setAdminPinError] = useState('');
  const [pendingOverridePayload, setPendingOverridePayload] = useState<{
    idempotencyKey: string;
    payments: Array<{
      method: PosPaymentMethod;
      currencyCode: string;
      amountMinor: number;
      exchangeRate: number;
      baseEquivalentMinor: number;
      referenceCode: string;
    }>;
  } | null>(null);
  const [submittingSale, setSubmittingSale] = useState(false);
  const [holdingAction, setHoldingAction] = useState<'held_cart' | 'quotation' | null>(null);

  const effectiveScannerSettings = useMemo<BarcodeScannerSettings>(
    () => ({
      ...(scannerSettings ?? DEFAULT_SCANNER_SETTINGS),
      beepOnScan: scannerSettings?.beepOnScan ?? soundEffectsEnabled,
    }),
    [scannerSettings, soundEffectsEnabled]
  );

  useEffect(() => {
    if (businessId && products.length > 0) {
      saveOfflineBarcodeIndex(businessId, products);
    }
  }, [businessId, products]);

  const handleResolvedBarcodeScan = useCallback(
    (code: string) => {
      let scanMatch = findProductByScanCode(products, code);
      if (!scanMatch && businessId) {
        const offlineMatch = lookupBarcodeOffline(businessId, code);
        if (offlineMatch) {
          const liveProduct = products.find((p) => p.id === offlineMatch.product.id);
          scanMatch = liveProduct
            ? {
                product: liveProduct,
                variant: offlineMatch.variant
                  ? liveProduct.variants.find((v) => v.id === offlineMatch.variant?.id) ?? null
                  : null,
              }
            : offlineMatch;
        }
      }

      if (scanMatch) {
        const stock = getBranchStockForItem(
          scanMatch.product,
          branchId,
          scanMatch.variant?.id ?? null
        );
        if (stock <= 0) {
          setScanNotice({
            tone: 'error',
            text: `${scanMatch.product.name} has 0 stock in ${branchName}.`,
          });
          return true;
        }
        onAddCartItem(scanMatch.product, scanMatch.variant);
        setSearchTerm('');
        window.requestAnimationFrame(() => searchInputRef.current?.focus());
        setScanNotice({
          tone: 'success',
          text: `Scanned & added ${scanMatch.product.name}${scanMatch.variant ? ` (${scanMatch.variant.variantName})` : ''}.`,
        });
        return true;
      }

      setScanNotice({
        tone: 'error',
        text: `Barcode "${code}" is not registered to any product in this business.`,
      });
      onUnknownBarcode?.(code);
      return false;
    },
    [branchId, branchName, businessId, onAddCartItem, onUnknownBarcode, products]
  );

  const { handleCameraScan } = useBarcodeScanner({
    settings: effectiveScannerSettings,
    enabled: !paymentModalOpen && !variantPickerProduct,
    onScanCode: (code) => {
      handleResolvedBarcodeScan(code);
    },
    onInvalidScan: (_raw, reason) => {
      setScanNotice({
        tone: 'error',
        text: reason,
      });
    },
  });

  const filteredProducts = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return products.filter((p) => {
      if (selectedCategoryId !== 'all' && p.categoryId !== selectedCategoryId) {
        return false;
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q) ||
        Boolean(
          p.additionalBarcodes?.some((b) => b.barcode.toLowerCase().includes(q))
        ) ||
        p.variants.some(
          (v) =>
            v.variantName.toLowerCase().includes(q) ||
            v.sku.toLowerCase().includes(q) ||
            v.barcode.toLowerCase().includes(q)
        )
      );
    });
  }, [products, searchTerm, selectedCategoryId]);

  const baseDecimals = getCurrencyByCode(baseCurrency).decimalPlaces;
  const cartDiscountMinor = safeToMinorUnits(cartDiscountMajor || '0', baseDecimals);
  const serviceChargeMinor = safeToMinorUnits(serviceChargeMajor || '0', baseDecimals);

  const totals = useMemo(
    () =>
      calculateCartTotals(
        cartItems.map((item) => ({
          productId: item.productId,
          variantId: item.variantId,
          quantity: item.quantity,
          unitPriceMinor: item.unitPriceMinor,
          unitCostMinor: item.unitCostMinor,
          discountMinor: item.discountMinor,
          taxRateBps: item.taxRateBps,
        })),
        cartDiscountMinor,
        serviceChargeMinor
      ),
    [cartItems, cartDiscountMinor, serviceChargeMinor]
  );

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    const code = searchTerm.trim();
    if (!code) return;
    event.preventDefault();

    const scanMatch = findProductByScanCode(products, code);
    if (scanMatch) {
      const matched = handleResolvedBarcodeScan(code);
      if (matched) playScanBeep(soundEffectsEnabled);
    } else if (filteredProducts.length === 1) {
      const single = filteredProducts[0];
      if (single.hasVariations && single.variants.length > 0) {
        setVariantPickerProduct(single);
      } else {
        onAddCartItem(single, null);
        playScanBeep(soundEffectsEnabled);
        setSearchTerm('');
      }
    } else {
      handleResolvedBarcodeScan(code);
    }
  };

  const openPaymentModal = () => {
    if (!canCheckout) return;
    const newKey =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `pos_${crypto.randomUUID()}`
        : `pos_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    setIdempotencyKey(newKey);
    setPaymentError('');
    setTenders([
      {
        id: 't_1',
        method: 'cash',
        currencyCode: baseCurrency,
        amountMajor: fromMinorUnits(totals.totalMinor, baseDecimals),
        referenceCode: '',
      },
    ]);
    setPaymentModalOpen(true);
  };

  useEffect(() => {
    if (!paymentModalOpen && !variantPickerProduct && !cameraModalOpen) {
      searchInputRef.current?.focus();
    }
  }, [cameraModalOpen, paymentModalOpen, searchTerm, variantPickerProduct]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'F2') {
        event.preventDefault();
        searchInputRef.current?.focus();
      } else if (event.key === 'F4') {
        event.preventDefault();
        if (cartItems.length > 0 && !paymentModalOpen && holdingAction === null) {
          setHoldingAction('held_cart');
          void onHoldOrQuote('held_cart').finally(() => setHoldingAction(null));
        }
      } else if (event.key === 'F9') {
        event.preventDefault();
        if (cartItems.length > 0 && !paymentModalOpen) openPaymentModal();
      } else if (event.key === 'Escape') {
        if (adminPinOpen) {
          setAdminPinOpen(false);
          event.preventDefault();
        } else if (paymentModalOpen) {
          setPaymentModalOpen(false);
          event.preventDefault();
        } else if (variantPickerProduct) {
          setVariantPickerProduct(null);
          event.preventDefault();
        } else if (cameraModalOpen) {
          setCameraModalOpen(false);
          event.preventDefault();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    cameraModalOpen,
    cartItems.length,
    holdingAction,
    adminPinOpen,
    onHoldOrQuote,
    paymentModalOpen,
    variantPickerProduct,
    openPaymentModal,
  ]);

  const resolvedTenderPayments = useMemo(() => {
    return tenders.map((t) => {
      const tenderDecimals = getCurrencyByCode(t.currencyCode).decimalPlaces;
      const amountMinor = safeToMinorUnits(t.amountMajor || '0', tenderDecimals);
      const rateKey = `${t.currencyCode}->${baseCurrency}`;
      const rate =
        t.currencyCode === baseCurrency ? 1 : (currencyPreferences.activeRates[rateKey] ?? 1);
      const baseEquivalentMinor =
        t.currencyCode === baseCurrency
          ? amountMinor
          : convertMinorUnits(amountMinor, t.currencyCode, baseCurrency, rate);
      return {
        id: t.id,
        method: t.method,
        currencyCode: t.currencyCode,
        amountMinor,
        exchangeRate: rate,
        baseEquivalentMinor,
        referenceCode: t.referenceCode.trim(),
      };
    });
  }, [tenders, baseCurrency, currencyPreferences.activeRates]);

  const paymentReconciliation = useMemo(
    () =>
      reconcileSplitPayments(
        totals.totalMinor,
        resolvedTenderPayments.filter((p) => p.amountMinor > 0),
        customerName
      ),
    [totals.totalMinor, resolvedTenderPayments, customerName]
  );

  const handleConfirmPayment = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!paymentReconciliation.valid) {
      setPaymentError(paymentReconciliation.error || 'Verify payment tenders.');
      return;
    }

    setSubmittingSale(true);
    setPaymentError('');
    const checkoutPayload = {
      idempotencyKey,
      payments: resolvedTenderPayments
        .filter((p) => p.amountMinor > 0)
        .map(({ id: _id, ...rest }) => rest),
    };
    try {
      await onCheckoutSubmit(checkoutPayload);
      setPaymentModalOpen(false);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Checkout failed.';
      if (message === 'ADMIN_PIN_REQUIRED:discount') {
        setPendingOverridePayload(checkoutPayload);
        setAdminPin('');
        setAdminPinError('');
        setAdminPinOpen(true);
        setPaymentError('A supervisor PIN is required to approve this discount.');
      } else {
        setPaymentError(message);
      }
    } finally {
      setSubmittingSale(false);
    }
  };

  const handleAdminPinSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!pendingOverridePayload) return;
    setAdminPinError('');
    setSubmittingSale(true);
    try {
      const token = await onAuthorizeAdminPin(adminPin, 'discount', idempotencyKey);
      await onCheckoutSubmit({ ...pendingOverridePayload, adminOverrideToken: token });
      setAdminPinOpen(false);
      setPaymentModalOpen(false);
      setPendingOverridePayload(null);
    } catch (err) {
      setAdminPinError(err instanceof Error ? err.message : 'Admin PIN authorization failed.');
    } finally {
      setSubmittingSale(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">

      <div className="space-y-4 lg:col-span-7">
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Barcode
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-emerald-600 dark:text-emerald-400"
                aria-hidden="true"
              />
              <label htmlFor="pos-barcode-search" className="sr-only">
                Scan barcode or search product name and SKU
              </label>
              <input
                ref={searchInputRef}
                id="pos-barcode-search"
                data-barcode-input="true"
                type="search"
                value={searchTerm}
                onChange={(e) => {
                  setSearchTerm(e.target.value);
                  if (scanNotice) setScanNotice(null);
                }}
                onKeyDown={handleSearchKeyDown}
                placeholder="Scan barcode / enter SKU + Enter, or search products (F2)..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2.5 pl-9 pr-3 text-sm text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:bg-slate-900"
              />
            </div>

            {effectiveScannerSettings.cameraEnabled && (
              <button
                type="button"
                onClick={() => setCameraModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
              >
                <Camera className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                <span>Camera Scan</span>
              </button>
            )}

            <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-1 dark:border-slate-700 dark:bg-slate-950 shrink-0">
              {(['retail', 'wholesale'] as const).map((tier) => (
                <button
                  key={tier}
                  type="button"
                  onClick={() => onChangePricingTier(tier)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium capitalize transition-colors whitespace-nowrap shrink-0 ${
                    pricingTier === tier
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                      : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {tier}
                </button>
              ))}
            </div>
          </div>

          {scanNotice && (
            <div
              className={`mt-2.5 text-xs font-medium ${
                scanNotice.tone === 'success'
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-red-700 dark:text-red-400'
              }`}
            >
              {scanNotice.text}
            </div>
          )}

          <div className="mt-3 flex items-center gap-1.5 overflow-x-auto pb-1">
            <button
              type="button"
              onClick={() => setSelectedCategoryId('all')}
              className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                selectedCategoryId === 'all'
                  ? 'border-emerald-600 bg-emerald-50 text-emerald-700 dark:border-emerald-500 dark:bg-emerald-950/60 dark:text-emerald-300'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400'
              }`}
            >
              All Categories
            </button>
            {categories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategoryId(cat.id)}
                className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  selectedCategoryId === cat.id
                    ? 'border-emerald-600 bg-emerald-50 text-emerald-700 dark:border-emerald-500 dark:bg-emerald-950/60 dark:text-emerald-300'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400'
                }`}
              >
                {cat.name}
              </button>
            ))}
          </div>
        </div>

        {filteredProducts.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white px-6 py-14 text-center dark:border-slate-800 dark:bg-slate-900">
            <Search className="mx-auto h-6 w-6 text-slate-400" aria-hidden="true" />
            <h4 className="mt-3 font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              No matching catalog products
            </h4>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Add stocked products in Products &amp; Inventory or clear your search filter.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {filteredProducts.map((product) => {
              const branchStock = product.hasVariations
                ? product.variants.reduce(
                    (sum, v) => sum + getBranchStockForItem(product, branchId, v.id),
                    0
                  )
                : getBranchStockForItem(product, branchId, null);

              const displayPrice =
                pricingTier === 'wholesale' && product.wholesalePriceMinor > 0
                  ? product.wholesalePriceMinor
                  : product.sellingPriceMinor;

              const outOfStock = branchStock <= 0;

              return (
                <button
                  key={product.id}
                  type="button"
                  disabled={outOfStock}
                  onClick={() => {
                    if (product.hasVariations && product.variants.length > 0) {
                      setVariantPickerProduct(product);
                    } else {
                      onAddCartItem(product, null);
                    }
                  }}
                  className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-3.5 text-left transition-colors hover:border-emerald-500 hover:bg-emerald-50/20 disabled:cursor-not-allowed disabled:opacity-55 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-emerald-600 dark:hover:bg-emerald-950/20"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-display text-xs font-semibold text-slate-900 line-clamp-2 dark:text-slate-100">
                        {product.name}
                      </span>
                      <span className="font-mono text-[10px] text-slate-400 shrink-0">
                        {product.sku}
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                      {product.categoryName || 'Uncategorized'}
                      {product.hasVariations ? ` · ${product.variants.length} variants` : ''}
                    </div>
                  </div>

                  <div className="mt-3 flex items-baseline justify-between border-t border-slate-100 pt-2.5 dark:border-slate-800">
                    <span className="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-slate-50">
                      {formatMinorUnits(displayPrice, baseCurrency)}
                    </span>
                    <span
                      className={`font-mono text-[11px] font-medium tabular-nums ${
                        outOfStock
                          ? 'text-red-600 dark:text-red-400'
                          : branchStock <= product.reorderLevel
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {branchStock} {product.unit}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="flex flex-col rounded-xl border border-slate-200 bg-white p-5 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <ShoppingBag className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Active Order ({totals.totalUnits} {totals.totalUnits === 1 ? 'unit' : 'units'})
            </h3>
          </div>

          {cartItems.length > 0 && (
            <button
              type="button"
              onClick={onClearCart}
              className="text-xs font-medium text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400"
            >
              Clear Cart
            </button>
          )}
        </div>

        {convertingRecordRef && (
          <div className="mt-3 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-800 dark:border-blue-900/50 dark:bg-blue-950/40 dark:text-blue-300">
            Resumed <span className="font-mono font-semibold">{convertingRecordRef}</span> — completing sale clears this parked record.
          </div>
        )}

        <div className="mt-3 space-y-2">
          <div>
            <label
              htmlFor="pos-customer-select"
              className="block text-[11px] font-medium text-slate-500 dark:text-slate-400"
            >
              Customer Account (Walk-in or Registered)
            </label>
            <select
              id="pos-customer-select"
              value={selectedCustomerId ?? ''}
              onChange={(e) => onSelectCustomer(e.target.value || null)}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="">Walk-in Customer (No registration required)</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.fullName} ({c.customerCode})
                  {c.creditLimitMinor > 0
                    ? ` · Avail Credit: ${formatMinorUnits(
                        Math.max(0, c.creditLimitMinor - c.outstandingBalanceMinor),
                        baseCurrency
                      )}`
                    : ''}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="pos-customer-name" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Customer Name
              </label>
              <input
                id="pos-customer-name"
                type="text"
                value={customerName}
                onChange={(e) => onChangeCustomerName(e.target.value)}
                placeholder="Walk-in Customer"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="pos-customer-phone" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Customer Phone
              </label>
              <input
                id="pos-customer-phone"
                type="tel"
                value={customerPhone}
                onChange={(e) => onChangeCustomerPhone(e.target.value)}
                placeholder="Customer phone"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>
        </div>

        <div className="mt-4 flex-1 divide-y divide-slate-100 overflow-y-auto border-y border-slate-200 dark:divide-slate-800 dark:border-slate-800">
          {cartItems.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
              Scan a barcode or select products from the left grid to start billing.
            </div>
          ) : (
            cartItems.map((item, idx) => {
              const computed = totals.lines[idx];
              return (
                <div key={item.key} className="space-y-2 py-3 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-slate-900 dark:text-slate-100">
                        {item.productName}
                        {item.variantName ? ` (${item.variantName})` : ''}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {formatMinorUnits(item.unitPriceMinor, baseCurrency)} each · Max {item.maxStock}
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-label={`Remove ${item.productName}`}
                      onClick={() => onRemoveCartItem(item.key)}
                      className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700">
                      <button
                        type="button"
                        aria-label={`Decrease quantity for ${item.productName}`}
                        onClick={() => onUpdateCartQty(item.key, item.quantity - 1)}
                        className="px-2 py-1 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                      >
                        <Minus className="h-3 w-3" aria-hidden="true" />
                      </button>
                      <span className="min-w-[2rem] text-center font-mono font-semibold tabular-nums">
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        aria-label={`Increase quantity for ${item.productName}`}
                        disabled={item.quantity >= item.maxStock}
                        onClick={() => onUpdateCartQty(item.key, item.quantity + 1)}
                        className="px-2 py-1 text-slate-600 hover:bg-slate-100 disabled:opacity-40 dark:text-slate-300 dark:hover:bg-slate-800"
                      >
                        <Plus className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <label htmlFor={`disc-${item.key}`} className="text-[11px] text-slate-500">
                        Disc:
                      </label>
                      <input
                        id={`disc-${item.key}`}
                        type="number"
                        min={0}
                        step="0.01"
                        value={
                          item.discountMinor > 0
                            ? fromMinorUnits(item.discountMinor, baseDecimals)
                            : ''
                        }
                        onChange={(e) =>
                          onUpdateCartItemDiscount(
                            item.key,
                            safeToMinorUnits(e.target.value || '0', baseDecimals)
                          )
                        }
                        placeholder="0.00"
                        className="w-20 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-right font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>

                    <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-slate-50">
                      {formatMinorUnits(computed?.lineTotalMinor ?? 0, baseCurrency)}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2 text-xs">
          <div>
            <label htmlFor="pos-cart-discount" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Cart Discount ({baseCurrency})
            </label>
            <input
              id="pos-cart-discount"
              type="number"
              min={0}
              step="0.01"
              value={cartDiscountMajor}
              onChange={(e) => onChangeCartDiscountMajor(e.target.value)}
              placeholder="0.00"
              className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
          <div>
            <label htmlFor="pos-service-charge" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Service Charge ({baseCurrency})
            </label>
            <input
              id="pos-service-charge"
              type="number"
              min={0}
              step="0.01"
              value={serviceChargeMajor}
              onChange={(e) => onChangeServiceChargeMajor(e.target.value)}
              placeholder="0.00"
              className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
        </div>

        <div className="mt-2">
          <label htmlFor="pos-order-notes" className="sr-only">
            Order or quotation notes
          </label>
          <input
            id="pos-order-notes"
            type="text"
            value={notes}
            onChange={(e) => onChangeNotes(e.target.value)}
            placeholder="Optional receipt / quotation note..."
            className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
          />
        </div>

        <div className="mt-4 space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-950/60">
          <div className="flex justify-between text-slate-600 dark:text-slate-400">
            <span>Subtotal</span>
            <span className="font-mono tabular-nums">
              {formatMinorUnits(totals.subtotalMinor, baseCurrency)}
            </span>
          </div>
          {(totals.itemDiscountTotalMinor > 0 || totals.cartDiscountMinor > 0) && (
            <div className="flex justify-between text-amber-700 dark:text-amber-400">
              <span>Discounts</span>
              <span className="font-mono tabular-nums">
                -{formatMinorUnits(totals.itemDiscountTotalMinor + totals.cartDiscountMinor, baseCurrency)}
              </span>
            </div>
          )}
          {totals.serviceChargeMinor > 0 && (
            <div className="flex justify-between text-slate-600 dark:text-slate-400">
              <span>Service Charge</span>
              <span className="font-mono tabular-nums">
                {formatMinorUnits(totals.serviceChargeMinor, baseCurrency)}
              </span>
            </div>
          )}
          <div className="flex justify-between text-slate-600 dark:text-slate-400">
            <span>Tax</span>
            <span className="font-mono tabular-nums">
              {formatMinorUnits(totals.taxTotalMinor, baseCurrency)}
            </span>
          </div>
          <div className="flex items-baseline justify-between border-t border-slate-200 pt-2 dark:border-slate-800">
            <span className="font-display text-sm font-bold text-slate-900 dark:text-slate-50">
              Total Due
            </span>
            <span className="font-mono text-lg font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
              {formatMinorUnits(totals.totalMinor, baseCurrency)}
            </span>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={cartItems.length === 0 || holdingAction !== null}
            onClick={() => {
              setHoldingAction('held_cart');
              void onHoldOrQuote('held_cart').finally(() => setHoldingAction(null));
            }}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
          >
            <PauseCircle className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{holdingAction === 'held_cart' ? 'Holding...' : 'Hold Cart'}</span>
          </button>
          <button
            type="button"
            disabled={cartItems.length === 0 || holdingAction !== null}
            onClick={() => {
              setHoldingAction('quotation');
              void onHoldOrQuote('quotation').finally(() => setHoldingAction(null));
            }}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
          >
            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{holdingAction === 'quotation' ? 'Saving...' : 'Save Quote'}</span>
          </button>
        </div>

        <button
          type="button"
          disabled={cartItems.length === 0 || !canCheckout}
          onClick={openPaymentModal}
          className="mt-2.5 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <CreditCard className="h-4 w-4" aria-hidden="true" />
          <span>Pay &amp; Complete Sale</span>
        </button>
        {!canCheckout && (
          <p className="mt-2 text-center text-xs text-amber-700 dark:text-amber-400">
            Open your register shift before taking payment.
          </p>
        )}
      </div>

      {variantPickerProduct && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="variant-picker-title"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <h3
                id="variant-picker-title"
                className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100"
              >
                Select Variation — {variantPickerProduct.name}
              </h3>
              <button
                type="button"
                onClick={() => setVariantPickerProduct(null)}
                aria-label="Close variation picker"
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="mt-3 space-y-2">
              {variantPickerProduct.variants.map((variant) => {
                const stock = getBranchStockForItem(variantPickerProduct, branchId, variant.id);
                const price =
                  pricingTier === 'wholesale' && variant.wholesalePriceMinor > 0
                    ? variant.wholesalePriceMinor
                    : variant.sellingPriceMinor;
                return (
                  <button
                    key={variant.id}
                    type="button"
                    disabled={stock <= 0}
                    onClick={() => {
                      onAddCartItem(variantPickerProduct, variant);
                      setVariantPickerProduct(null);
                    }}
                    className="flex w-full items-center justify-between rounded-lg border border-slate-200 px-3.5 py-2.5 text-left text-xs hover:border-emerald-500 hover:bg-emerald-50/40 disabled:opacity-50 dark:border-slate-700 dark:hover:border-emerald-600"
                  >
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {variant.variantName}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {variant.sku} · Stock: {stock}
                      </div>
                    </div>
                    <span className="font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatMinorUnits(price, baseCurrency)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {paymentModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="split-payment-title"
        >
          <form
            onSubmit={handleConfirmPayment}
            className="w-full max-w-xl rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <div>
                <h3
                  id="split-payment-title"
                  className="font-display text-base font-semibold text-slate-900 dark:text-slate-100"
                >
                  Complete Payment &amp; Split Tender
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Order Total:{' '}
                  <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {formatMinorUnits(totals.totalMinor, baseCurrency)}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPaymentModalOpen(false)}
                aria-label="Close payment modal"
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {paymentError && (
              <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                {paymentError}
              </div>
            )}

            <div className="mt-4 max-h-72 space-y-3 overflow-y-auto pr-1">
              {tenders.map((tender, idx) => (
                <div
                  key={tender.id}
                  className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/60"
                >
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <div>
                      <label
                        htmlFor={`pay-method-${tender.id}`}
                        className="block text-[11px] font-medium text-slate-600 dark:text-slate-400"
                      >
                        Method #{idx + 1}
                      </label>
                      <select
                        id={`pay-method-${tender.id}`}
                        value={tender.method}
                        onChange={(e) =>
                          setTenders((prev) =>
                            prev.map((row) =>
                              row.id === tender.id
                                ? { ...row, method: e.target.value as PosPaymentMethod }
                                : row
                            )
                          )
                        }
                        className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      >
                        <option value="cash">Cash</option>
                        <option value="mpesa">M-Pesa STK / Till</option>
                        <option value="card">Card Terminal</option>
                        <option value="bank_transfer">Bank Transfer</option>
                        <option value="customer_credit">Customer Credit</option>
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor={`pay-currency-${tender.id}`}
                        className="block text-[11px] font-medium text-slate-600 dark:text-slate-400"
                      >
                        Currency
                      </label>
                      <select
                        id={`pay-currency-${tender.id}`}
                        value={tender.currencyCode}
                        onChange={(e) =>
                          setTenders((prev) =>
                            prev.map((row) =>
                              row.id === tender.id ? { ...row, currencyCode: e.target.value } : row
                            )
                          )
                        }
                        className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      >
                        {currencyPreferences.acceptedCurrencyCodes.map((code) => (
                          <option key={code} value={code}>
                            {code}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor={`pay-amount-${tender.id}`}
                        className="block text-[11px] font-medium text-slate-600 dark:text-slate-400"
                      >
                        Amount ({tender.currencyCode})
                      </label>
                      <input
                        id={`pay-amount-${tender.id}`}
                        type="number"
                        min={0}
                        step="0.01"
                        value={tender.amountMajor}
                        onChange={(e) =>
                          setTenders((prev) =>
                            prev.map((row) =>
                              row.id === tender.id ? { ...row, amountMajor: e.target.value } : row
                            )
                          )
                        }
                        className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-right font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>

                  {(tender.method === 'mpesa' ||
                    tender.method === 'card' ||
                    tender.method === 'bank_transfer' ||
                    tenders.length > 1) && (
                    <div className="mt-2 flex items-center justify-between gap-2">
                      {(tender.method === 'mpesa' ||
                        tender.method === 'card' ||
                        tender.method === 'bank_transfer') && (
                        <input
                          type="text"
                          aria-label={`Reference code for ${tender.method}`}
                          value={tender.referenceCode}
                          onChange={(e) =>
                            setTenders((prev) =>
                              prev.map((row) =>
                                row.id === tender.id
                                  ? { ...row, referenceCode: e.target.value }
                                  : row
                              )
                            )
                          }
                          placeholder={
                            tender.method === 'mpesa'
                              ? 'M-Pesa receipt code'
                              : tender.method === 'card'
                                ? 'Card approval / RRN code'
                                : 'Bank transfer reference'
                          }
                          className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                      )}
                      {tenders.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setTenders((prev) => prev.filter((row) => row.id !== tender.id))
                          }
                          className="text-xs font-medium text-red-600 hover:underline"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="mt-3 space-y-2">
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() =>
                    setTenders((prev) => {
                      const paidSoFar = resolvedTenderPayments.reduce(
                        (sum, p) => sum + p.baseEquivalentMinor,
                        0
                      );
                      const remaining = Math.max(0, totals.totalMinor - paidSoFar);
                      return [
                        ...prev,
                        {
                          id: `t_${Date.now()}_${prev.length}`,
                          method: 'mpesa',
                          currencyCode: baseCurrency,
                          amountMajor: fromMinorUnits(remaining, baseDecimals),
                          referenceCode: '',
                        },
                      ];
                    })
                  }
                  className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:underline dark:text-emerald-400"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Add Split Payment</span>
                </button>

                <div className="text-right font-mono text-xs tabular-nums">
                  {paymentReconciliation.changeMinor > 0 ? (
                    <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                      Change Due: {formatMinorUnits(paymentReconciliation.changeMinor, baseCurrency)}
                    </span>
                  ) : paymentReconciliation.creditDueMinor > 0 ? (
                    <span className="font-semibold text-amber-700 dark:text-amber-400">
                      On Credit: {formatMinorUnits(paymentReconciliation.creditDueMinor, baseCurrency)}
                    </span>
                  ) : (
                    <span className="text-slate-500 dark:text-slate-400">
                      Covered:{' '}
                      {formatMinorUnits(paymentReconciliation.paidNonCreditMinor, baseCurrency)}
                    </span>
                  )}
                </div>
              </div>

              {!paymentReconciliation.valid && paymentReconciliation.error && (
                <p className="text-right text-[11px] font-medium text-amber-700 dark:text-amber-400">
                  {paymentReconciliation.error}
                </p>
              )}
            </div>

            <div className="mt-6 flex items-center justify-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setPaymentModalOpen(false)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingSale || !paymentReconciliation.valid}
                className="rounded-lg bg-emerald-600 px-5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {submittingSale ? 'Completing Sale...' : 'Confirm & Print Receipt'}
              </button>
            </div>
          </form>
        </div>
      )}

      {adminPinOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="checkout-admin-pin-title"
        >
          <form
            onSubmit={handleAdminPinSubmit}
            className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-slate-900"
          >
            <h3 id="checkout-admin-pin-title" className="font-display text-base font-semibold">
              Supervisor Approval
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Enter the 4-digit Admin PIN to approve this checkout discount once.
            </p>
            {adminPinError && (
              <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-950/40 dark:text-red-300">
                {adminPinError}
              </p>
            )}
            <input
              type="password"
              inputMode="numeric"
              pattern="[0-9]{4}"
              maxLength={4}
              autoComplete="one-time-code"
              autoFocus
              aria-label="Four-digit Admin PIN"
              value={adminPin}
              onChange={(event) => setAdminPin(event.target.value.replace(/\D/g, '').slice(0, 4))}
              className="mt-4 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-center font-mono text-lg tracking-[0.5em] dark:border-slate-700 dark:bg-slate-950"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAdminPinOpen(false)}
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={adminPin.length !== 4 || submittingSale}
                className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                {submittingSale ? 'Verifying...' : 'Approve Once'}
              </button>
            </div>
          </form>
        </div>
      )}

      <CameraBarcodeModal
        open={cameraModalOpen}
        preferredDeviceId={effectiveScannerSettings.preferredCameraDeviceId}
        continuous={effectiveScannerSettings.continuousCameraScan}
        duplicateCooldownMs={effectiveScannerSettings.duplicateCooldownMs}
        title="POS Checkout Camera Scanner"
        onDetected={(code, format) => {
          handleCameraScan(code, format);
        }}
        onClose={() => setCameraModalOpen(false)}
      />
    </div>
  );
};
