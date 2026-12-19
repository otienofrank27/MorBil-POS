import React, { useState } from 'react';
import { ImagePlus, Printer, RefreshCw, Trash2 } from 'lucide-react';
import type {
  HardwareConnectionStatus,
  InstalledPrinterInfo,
  ReceiptPaperWidth,
  ReceiptPrintLogRecord,
  ReceiptPrintMethod,
  ReceiptPrinterSettings,
} from '../../types/pos';
import { HardwareStatusBadge } from './HardwareStatusBadge';
import { PrinterTestPanel } from './PrinterTestPanel';

interface ReceiptPrinterSettingsPanelProps {
  settings: ReceiptPrinterSettings;
  installedPrinters: InstalledPrinterInfo[];
  discoveryNote: string;
  isDiscovering: boolean;
  printerStatus: HardwareConnectionStatus;
  printerStatusDetail: string;
  isPrinting: boolean;
  lastPrintError: string | null;
  lastPrintSuccess: string | null;
  recentLogs: ReceiptPrintLogRecord[];
  disabled?: boolean;
  onChange: (next: ReceiptPrinterSettings) => void;
  onRefreshPrinters: () => void;
  onPrintTestReceipt: () => void;
  onPreview: () => void;
  onRefreshLogs?: () => void;
}

export const ReceiptPrinterSettingsPanel: React.FC<ReceiptPrinterSettingsPanelProps> = ({
  settings,
  installedPrinters,
  discoveryNote,
  isDiscovering,
  printerStatus,
  printerStatusDetail,
  isPrinting,
  lastPrintError,
  lastPrintSuccess,
  recentLogs,
  disabled = false,
  onChange,
  onRefreshPrinters,
  onPrintTestReceipt,
  onPreview,
  onRefreshLogs,
}) => {
  const [logoError, setLogoError] = useState<string | null>(null);

  const update = <K extends keyof ReceiptPrinterSettings>(
    key: K,
    value: ReceiptPrinterSettings[K]
  ) => {
    onChange({ ...settings, [key]: value });
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setLogoError('Receipt logo must be a PNG, JPEG, or WebP image.');
      return;
    }
    if (file.size > 350 * 1024) {
      setLogoError('Receipt logo file size must be 350KB or smaller.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setLogoError(null);
        update('businessLogoDataUrl', reader.result);
      }
    };
    reader.onerror = () => {
      setLogoError('Failed to read selected logo image.');
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div>
          <div className="flex items-center gap-2">
            <Printer className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Section B — Receipt Printer Settings
            </h3>
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Configure USB, Bluetooth, Ethernet/LAN, Wi-Fi, Windows-installed printers, ESC/POS thermal rolls (58mm/80mm), and A4 PDF layouts.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <HardwareStatusBadge status={printerStatus} />
          <button
            type="button"
            disabled={isDiscovering}
            onClick={onRefreshPrinters}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isDiscovering ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{isDiscovering ? 'Discovering...' : 'Discover Printers'}</span>
          </button>
        </div>
      </div>

      {discoveryNote && (
        <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
          {discoveryNote}
        </div>
      )}

      <div className="mt-5 grid grid-cols-1 gap-5 md:grid-cols-2">
        <div className="space-y-4">
          <div>
            <label
              htmlFor="printer-method-select"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Printer Adapter / Communication Method
            </label>
            <select
              id="printer-method-select"
              disabled={disabled}
              value={settings.printMethod}
              onChange={(e) => update('printMethod', e.target.value as ReceiptPrintMethod)}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="windows_driver">Windows Installed Printer (Spooler / USB / Bluetooth / Wi-Fi)</option>
              <option value="windows_raw_escpos">Windows Spooler Raw ESC/POS Thermal (58mm / 80mm)</option>
              <option value="network_escpos">Direct Ethernet / Wi-Fi ESC/POS (TCP Port 9100)</option>
              <option value="system_dialog">System Print Dialog / A4 PDF Export</option>
            </select>
          </div>

          {settings.printMethod === 'network_escpos' ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label
                  htmlFor="printer-network-host"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  LAN / Wi-Fi Thermal Printer IP or Host
                </label>
                <input
                  id="printer-network-host"
                  type="text"
                  disabled={disabled}
                  value={settings.networkHost}
                  onChange={(e) => update('networkHost', e.target.value)}
                  placeholder="192.168.1.50"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label
                  htmlFor="printer-network-port"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  TCP Port
                </label>
                <input
                  id="printer-network-port"
                  type="number"
                  min={9100}
                  max={9109}
                  disabled={disabled}
                  value={settings.networkPort}
                  onChange={(e) =>
                    update('networkPort', Math.max(9100, Math.min(9109, Number(e.target.value) || 9100)))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>
          ) : (
            <div>
              <label
                htmlFor="default-printer-select"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Default Receipt Printer ({installedPrinters.length} detected)
              </label>
              {installedPrinters.length > 0 ? (
                <select
                  id="default-printer-select"
                  disabled={disabled}
                  value={settings.defaultPrinterName}
                  onChange={(e) => update('defaultPrinterName', e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="">Select installed Windows printer...</option>
                  {installedPrinters.map((p) => (
                    <option key={p.name} value={p.name}>
                      {p.name} ({p.connectionType.toUpperCase()} • {p.status}
                      {p.isDefault ? ' • Windows Default' : ''})
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id="default-printer-select"
                  type="text"
                  disabled={disabled}
                  value={settings.defaultPrinterName}
                  onChange={(e) => update('defaultPrinterName', e.target.value)}
                  placeholder="Enter exact Windows printer name"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="printer-paper-width"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Receipt Paper Width
              </label>
              <select
                id="printer-paper-width"
                disabled={disabled}
                value={settings.paperWidth}
                onChange={(e) => update('paperWidth', e.target.value as ReceiptPaperWidth)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="58mm">58mm Thermal Roll</option>
                <option value="80mm">80mm Thermal Roll</option>
                <option value="A4">A4 Invoice / PDF</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="printer-copies-count"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Receipt Copies per Sale
              </label>
              <input
                id="printer-copies-count"
                type="number"
                min={1}
                max={5}
                disabled={disabled}
                value={settings.copies}
                onChange={(e) =>
                  update('copies', Math.max(1, Math.min(5, Number(e.target.value) || 1)))
                }
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="receipt-header-alignment" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Header Alignment
              </label>
              <select
                id="receipt-header-alignment"
                disabled={disabled}
                value={settings.headerAlignment}
                onChange={(e) => update('headerAlignment', e.target.value as ReceiptPrinterSettings['headerAlignment'])}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="left">Left</option>
                <option value="center">Center</option>
                <option value="right">Right</option>
              </select>
            </div>
            <div>
              <label htmlFor="receipt-font-size" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Print Font Size
              </label>
              <select
                id="receipt-font-size"
                disabled={disabled}
                value={settings.fontSize}
                onChange={(e) => update('fontSize', e.target.value as ReceiptPrinterSettings['fontSize'])}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="small">Small</option>
                <option value="normal">Normal</option>
                <option value="large">Large</option>
              </select>
            </div>
            <div>
              <label htmlFor="receipt-duplicate-marking" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Reprint Marking
              </label>
              <select
                id="receipt-duplicate-marking"
                disabled={disabled}
                value={settings.duplicateMarking}
                onChange={(e) => update('duplicateMarking', e.target.value as ReceiptPrinterSettings['duplicateMarking'])}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="reprint">Mark as REPRINT</option>
                <option value="duplicate">Mark as DUPLICATE</option>
                <option value="copy">Mark as COPY</option>
                <option value="none">No marking</option>
              </select>
            </div>
          </div>
        </div>

        <div className="space-y-4">
          <div className="flex items-start justify-between gap-3 rounded-lg border border-slate-200 p-3.5 dark:border-slate-800">
            <div>
              <label
                htmlFor="auto-print-after-payment"
                className="block text-xs font-semibold text-slate-900 dark:text-slate-100"
              >
                Auto-print Receipt After Confirmed Payment
              </label>
              <span className="mt-0.5 block text-[11px] text-slate-500 dark:text-slate-400">
                Prints automatically only after payment verification succeeds. Pending M-Pesa transactions never print as paid.
              </span>
            </div>
            <input
              id="auto-print-after-payment"
              type="checkbox"
              disabled={disabled}
              checked={settings.autoPrintAfterPayment}
              onChange={(e) => update('autoPrintAfterPayment', e.target.checked)}
              className="mt-1 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
            />
          </div>

          <fieldset className="rounded-lg border border-slate-200 p-3.5 dark:border-slate-800">
            <legend className="px-1 text-xs font-semibold text-slate-900 dark:text-slate-100">
              Receipt Information
            </legend>
            <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-[11px] text-slate-700 dark:text-slate-300">
              {([
                ['showLogo', 'Business logo'],
                ['showContactDetails', 'Address and contact'],
                ['showTaxPin', 'Tax PIN'],
                ['showFiscalInformation', 'EFRIS / eTIMS details'],
                ['showCashier', 'Cashier name'],
                ['showCustomer', 'Customer details'],
                ['showDiscounts', 'Discount breakdown'],
                ['showTaxBreakdown', 'Tax breakdown'],
                ['showPaymentDetails', 'Payment methods and references'],
                ['showAmountReceived', 'Amount received'],
                ['showChange', 'Change given'],
              ] as const).map(([key, label]) => (
                <label key={key} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    disabled={disabled}
                    checked={settings[key]}
                    onChange={(e) => update(key, e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <div>
            <label htmlFor="receipt-return-policy" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Return Policy / Additional Receipt Message
            </label>
            <textarea
              id="receipt-return-policy"
              rows={3}
              maxLength={600}
              disabled={disabled}
              value={settings.returnPolicyText}
              onChange={(e) => update('returnPolicyText', e.target.value)}
              placeholder="Optional returns policy or additional footer message"
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div className="flex items-start justify-between gap-3 rounded-lg border border-slate-200 p-3.5 dark:border-slate-800">
            <div>
              <label
                htmlFor="open-cash-drawer-pulse"
                className="block text-xs font-semibold text-slate-900 dark:text-slate-100"
              >
                Trigger Cash Drawer Kick on ESC/POS Sale Print
              </label>
              <span className="mt-0.5 block text-[11px] text-slate-500 dark:text-slate-400">
                Sends standard RJ11 drawer pulse (ESC p) for compatible thermal printers.
              </span>
            </div>
            <input
              id="open-cash-drawer-pulse"
              type="checkbox"
              disabled={disabled}
              checked={settings.openCashDrawer}
              onChange={(e) => update('openCashDrawer', e.target.checked)}
              className="mt-1 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
            />
          </div>

          <div className="rounded-lg border border-slate-200 p-3.5 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Receipt Business Logo
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Printed at the top of receipt previews, customer invoices, and A4 sheets (max 350KB).
                </div>
              </div>
              <div className="flex items-center gap-2">
                <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                  <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Upload</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    disabled={disabled}
                    onChange={handleLogoUpload}
                    className="hidden"
                  />
                </label>
                {settings.showLogo && settings.businessLogoDataUrl && (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => update('businessLogoDataUrl', '')}
                    aria-label="Remove business logo"
                    className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:text-red-600 dark:border-slate-700"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
            {settings.businessLogoDataUrl && (
              <div className="mt-3 flex items-center gap-3">
                <img
                  src={settings.businessLogoDataUrl}
                  alt="Business receipt logo preview"
                  className="h-12 max-w-[160px] rounded border border-slate-200 bg-white object-contain p-1 dark:border-slate-700"
                />
                <span className="text-[11px] text-emerald-700 dark:text-emerald-400">
                  Logo attached to receipts
                </span>
              </div>
            )}
            {logoError && <p className="mt-2 text-xs text-red-600">{logoError}</p>}
          </div>
        </div>
      </div>

      {installedPrinters.length > 0 && (
        <div className="mt-5">
          <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
            Detected Operating System Printers
          </h4>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {installedPrinters.map((p) => {
              const selected =
                settings.defaultPrinterName.toLowerCase() === p.name.toLowerCase();
              return (
                <button
                  key={p.name}
                  type="button"
                  disabled={disabled}
                  onClick={() => update('defaultPrinterName', p.name)}
                  className={`rounded-lg border p-3 text-left text-xs transition-colors ${
                    selected
                      ? 'border-emerald-600 bg-emerald-50/70 dark:border-emerald-500 dark:bg-emerald-950/30'
                      : 'border-slate-200 bg-slate-50/50 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-950/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {p.name}
                    </span>
                    <span
                      className={`text-[10px] font-semibold uppercase ${
                        p.isOnline ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-600'
                      }`}
                    >
                      {p.status}
                    </span>
                  </div>
                  <div className="mt-1 truncate text-[11px] text-slate-500">
                    {p.connectionType.toUpperCase()} · {p.portName || p.driverName || 'Spooler'}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="mt-5">
        <button
          type="button"
          onClick={onPreview}
          className="mb-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
        >
          <Printer className="h-3.5 w-3.5" aria-hidden="true" />
          Preview Before Saving
        </button>
        <PrinterTestPanel
          status={printerStatus}
          statusDetail={printerStatusDetail}
          isPrinting={isPrinting}
          lastError={lastPrintError}
          lastSuccess={lastPrintSuccess}
          recentLogs={recentLogs}
          onPrintTestReceipt={onPrintTestReceipt}
          onRefreshLogs={onRefreshLogs}
        />
      </div>
    </div>
  );
};
