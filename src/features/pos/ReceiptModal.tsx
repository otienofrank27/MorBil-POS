import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Printer, X } from 'lucide-react';
import type {
  ReceiptPaperWidth,
  ReceiptPrinterSettings,
  SaleRecord,
  UserBusinessMembership,
} from '../../types/pos';
import { formatMinorUnits } from '../../utils/currency';
import type { PrintExecutionResult } from '../../services/hardware/receiptPrintService';

interface ReceiptModalProps {
  sale: SaleRecord | null;
  business: UserBusinessMembership;
  defaultPaperWidth: ReceiptPaperWidth;
  printerSettings?: ReceiptPrinterSettings;
  isReprint?: boolean;
  printingNow?: boolean;
  onPrintToConfiguredPrinter?: (options: {
    paperWidth: ReceiptPaperWidth;
    copies: number;
    documentType: 'sale' | 'invoice' | 'credit';
  }) => Promise<PrintExecutionResult>;
  onClose: () => void;
}

const PAYMENT_LABELS: Record<string, string> = {
  cash: 'Cash',
  mpesa: 'M-Pesa',
  card: 'Card Terminal',
  bank_transfer: 'Bank Transfer',
  customer_credit: 'Customer Credit',
};

export const ReceiptModal: React.FC<ReceiptModalProps> = ({
  sale,
  business,
  defaultPaperWidth,
  printerSettings,
  isReprint = false,
  printingNow = false,
  onPrintToConfiguredPrinter,
  onClose,
}) => {
  const [paperWidth, setPaperWidth] = useState<ReceiptPaperWidth>(defaultPaperWidth);
  const [documentType, setDocumentType] = useState<'sale' | 'invoice' | 'credit'>('sale');
  const [copies, setCopies] = useState<number>(printerSettings?.copies ?? 1);
  const [localPrintError, setLocalPrintError] = useState<string | null>(null);
  const [localPrintSuccess, setLocalPrintSuccess] = useState<string | null>(null);

  useEffect(() => {
    setPaperWidth(defaultPaperWidth);
  }, [defaultPaperWidth]);

  useEffect(() => {
    if (!sale) return;
    setDocumentType(sale.creditDueMinor > 0 ? 'credit' : 'sale');
    setCopies(printerSettings?.copies ?? 1);
    setLocalPrintError(null);
    setLocalPrintSuccess(null);
  }, [sale, printerSettings?.copies]);

  useEffect(() => {
    if (!sale) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sale, onClose]);

  if (!sale) return null;

  const widthClass =
    paperWidth === '58mm'
      ? 'max-w-[260px]'
      : paperWidth === '80mm'
        ? 'max-w-[360px]'
        : 'max-w-2xl';
  const duplicateLabel =
    printerSettings?.duplicateMarking === 'duplicate'
      ? 'DUPLICATE'
      : printerSettings?.duplicateMarking === 'copy'
        ? 'COPY'
        : printerSettings?.duplicateMarking === 'none'
          ? ''
          : 'REPRINT';
  const printFontSize =
    printerSettings?.fontSize === 'small'
      ? '10px'
      : printerSettings?.fontSize === 'large'
        ? '15px'
        : '12px';
  const receiptFooter = [
    business.receiptFooter,
    printerSettings?.returnPolicyText,
  ].filter((line) => line?.trim()).join('\n');

  const handleHardwarePrint = async () => {
    if (!onPrintToConfiguredPrinter) {
      window.print();
      return;
    }
    setLocalPrintError(null);
    setLocalPrintSuccess(null);
    const res = await onPrintToConfiguredPrinter({
      paperWidth,
      copies,
      documentType,
    });
    if (res.ok) {
      setLocalPrintSuccess(`Printed ${res.documentNumber} to ${res.printerUsed}.`);
      if (res.warning) setLocalPrintError(res.warning);
    } else {
      setLocalPrintError(res.error || 'Printer could not complete job.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="receipt-modal-title"
    >
      <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div>
            <h2
              id="receipt-modal-title"
              className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100"
            >
              Receipt Preview — <span className="font-mono">{sale.receiptNumber}</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {sale.branchName} · {new Date(sale.createdAt).toLocaleString()}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="receipt-doc-type" className="sr-only">
              Document Type
            </label>
            <select
              id="receipt-doc-type"
              value={documentType}
              onChange={(e) =>
                setDocumentType(e.target.value as 'sale' | 'invoice' | 'credit')
              }
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <option value="sale">Sale Receipt</option>
              <option value="credit">Credit Receipt</option>
              <option value="invoice">Customer Invoice</option>
            </select>

            <label htmlFor="receipt-paper-width" className="sr-only">
              Paper Width
            </label>
            <select
              id="receipt-paper-width"
              value={paperWidth}
              onChange={(e) => setPaperWidth(e.target.value as ReceiptPaperWidth)}
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <option value="58mm">58mm Thermal</option>
              <option value="80mm">80mm Thermal</option>
              <option value="A4">A4 Invoice</option>
            </select>

            {onPrintToConfiguredPrinter && (
              <>
                <label htmlFor="receipt-copies-select" className="sr-only">
                  Receipt Copies
                </label>
                <select
                  id="receipt-copies-select"
                  value={copies}
                  onChange={(e) => setCopies(Number(e.target.value) || 1)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 font-mono text-xs text-slate-700 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n}x
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  disabled={printingNow}
                  onClick={() => void handleHardwarePrint()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{printingNow ? 'Printing...' : 'Print to Printer'}</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => window.print()}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                onPrintToConfiguredPrinter
                  ? 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                  : 'bg-emerald-600 text-white hover:bg-emerald-700'
              }`}
            >
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{onPrintToConfiguredPrinter ? 'System Print / PDF' : 'Print Receipt'}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close receipt preview"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {(localPrintError || localPrintSuccess) && (
          <div className="border-b border-slate-200 px-5 py-2.5 dark:border-slate-800">
            {localPrintError && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
              >
                <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{localPrintError}</span>
              </div>
            )}
            {localPrintSuccess && (
              <div
                role="status"
                className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
              >
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{localPrintSuccess}</span>
              </div>
            )}
          </div>
        )}

        <div className="overflow-y-auto bg-slate-100 p-6 dark:bg-slate-950">
          <div
            id="morbil-printable-receipt"
            className={`mx-auto w-full ${widthClass} rounded-lg border border-slate-200 bg-white p-5 font-mono text-xs text-slate-900 shadow-sm`}
            style={{ fontSize: printFontSize }}
          >
            <div
              className="border-b border-dashed border-slate-300 pb-3"
              style={{ textAlign: printerSettings?.headerAlignment ?? 'center' }}
            >
              {printerSettings?.showLogo !== false && printerSettings?.businessLogoDataUrl && (
                <img
                  src={printerSettings.businessLogoDataUrl}
                  alt={`${business.businessName} logo`}
                  className="mx-auto mb-2 max-h-14 max-w-[160px] object-contain"
                />
              )}
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-700">
                {documentType === 'invoice'
                  ? 'CUSTOMER INVOICE'
                  : documentType === 'credit'
                    ? 'CREDIT SALE RECEIPT'
                    : 'CASH SALE RECEIPT'}
              </div>
              {isReprint && duplicateLabel && (
                <div className="mt-1 text-xs font-bold uppercase">{duplicateLabel}</div>
              )}
              <div className="mt-1 text-sm font-bold uppercase tracking-wide">{business.businessName}</div>
              <div className="mt-0.5 text-[11px] text-slate-600">{sale.branchName}</div>
              {printerSettings?.showContactDetails !== false && business.address && (
                <div className="text-[11px] text-slate-600">{business.address}</div>
              )}
              {printerSettings?.showContactDetails !== false && business.phone && (
                <div className="text-[11px] text-slate-600">Tel: {business.phone}</div>
              )}
              {printerSettings?.showTaxPin !== false && business.taxId && (
                <div className="text-[11px] text-slate-600">PIN/Tax ID: {business.taxId}</div>
              )}
            </div>

            <div className="space-y-1 border-b border-dashed border-slate-300 py-3 text-[11px]">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Receipt #:</span>
                <span className="font-semibold">{sale.receiptNumber}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Date:</span>
                <span>{new Date(sale.createdAt).toLocaleString()}</span>
              </div>
              {printerSettings?.showCashier !== false && <div className="flex justify-between gap-2">
                <span className="text-slate-500">Cashier:</span>
                <span>{sale.cashierName}</span>
              </div>}
              {printerSettings?.showCustomer !== false && <div className="flex justify-between gap-2">
                <span className="text-slate-500">Customer:</span>
                <span>
                  {sale.customerName}
                  {sale.customerPhone ? ` (${sale.customerPhone})` : ''}
                </span>
              </div>}
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Tier / Status:</span>
                <span className="uppercase">
                  {sale.pricingTier} · {sale.status.replace('_', ' ')}
                </span>
              </div>
            </div>

            <div className="border-b border-dashed border-slate-300 py-3">
              <div className="mb-1.5 flex justify-between text-[11px] font-semibold text-slate-500">
                <span>ITEM</span>
                <span>TOTAL</span>
              </div>
              <div className="space-y-2">
                {sale.items.map((item) => (
                  <div key={item.id} className="text-[11px]">
                    <div className="flex justify-between gap-2">
                      <span className="font-semibold">
                        {item.productName}
                        {item.variantName ? ` (${item.variantName})` : ''}
                      </span>
                      <span className="tabular-nums">
                        {formatMinorUnits(item.lineTotalMinor, sale.currencyCode)}
                      </span>
                    </div>
                    <div className="flex justify-between text-[10px] text-slate-500">
                      <span>
                        {item.quantity} x {formatMinorUnits(item.unitPriceMinor, sale.currencyCode)}
                        {printerSettings?.showDiscounts !== false && item.discountMinor > 0
                          ? ` (-${formatMinorUnits(item.discountMinor, sale.currencyCode)})`
                          : ''}
                      </span>
                      {printerSettings?.showTaxBreakdown !== false && item.taxMinor > 0 && (
                        <span>Tax {formatMinorUnits(item.taxMinor, sale.currencyCode)}</span>
                      )}
                    </div>
                    {item.refundedQuantity > 0 && (
                      <div className="text-[10px] font-semibold text-amber-700">
                        Refunded qty: {item.refundedQuantity}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-1 border-b border-dashed border-slate-300 py-3 text-[11px]">
              <div className="flex justify-between">
                <span className="text-slate-600">Subtotal</span>
                <span className="tabular-nums">
                  {formatMinorUnits(sale.subtotalMinor, sale.currencyCode)}
                </span>
              </div>
              {printerSettings?.showDiscounts !== false && sale.itemDiscountTotalMinor > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>Item Discounts</span>
                  <span className="tabular-nums">
                    -{formatMinorUnits(sale.itemDiscountTotalMinor, sale.currencyCode)}
                  </span>
                </div>
              )}
              {printerSettings?.showDiscounts !== false && sale.cartDiscountMinor > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>Cart Discount</span>
                  <span className="tabular-nums">
                    -{formatMinorUnits(sale.cartDiscountMinor, sale.currencyCode)}
                  </span>
                </div>
              )}
              {sale.serviceChargeMinor > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>Service Charge</span>
                  <span className="tabular-nums">
                    {formatMinorUnits(sale.serviceChargeMinor, sale.currencyCode)}
                  </span>
                </div>
              )}
              {printerSettings?.showTaxBreakdown !== false && <div className="flex justify-between text-slate-600">
                <span>Tax Total</span>
                <span className="tabular-nums">
                  {formatMinorUnits(sale.taxTotalMinor, sale.currencyCode)}
                </span>
              </div>}
              <div className="flex justify-between border-t border-slate-200 pt-1.5 text-sm font-bold">
                <span>TOTAL</span>
                <span className="tabular-nums">
                  {formatMinorUnits(sale.totalMinor, sale.currencyCode)}
                </span>
              </div>
            </div>

            {printerSettings?.showPaymentDetails !== false && <div className="space-y-1 border-b border-dashed border-slate-300 py-3 text-[11px]">
              <div className="font-semibold text-slate-600">PAYMENTS</div>
              {sale.payments.map((p) => (
                <div key={p.id} className="flex justify-between gap-2">
                  <span>
                    {PAYMENT_LABELS[p.method] ?? p.method}
                    {p.referenceCode ? ` [${p.referenceCode}]` : ''}
                  </span>
                  <span className="tabular-nums">
                    {formatMinorUnits(p.amountMinor, p.currencyCode)}
                  </span>
                </div>
              ))}
              {sale.creditDueMinor > 0 && (
                <div className="flex justify-between font-semibold text-amber-700">
                  <span>Credit Balance Due</span>
                  <span className="tabular-nums">
                    {formatMinorUnits(sale.creditDueMinor, sale.currencyCode)}
                  </span>
                </div>
              )}
              {printerSettings?.showChange !== false && sale.changeMinor > 0 && (
                <div className="flex justify-between font-semibold">
                  <span>Change Returned</span>
                  <span className="tabular-nums">
                    {formatMinorUnits(sale.changeMinor, sale.currencyCode)}
                  </span>
                </div>
              )}
              {sale.refundedTotalMinor > 0 && (
                <div className="flex justify-between font-semibold text-red-700">
                  <span>Total Refunded</span>
                  <span className="tabular-nums">
                    -{formatMinorUnits(sale.refundedTotalMinor, sale.currencyCode)}
                  </span>
                </div>
              )}
            </div>}

            {printerSettings?.showAmountReceived !== false && sale.paidMinor > 0 && (
              <div className="flex justify-between pt-2 text-[11px]">
                <span>Amount Received</span>
                <span>{formatMinorUnits(sale.paidMinor, sale.currencyCode)}</span>
              </div>
            )}
            {printerSettings?.showFiscalInformation !== false && (
              <div className="pt-2 text-center text-[10px] text-slate-600">
                {sale.controlUnitInvoiceNumber && <p>Fiscal Invoice: {sale.controlUnitInvoiceNumber}</p>}
                {sale.qrVerificationCode && <p>Verification: {sale.qrVerificationCode}</p>}
              </div>
            )}
            <div className="whitespace-pre-line pt-3 text-center text-[11px] text-slate-600">
              <p>{receiptFooter || 'Thank you for your business.'}</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
