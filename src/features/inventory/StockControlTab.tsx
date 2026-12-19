import React, { useCallback, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, Barcode, CalendarClock, Camera, SlidersHorizontal } from 'lucide-react';
import type {
  BarcodeScannerSettings,
  BranchRecord,
  InventoryBatchRecord,
  ProductRecord,
  SupplierRecord,
} from '../../types/pos';
import { apiClient } from '../../services/apiClient';
import { useBarcodeScanner } from '../../hooks/useBarcodeScanner';
import { DEFAULT_SCANNER_SETTINGS } from '../../services/hardware/hardwareSettingsService';
import { CameraBarcodeModal } from '../../components/hardware/CameraBarcodeModal';
import { formatMinorUnits, fromMinorUnits, getCurrencyByCode, toMinorUnits } from '../../utils/currency';
import { classifyExpiryHealth } from '../../utils/inventory';
import { findProductByScanCode } from '../../utils/posCheckout';

interface StockControlTabProps {
  businessId: string;
  branches: BranchRecord[];
  currencyCode: string;
  products: ProductRecord[];
  suppliers: SupplierRecord[];
  batches: InventoryBatchRecord[];
  scannerSettings?: BarcodeScannerSettings;
  canManageStock: boolean;
  onError: (message: string) => void;
  onDataChanged: (notice?: string) => Promise<void>;
}

type AdjustType =
  | 'purchase_receipt'
  | 'adjustment_in'
  | 'adjustment_out'
  | 'damage_loss'
  | 'return_restock'
  | 'opening_stock';

