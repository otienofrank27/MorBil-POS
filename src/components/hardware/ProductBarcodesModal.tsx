import React, { useEffect, useRef, useState } from 'react';
import JsBarcode from 'jsbarcode';
import QRCode from 'qrcode';
import { Barcode, Plus, Trash2, Wand2, X } from 'lucide-react';
import type { BarcodeFormat, ProductRecord } from '../../types/pos';
import { apiClient } from '../../services/apiClient';
import {
  generateCode128Value,
  generateEan13Barcode,
  isDuplicateBarcodeInBusiness,
  validateBarcodeValue,
} from '../../services/hardware/barcodeScannerService';

interface ProductBarcodesModalProps {
  open: boolean;
  businessId: string;
  product: ProductRecord | null;
  allProducts: ProductRecord[];
  canEditCatalog: boolean;
  onUpdated: () => Promise<void>;
  onClose: () => void;
}

const BarcodeSvgPreview: React.FC<{ value: string; format: BarcodeFormat }> = ({
  value,
  format,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');

  useEffect(() => {
    if (!value) return;
    if (format === 'QR') {
      void QRCode.toDataURL(value, { width: 120, margin: 1 })
        .then(setQrDataUrl)
        .catch(() => setQrDataUrl(''));
      return;
    }

    setQrDataUrl('');
    if (!svgRef.current) return;
    try {
      const jsFmt =
        format === 'EAN13'
          ? 'EAN13'
          : format === 'EAN8'
            ? 'EAN8'
            : format === 'UPCA'
              ? 'UPC'
              : format === 'CODE39'
                ? 'CODE39'
                : 'CODE128';
      JsBarcode(svgRef.current, value, {
        format: jsFmt,
        width: 1.6,
        height: 44,
        displayValue: true,
        fontSize: 12,
        margin: 4,
      });
    } catch {
      try {
        JsBarcode(svgRef.current, value, {
          format: 'CODE128',
          width: 1.5,
          height: 44,
          displayValue: true,
          fontSize: 12,
          margin: 4,
        });
      } catch {

      }
    }
  }, [value, format]);

  if (!value) return null;
  if (format === 'QR' && qrDataUrl) {
    return (
      <div className="flex flex-col items-center">
        <img src={qrDataUrl} alt={`QR code ${value}`} className="h-24 w-24" />
        <span className="mt-1 font-mono text-[11px] text-slate-600">{value}</span>
      </div>
    );
  }
  return <svg ref={svgRef} className="max-w-full bg-white p-1" aria-label={`Barcode ${value}`} />;
};

export const ProductBarcodesModal: React.FC<ProductBarcodesModalProps> = ({
  open,
  businessId,
  product,
  allProducts,
  canEditCatalog,
  onUpdated,
  onClose,
}) => {
  const [barcodeValue, setBarcodeValue] = useState('');
  const [format, setFormat] = useState<BarcodeFormat>('EAN13');
  const [variantId, setVariantId] = useState('');
  const [label, setLabel] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setBarcodeValue('');
    setFormat('EAN13');
    setVariantId('');
    setLabel('');
    setError(null);
  }, [open, product?.id]);

  if (!open || !product) return null;

  const extraList = product.additionalBarcodes ?? [];

  const handleGenerate = () => {
    setError(null);
    if (format === 'EAN13') {
      setBarcodeValue(generateEan13Barcode(product.sku));
    } else {
      setBarcodeValue(generateCode128Value(product.sku));
      if (format !== 'QR') setFormat('CODE128');
    }
  };

  const handleAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEditCatalog) return;
    const validation = validateBarcodeValue(barcodeValue, format === 'AUTO' ? 'AUTO' : format, 2);
    if (!validation.valid) {
      setError(validation.error || 'Invalid barcode.');
      return;
    }

    const dup = isDuplicateBarcodeInBusiness(allProducts, validation.normalized);
    if (dup.duplicate) {
      setError(
        `Duplicate barcode "${validation.normalized}" is already used by "${dup.productName}" in this business.`
      );
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await apiClient.assignProductBarcode(businessId, product.id, {
        barcode: validation.normalized,
        variantId: variantId || null,
        format: validation.format,
        label: label.trim(),
      });
      setBarcodeValue('');
      setLabel('');
      await onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to assign barcode.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRemove = async (barcodeId: string) => {
    if (!canEditCatalog) return;
    setError(null);
    try {
      await apiClient.deleteProductBarcode(businessId, product.id, barcodeId);
      await onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove barcode.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="product-barcodes-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Barcode className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <div>
              <h2
                id="product-barcodes-title"
                className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100"
              >
                Barcodes &amp; Formats — {product.name}
              </h2>
              <p className="font-mono text-[11px] text-slate-500">SKU: {product.sku}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close product barcodes modal"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-5 overflow-y-auto p-5">
          {product.barcode && (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950/60">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Primary Product Barcode
                </div>
                <div className="mt-1 font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                  {product.barcode}
                </div>
              </div>
              <div className="rounded bg-white p-1.5">
                <BarcodeSvgPreview value={product.barcode} format="AUTO" />
              </div>
            </div>
          )}

          <div>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Registered Barcode Associations ({extraList.length})
            </h3>
            {extraList.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500 dark:border-slate-800">
                No additional barcodes assigned yet. Add secondary manufacturer codes, supplier cartons, or variation barcodes below.
              </div>
            ) : (
              <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                {extraList.map((item) => {
                  const variantName = item.variantId
                    ? product.variants.find((v) => v.id === item.variantId)?.variantName
                    : null;
                  return (
                    <div
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {item.barcode}
                          </span>
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            {item.format}
                          </span>
                          {item.isPrimary && (
                            <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                              Primary
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          {variantName ? `Variation: ${variantName}` : 'Base Product'}
                          {item.label ? ` · ${item.label}` : ''}
                        </div>
                      </div>

                      {canEditCatalog && (
                        <button
                          type="button"
                          onClick={() => void handleRemove(item.id)}
                          aria-label={`Remove barcode ${item.barcode}`}
                          className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-600 dark:border-slate-700"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {canEditCatalog && (
            <form
              onSubmit={handleAssign}
              className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950/60"
            >
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Generate or Assign Additional Barcode
                </h4>
                <button
                  type="button"
                  onClick={handleGenerate}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-50 dark:border-slate-700 dark:bg-slate-900 dark:text-emerald-400"
                >
                  <Wand2 className="h-3 w-3" aria-hidden="true" />
                  <span>Generate {format === 'EAN13' ? 'EAN-13' : 'Code 128'}</span>
                </button>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label
                    htmlFor="assign-barcode-format"
                    className="block text-[11px] font-medium text-slate-600 dark:text-slate-400"
                  >
                    Format
                  </label>
                  <select
                    id="assign-barcode-format"
                    value={format}
                    onChange={(e) => setFormat(e.target.value as BarcodeFormat)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  >
                    <option value="EAN13">EAN-13</option>
                    <option value="EAN8">EAN-8</option>
                    <option value="UPCA">UPC-A</option>
                    <option value="CODE128">Code 128</option>
                    <option value="CODE39">Code 39</option>
                    <option value="QR">QR Code</option>
                    <option value="AUTO">Auto Detect</option>
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label
                    htmlFor="assign-barcode-value"
                    className="block text-[11px] font-medium text-slate-600 dark:text-slate-400"
                  >
                    Barcode Value
                  </label>
                  <input
                    id="assign-barcode-value"
                    type="text"
                    required
                    value={barcodeValue}
                    onChange={(e) => setBarcodeValue(e.target.value)}
                    placeholder="Scan or enter barcode value..."
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {product.variants.length > 0 && (
                  <div>
                    <label
                      htmlFor="assign-barcode-variant"
                      className="block text-[11px] font-medium text-slate-600 dark:text-slate-400"
                    >
                      Variation Scope
                    </label>
                    <select
                      id="assign-barcode-variant"
                      value={variantId}
                      onChange={(e) => setVariantId(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    >
                      <option value="">Base product</option>
                      {product.variants.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.variantName} ({v.sku})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="assign-barcode-label"
                    className="block text-[11px] font-medium text-slate-600 dark:text-slate-400"
                  >
                    Label Note (Optional)
                  </label>
                  <input
                    id="assign-barcode-label"
                    type="text"
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    placeholder="Barcode label"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              {barcodeValue.trim() && (
                <div className="flex justify-center rounded-lg border border-slate-200 bg-white p-2">
                  <BarcodeSvgPreview value={barcodeValue.trim()} format={format} />
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
                >
                  {error}
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{submitting ? 'Saving...' : 'Assign Barcode'}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
