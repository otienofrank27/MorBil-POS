import React from 'react';
import { Printer, RefreshCw } from 'lucide-react';
import type {
  HardwareConnectionStatus,
  ReceiptPrintLogRecord,
} from '../../types/pos';
import { HardwareStatusBadge } from './HardwareStatusBadge';

interface PrinterTestPanelProps {
  status: HardwareConnectionStatus;
  statusDetail: string;
  isPrinting: boolean;
  lastError: string | null;
  lastSuccess: string | null;
  recentLogs: ReceiptPrintLogRecord[];
  onPrintTestReceipt: () => void;
  onRefreshLogs?: () => void;
}

export const PrinterTestPanel: React.FC<PrinterTestPanelProps> = ({
  status,
  statusDetail,
  isPrinting,
  lastError,
  lastSuccess,
  recentLogs,
  onPrintTestReceipt,
  onRefreshLogs,
}) => {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950/60">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <Printer className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-200">
              Printer Verification &amp; Test Receipt
            </h4>
          </div>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">{statusDetail}</p>
        </div>

        <div className="flex items-center gap-2">
          <HardwareStatusBadge status={status} />
          <button
            type="button"
            disabled={isPrinting}
            onClick={onPrintTestReceipt}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Printer className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{isPrinting ? 'Printing...' : 'Print Test Receipt'}</span>
          </button>
        </div>
      </div>

      {lastError && (
        <div
          role="alert"
          className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
        >
          {lastError}
        </div>
      )}

      {lastSuccess && (
        <div
          role="status"
          className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
        >
          {lastSuccess}
        </div>
      )}

      {recentLogs.length > 0 && (
        <div className="mt-4">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Recent Print Jobs
            </span>
            {onRefreshLogs && (
              <button
                type="button"
                onClick={onRefreshLogs}
                className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
              >
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                <span>Refresh</span>
              </button>
            )}
          </div>
          <div className="overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full text-left text-[11px]">
              <thead className="bg-slate-50 text-slate-500 dark:bg-slate-950/60">
                <tr>
                  <th className="px-2.5 py-1.5 font-medium">Document</th>
                  <th className="px-2.5 py-1.5 font-medium">Printer</th>
                  <th className="px-2.5 py-1.5 font-medium">Width</th>
                  <th className="px-2.5 py-1.5 font-medium">Status</th>
                  <th className="px-2.5 py-1.5 text-right font-medium">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {recentLogs.slice(0, 5).map((log) => (
                  <tr key={log.id}>
                    <td className="px-2.5 py-1.5 font-mono">
                      {log.documentType.toUpperCase()} {log.documentNumber}
                    </td>
                    <td className="px-2.5 py-1.5 text-slate-600 dark:text-slate-300">
                      {log.printerName || log.printMethod}
                    </td>
                    <td className="px-2.5 py-1.5 font-mono">{log.paperWidth}</td>
                    <td className="px-2.5 py-1.5">
                      <span
                        className={
                          log.status === 'printed'
                            ? 'font-medium text-emerald-700 dark:text-emerald-400'
                            : 'font-medium text-red-600 dark:text-red-400'
                        }
                        title={log.errorMessage}
                      >
                        {log.status}
                      </span>
                    </td>
                    <td className="px-2.5 py-1.5 text-right text-slate-500">
                      {new Date(log.createdAt).toLocaleTimeString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