export const StockControlTab: React.FC<StockControlTabProps> = ({
  businessId,
  branches,
  currencyCode,
  products,
  suppliers,
  batches,
  scannerSettings,
  canManageStock,
  onError,
  onDataChanged,
}) => {
  const currency = getCurrencyByCode(currencyCode);
  const decimalPlaces = currency.decimalPlaces;
  const effectiveScanner = scannerSettings ?? DEFAULT_SCANNER_SETTINGS;

  const [adjProductId, setAdjProductId] = useState(products[0]?.id ?? '');
  const [adjVariantId, setAdjVariantId] = useState('');
  const [adjBranchId, setAdjBranchId] = useState(branches[0]?.id ?? '');
  const [adjType, setAdjType] = useState<AdjustType>('purchase_receipt');
  const [adjQty, setAdjQty] = useState('1');
  const [adjCostDecimal, setAdjCostDecimal] = useState('');
  const [adjSupplierId, setAdjSupplierId] = useState('');
  const [adjBatchNo, setAdjBatchNo] = useState('');
  const [adjExpiryDate, setAdjExpiryDate] = useState('');
  const [adjReference, setAdjReference] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [submittingAdj, setSubmittingAdj] = useState(false);

  const [scanInput, setScanInput] = useState('');
  const [scanBanner, setScanBanner] = useState<{ tone: 'success' | 'error'; text: string } | null>(
    null
  );
  const [cameraOpen, setCameraOpen] = useState(false);
  const lastScannedKeyRef = useRef<string | null>(null);

  const [trfProductId, setTrfProductId] = useState(products[0]?.id ?? '');
  const [trfVariantId, setTrfVariantId] = useState('');
  const [fromBranchId, setFromBranchId] = useState(branches[0]?.id ?? '');
  const [toBranchId, setToBranchId] = useState(branches[1]?.id ?? '');
  const [trfQty, setTrfQty] = useState('1');
  const [trfReason, setTrfReason] = useState('');
  const [submittingTrf, setSubmittingTrf] = useState(false);

  const handleStockBarcodeScan = useCallback(
    (code: string) => {
      const match = findProductByScanCode(products, code);
      if (!match) {
        setScanBanner({
          tone: 'error',
          text: `Barcode "${code}" is not registered to any product in this catalog.`,
        });
        return;
      }

      const nextProductId = match.product.id;
      const nextVariantId = match.variant?.id ?? '';
      const scanKey = `${nextProductId}:${nextVariantId}`;

      if (
        lastScannedKeyRef.current === scanKey &&
        adjProductId === nextProductId &&
        adjVariantId === nextVariantId
      ) {
        const currentQty = Math.max(1, Number.parseInt(adjQty, 10) || 1);
        const incremented = currentQty + 1;
        setAdjQty(String(incremented));
        setScanBanner({
          tone: 'success',
          text: `Scanned ${match.product.name}${match.variant ? ` (${match.variant.variantName})` : ''} — counted quantity: ${incremented}.`,
        });
      } else {
        lastScannedKeyRef.current = scanKey;
        setAdjProductId(nextProductId);
        setAdjVariantId(nextVariantId);
        setAdjCostDecimal(fromMinorUnits(match.product.costMinor, decimalPlaces));
        setAdjQty('1');
        setScanBanner({
          tone: 'success',
          text: `Selected ${match.product.name}${match.variant ? ` (${match.variant.variantName})` : ''} for stock receiving / count (Qty: 1). Scan again to increment.`,
        });
      }
      setScanInput('');
    },
    [products, adjProductId, adjVariantId, adjQty, decimalPlaces]
  );

  const { handleCameraScan, handleManualScan } = useBarcodeScanner({
    settings: effectiveScanner,
    enabled: canManageStock && products.length > 0 && !cameraOpen,
    onScanCode: (code) => {
      handleStockBarcodeScan(code);
    },
    onInvalidScan: (_raw, reason) => {
      setScanBanner({ tone: 'error', text: reason });
    },
  });

  const selectedAdjProduct = useMemo(
    () => products.find((p) => p.id === adjProductId) ?? products[0] ?? null,
    [products, adjProductId]
  );

  const selectedTrfProduct = useMemo(
    () => products.find((p) => p.id === trfProductId) ?? products[0] ?? null,
    [products, trfProductId]
  );

  const availableInSourceBranch = useMemo(() => {
    if (!selectedTrfProduct || !fromBranchId) return 0;
    const targetVar = trfVariantId || null;
    const match = selectedTrfProduct.branchStocks.find(
      (bs) => bs.branchId === fromBranchId && (bs.variantId ?? null) === targetVar
    );
    return match?.quantity ?? 0;
  }, [selectedTrfProduct, fromBranchId, trfVariantId]);

  const isInboundAdjustment =
    adjType === 'purchase_receipt' ||
    adjType === 'adjustment_in' ||
    adjType === 'return_restock' ||
    adjType === 'opening_stock';

  const handleAdjustStock = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedAdjProduct) return;
    onError('');

    const qty = Number(adjQty);
    if (!Number.isInteger(qty) || qty <= 0) {
      onError('Adjustment quantity must be a positive whole number.');
      return;
    }

    let unitCostMinor = selectedAdjProduct.costMinor;
    if (adjCostDecimal.trim()) {
      try {
        unitCostMinor = toMinorUnits(adjCostDecimal, decimalPlaces);
      } catch (err) {
        onError(err instanceof Error ? err.message : 'Invalid unit cost amount.');
        return;
      }
    }

    setSubmittingAdj(true);
    try {
      const res = await apiClient.adjustStock(businessId, {
        productId: selectedAdjProduct.id,
        variantId: adjVariantId || null,
        branchId: adjBranchId || branches[0]?.id || '',
        movementType: adjType,
        quantity: qty,
        unitCostMinor,
        supplierId: adjSupplierId || null,
        batchNumber: isInboundAdjustment ? adjBatchNo.trim() : undefined,
        expiryDate: isInboundAdjustment && adjExpiryDate ? adjExpiryDate : null,
        referenceCode: adjReference.trim(),
        reason: adjReason.trim(),
      });

      setAdjQty('1');
      setAdjBatchNo('');
      setAdjExpiryDate('');
      setAdjReference('');
      setAdjReason('');
      await onDataChanged(
        `Updated stock for "${selectedAdjProduct.name}". New branch balance: ${res.balanceAfter}.`
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to adjust stock.');
    } finally {
      setSubmittingAdj(false);
    }
  };

  const handleTransferStock = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedTrfProduct) return;
    onError('');

    const qty = Number(trfQty);
    if (!Number.isInteger(qty) || qty <= 0) {
      onError('Transfer quantity must be a positive whole number.');
      return;
    }

    setSubmittingTrf(true);
    try {
      const res = await apiClient.transferStock(businessId, {
        productId: selectedTrfProduct.id,
        variantId: trfVariantId || null,
        fromBranchId,
        toBranchId,
        quantity: qty,
        reason: trfReason.trim(),
      });

      setTrfQty('1');
      setTrfReason('');
      await onDataChanged(
        `Transferred ${qty} units (${res.transferRef}). Source balance: ${res.fromBalanceAfter} · Destination balance: ${res.toBalanceAfter}.`
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to complete branch transfer.');
    } finally {
      setSubmittingTrf(false);
    }
  };

  return (
    <div className="space-y-6">
      {!canManageStock && (
        <div className="rounded-xl border border-slate-200 bg-white px-5 py-4 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
          Stock receipts, adjustments, and branch transfers require Storekeeper, Inventory Manager, Branch Manager, or Business Owner permissions.
        </div>
      )}

      {canManageStock && products.length === 0 && (
        <div className="rounded-xl border border-slate-200 bg-white px-5 py-6 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
          Register at least one product in Catalog &amp; Pricing before posting stock adjustments or branch transfers.
        </div>
      )}

      {canManageStock && products.length > 0 && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4 dark:border-slate-800">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Stock Adjustment &amp; Goods Receipt
                </h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Receive supplier stock, record batch/expiry dates, or write off damaged units.
                </p>
              </div>
              <SlidersHorizontal className="h-4 w-4 text-slate-400" aria-hidden="true" />
            </div>

            <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/60">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <label htmlFor="stock-barcode-scan-input" className="sr-only">
                    Scan barcode for stock receiving or inventory count
                  </label>
                  <Barcode
                    className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    id="stock-barcode-scan-input"
                    data-barcode-input="true"
                    type="text"
                    value={scanInput}
                    onChange={(e) => setScanInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === 'Tab') {
                        if (!scanInput.trim()) return;
                        e.preventDefault();
                        handleManualScan(scanInput);
                      }
                    }}
                    placeholder="Scan barcode to select product or increment count..."
                    className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pr-3 pl-8 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
                {effectiveScanner.cameraEnabled && (
                  <button
                    type="button"
                    onClick={() => setCameraOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Camera Scan</span>
                  </button>
                )}
              </div>
              {scanBanner && (
                <div
                  role={scanBanner.tone === 'error' ? 'alert' : 'status'}
                  className={`mt-2 rounded-md px-2.5 py-1.5 text-[11px] font-medium ${
                    scanBanner.tone === 'error'
                      ? 'border border-red-200 bg-red-50 text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300'
                      : 'border border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300'
                  }`}
                >
                  {scanBanner.text}
                </div>
              )}
            </div>

            <form onSubmit={(e) => void handleAdjustStock(e)} className="mt-4 space-y-3.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="adj-product" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Product *
                  </label>
                  <select
                    id="adj-product"
                    value={selectedAdjProduct?.id ?? ''}
                    onChange={(e) => {
                      setAdjProductId(e.target.value);
                      setAdjVariantId('');
                      const p = products.find((item) => item.id === e.target.value);
                      if (p) setAdjCostDecimal(fromMinorUnits(p.costMinor, decimalPlaces));
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.sku})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="adj-branch" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Branch *
                  </label>
                  <select
                    id="adj-branch"
                    value={adjBranchId}
                    onChange={(e) => setAdjBranchId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.branchName}
                      </option>
                    ))}
                  </select>
                </div>

                {selectedAdjProduct && selectedAdjProduct.variants.length > 0 && (
                  <div className="sm:col-span-2">
                    <label htmlFor="adj-variant" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Product Variation
                    </label>
                    <select
                      id="adj-variant"
                      value={adjVariantId}
                      onChange={(e) => setAdjVariantId(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    >
                      <option value="">Default SKU ({selectedAdjProduct.sku})</option>
                      {selectedAdjProduct.variants.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.variantName} ({v.sku})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label htmlFor="adj-type" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Movement Type *
                  </label>
                  <select
                    id="adj-type"
                    value={adjType}
                    onChange={(e) => setAdjType(e.target.value as AdjustType)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="purchase_receipt">Purchase Receipt (+)</option>
                    <option value="adjustment_in">Stock Count Surplus (+)</option>
                    <option value="return_restock">Customer Return Restock (+)</option>
                    <option value="opening_stock">Opening Balance (+)</option>
                    <option value="adjustment_out">Stock Count Shrinkage (-)</option>
                    <option value="damage_loss">Damage / Expiry Write-off (-)</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="adj-qty" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Quantity *
                  </label>
                  <input
                    id="adj-qty"
                    type="number"
                    min={1}
                    step={1}
                    required
                    value={adjQty}
                    onChange={(e) => setAdjQty(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>

                {isInboundAdjustment && (
                  <>
                    <div>
                      <label htmlFor="adj-cost" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Unit Cost ({currencyCode})
                      </label>
                      <input
                        id="adj-cost"
                        type="text"
                        inputMode="decimal"
                        value={adjCostDecimal}
                        onChange={(e) => setAdjCostDecimal(e.target.value)}
                        placeholder={
                          selectedAdjProduct
                            ? fromMinorUnits(selectedAdjProduct.costMinor, decimalPlaces)
                            : '0.00'
                        }
                        className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>

                    <div>
                      <label htmlFor="adj-supplier" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Supplier
                      </label>
                      <select
                        id="adj-supplier"
                        value={adjSupplierId}
                        onChange={(e) => setAdjSupplierId(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      >
                        <option value="">Not specified</option>
                        {suppliers.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="adj-batch" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Batch / Lot Number
                      </label>
                      <input
                        id="adj-batch"
                        type="text"
                        value={adjBatchNo}
                        onChange={(e) => setAdjBatchNo(e.target.value)}
                        placeholder="Optional batch tracking"
                        className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>

                    <div>
                      <label htmlFor="adj-expiry" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Expiry Date
                      </label>
                      <input
                        id="adj-expiry"
                        type="date"
                        value={adjExpiryDate}
                        onChange={(e) => setAdjExpiryDate(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>
                  </>
                )}

                <div>
                  <label htmlFor="adj-ref" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Reference / GRN #
                  </label>
                  <input
                    id="adj-ref"
                    type="text"
                    value={adjReference}
                    onChange={(e) => setAdjReference(e.target.value)}
                    placeholder="Reference code"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label htmlFor="adj-reason" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Audit Reason
                  </label>
                  <input
                    id="adj-reason"
                    type="text"
                    value={adjReason}
                    onChange={(e) => setAdjReason(e.target.value)}
                    placeholder="Note recorded in ledger"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="submit"
                  disabled={submittingAdj}
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  {submittingAdj ? 'Recording...' : 'Post Stock Movement'}
                </button>
              </div>
            </form>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4 dark:border-slate-800">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Branch-to-Branch Stock Transfer
                </h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Atomically move stock between branches inside this business with dual ledger entries.
                </p>
              </div>
              <ArrowLeftRight className="h-4 w-4 text-slate-400" aria-hidden="true" />
            </div>

            {branches.length < 2 ? (
              <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
                Add at least two branches in Businesses &amp; Branches to transfer stock across locations.
              </div>
            ) : (
              <form onSubmit={(e) => void handleTransferStock(e)} className="mt-4 space-y-3.5">
                <div>
                  <label htmlFor="trf-product" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Product *
                  </label>
                  <select
                    id="trf-product"
                    value={selectedTrfProduct?.id ?? ''}
                    onChange={(e) => {
                      setTrfProductId(e.target.value);
                      setTrfVariantId('');
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.sku})
                      </option>
                    ))}
                  </select>
                </div>

                {selectedTrfProduct && selectedTrfProduct.variants.length > 0 && (
                  <div>
                    <label htmlFor="trf-variant" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Product Variation
                    </label>
                    <select
                      id="trf-variant"
                      value={trfVariantId}
                      onChange={(e) => setTrfVariantId(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    >
                      <option value="">Default SKU ({selectedTrfProduct.sku})</option>
                      {selectedTrfProduct.variants.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.variantName} ({v.sku})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="trf-from" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Source Branch *
                    </label>
                    <select
                      id="trf-from"
                      value={fromBranchId}
                      onChange={(e) => setFromBranchId(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    >
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.branchName}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="trf-to" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Destination Branch *
                    </label>
                    <select
                      id="trf-to"
                      value={toBranchId}
                      onChange={(e) => setToBranchId(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    >
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.branchName}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                  Available in selected source branch:{' '}
                  <span className="font-mono font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                    {availableInSourceBranch}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="trf-qty" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Quantity to Transfer *
                    </label>
                    <input
                      id="trf-qty"
                      type="number"
                      min={1}
                      step={1}
                      required
                      value={trfQty}
                      onChange={(e) => setTrfQty(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>

                  <div>
                    <label htmlFor="trf-reason" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Dispatch Note
                    </label>
                    <input
                      id="trf-reason"
                      type="text"
                      value={trfReason}
                      onChange={(e) => setTrfReason(e.target.value)}
                      placeholder="Transfer reason"
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                </div>

                <div className="flex justify-end pt-2">
                  <button
                    type="submit"
                    disabled={submittingTrf}
                    className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 whitespace-nowrap shrink-0"
                  >
                    {submittingTrf ? 'Transferring...' : 'Execute Branch Transfer'}
                  </button>
                </div>
              </form>
            )}
          </section>
        </div>
      )}

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Batch &amp; Expiry Traceability
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Lot numbers, received unit costs, and expiry warnings sorted by earliest expiration.
            </p>
          </div>
          <CalendarClock className="h-4 w-4 text-slate-400" aria-hidden="true" />
        </div>

        {batches.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
            No batch-tracked inventory lots recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                  <th className="px-4 py-3 font-medium">Batch #</th>
                  <th className="px-4 py-3 font-medium">Product</th>
                  <th className="px-4 py-3 font-medium">Branch</th>
                  <th className="px-4 py-3 font-medium">Supplier</th>
                  <th className="px-4 py-3 text-right font-medium">Unit Cost</th>
                  <th className="px-4 py-3 text-right font-medium">Received Qty</th>
                  <th className="px-4 py-3 font-medium">Expiry Date</th>
                  <th className="px-4 py-3 text-right font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {batches.map((b) => {
                  const health = classifyExpiryHealth(b.expiryDate);
                  return (
                    <tr key={b.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-3 font-mono font-medium text-slate-900 dark:text-slate-100">
                        {b.batchNumber}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {b.productName}
                        </div>
                        <div className="font-mono text-slate-500 dark:text-slate-400">
                          {b.productSku}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-slate-700 dark:text-slate-300">{b.branchName}</td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-400">
                        {b.supplierName || '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {formatMinorUnits(b.unitCostMinor, currencyCode)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                        {b.quantity}
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-700 dark:text-slate-300">
                        {b.expiryDate || 'No expiry'}
                      </td>
                      <td className="px-4 py-3 text-right font-medium">
                        {health === 'expired' ? (
                          <span className="text-red-600 dark:text-red-400">Expired</span>
                        ) : health === 'expiring_soon' ? (
                          <span className="text-amber-600 dark:text-amber-400">Expiring Soon</span>
                        ) : health === 'valid' ? (
                          <span className="text-emerald-600 dark:text-emerald-400">Valid</span>
                        ) : (
                          <span className="text-slate-500 dark:text-slate-400">Standard</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <CameraBarcodeModal
        open={cameraOpen}
        preferredDeviceId={effectiveScanner.preferredCameraDeviceId}
        continuous={effectiveScanner.continuousCameraScan}
        duplicateCooldownMs={effectiveScanner.duplicateCooldownMs}
        title="Scan Stock Item Barcode"
        onDetected={handleCameraScan}
        onClose={() => setCameraOpen(false)}
      />
    </div>
  );
};
