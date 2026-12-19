import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Lock,
  Printer,
  ReceiptText,
  ShoppingCart,
  Unlock,
} from 'lucide-react';
import type {
  CurrencyPreferences,
  CustomerRecord,
  HardwareSettingsPayload,
  PosHeldCartRecord,
  PosShiftRecord,
  PosShiftSummary,
  ProductCategoryRecord,
  ProductRecord,
  ProductVariantRecord,
  ReceiptPaperWidth,
  SaleRecord,
  UserBusinessMembership,
} from '../../types/pos';
import { apiClient } from '../../services/apiClient';
import {
  formatMinorUnits,
  fromMinorUnits,
  getCurrencyByCode,
  toMinorUnits,
} from '../../utils/currency';
import { getBranchStockForItem, type PosPaymentMethod, type PosPricingTier } from '../../utils/posCheckout';
import { getDefaultHardwareSettings } from '../../services/hardware/hardwareSettingsService';
import { useReceiptPrinter } from '../../hooks/useReceiptPrinter';
import { UnknownBarcodeModal } from '../../components/hardware/UnknownBarcodeModal';
import { CheckoutPanel, type ActiveCartItem } from './CheckoutPanel';
import { HeldQuotationsTab } from './HeldQuotationsTab';
import { ReceiptsRefundsTab } from './ReceiptsRefundsTab';
import { ReceiptModal } from './ReceiptModal';
import { safelyPrintCompletedSale } from './receiptAfterCheckout';

interface PosTerminalViewProps {
  activeBusiness: UserBusinessMembership;
  currencyPreferences: CurrencyPreferences;
  paperWidth: ReceiptPaperWidth;
  soundEffectsEnabled: boolean;
  hardwareSettings?: HardwareSettingsPayload;
  onSaleCompleted?: () => void;
}

type PosTabId = 'checkout' | 'held' | 'receipts';

function safeToMinorUnits(raw: string, decimalPlaces: 0 | 2 | 3): number {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '.') return 0;
  try {
    return Math.max(0, toMinorUnits(trimmed, decimalPlaces));
  } catch {
    return 0;
  }
}

