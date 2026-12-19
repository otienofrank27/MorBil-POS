import React, { useEffect, useMemo, useRef, useState } from 'react';
import JsBarcode from 'jsbarcode';
import QRCode from 'qrcode';
import { Printer, Tags, X } from 'lucide-react';
import type { BarcodeFormat, ProductRecord } from '../../types/pos';
import { formatMinorUnits } from '../../utils/currency';
import { detectBarcodeFormat } from '../../services/hardware/barcodeScannerService';

interface BarcodeLabelModalProps {
  open: boolean;
  products: ProductRecord[];
  currencyCode: string;
  onClose: () => void;
}

const LabelGraphic: React.FC<{ value: string; format: BarcodeFormat }> = ({ value, format }) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [qrUrl, setQrUrl] = useState('');

  useEffect(() => {
    if (!value) return;
    const resolved = format === 'AUTO' ? detectBarcodeFormat(value) : format;
    if (resolved === 'QR') {
      void QRCode.toDataURL(value, { width: 88, margin: 1 })
        .then(setQrUrl)
        .catch(() => setQrUrl(''));
      return;
    }
    setQrUrl('');
    if (!svgRef.current) return;
    try {
      const fmtName =
        resolved === 'EAN13'
          ? 'EAN13'
          : resolved === 'EAN8'
            ? 'EAN8'
            : resolved === 'UPCA'
              ? 'UPC'
              : resolved === 'CODE39'
                ? 'CODE39'
                : 'CODE128';
      JsBarcode(svgRef.current, value, {
        format: fmtName,
        width: 1.4,
        height: 38,
        displayValue: true,
        fontSize: 11,
        margin: 2,
      });
    } catch {
      try {
        JsBarcode(svgRef.current, value, {
          format: 'CODE128',
          width: 1.3,
          height: 38,
          displayValue: true,
          fontSize: 11,
          margin: 2,
        });
      } catch {

      }
    }
  }, [value, format]);

  if (qrUrl) {
    return (
      <div className="flex flex-col items-center">
        <img src={qrUrl} alt={`Label QR ${value}`} className="h-16 w-16" />
        <span className="font-mono text-[10px] text-slate-800">{value}</span>
      </div>
    );
  }
  return <svg ref={svgRef} className="mx-auto max-w-full" aria-label={`Label barcode ${value}`} />;
};

export const BarcodeLabelModal: React.FC<BarcodeLabelModalProps> = ({
  open,
  products,
  currencyCode,
  onClose,
}) => {
  const [copiesByProduct, setCopiesByProduct] = useState<Record<string, number>>({});
  const [showPrice, setShowPrice] = useState(true);
  const [formatOverride, setFormatOverride] = useState<BarcodeFormat>('AUTO');

  useEffect(() => {
    if (!open) return;
    const initial: Record<string, number> = {};
    for (const p of products) {
      initial[p.id] = 1;
    }
    setCopiesByProduct(initial);
  }, [open, products]);

  const expandedLabels = useMemo(() => {
    const out: Array<{ key: string; product: ProductRecord; code: string }> = [];
    for (const p of products) {
      const count = Math.max(1, Math.min(30, copiesByProduct[p.id] ?? 1));
      const code = p.barcode?.trim() || p.sku;
      for (let i = 0; i < count; i += 1) {
        out.push({ key: `${p.id}_${i}`, product: p, code });
      }
    }
    return out;
  }, [products, copiesByProduct]);

  if (!open || products.length === 0) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="barcode-label-modal-title"
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Tags className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <div>
              <h2
                id="barcode-label-modal-title"
                className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100"
              >
                Barcode Label Sheet ({expandedLabels.length} {expandedLabels.length === 1 ? 'label' : 'labels'})
              </h2>
              <p className="text-[11px] text-slate-500">
                Includes Product Name, SKU, and scannable barcode for adhesive label or A4 sticker sheets.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Label barcode format"
              value={formatOverride}
              onChange={(e) => setFormatOverride(e.target.value as BarcodeFormat)}
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <option value="AUTO">Auto Format</option>
              <option value="CODE128">Code 128</option>
              <option value="EAN13">EAN-13</option>
              <option value="QR">QR Code</option>
            </select>

            <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={showPrice}
                onChange={(e) => setShowPrice(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600"
              />
              <span>Show Price</span>
            </label>

            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Print Labels</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close label printer"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="border-b border-slate-200 bg-slate-50 px-5 py-3 dark:border-slate-800 dark:bg-slate-950/60">
          <div className="flex flex-wrap items-center gap-3">
            {products.map((p) => (
              <div
                key={p.id}
                className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
              >
                <span className="max-w-[160px] truncate font-medium text-slate-800 dark:text-slate-200">
                  {p.name}
                </span>
                <label htmlFor={`label-copies-${p.id}`} className="text-[11px] text-slate-500">
                  Qty:
                </label>
                <input
                  id={`label-copies-${p.id}`}
                  type="number"
                  min={1}
                  max={30}
                  value={copiesByProduct[p.id] ?? 1}
                  onChange={(e) =>
                    setCopiesByProduct((prev) => ({
                      ...prev,
                      [p.id]: Math.max(1, Math.min(30, Number(e.target.value) || 1)),
                    }))
                  }
                  className="w-14 rounded border border-slate-200 px-1.5 py-0.5 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
            ))}
          </div>
        </div>

        <div className="overflow-y-auto bg-slate-100 p-6 dark:bg-slate-950">
          <div
            id="morbil-printable-labels"
            className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
          >
            {expandedLabels.map((item) => (
              <div
                key={item.key}
                className="flex flex-col items-center justify-between rounded-lg border border-slate-300 bg-white p-3 text-center text-slate-900 shadow-xs"
              >
                <div className="w-full truncate text-xs font-bold">{item.product.name}</div>
                <div className="mt-0.5 font-mono text-[10px] text-slate-600">
                  SKU: {item.product.sku}
                </div>
                <div className="my-1.5 w-full overflow-hidden">
                  <LabelGraphic value={item.code} format={formatOverride} />
                </div>
                {showPrice && (
                  <div className="font-mono text-xs font-bold text-slate-900 tabular-nums">
                    {formatMinorUnits(item.product.sellingPriceMinor, currencyCode)}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
