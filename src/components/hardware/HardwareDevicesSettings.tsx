import React, { useCallback, useEffect, useState } from 'react';
import { Save, ShieldAlert } from 'lucide-react';
import type {
  BusinessProfile,
  HardwareSettingsPayload,
  ReceiptPrintLogRecord,
} from '../../types/pos';
import { apiClient } from '../../services/apiClient';
import {
  getDefaultHardwareSettings,
  loadHardwareSettings,
  saveHardwareSettings,
} from '../../services/hardware/hardwareSettingsService';
import { useReceiptPrinter } from '../../hooks/useReceiptPrinter';
import { buildTestReceiptEscposInput } from '../../services/hardware/receiptPrintService';
import { formatReceiptTextLines } from '../../services/hardware/printerService';
import { BarcodeScannerSettingsPanel } from './BarcodeScannerSettings';
import { ReceiptPrinterSettingsPanel } from './ReceiptPrinterSettings';

interface HardwareDevicesSettingsProps {
  businessId: string;
  branchId?: string | null;
  branchName?: string;
  businessProfile: BusinessProfile | null;
  currencyCode: string;
  canEditSettings: boolean;
  onSettingsSaved?: (payload: HardwareSettingsPayload) => void;
}

export const HardwareDevicesSettings: React.FC<HardwareDevicesSettingsProps> = ({
  businessId,
  branchId = null,
  branchName,
  businessProfile,
  currencyCode,
  canEditSettings,
  onSettingsSaved,
}) => {
  const [draft, setDraft] = useState<HardwareSettingsPayload>(() =>
    getDefaultHardwareSettings(branchId)
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [printLogs, setPrintLogs] = useState<ReceiptPrintLogRecord[]>([]);
  const [previewLines, setPreviewLines] = useState<string[] | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [settingsRes, logsRes] = await Promise.all([
        loadHardwareSettings(businessId, branchId),
        apiClient.getPrintLogs(businessId, 15).catch(() => ({ logs: [] })),
      ]);
      setDraft(settingsRes);
      setPrintLogs(logsRes.logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load hardware configuration.');
    } finally {
      setLoading(false);
    }
  }, [businessId, branchId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const refreshLogs = useCallback(async () => {
    const res = await apiClient.getPrintLogs(businessId, 15).catch(() => ({ logs: [] }));
    setPrintLogs(res.logs);
  }, [businessId]);

  const printerHook = useReceiptPrinter({
    businessId,
    businessProfile,
    branchName,
    currencyCode,
    settings: draft.printer,
  });

  const handleSave = async () => {
    if (!canEditSettings) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await saveHardwareSettings(businessId, {
        branchId,
        scanner: draft.scanner,
        printer: draft.printer,
      });
      setDraft(saved);
      onSettingsSaved?.(saved);
      setNotice('Hardware & Devices settings saved and synced across restarts.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save hardware configuration.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-44 rounded-xl border border-slate-200 bg-slate-100/70 dark:border-slate-800 dark:bg-slate-900" />
        <div className="h-44 rounded-xl border border-slate-200 bg-slate-100/70 dark:border-slate-800 dark:bg-slate-900" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-display text-lg font-bold text-slate-900 dark:text-slate-50">
            Hardware &amp; Devices
          </h3>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Real peripheral setup for {businessProfile?.businessName || 'this workspace'}
            {branchName ? ` (${branchName})` : ''}.
          </p>
        </div>

        <button
          type="button"
          disabled={!canEditSettings || saving}
          onClick={() => void handleSave()}
          className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <Save className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{saving ? 'Saving Hardware Config...' : 'Save Hardware Settings'}</span>
        </button>
      </div>

      {!canEditSettings && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Hardware configuration editing requires Business Settings permission. You can still run scanner &amp; test receipt diagnostics below.
          </span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
        >
          {error}
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
        >
          {notice}
        </div>
      )}

      <BarcodeScannerSettingsPanel
        settings={draft.scanner}
        disabled={!canEditSettings}
        onChange={(scanner) => setDraft((prev) => ({ ...prev, scanner }))}
      />

      <ReceiptPrinterSettingsPanel
        settings={draft.printer}
        installedPrinters={printerHook.installedPrinters}
        discoveryNote={printerHook.discoveryNote}
        isDiscovering={printerHook.isDiscovering}
        printerStatus={printerHook.printerStatus}
        printerStatusDetail={printerHook.printerStatusDetail}
        isPrinting={printerHook.isPrinting}
        lastPrintError={printerHook.lastPrintError}
        lastPrintSuccess={printerHook.lastPrintSuccess}
        recentLogs={printLogs}
        disabled={!canEditSettings}
        onChange={(printer) => setDraft((prev) => ({ ...prev, printer }))}
        onRefreshPrinters={() => void printerHook.refreshPrinters()}
        onPreview={() => {
          const input = buildTestReceiptEscposInput({
            businessId,
            businessProfile,
            branchName,
            currencyCode,
            settings: draft.printer,
          });
          setPreviewLines(formatReceiptTextLines(input));
        }}
        onPrintTestReceipt={() => {
          void printerHook
            .executePrintTestReceipt(draft.printer, () => {
              if (typeof window !== 'undefined' && typeof window.print === 'function') {
                window.print();
              }
            })
            .then(() => refreshLogs());
        }}
        onRefreshLogs={() => void refreshLogs()}
      />

      {previewLines && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="receipt-settings-preview-title"
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h3 id="receipt-settings-preview-title" className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Receipt Preview — Unsaved Settings
              </h3>
              <button
                type="button"
                onClick={() => setPreviewLines(null)}
                className="rounded-md px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Close
              </button>
            </div>
            <div
              className="mx-auto max-h-[65vh] w-full overflow-auto rounded-md border border-dashed border-slate-300 bg-white p-4 text-slate-900 dark:border-slate-700"
              style={{
                maxWidth:
                  draft.printer.paperWidth === '58mm'
                    ? '260px'
                    : draft.printer.paperWidth === '80mm'
                      ? '360px'
                      : '560px',
                textAlign: draft.printer.headerAlignment,
                fontSize:
                  draft.printer.fontSize === 'small'
                    ? '10px'
                    : draft.printer.fontSize === 'large'
                      ? '15px'
                      : '12px',
              }}
            >
              {draft.printer.showLogo && draft.printer.businessLogoDataUrl && (
                <img
                  src={draft.printer.businessLogoDataUrl}
                  alt={`${businessProfile?.businessName || 'Business'} logo`}
                  className="mx-auto mb-2 max-h-14 max-w-[160px] object-contain"
                />
              )}
              <pre className="whitespace-pre-wrap font-mono">{previewLines.join('\n')}</pre>
            </div>
            <p className="mt-3 text-[11px] text-slate-500 dark:text-slate-400">
              Preview uses the current draft. Save the settings to apply them to receipts.
            </p>
          </div>
        </div>
      )}
    </div>
  );
};