export const PosTerminalView: React.FC<PosTerminalViewProps> = ({
  activeBusiness,
  currencyPreferences,
  paperWidth,
  soundEffectsEnabled,
  hardwareSettings,
  onSaleCompleted,
}) => {
  const baseCurrency = currencyPreferences.baseCurrencyCode;
  const baseDecimals = getCurrencyByCode(baseCurrency).decimalPlaces;
  const activeBranches = useMemo(
    () => activeBusiness.branches.filter((b) => b.isActive),
    [activeBusiness.branches]
  );

  const [selectedBranchId, setSelectedBranchId] = useState<string>(
    () => activeBusiness.branchId ?? activeBranches[0]?.id ?? ''
  );
  const [activeTab, setActiveTab] = useState<PosTabId>('checkout');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [categories, setCategories] = useState<ProductCategoryRecord[]>([]);
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [shifts, setShifts] = useState<PosShiftRecord[]>([]);
  const [heldCarts, setHeldCarts] = useState<PosHeldCartRecord[]>([]);
  const [sales, setSales] = useState<SaleRecord[]>([]);

  const [cartItems, setCartItems] = useState<ActiveCartItem[]>([]);
  const [pricingTier, setPricingTier] = useState<PosPricingTier>('retail');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [cartDiscountMajor, setCartDiscountMajor] = useState('');
  const [serviceChargeMajor, setServiceChargeMajor] = useState('');
  const [notes, setNotes] = useState('');
  const [convertingHeldId, setConvertingHeldId] = useState<string | null>(null);
  const [convertingRecordRef, setConvertingRecordRef] = useState<string | null>(null);

  const [receiptSale, setReceiptSale] = useState<SaleRecord | null>(null);
  const [unknownBarcodePrompt, setUnknownBarcodePrompt] = useState<string | null>(null);
  const [printFailureState, setPrintFailureState] = useState<{
    sale: SaleRecord;
    message: string;
  } | null>(null);
  const [openShiftModal, setOpenShiftModal] = useState(false);
  const [openingFloatMajor, setOpeningFloatMajor] = useState('0');
  const [shiftNotes, setShiftNotes] = useState('');
  const [closeShiftTarget, setCloseShiftTarget] = useState<PosShiftRecord | null>(null);
  const [countedCashMajor, setCountedCashMajor] = useState('');
  const [closeShiftNotes, setCloseShiftNotes] = useState('');
  const [shiftBusy, setShiftBusy] = useState(false);
  const [cashMovementOpen, setCashMovementOpen] = useState(false);
  const [cashMovementType, setCashMovementType] = useState<'cash_in' | 'cash_out'>('cash_in');
  const [cashMovementAmountMajor, setCashMovementAmountMajor] = useState('');
  const [cashMovementReason, setCashMovementReason] = useState('');
  const [closedShiftReport, setClosedShiftReport] = useState<PosShiftSummary | null>(null);
  const [adminPinSetupOpen, setAdminPinSetupOpen] = useState(false);
  const [adminPinSetupValue, setAdminPinSetupValue] = useState('');

  const selectedBranchName =
    activeBranches.find((b) => b.id === selectedBranchId)?.branchName ??
    activeBusiness.branchName;

  const canProcessRefunds =
    activeBusiness.permissions.includes('process_refunds') ||
    activeBusiness.permissions.includes('create_records');
  const canApproveVoid =
    activeBusiness.permissions.includes('approve_transactions') ||
    activeBusiness.permissions.includes('create_records');
  const canRegisterBarcode = activeBusiness.permissions.includes('edit_records');
  const canConfigureAdminPin = activeBusiness.permissions.includes('approve_transactions');

  const effectiveHardware = useMemo(
    () => hardwareSettings ?? getDefaultHardwareSettings(selectedBranchId || null),
    [hardwareSettings, selectedBranchId]
  );

  const businessProfileSummary = useMemo(
    () => ({
      id: activeBusiness.businessId,
      businessName: activeBusiness.businessName,
      category: activeBusiness.category,
      customCategoryLabel: activeBusiness.customCategoryLabel,
      branchName: selectedBranchName,
      country: activeBusiness.country,
      address: activeBusiness.address,
      phone: activeBusiness.phone,
      email: activeBusiness.email,
      taxId: activeBusiness.taxId,
      receiptFooter: activeBusiness.receiptFooter,
      enabledModules: activeBusiness.enabledModules,
      createdAt: activeBusiness.createdAt,
      updatedAt: activeBusiness.updatedAt,
    }),
    [activeBusiness, selectedBranchName]
  );

  const printerHook = useReceiptPrinter({
    businessId: activeBusiness.businessId,
    businessProfile: businessProfileSummary,
    branchName: selectedBranchName,
    currencyCode: baseCurrency,
    settings: effectiveHardware.printer,
  });

  const loadPosWorkspace = useCallback(
    async (salesSearch?: { q?: string; status?: string }) => {
      setError('');
      try {
        const [prodRes, catRes, shiftRes, heldRes, salesRes, custRes] = await Promise.all([
          apiClient.getProducts(activeBusiness.businessId),
          apiClient.getCategories(activeBusiness.businessId),
          apiClient.getPosShifts(activeBusiness.businessId, selectedBranchId || undefined),
          apiClient.getHeldCarts(activeBusiness.businessId),
          apiClient.getSales(activeBusiness.businessId, {
            q: salesSearch?.q,
            status: salesSearch?.status === 'all' ? undefined : salesSearch?.status,
          }),
          apiClient.getCustomers(activeBusiness.businessId).catch(() => ({ customers: [] })),
        ]);
        setProducts(prodRes.products);
        setCategories(catRes.categories);
        setShifts(shiftRes.shifts);
        setHeldCarts(heldRes.records);
        setSales(salesRes.sales);
        setCustomers(custRes.customers);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load POS workspace.');
      } finally {
        setLoading(false);
      }
    },
    [activeBusiness.businessId, selectedBranchId]
  );

  useEffect(() => {
    setLoading(true);
    void loadPosWorkspace();
  }, [loadPosWorkspace]);

  const activeOpenShift = useMemo(
    () =>
      shifts.find(
        (s) =>
          s.status === 'open' &&
          s.isOwnShift &&
          (!selectedBranchId || s.branchId === selectedBranchId)
      ) ?? null,
    [shifts, selectedBranchId]
  );

  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (adminPinSetupOpen) setAdminPinSetupOpen(false);
      else if (cashMovementOpen) setCashMovementOpen(false);
      else if (closeShiftTarget) setCloseShiftTarget(null);
      else if (openShiftModal) setOpenShiftModal(false);
      else if (closedShiftReport) setClosedShiftReport(null);
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [
    adminPinSetupOpen,
    cashMovementOpen,
    closeShiftTarget,
    openShiftModal,
    closedShiftReport,
  ]);

  const clearCart = useCallback(() => {
    setCartItems([]);
    setSelectedCustomerId(null);
    setCustomerName('');
    setCustomerPhone('');
    setCartDiscountMajor('');
    setServiceChargeMajor('');
    setNotes('');
    setConvertingHeldId(null);
    setConvertingRecordRef(null);
  }, []);

  const handleSelectCustomer = useCallback(
    (customerId: string | null) => {
      setSelectedCustomerId(customerId);
      if (!customerId) {
        setCustomerName('');
        setCustomerPhone('');
        return;
      }
      const match = customers.find((c) => c.id === customerId);
      if (match) {
        setCustomerName(match.fullName);
        setCustomerPhone(match.phone);
      }
    },
    [customers]
  );

  const handlePricingTierChange = useCallback(
    (nextTier: PosPricingTier) => {
      setPricingTier(nextTier);
      setCartItems((prev) =>
        prev.map((item) => {
          const prod = products.find((p) => p.id === item.productId);
          if (!prod) return item;
          const variant = item.variantId
            ? prod.variants.find((v) => v.id === item.variantId) ?? null
            : null;
          const nextPrice = variant
            ? nextTier === 'wholesale' && variant.wholesalePriceMinor > 0
              ? variant.wholesalePriceMinor
              : variant.sellingPriceMinor
            : nextTier === 'wholesale' && prod.wholesalePriceMinor > 0
              ? prod.wholesalePriceMinor
              : prod.sellingPriceMinor;
          return { ...item, unitPriceMinor: nextPrice };
        })
      );
    },
    [products]
  );

  const handleAddCartItem = useCallback(
    (product: ProductRecord, variant: ProductVariantRecord | null) => {
      const variantId = variant?.id ?? null;
      const maxStock = getBranchStockForItem(product, selectedBranchId, variantId);
      if (maxStock <= 0) {
        setError(`${product.name} is out of stock in ${selectedBranchName}.`);
        return;
      }

      const key = `${product.id}::${variantId ?? ''}`;
      const unitPriceMinor = variant
        ? pricingTier === 'wholesale' && variant.wholesalePriceMinor > 0
          ? variant.wholesalePriceMinor
          : variant.sellingPriceMinor
        : pricingTier === 'wholesale' && product.wholesalePriceMinor > 0
          ? product.wholesalePriceMinor
          : product.sellingPriceMinor;
      const unitCostMinor = variant ? variant.costMinor : product.costMinor;

      setError('');
      setCartItems((prev) => {
        const existing = prev.find((i) => i.key === key);
        if (existing) {
          if (existing.quantity >= maxStock) {
            setError(`Maximum available branch stock (${maxStock}) reached for ${product.name}.`);
            return prev;
          }
          return prev.map((i) =>
            i.key === key ? { ...i, quantity: i.quantity + 1, maxStock } : i
          );
        }
        return [
          ...prev,
          {
            key,
            productId: product.id,
            variantId,
            productName: product.name,
            variantName: variant?.variantName ?? '',
            sku: variant?.sku ?? product.sku,
            quantity: 1,
            maxStock,
            unitPriceMinor,
            unitCostMinor,
            discountMinor: 0,
            taxRateBps: product.taxRateBps,
          },
        ];
      });
    },
    [selectedBranchId, selectedBranchName, pricingTier]
  );

  const handleUpdateCartQty = (key: string, nextQty: number) => {
    if (nextQty <= 0) {
      setCartItems((prev) => prev.filter((i) => i.key !== key));
      return;
    }
    setCartItems((prev) =>
      prev.map((i) => (i.key === key ? { ...i, quantity: Math.min(nextQty, i.maxStock) } : i))
    );
  };

  const handleUpdateCartItemDiscount = (key: string, discountMinor: number) => {
    setCartItems((prev) =>
      prev.map((i) => (i.key === key ? { ...i, discountMinor } : i))
    );
  };

  const handleHoldOrQuote = async (recordType: 'held_cart' | 'quotation') => {
    if (!selectedBranchId || cartItems.length === 0) return;
    setError('');
    setNotice('');
    try {
      const res = await apiClient.saveHeldCart(activeBusiness.businessId, {
        branchId: selectedBranchId,
        recordType,
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        pricingTier,
        items: cartItems.map((i) => ({
          productId: i.productId,
          variantId: i.variantId,
          quantity: i.quantity,
          discountMinor: i.discountMinor,
        })),
        cartDiscountMinor: safeToMinorUnits(cartDiscountMajor || '0', baseDecimals),
        serviceChargeMinor: safeToMinorUnits(serviceChargeMajor || '0', baseDecimals),
        notes: notes.trim(),
      });
      clearCart();
      await loadPosWorkspace();
      setNotice(
        `${recordType === 'quotation' ? 'Quotation' : 'Held cart'} ${res.record.referenceNumber} saved.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save parked cart.');
    }
  };

  const handleResumeOrConvert = (record: PosHeldCartRecord) => {
    if (record.branchId && record.branchId !== selectedBranchId) {
      setSelectedBranchId(record.branchId);
    }
    const restoredItems: ActiveCartItem[] = [];
    for (const snap of record.items) {
      const prod = products.find((p) => p.id === snap.productId);
      const maxStock = prod
        ? getBranchStockForItem(prod, record.branchId, snap.variantId)
        : snap.quantity;
      restoredItems.push({
        key: `${snap.productId}::${snap.variantId ?? ''}`,
        productId: snap.productId,
        variantId: snap.variantId,
        productName: snap.productName,
        variantName: snap.variantName,
        sku: snap.sku,
        quantity: Math.max(1, Math.min(snap.quantity, Math.max(1, maxStock))),
        maxStock: Math.max(1, maxStock),
        unitPriceMinor: snap.unitPriceMinor,
        unitCostMinor: snap.unitCostMinor,
        discountMinor: snap.discountMinor,
        taxRateBps: snap.taxRateBps,
      });
    }
    setCartItems(restoredItems);
    setPricingTier(record.pricingTier);
    setCustomerName(record.customerName);
    setCustomerPhone(record.customerPhone);
    setCartDiscountMajor(
      record.cartDiscountMinor > 0
        ? fromMinorUnits(record.cartDiscountMinor, baseDecimals)
        : ''
    );
    setServiceChargeMajor(
      record.serviceChargeMinor > 0
        ? fromMinorUnits(record.serviceChargeMinor, baseDecimals)
        : ''
    );
    setNotes(record.notes);
    setConvertingHeldId(record.id);
    setConvertingRecordRef(record.referenceNumber);
    setActiveTab('checkout');
  };

  const handleCheckoutSubmit = async (payload: {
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
  }) => {
    setError('');
    setNotice('');
    const res = await apiClient.checkoutSale(activeBusiness.businessId, {
      branchId: selectedBranchId,
      shiftId: activeOpenShift?.id ?? null,
      idempotencyKey: payload.idempotencyKey,
      pricingTier,
      customerId: selectedCustomerId,
      customerName: customerName.trim() || 'Walk-in Customer',
      customerPhone: customerPhone.trim(),
      items: cartItems.map((i) => ({
        productId: i.productId,
        variantId: i.variantId,
        quantity: i.quantity,
        discountMinor: i.discountMinor,
      })),
      cartDiscountMinor: safeToMinorUnits(cartDiscountMajor || '0', baseDecimals),
      serviceChargeMinor: safeToMinorUnits(serviceChargeMajor || '0', baseDecimals),
      payments: payload.payments,
      adminOverrideToken: payload.adminOverrideToken,
      heldCartId: convertingHeldId,
      notes: notes.trim(),
    });

    clearCart();
    setPrintFailureState(null);
    setReceiptSale(res.sale);
    setNotice(`Sale ${res.sale.receiptNumber} completed.`);
    try {
      await loadPosWorkspace();
    } catch {
      setError('The sale was saved, but the workspace could not be refreshed.');
    }
    try {
      onSaleCompleted?.();
    } catch {
      setError('The sale was saved, but the completion update failed.');
    }

    if (effectiveHardware.printer.autoPrintAfterPayment) {
      const printRes = await safelyPrintCompletedSale(() =>
        printerHook.executePrintSale(res.sale, {
          onSystemPrintFallback: () => {
            if (typeof window !== 'undefined' && typeof window.print === 'function') {
              window.print();
            }
          },
        })
      );
      if (!printRes.ok) {
        setPrintFailureState({
          sale: res.sale,
          message:
            printRes.error ||
            'Receipt printer unavailable. Sale was completed and saved safely.',
        });
      } else if (printRes.warning) {
        setNotice(`Sale ${res.sale.receiptNumber} was completed and printed. ${printRes.warning}`);
      }
    }
  };

  const handleSetAdminPin = async (event: React.FormEvent) => {
    event.preventDefault();
    setShiftBusy(true);
    setError('');
    try {
      await apiClient.setPosAdminPin(activeBusiness.businessId, adminPinSetupValue);
      setAdminPinSetupOpen(false);
      setAdminPinSetupValue('');
      setNotice('Admin PIN saved securely.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save Admin PIN.');
    } finally {
      setShiftBusy(false);
    }
  };

  const handleOpenShift = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedBranchId) return;
    setShiftBusy(true);
    setError('');
    try {
      await apiClient.openPosShift(activeBusiness.businessId, {
        branchId: selectedBranchId,
        openingFloatMinor: safeToMinorUnits(openingFloatMajor || '0', baseDecimals),
        notes: shiftNotes.trim(),
      });
      setOpenShiftModal(false);
      setOpeningFloatMajor('0');
      setShiftNotes('');
      await loadPosWorkspace();
      setNotice('Register shift opened.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open register shift.');
    } finally {
      setShiftBusy(false);
    }
  };

  const handleCloseShift = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!closeShiftTarget) return;
    setShiftBusy(true);
    setError('');
    try {
      const res = await apiClient.closePosShift(
        activeBusiness.businessId,
        closeShiftTarget.id,
        {
          countedCashMinor: safeToMinorUnits(countedCashMajor || '0', baseDecimals),
          notes: closeShiftNotes.trim(),
        }
      );
      setCloseShiftTarget(null);
      setCloseShiftNotes('');
      setClosedShiftReport(res.report);
      await loadPosWorkspace();
      setNotice(
        `Shift closed. Variance: ${formatMinorUnits(res.varianceMinor, baseCurrency)}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to close shift.');
    } finally {
      setShiftBusy(false);
    }
  };

  const handleCashMovement = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeOpenShift) return;
    setShiftBusy(true);
    setError('');
    try {
      await apiClient.recordPosCashMovement(activeBusiness.businessId, activeOpenShift.id, {
        movementType: cashMovementType,
        amountMinor: safeToMinorUnits(cashMovementAmountMajor, baseDecimals),
        reason: cashMovementReason.trim(),
      });
      setCashMovementOpen(false);
      setCashMovementAmountMajor('');
      setCashMovementReason('');
      await loadPosWorkspace();
      setNotice(cashMovementType === 'cash_in' ? 'Cash added to the drawer.' : 'Cash payout recorded.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to record cash movement.');
    } finally {
      setShiftBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end dark:border-slate-800">
        <div>
          <div className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
            Point of Sale &amp; Checkout Terminal
          </div>
          <h2 className="mt-1 font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            {activeBusiness.businessName} — POS Register
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Keyboard &amp; USB barcode checkout with split tenders, held carts, quotations, receipts, and branch stock sync.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {activeBranches.length > 0 && (
            <div>
              <label htmlFor="pos-branch-select" className="sr-only">
                Active POS Branch
              </label>
              <select
                id="pos-branch-select"
                value={selectedBranchId}
                onChange={(e) => {
                  setSelectedBranchId(e.target.value);
                  clearCart();
                }}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              >
                {activeBranches.map((b) => (
                  <option key={b.id} value={b.id}>
                    Branch: {b.branchName}
                  </option>
                ))}
              </select>
            </div>
          )}

          {canConfigureAdminPin && (
            <button
              type="button"
              onClick={() => setAdminPinSetupOpen(true)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              Set Admin PIN
            </button>
          )}

          {activeOpenShift ? (
            <>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300">
                <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                Shift Open
              </span>
              <button
                type="button"
                onClick={() => {
                  setCashMovementType('cash_in');
                  setCashMovementOpen(true);
                }}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                Cash In / Out
              </button>
              <button
                type="button"
                onClick={() => {
                  setCloseShiftTarget(activeOpenShift);
                  setCountedCashMajor('');
                  setCloseShiftNotes('');
                }}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                Close Shift · Z-Report
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setOpenShiftModal(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 whitespace-nowrap shrink-0"
            >
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Open Shift Register</span>
            </button>
          )}
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
        >
          {error}
        </div>
      )}

      {notice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}

      {printFailureState && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            <div>
              <div className="font-semibold">
                Sale {printFailureState.sale.receiptNumber} completed, but receipt printing failed
              </div>
              <div className="mt-0.5 text-[11px] opacity-90">{printFailureState.message}</div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={printerHook.isPrinting}
              onClick={() => {
                void printerHook
                  .executePrintSale(printFailureState.sale, {
                    isReprint: true,
                    onSystemPrintFallback: () => {
                      if (typeof window !== 'undefined' && typeof window.print === 'function') {
                        window.print();
                      }
                    },
                  })
                  .then((res) => {
                    if (res.ok) {
                      setPrintFailureState(null);
                      setNotice(
                        `Reprinted ${res.documentNumber} on ${res.printerUsed}.${res.warning ? ` ${res.warning}` : ''}`
                      );
                    } else {
                      setPrintFailureState({
                        sale: printFailureState.sale,
                        message: res.error || 'Printer still unavailable.',
                      });
                    }
                  });
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
            >
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{printerHook.isPrinting ? 'Retrying...' : 'Retry Print'}</span>
            </button>
            <button
              type="button"
              onClick={() => setReceiptSale(printFailureState.sale)}
              className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-slate-900 dark:text-amber-200"
            >
              Open Receipt Preview
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 dark:border-slate-800">
        {[
          { id: 'checkout', label: 'Checkout Terminal', icon: ShoppingCart },
          { id: 'held', label: `Held & Quotations (${heldCarts.length})`, icon: Clock },
          { id: 'receipts', label: `Receipts & Refunds (${sales.length})`, icon: ReceiptText },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as PosTabId)}
              className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'border-emerald-600 text-emerald-700 dark:border-emerald-400 dark:text-emerald-300'
                  : 'border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="h-64 rounded-xl border border-slate-200 bg-slate-100/70 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900" />
          <div className="h-64 rounded-xl border border-slate-200 bg-slate-100/70 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900" />
        </div>
      ) : (
        <>
          {activeTab === 'checkout' && (
            <CheckoutPanel
              businessId={activeBusiness.businessId}
              branchId={selectedBranchId}
              branchName={selectedBranchName}
              products={products}
              categories={categories}
              currencyPreferences={currencyPreferences}
              soundEffectsEnabled={soundEffectsEnabled}
              scannerSettings={effectiveHardware.scanner}
              cartItems={cartItems}
              pricingTier={pricingTier}
              customers={customers}
              selectedCustomerId={selectedCustomerId}
              customerName={customerName}
              customerPhone={customerPhone}
              cartDiscountMajor={cartDiscountMajor}
              serviceChargeMajor={serviceChargeMajor}
              notes={notes}
              convertingRecordRef={convertingRecordRef}
              onChangePricingTier={handlePricingTierChange}
              onSelectCustomer={handleSelectCustomer}
              onChangeCustomerName={(val) => {
                setCustomerName(val);
                if (selectedCustomerId) setSelectedCustomerId(null);
              }}
              onChangeCustomerPhone={setCustomerPhone}
              onChangeCartDiscountMajor={setCartDiscountMajor}
              onChangeServiceChargeMajor={setServiceChargeMajor}
              onChangeNotes={setNotes}
              onAddCartItem={handleAddCartItem}
              onUpdateCartQty={handleUpdateCartQty}
              onUpdateCartItemDiscount={handleUpdateCartItemDiscount}
              onRemoveCartItem={(key) =>
                setCartItems((prev) => prev.filter((i) => i.key !== key))
              }
              onClearCart={clearCart}
              onUnknownBarcode={(code) => setUnknownBarcodePrompt(code)}
              onHoldOrQuote={handleHoldOrQuote}
              onAuthorizeAdminPin={async (pin, action, reference) => {
                const result = await apiClient.authorizePosAdminOverride(
                  activeBusiness.businessId,
                  { pin, action, reference }
                );
                return result.token;
              }}
              onCheckoutSubmit={handleCheckoutSubmit}
              canCheckout={Boolean(activeOpenShift)}
            />
          )}

          {activeTab === 'held' && (
            <HeldQuotationsTab
              records={heldCarts}
              currencyCode={baseCurrency}
              onResumeOrConvert={handleResumeOrConvert}
              onPrintQuotation={(rec) => {
                void printerHook
                  .executePrintQuotation(rec, effectiveHardware.printer.paperWidth, () => {
                    if (typeof window !== 'undefined' && typeof window.print === 'function') {
                      window.print();
                    }
                  })
                  .then((res) => {
                    if (res.ok) {
                      setNotice(`Printed quotation ${rec.referenceNumber}.`);
                    } else {
                      setError(res.error || 'Unable to print quotation.');
                    }
                  });
              }}
              onDeleteRecord={async (heldId) => {
                await apiClient.deleteHeldCart(activeBusiness.businessId, heldId);
                await loadPosWorkspace();
                setNotice('Parked record deleted.');
              }}
            />
          )}

          {activeTab === 'receipts' && (
            <ReceiptsRefundsTab
              sales={sales}
              currencyCode={baseCurrency}
              canProcessRefunds={canProcessRefunds}
              canApproveVoid={canApproveVoid}
              onAuthorizeAdminPin={async (pin, action, reference) => {
                const result = await apiClient.authorizePosAdminOverride(
                  activeBusiness.businessId,
                  { pin, action, reference }
                );
                return result.token;
              }}
              onSearchSales={(q, status) => {
                void loadPosWorkspace({ q, status });
              }}
              onReprintReceipt={(sale) => setReceiptSale(sale)}
              onPrintRefund={(sale, refund) => {
                void printerHook
                  .executePrintRefund(sale, refund, effectiveHardware.printer.paperWidth, () => {
                    setReceiptSale(sale);
                  })
                  .then((res) => {
                    if (res.ok) {
                      setNotice(`Printed refund receipt ${refund.refundNumber}.`);
                    } else {
                      setError(res.error || 'Unable to print refund receipt.');
                    }
                  });
              }}
              onSubmitRefund={async (saleId, payload) => {
                const res = await apiClient.refundSale(
                  activeBusiness.businessId,
                  saleId,
                  payload
                );
                await loadPosWorkspace();
                onSaleCompleted?.();
                setNotice(
                  `${payload.refundType === 'exchange' ? 'Exchange' : 'Refund'} ${res.refundNumber} processed.`
                );
              }}
              onSubmitVoid={async (saleId, reason, adminOverrideToken) => {
                const res = await apiClient.voidSale(
                  activeBusiness.businessId,
                  saleId,
                  reason,
                  adminOverrideToken
                );
                await loadPosWorkspace();
                onSaleCompleted?.();
                setNotice(`Receipt ${res.sale.receiptNumber} voided and stock restored.`);
              }}
            />
          )}
        </>
      )}

      {openShiftModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="open-shift-title"
        >
          <form
            onSubmit={handleOpenShift}
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
          >
            <h3
              id="open-shift-title"
              className="font-display text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              Open Cash Register Shift — {selectedBranchName}
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Count the starting cash drawer float before ringing cash sales.
            </p>
            <div className="mt-4">
              <label
                htmlFor="opening-float-input"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Opening Cash Float ({baseCurrency})
              </label>
              <input
                id="opening-float-input"
                type="number"
                min={0}
                step="0.01"
                value={openingFloatMajor}
                onChange={(e) => setOpeningFloatMajor(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>
            <div className="mt-3">
              <label
                htmlFor="opening-shift-notes"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Shift Notes (Optional)
              </label>
              <input
                id="opening-shift-notes"
                type="text"
                value={shiftNotes}
                onChange={(e) => setShiftNotes(e.target.value)}
                placeholder="Morning till #1"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>
            <div className="mt-6 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setOpenShiftModal(false)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={shiftBusy}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {shiftBusy ? 'Opening...' : 'Open Shift'}
              </button>
            </div>
          </form>
        </div>
      )}

      {adminPinSetupOpen && canConfigureAdminPin && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-pin-setup-title"
        >
          <form
            onSubmit={handleSetAdminPin}
            className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-700 dark:bg-slate-900"
          >
            <h3 id="admin-pin-setup-title" className="font-display text-base font-semibold">
              Configure Admin PIN
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              This 4-digit PIN is stored as a salted password hash and authorizes one restricted POS action at a time.
            </p>
            <input
              type="password"
              inputMode="numeric"
              pattern="[0-9]{4}"
              maxLength={4}
              autoComplete="new-password"
              required
              aria-label="New four-digit Admin PIN"
              value={adminPinSetupValue}
              onChange={(event) => setAdminPinSetupValue(event.target.value.replace(/\D/g, '').slice(0, 4))}
              className="mt-4 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-center font-mono text-lg tracking-[0.5em] dark:border-slate-700 dark:bg-slate-950"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAdminPinSetupOpen(false)}
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={adminPinSetupValue.length !== 4 || shiftBusy}
                className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                {shiftBusy ? 'Saving...' : 'Save PIN'}
              </button>
            </div>
          </form>
        </div>
      )}

      {cashMovementOpen && activeOpenShift && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cash-movement-title"
        >
          <form
            onSubmit={handleCashMovement}
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
          >
            <h3 id="cash-movement-title" className="font-display text-base font-semibold">
              Record Drawer Movement
            </h3>
            <div className="mt-4">
              <label htmlFor="cash-movement-type" className="block text-xs font-medium">
                Movement
              </label>
              <select
                id="cash-movement-type"
                value={cashMovementType}
                onChange={(event) => setCashMovementType(event.target.value as 'cash_in' | 'cash_out')}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="cash_in">Cash In</option>
                <option value="cash_out">Cash Out / Payout</option>
              </select>
            </div>
            <div className="mt-3">
              <label htmlFor="cash-movement-amount" className="block text-xs font-medium">
                Amount ({baseCurrency})
              </label>
              <input
                id="cash-movement-amount"
                type="number"
                min="0.01"
                step="0.01"
                required
                value={cashMovementAmountMajor}
                onChange={(event) => setCashMovementAmountMajor(event.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div className="mt-3">
              <label htmlFor="cash-movement-reason" className="block text-xs font-medium">
                Reason (required)
              </label>
              <input
                id="cash-movement-reason"
                type="text"
                minLength={3}
                required
                value={cashMovementReason}
                onChange={(event) => setCashMovementReason(event.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCashMovementOpen(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={shiftBusy}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                {shiftBusy ? 'Saving...' : 'Record Movement'}
              </button>
            </div>
          </form>
        </div>
      )}

      {closeShiftTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="close-shift-title"
        >
          <form
            onSubmit={handleCloseShift}
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
          >
            <h3
              id="close-shift-title"
              className="font-display text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              Close &amp; Reconcile Shift
            </h3>
            <div className="mt-3 space-y-1.5 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-950/60">
              <div className="flex justify-between">
                <span className="text-slate-500">Opening Float:</span>
                <span className="font-mono tabular-nums">
                  {formatMinorUnits(closeShiftTarget.openingFloatMinor, baseCurrency)}
                </span>
              </div>
            </div>
            <p className="mt-3 text-xs text-slate-500">
              Count the physical drawer before viewing the expected total. The Z-report will show any variance after submission.
            </p>
            <div className="mt-4">
              <label
                htmlFor="counted-cash-input"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Actual Counted Cash ({baseCurrency})
              </label>
              <input
                id="counted-cash-input"
                type="number"
                min="0"
                step="0.01"
                required
                value={countedCashMajor}
                onChange={(e) => setCountedCashMajor(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>
            <div className="mt-3">
              <label
                htmlFor="close-shift-notes"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Closing Notes
              </label>
              <input
                id="close-shift-notes"
                type="text"
                value={closeShiftNotes}
                onChange={(e) => setCloseShiftNotes(e.target.value)}
                placeholder="End of day reconciliation"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>
            <div className="mt-6 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setCloseShiftTarget(null)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={shiftBusy}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {shiftBusy ? 'Closing...' : 'Close Register Shift'}
              </button>
            </div>
          </form>
        </div>
      )}

      {closedShiftReport && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="shift-report-title"
        >
          <style>{`
            @media print {
              body * { visibility: hidden !important; }
              .shift-report-printable, .shift-report-printable * { visibility: visible !important; }
              .shift-report-printable { position: absolute !important; inset: 0 !important; width: 100% !important; }
              .shift-report-actions { display: none !important; }
            }
          `}</style>
          <div className="shift-report-printable w-full max-w-lg rounded-xl bg-white p-6 text-slate-900 shadow-xl">
            <h3 id="shift-report-title" className="font-display text-lg font-bold">
              Shift Summary Report (Z-Report)
            </h3>
            <p className="mt-1 text-xs">{closedShiftReport.branchName} · {closedShiftReport.cashierName}</p>
            <p className="text-xs">{new Date(closedShiftReport.openedAt).toLocaleString()} – {new Date(closedShiftReport.closedAt).toLocaleString()}</p>
            <div className="mt-4 space-y-2 border-y border-slate-300 py-3 text-sm">
              {[
                ['Opening float', closedShiftReport.openingFloatMinor],
                ['Cash sales', closedShiftReport.cashSalesMinor],
                ['Cash refunds', -closedShiftReport.cashRefundsMinor],
                ['Cash voids', -closedShiftReport.cashVoidsMinor],
                ['Cash in', closedShiftReport.cashInMinor],
                ['Cash out', -closedShiftReport.cashOutMinor],
                ['Expected cash', closedShiftReport.expectedCashMinor],
                ['Physical count', closedShiftReport.countedCashMinor],
                ['Over / (Short)', closedShiftReport.varianceMinor],
              ].map(([label, amount]) => (
                <div key={label} className="flex justify-between gap-4">
                  <span>{label}</span>
                  <span className="font-mono tabular-nums">
                    {formatMinorUnits(Number(amount), baseCurrency)}
                  </span>
                </div>
              ))}
              <div className="flex justify-between border-t border-slate-200 pt-2">
                <span>Transactions</span>
                <span className="font-mono">{closedShiftReport.transactionCount}</span>
              </div>
            </div>
            {closedShiftReport.notes && <p className="mt-3 text-xs">Notes: {closedShiftReport.notes}</p>}
            <div className="shift-report-actions mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setClosedShiftReport(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white"
              >
                <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                Print Z-Report
              </button>
            </div>
          </div>
        </div>
      )}

      <ReceiptModal
        sale={receiptSale}
        business={activeBusiness}
        defaultPaperWidth={effectiveHardware.printer.paperWidth || paperWidth}
        printerSettings={effectiveHardware.printer}
        isReprint={Boolean(receiptSale && sales.some((sale) => sale.id === receiptSale.id))}
        printingNow={printerHook.isPrinting}
        onPrintToConfiguredPrinter={async ({ paperWidth: width, copies, documentType }) => {
          if (!receiptSale) {
            return {
              ok: false,
              documentType,
              documentNumber: '',
              printerUsed: 'None',
              error: 'No active sale selected.',
            };
          }
          const isReprint = sales.some((s) => s.id === receiptSale.id);
          return printerHook.executePrintSale(receiptSale, {
            paperWidth: width,
            copies,
            documentType,
            isReprint,
            onSystemPrintFallback: () => {
              if (typeof window !== 'undefined' && typeof window.print === 'function') {
                window.print();
              }
            },
          });
        }}
        onClose={() => setReceiptSale(null)}
      />

      <UnknownBarcodeModal
        open={Boolean(unknownBarcodePrompt)}
        barcode={unknownBarcodePrompt || ''}
        products={products}
        canRegisterBarcode={canRegisterBarcode}
        onAssignAndAdd={async ({ productId, variantId, barcode, format, label }) => {
          await apiClient.assignProductBarcode(activeBusiness.businessId, productId, {
            barcode,
            variantId,
            format,
            label,
          });
          await loadPosWorkspace();
          const targetProd = products.find((p) => p.id === productId);
          if (targetProd) {
            const targetVar = variantId
              ? targetProd.variants.find((v) => v.id === variantId) ?? null
              : null;
            handleAddCartItem(targetProd, targetVar);
            setNotice(`Registered barcode "${barcode}" to ${targetProd.name} and added to cart.`);
          }
        }}
        onClose={() => setUnknownBarcodePrompt(null)}
      />
    </div>
  );
};
