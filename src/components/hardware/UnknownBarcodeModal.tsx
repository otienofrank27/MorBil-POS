import React, { useMemo, useState } from 'react';
import { AlertTriangle, Barcode, CheckCircle2, X } from 'lucide-react';
import type { BarcodeFormat, ProductRecord, ProductVariantRecord } from '../../types/pos';
import { detectBarcodeFormat } from '../../services/hardware/barcodeScannerService';

interface UnknownBarcodeModalProps {
  open: boolean;
  barcode: string;
  products: ProductRecord[];
  canRegisterBarcode: boolean;
  onAssignAndAdd: (params: {
    productId: string;
    variantId: string | null;
    barcode: string;
    format: BarcodeFormat;
    label: string;
  }) => Promise<void>;
  onClose: () => void;
}

export const UnknownBarcodeModal: React.FC<UnknownBarcodeModalProps> = ({
  open,
  barcode,
  products,
  canRegisterBarcode,
  onAssignAndAdd,
  onClose,
}) => {
  const [search, setSearch] = useState('');
  const [selectedProductId, setSelectedProductId] = useState('');
  const [selectedVariantId, setSelectedVariantId] = useState('');
  const [label, setLabel] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return products.slice(0, 50);
    return products
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          p.barcode.toLowerCase().includes(q)
      )
      .slice(0, 50);
  }, [products, search]);

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === selectedProductId) ?? null,
    [products, selectedProductId]
  );

  if (!open || !barcode) return null;

  const detectedFormat = detectBarcodeFormat(barcode);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canRegisterBarcode || !selectedProduct) return;
    setSubmitting(true);
    setError(null);
    try {
      await onAssignAndAdd({
        productId: selectedProduct.id,
        variantId: selectedVariantId || null,
        barcode,
        format: detectedFormat,
        label: label.trim() || 'POS quick-assigned barcode',
      });
      setSelectedProductId('');
      setSelectedVariantId('');
      setLabel('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to register barcode.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="unknown-barcode-title"
    >
      <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-500" aria-hidden="true" />
            <h2
              id="unknown-barcode-title"
              className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100"
            >
              Unregistered Barcode Scanned
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close unknown barcode dialog"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs dark:border-amber-900/60 dark:bg-amber-950/30">
            <div className="flex items-center justify-between gap-2">
              <span className="text-amber-800 dark:text-amber-300">
                Barcode is not registered to any product in this business:
              </span>
              <span className="font-mono text-[11px] text-amber-700 dark:text-amber-400">
                {detectedFormat}
              </span>
            </div>
            <div className="mt-1 flex items-center gap-2 font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
              <Barcode className="h-4 w-4 text-amber-600" aria-hidden="true" />
              <span>{barcode}</span>
            </div>
          </div>

          {!canRegisterBarcode ? (
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Ask a supervisor or inventory manager with catalog editing permissions to assign this barcode to a product.
            </p>
          ) : (
            <>
              <div>
                <label
                  htmlFor="unknown-barcode-product-search"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Search Product to Register Barcode
                </label>
                <input
                  id="unknown-barcode-product-search"
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter products by name or SKU..."
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label
                  htmlFor="unknown-barcode-product-select"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Target Product
                </label>
                <select
                  id="unknown-barcode-product-select"
                  required
                  value={selectedProductId}
                  onChange={(e) => {
                    setSelectedProductId(e.target.value);
                    setSelectedVariantId('');
                  }}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="">Select a product...</option>
                  {filteredProducts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.sku})
                    </option>
                  ))}
                </select>
              </div>

              {selectedProduct && selectedProduct.variants.length > 0 && (
                <div>
                  <label
                    htmlFor="unknown-barcode-variant-select"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Variation (Optional)
                  </label>
                  <select
                    id="unknown-barcode-variant-select"
                    value={selectedVariantId}
                    onChange={(e) => setSelectedVariantId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="">Base product / default</option>
                    {selectedProduct.variants.map((v: ProductVariantRecord) => (
                      <option key={v.id} value={v.id}>
                        {v.variantName} ({v.sku})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label
                  htmlFor="unknown-barcode-label"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Association Note (Optional)
                </label>
                <input
                  id="unknown-barcode-label"
                  type="text"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="Barcode label"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <p className="text-[11px] text-slate-500">
                Existing product barcodes are preserved — this registers an additional association and adds the item to the active cart.
              </p>
            </>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
            >
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              Dismiss
            </button>
            {canRegisterBarcode && (
              <button
                type="submit"
                disabled={!selectedProduct || submitting}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{submitting ? 'Registering...' : 'Register & Add to Cart'}</span>
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};
