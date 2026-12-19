import React, { useState } from 'react';
import { ArrowRight, FileText, PauseCircle, Printer, Trash2 } from 'lucide-react';
import type { PosHeldCartRecord } from '../../types/pos';
import { formatMinorUnits } from '../../utils/currency';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';

interface HeldQuotationsTabProps {
  records: PosHeldCartRecord[];
  currencyCode: string;
  onResumeOrConvert: (record: PosHeldCartRecord) => void;
  onPrintQuotation?: (record: PosHeldCartRecord) => void;
  onDeleteRecord: (recordId: string) => Promise<void>;
}

export const HeldQuotationsTab: React.FC<HeldQuotationsTabProps> = ({
  records,
  currencyCode,
  onResumeOrConvert,
  onPrintQuotation,
  onDeleteRecord,
}) => {
  const [filterType, setFilterType] = useState<'all' | 'held_cart' | 'quotation'>('all');
  const [pendingDelete, setPendingDelete] = useState<PosHeldCartRecord | null>(null);

  const filtered = records.filter((r) => filterType === 'all' || r.recordType === filterType);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            Held Carts &amp; Saved Quotations
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Resume parked customer baskets or convert saved quotations directly into POS checkout sales.
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1 dark:border-slate-800 dark:bg-slate-950">
          {[
            { id: 'all', label: `All (${records.length})` },
            {
              id: 'held_cart',
              label: `Held Carts (${records.filter((r) => r.recordType === 'held_cart').length})`,
            },
            {
              id: 'quotation',
              label: `Quotations (${records.filter((r) => r.recordType === 'quotation').length})`,
            },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterType(tab.id as 'all' | 'held_cart' | 'quotation')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                filterType === tab.id
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-14 text-center dark:border-slate-800 dark:bg-slate-900">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-400 dark:border-slate-800 dark:bg-slate-950">
            <PauseCircle className="h-5 w-5" aria-hidden="true" />
          </div>
          <h4 className="mt-3 font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            No held carts or quotations found
          </h4>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Use &ldquo;Hold Cart&rdquo; or &ldquo;Save Quote&rdquo; in the Checkout Terminal to park orders for later completion.
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                  <th className="px-4 py-3 font-medium">Reference</th>
                  <th className="px-4 py-3 font-medium">Type</th>
                  <th className="px-4 py-3 font-medium">Customer</th>
                  <th className="px-4 py-3 font-medium">Branch</th>
                  <th className="px-4 py-3 text-right font-medium">Items</th>
                  <th className="px-4 py-3 text-right font-medium">Total</th>
                  <th className="px-4 py-3 font-medium">Saved By</th>
                  <th className="px-4 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {filtered.map((rec) => {
                  const unitCount = rec.items.reduce((sum, i) => sum + i.quantity, 0);
                  return (
                    <tr
                      key={rec.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                    >
                      <td className="px-4 py-3 font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {rec.referenceNumber}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex items-center gap-1 font-medium ${
                            rec.recordType === 'quotation'
                              ? 'text-blue-700 dark:text-blue-400'
                              : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{rec.recordType === 'quotation' ? 'Quotation' : 'Held Cart'}</span>
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                        <div>{rec.customerName || 'Walk-in Customer'}</div>
                        {rec.customerPhone && (
                          <div className="font-mono text-[11px] text-slate-500">{rec.customerPhone}</div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-400">{rec.branchName}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {unitCount}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                        {formatMinorUnits(rec.totalMinor, currencyCode)}
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-400">
                        <div>{rec.cashierName}</div>
                        <div className="text-[11px] text-slate-400">
                          {new Date(rec.createdAt).toLocaleString()}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-2">
                          {onPrintQuotation && (
                            <button
                              type="button"
                              aria-label={`Print ${rec.referenceNumber}`}
                              onClick={() => onPrintQuotation(rec)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
                            >
                              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Print</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onResumeOrConvert(rec)}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-emerald-700 whitespace-nowrap shrink-0"
                          >
                            <span>
                              {rec.recordType === 'quotation' ? 'Convert to Sale' : 'Resume Cart'}
                            </span>
                            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete ${rec.referenceNumber}`}
                            onClick={() => setPendingDelete(rec)}
                            className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-600 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title={`Remove ${pendingDelete?.referenceNumber ?? 'record'}?`}
        description="This will permanently delete the saved cart or quotation from this branch."
        confirmLabel="Delete Record"
        destructive
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) {
            void onDeleteRecord(pendingDelete.id);
          }
          setPendingDelete(null);
        }}
      />
    </div>
  );
};
