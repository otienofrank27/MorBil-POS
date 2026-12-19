import React, { useMemo, useState } from 'react';
import { ClipboardList } from 'lucide-react';
import type { BranchRecord, StockMovementRecord, StockMovementType } from '../../types/pos';
import { formatMinorUnits } from '../../utils/currency';

interface MovementLedgerTabProps {
  branches: BranchRecord[];
  currencyCode: string;
  movements: StockMovementRecord[];
}

const MOVEMENT_LABELS: Record<StockMovementType, string> = {
  opening_stock: 'Opening Stock',
  purchase_receipt: 'Purchase Receipt',
  adjustment_in: 'Adjustment In',
  adjustment_out: 'Adjustment Out',
  transfer_out: 'Transfer Out',
  transfer_in: 'Transfer In',
  damage_loss: 'Damage / Write-off',
  sale_deduction: 'Sale Deduction',
  return_restock: 'Return Restock',
};

export const MovementLedgerTab: React.FC<MovementLedgerTabProps> = ({
  branches,
  currencyCode,
  movements,
}) => {
  const [branchFilter, setBranchFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');

  const filteredMovements = useMemo(() => {
    return movements.filter((m) => {
      if (branchFilter !== 'all' && m.branchId !== branchFilter) return false;
      if (typeFilter !== 'all' && m.movementType !== typeFilter) return false;
      return true;
    });
  }, [movements, branchFilter, typeFilter]);

  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-col justify-between gap-3 border-b border-slate-200 px-6 py-4 sm:flex-row sm:items-center dark:border-slate-800">
        <div className="flex items-center gap-2.5">
          <ClipboardList className="h-4 w-4 text-slate-400" aria-hidden="true" />
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Immutable Stock Movement Ledger
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Every opening balance, receipt, adjustment, and branch transfer is permanently audited.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="ledger-branch-filter" className="sr-only">
            Filter ledger by branch
          </label>
          <select
            id="ledger-branch-filter"
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
          >
            <option value="all">All Branches</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.branchName}
              </option>
            ))}
          </select>

          <label htmlFor="ledger-type-filter" className="sr-only">
            Filter ledger by movement type
          </label>
          <select
            id="ledger-type-filter"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
          >
            <option value="all">All Movement Types</option>
            {Object.entries(MOVEMENT_LABELS).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {filteredMovements.length === 0 ? (
        <div className="py-14 text-center text-xs text-slate-500 dark:text-slate-400">
          No stock movement entries recorded for the selected filters.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                <th className="px-4 py-3 font-medium">Timestamp</th>
                <th className="px-4 py-3 font-medium">Branch</th>
                <th className="px-4 py-3 font-medium">Product</th>
                <th className="px-4 py-3 font-medium">Movement</th>
                <th className="px-4 py-3 text-right font-medium">Delta</th>
                <th className="px-4 py-3 text-right font-medium">Balance</th>
                <th className="px-4 py-3 text-right font-medium">Unit Cost</th>
                <th className="px-4 py-3 font-medium">Reference &amp; Reason</th>
                <th className="px-4 py-3 font-medium">Recorded By</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {filteredMovements.map((m) => (
                <tr key={m.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-3 font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    {new Date(m.createdAt).toLocaleString()}
                  </td>
                  <td className="px-4 py-3 text-slate-800 dark:text-slate-200">{m.branchName}</td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-900 dark:text-slate-100">
                      {m.productName}
                    </div>
                    <div className="font-mono text-slate-500 dark:text-slate-400">
                      {m.productSku}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                    {MOVEMENT_LABELS[m.movementType] ?? m.movementType}
                  </td>
                  <td
                    className={`px-4 py-3 text-right font-mono font-semibold tabular-nums ${
                      m.quantityDelta >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-red-600 dark:text-red-400'
                    }`}
                  >
                    {m.quantityDelta >= 0 ? `+${m.quantityDelta}` : m.quantityDelta}
                  </td>
                  <td className="px-4 py-3 text-right font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
                    {m.balanceAfter}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                    {formatMinorUnits(m.unitCostMinor, currencyCode)}
                  </td>
                  <td className="px-4 py-3 text-slate-600 dark:text-slate-400">
                    {m.referenceCode && (
                      <span className="font-mono text-slate-800 dark:text-slate-200">
                        {m.referenceCode}
                        {' · '}
                      </span>
                    )}
                    <span>{m.reason || '—'}</span>
                  </td>
                  <td className="px-4 py-3 text-slate-600 dark:text-slate-400">
                    {m.actorName}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
