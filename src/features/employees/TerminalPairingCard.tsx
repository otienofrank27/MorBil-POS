import React, { useCallback, useEffect, useState } from 'react';
import { apiClient } from '../../services/apiClient';

interface TerminalPairingCardProps {
  businessId: string;
  branches: Array<{ id: string; branchName: string }>;
}

export const TerminalPairingCard: React.FC<TerminalPairingCardProps> = ({
  businessId,
  branches,
}) => {
  const [branchId, setBranchId] = useState(branches[0]?.id ?? '');
  const [terminalLabel, setTerminalLabel] = useState('');
  const [pairingToken, setPairingToken] = useState('');
  const [registrations, setRegistrations] = useState<
    Awaited<ReturnType<typeof apiClient.getTerminalRegistrations>>['registrations']
  >([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshHistory = useCallback(async () => {
    try {
      const result = await apiClient.getTerminalRegistrations(businessId);
      setRegistrations(result.registrations);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to load terminal history.');
    }
  }, [businessId]);

  useEffect(() => {
    void refreshHistory();
  }, [refreshHistory]);

  const pair = async () => {
    if (!branchId) return;
    setBusy(true);
    setError(null);
    setPairingToken('');
    try {
      const result = await apiClient.pairTerminal(businessId, branchId, terminalLabel);
      setPairingToken(result.pairingToken);
      setTerminalLabel(result.terminalLabel);
      await refreshHistory();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to pair this branch terminal.');
    } finally {
      setBusy(false);
    }
  };

  const unpair = async () => {
    if (!branchId) return;
    setBusy(true);
    setError(null);
    setPairingToken('');
    try {
      await apiClient.unpairTerminal(businessId, branchId);
      await refreshHistory();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to unpair this branch terminal.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            Pair Counter Terminal
          </h3>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Create a branch-scoped pairing token for the cashier PIN screen. Re-pairing revokes the previous token.
          </p>
        </div>
        <div className="flex gap-2">
          <select
            aria-label="Terminal branch"
            value={branchId}
            onChange={(event) => {
              setBranchId(event.target.value);
              setPairingToken('');
            }}
            className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          >
            {branches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.branchName}
              </option>
            ))}
          </select>
          <input
            aria-label="Terminal label"
            value={terminalLabel}
            onChange={(event) => setTerminalLabel(event.target.value)}
            placeholder="Optional terminal label"
            maxLength={80}
            className="min-h-10 min-w-40 rounded-lg border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
          <button
            type="button"
            onClick={() => void pair()}
            disabled={busy || !branchId}
            className="min-h-10 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white disabled:opacity-60"
          >
            {busy ? 'Working...' : 'Pair terminal'}
          </button>
          <button
            type="button"
            onClick={() => void unpair()}
            disabled={busy || !branchId}
            className="min-h-10 rounded-lg border border-slate-300 px-4 text-xs font-semibold text-slate-700 disabled:opacity-60 dark:border-slate-700 dark:text-slate-200"
          >
            Unpair
          </button>
        </div>
      </div>
      {error && <p role="alert" className="mt-3 text-xs text-red-600">{error}</p>}
      {pairingToken && (
        <div className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950/30">
          <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">
            Copy this token to the counter terminal now. It is only shown once.
          </p>
          <code className="mt-2 block break-all rounded bg-white p-2 text-xs text-slate-900 dark:bg-slate-950 dark:text-slate-100">
            {pairingToken}
          </code>
        </div>
      )}
      <div className="mt-5 border-t border-slate-200 pt-4 dark:border-slate-800">
        <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
          Terminal registration history
        </h4>
        {registrations.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">No terminal registrations recorded.</p>
        ) : (
          <div className="mt-2 space-y-2">
            {registrations.map((registration) => (
              <div
                key={registration.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs dark:bg-slate-950"
              >
                <span className="font-medium text-slate-800 dark:text-slate-200">
                  {registration.terminalLabel} · {registration.branchName}
                </span>
                <span className={registration.status === 'active' ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500'}>
                  {registration.status === 'active' ? 'Active' : 'Revoked'} · {registration.registeredBy} ·{' '}
                  {new Date(registration.registeredAt).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};
