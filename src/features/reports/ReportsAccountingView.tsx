import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  DatabaseBackup,
  Download,
  FileSpreadsheet,
  Plus,
  Printer,
  RefreshCw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import type {
  AccountingOverviewData,
  BackupSnapshotRecord,
  BusinessSubscriptionOverview,
  DesktopRuntimeInfo,
  ReportsOverviewData,
  SyncQueueStatusData,
  UserBusinessMembership,
} from '../../types/pos';
import { apiClient } from '../../services/apiClient';
import { formatMinorUnits, getCurrencyByCode, toMinorUnits } from '../../utils/currency';

function safeToMinor(raw: string, decimals: 0 | 2 | 3): number {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '.') return 0;
  try {
    return Math.max(0, toMinorUnits(trimmed, decimals));
  } catch {
    return 0;
  }
}

interface ReportsAccountingViewProps {
  activeBusiness: UserBusinessMembership;
  currencyCode: string;
  runtimeInfo: DesktopRuntimeInfo;
  onDataMutated?: () => void;
}

type ReportsTab = 'reports' | 'accounting' | 'sync_backups';

function archiveRowCount(archive: Record<string, unknown>, key: string): number {
  const data = archive.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) return 0;
  const rows = (data as Record<string, unknown>)[key];
  return Array.isArray(rows) ? rows.length : 0;
}

function triggerDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const ReportsAccountingView: React.FC<ReportsAccountingViewProps> = ({
  activeBusiness,
  currencyCode,
  runtimeInfo,
  onDataMutated,
}) => {
  const decimals = getCurrencyByCode(currencyCode).decimalPlaces;
  const canViewReports = activeBusiness.permissions.includes('view_reports');
  const canAccessFinancials = activeBusiness.permissions.includes('access_financials');
  const canManageSettings = activeBusiness.permissions.includes('change_business_settings');
  const canCreateRecords = activeBusiness.permissions.includes('create_records');

  const [tab, setTab] = useState<ReportsTab>(canViewReports ? 'reports' : 'sync_backups');
  const [fromDate, setFromDate] = useState(() =>
    new Date(Date.now() - 29 * 86_400_000).toISOString().slice(0, 10)
  );
  const [toDate, setToDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [branchFilter, setBranchFilter] = useState('');

  const [reports, setReports] = useState<ReportsOverviewData | null>(null);
  const [accounting, setAccounting] = useState<AccountingOverviewData | null>(null);
  const [syncData, setSyncData] = useState<SyncQueueStatusData | null>(null);
  const [subData, setSubData] = useState<BusinessSubscriptionOverview | null>(null);
  const [snapshots, setSnapshots] = useState<BackupSnapshotRecord[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [exporting, setExporting] = useState(false);

  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [newAccCode, setNewAccCode] = useState('');
  const [newAccName, setNewAccName] = useState('');
  const [newAccType, setNewAccType] = useState<'asset' | 'liability' | 'equity' | 'revenue' | 'expense'>('expense');
  const [savingAccount, setSavingAccount] = useState(false);

  const [journalModalOpen, setJournalModalOpen] = useState(false);
  const [jrnDesc, setJrnDesc] = useState('');
  const [jrnRef, setJrnRef] = useState('');
  const [jrnDate, setJrnDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [jrnDebitAccId, setJrnDebitAccId] = useState('');
  const [jrnCreditAccId, setJrnCreditAccId] = useState('');
  const [jrnAmountMajor, setJrnAmountMajor] = useState('');
  const [savingJournal, setSavingJournal] = useState(false);

  const [pushingSync, setPushingSync] = useState(false);
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [restoringBackup, setRestoringBackup] = useState(false);
  const [pendingRestoreArchive, setPendingRestoreArchive] = useState<{
    filename: string;
    archive: Record<string, unknown>;
  } | null>(null);
  const [verifyMessage, setVerifyMessage] = useState<{ valid: boolean; text: string } | null>(null);
  const verifyFileRef = useRef<HTMLInputElement | null>(null);
  const restoreFileRef = useRef<HTMLInputElement | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [repRes, accRes, syncRes, subRes, bkpRes] = await Promise.allSettled([
        canViewReports
          ? apiClient.getReportsOverview(activeBusiness.businessId, {
              from: fromDate,
              to: toDate,
              branchId: branchFilter || undefined,
            })
          : Promise.resolve(null),
        canAccessFinancials
          ? apiClient.getAccountingOverview(activeBusiness.businessId)
          : Promise.resolve(null),
        apiClient.getSyncStatus(activeBusiness.businessId),
        apiClient.getBusinessSubscription(activeBusiness.businessId),
        apiClient.getBackupHistory(activeBusiness.businessId),
      ]);

      if (repRes.status === 'fulfilled' && repRes.value) setReports(repRes.value);
      else if (repRes.status === 'rejected') {
        setError(repRes.reason instanceof Error ? repRes.reason.message : 'Unable to load financial reports.');
      }
      if (accRes.status === 'fulfilled' && accRes.value) {
        const loadedAcc = accRes.value;
        setAccounting(loadedAcc);
        if (loadedAcc.accounts.length >= 2) {
          setJrnDebitAccId((prev) => prev || loadedAcc.accounts[0].id);
          setJrnCreditAccId(
            (prev) => prev || loadedAcc.accounts[loadedAcc.accounts.length - 1].id
          );
        }
      } else if (accRes.status === 'rejected') {
        setError(accRes.reason instanceof Error ? accRes.reason.message : 'Unable to load accounting ledger.');
      }
      if (syncRes.status === 'fulfilled') setSyncData(syncRes.value);
      if (subRes.status === 'fulfilled') setSubData(subRes.value);
      if (bkpRes.status === 'fulfilled') setSnapshots(bkpRes.value.snapshots);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load reports and accounting.');
    } finally {
      setLoading(false);
    }
  }, [
    activeBusiness.businessId,
    branchFilter,
    canAccessFinancials,
    canViewReports,
    fromDate,
    toDate,
  ]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleDownloadCsv = async (type: 'sales' | 'expenses' | 'inventory' | 'trial_balance') => {
    setExporting(true);
    setError('');
    setNotice('');
    try {
      const res = await apiClient.downloadReportCsv(activeBusiness.businessId, {
        type,
        from: fromDate,
        to: toDate,
        branchId: branchFilter || undefined,
      });
      triggerDownload(res.filename, res.content, 'text/csv;charset=utf-8');
      setNotice(`Exported ${res.filename}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to export CSV report.');
    } finally {
      setExporting(false);
    }
  };

  const handleCreateAccount = async (event: React.FormEvent) => {
    event.preventDefault();
    setSavingAccount(true);
    setError('');
    setNotice('');
    try {
      await apiClient.createAccountingAccount(activeBusiness.businessId, {
        accountCode: newAccCode.trim(),
        accountName: newAccName.trim(),
        accountType: newAccType,
      });
      setAccountModalOpen(false);
      setNewAccCode('');
      setNewAccName('');
      setNotice('Ledger account added to Chart of Accounts.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create account.');
    } finally {
      setSavingAccount(false);
    }
  };

  const handlePostJournal = async (event: React.FormEvent) => {
    event.preventDefault();
    const amountMinor = safeToMinor(jrnAmountMajor, decimals);
    if (amountMinor <= 0) {
      setError('Enter a positive minor/major journal amount.');
      return;
    }
    if (!jrnDebitAccId || !jrnCreditAccId || jrnDebitAccId === jrnCreditAccId) {
      setError('Select two distinct accounts for Debit and Credit.');
      return;
    }

    setSavingJournal(true);
    setError('');
    setNotice('');
    try {
      const res = await apiClient.postJournalEntry(activeBusiness.businessId, {
        branchId: branchFilter || activeBusiness.branchId,
        entryDate: jrnDate,
        description: jrnDesc.trim(),
        referenceCode: jrnRef.trim(),
        lines: [
          { accountId: jrnDebitAccId, debitMinor: amountMinor, creditMinor: 0, memo: jrnDesc.trim() },
          { accountId: jrnCreditAccId, debitMinor: 0, creditMinor: amountMinor, memo: jrnDesc.trim() },
        ],
      });
      setJournalModalOpen(false);
      setJrnDesc('');
      setJrnRef('');
      setJrnAmountMajor('');
      setNotice(`Posted balanced journal entry ${res.entryNumber}.`);
      await loadAll();
      onDataMutated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to post journal entry.');
    } finally {
      setSavingJournal(false);
    }
  };

  const handlePushSync = async () => {
    setPushingSync(true);
    setError('');
    setNotice('');
    try {
      const res = await apiClient.pushSyncQueue(activeBusiness.businessId);
      setNotice(
        `Sync run completed: ${res.synced} synced, ${res.conflicts} conflicts (${res.processed} processed).`
      );
      await loadAll();
      onDataMutated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to push offline sync queue.');
    } finally {
      setPushingSync(false);
    }
  };

  const handleExportBackup = async () => {
    setCreatingBackup(true);
    setError('');
    setNotice('');
    try {
      const res = await apiClient.exportBackupArchive(activeBusiness.businessId);
      const filename = `morbil-backup-${activeBusiness.businessName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')}-${new Date().toISOString().slice(0, 10)}.json`;
      triggerDownload(filename, JSON.stringify(res.archive, null, 2), 'application/json');
      setNotice(`Backup snapshot ${res.snapshotId} created (SHA-256 verified).`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to export verified backup.');
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleVerifyBackupFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setVerifyMessage(null);
    setError('');
    try {
      const parsed = JSON.parse(await file.text()) as Record<string, unknown>;
      const res = await apiClient.verifyBackupArchive(activeBusiness.businessId, parsed);
      setVerifyMessage({ valid: res.valid, text: res.message });
    } catch (err) {
      setVerifyMessage({
        valid: false,
        text: err instanceof Error ? err.message : 'Invalid backup file.',
      });
    } finally {
      event.target.value = '';
    }
  };

  const handleSelectRestoreFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setVerifyMessage(null);
    setError('');
    setNotice('');
    try {
      const parsed = JSON.parse(await file.text()) as Record<string, unknown>;
      const verifyRes = await apiClient.verifyBackupArchive(activeBusiness.businessId, parsed);
      if (!verifyRes.valid) {
        setVerifyMessage({ valid: false, text: verifyRes.message });
        return;
      }
      setVerifyMessage({ valid: true, text: verifyRes.message });
      setPendingRestoreArchive({ filename: file.name, archive: parsed });
    } catch (err) {
      setVerifyMessage({
        valid: false,
        text: err instanceof Error ? err.message : 'Invalid backup archive JSON.',
      });
    } finally {
      event.target.value = '';
    }
  };

  const handleConfirmRestoreBackup = async () => {
    if (!pendingRestoreArchive) return;
    setRestoringBackup(true);
    setError('');
    setNotice('');
    try {
      const res = await apiClient.restoreBackupArchive(
        activeBusiness.businessId,
        pendingRestoreArchive.archive
      );
      setPendingRestoreArchive(null);
      setNotice(
        `${res.message} (${res.restoredCounts.products ?? 0} products, ${res.restoredCounts.sales ?? 0} sales restored. Pre-restore backup: ${res.preRestoreBackupId})`
      );
      await loadAll();
      onDataMutated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to restore backup archive.');
    } finally {
      setRestoringBackup(false);
    }
  };

  const journalPreviewMinor = useMemo(
    () => safeToMinor(jrnAmountMajor || '0', decimals),
    [jrnAmountMajor, decimals]
  );

  return (
    <div className="space-y-6">
      <section className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end dark:border-slate-800">
        <div>
          <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Accounting, Reports, Sync &amp; Backups
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Profit &amp; Loss, general ledger, CSV/print statements, offline sync queue, and database backups.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
          >
            <Printer className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Print Statement</span>
          </button>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Refresh Data</span>
          </button>
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
        >
          {error}
        </div>
      )}

      {notice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800">
        {[
          { id: 'reports', label: 'Financial & Sales Reports' },
          { id: 'accounting', label: 'Double-Entry Ledger' },
          { id: 'sync_backups', label: 'Offline Sync, Backups & Plan' },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id as ReportsTab)}
            className={`border-b-2 px-4 py-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              tab === item.id
                ? 'border-emerald-600 text-emerald-700 dark:border-emerald-400 dark:text-emerald-300'
                : 'border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'reports' && (
        <div className="space-y-6">
          {!canViewReports ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
              Your role ({activeBusiness.roleName}) does not include the View Reports permission.
            </div>
          ) : (
            <>
              <section className="flex flex-wrap items-end justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex flex-wrap items-end gap-3">
                  <div>
                    <label htmlFor="rep-from" className="block text-[11px] font-medium text-slate-500">
                      From Date
                    </label>
                    <input
                      id="rep-from"
                      type="date"
                      value={fromDate}
                      onChange={(e) => setFromDate(e.target.value)}
                      className="mt-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label htmlFor="rep-to" className="block text-[11px] font-medium text-slate-500">
                      To Date
                    </label>
                    <input
                      id="rep-to"
                      type="date"
                      value={toDate}
                      onChange={(e) => setToDate(e.target.value)}
                      className="mt-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label htmlFor="rep-branch" className="block text-[11px] font-medium text-slate-500">
                      Branch Scope
                    </label>
                    <select
                      id="rep-branch"
                      value={branchFilter}
                      onChange={(e) => setBranchFilter(e.target.value)}
                      className="mt-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    >
                      <option value="">All Branches</option>
                      {activeBusiness.branches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.branchName}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={exporting}
                    onClick={() => void handleDownloadCsv('sales')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Sales CSV</span>
                  </button>
                  <button
                    type="button"
                    disabled={exporting}
                    onClick={() => void handleDownloadCsv('expenses')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Expenses CSV</span>
                  </button>
                  <button
                    type="button"
                    disabled={exporting}
                    onClick={() => void handleDownloadCsv('inventory')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Stock Valuation CSV</span>
                  </button>
                </div>
              </section>

              {loading || !reports ? (
                <p className="py-8 text-xs text-slate-500">Compiling financial reports...</p>
              ) : (
                <>
                  <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                      <div className="text-xs text-slate-500 dark:text-slate-400">Net Sales Revenue</div>
                      <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
                        {formatMinorUnits(reports.summary.netSalesMinor, currencyCode)}
                      </div>
                      <div className="mt-1 text-[11px] text-slate-500">
                        {reports.summary.transactionCount} sales · Avg{' '}
                        {formatMinorUnits(reports.summary.averageTicketMinor, currencyCode)}
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                      <div className="text-xs text-slate-500 dark:text-slate-400">Gross Profit (Ex-COGS)</div>
                      <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                        {formatMinorUnits(reports.summary.grossProfitMinor, currencyCode)}
                      </div>
                      <div className="mt-1 text-[11px] text-slate-500">
                        COGS {formatMinorUnits(reports.summary.cogsMinor, currencyCode)}
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                      <div className="text-xs text-slate-500 dark:text-slate-400">Approved Expenses</div>
                      <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-amber-700 dark:text-amber-400">
                        {formatMinorUnits(reports.summary.approvedExpensesMinor, currencyCode)}
                      </div>
                      <div className="mt-1 text-[11px] text-slate-500">
                        {reports.summary.expenseCount} approved vouchers
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                      <div className="text-xs text-slate-500 dark:text-slate-400">Net Profit</div>
                      <div
                        className={`mt-2 font-mono text-2xl font-bold tabular-nums ${
                          reports.summary.netProfitMinor >= 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {formatMinorUnits(reports.summary.netProfitMinor, currencyCode)}
                      </div>
                      <div className="mt-1 text-[11px] text-slate-500">
                        Tax collected {formatMinorUnits(reports.summary.taxCollectedMinor, currencyCode)}
                      </div>
                    </div>
                  </section>

                  <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                    <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
                      <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Payment Method Mix
                      </h3>
                      {reports.paymentBreakdown.length === 0 ? (
                        <p className="mt-4 text-xs text-slate-500">No payments recorded in this date range.</p>
                      ) : (
                        <div className="mt-4 overflow-x-auto">
                          <table className="w-full text-left text-xs">
                            <thead>
                              <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                                <th className="py-2 pr-3 font-medium">Method</th>
                                <th className="px-3 py-2 text-right font-medium">Count</th>
                                <th className="py-2 pl-3 text-right font-medium">Total</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                              {reports.paymentBreakdown.map((p) => (
                                <tr key={p.method}>
                                  <td className="py-2.5 pr-3 font-medium capitalize text-slate-900 dark:text-slate-100">
                                    {p.method.replace('_', ' ')}
                                  </td>
                                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                                    {p.paymentCount}
                                  </td>
                                  <td className="py-2.5 pl-3 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                                    {formatMinorUnits(p.totalMinor, currencyCode)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </section>

                    <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
                      <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Cashier Performance
                      </h3>
                      {reports.cashierPerformance.length === 0 ? (
                        <p className="mt-4 text-xs text-slate-500">No cashier transactions recorded in this window.</p>
                      ) : (
                        <div className="mt-4 overflow-x-auto">
                          <table className="w-full text-left text-xs">
                            <thead>
                              <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                                <th className="py-2 pr-3 font-medium">Cashier</th>
                                <th className="px-3 py-2 text-right font-medium">Sales</th>
                                <th className="px-3 py-2 text-right font-medium">Avg Ticket</th>
                                <th className="py-2 pl-3 text-right font-medium">Net Revenue</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                              {reports.cashierPerformance.map((c) => (
                                <tr key={c.cashierName}>
                                  <td className="py-2.5 pr-3 font-medium text-slate-900 dark:text-slate-100">
                                    {c.cashierName}
                                  </td>
                                  <td className="px-3 py-2.5 text-right font-mono tabular-nums">{c.salesCount}</td>
                                  <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                                    {formatMinorUnits(c.averageTicketMinor, currencyCode)}
                                  </td>
                                  <td className="py-2.5 pl-3 text-right font-mono font-semibold tabular-nums">
                                    {formatMinorUnits(c.netRevenueMinor, currencyCode)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </section>
                  </div>

                  <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                    <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
                      <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Branch Contribution Comparison
                      </h3>
                      <div className="mt-4 overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                              <th className="py-2 pr-3 font-medium">Branch</th>
                              <th className="px-3 py-2 text-right font-medium">Revenue</th>
                              <th className="px-3 py-2 text-right font-medium">Expenses</th>
                              <th className="py-2 pl-3 text-right font-medium">Net</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {reports.branchComparison.map((b) => (
                              <tr key={b.branchId}>
                                <td className="py-2.5 pr-3 font-medium text-slate-900 dark:text-slate-100">
                                  {b.branchName}
                                  <span className="ml-1.5 text-[11px] text-slate-500">({b.salesCount})</span>
                                </td>
                                <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                                  {formatMinorUnits(b.netRevenueMinor, currencyCode)}
                                </td>
                                <td className="px-3 py-2.5 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                                  {formatMinorUnits(b.approvedExpensesMinor, currencyCode)}
                                </td>
                                <td className="py-2.5 pl-3 text-right font-mono font-semibold tabular-nums">
                                  {formatMinorUnits(b.netContributionMinor, currencyCode)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </section>

                    <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
                      <div className="flex items-center justify-between">
                        <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                          Inventory Valuation &amp; Low Stock
                        </h3>
                        <span className="font-mono text-xs tabular-nums text-slate-500">
                          {reports.inventoryValuation.totalUnits.toLocaleString()} units ·{' '}
                          {reports.inventoryValuation.totalSkus} SKUs
                        </span>
                      </div>
                      <dl className="mt-4 grid grid-cols-3 gap-3 border-b border-slate-200 pb-4 text-xs dark:border-slate-800">
                        <div>
                          <dt className="text-slate-500">Cost Value</dt>
                          <dd className="mt-1 font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                            {formatMinorUnits(reports.inventoryValuation.costValuationMinor, currencyCode)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-500">Retail Value</dt>
                          <dd className="mt-1 font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                            {formatMinorUnits(reports.inventoryValuation.retailValuationMinor, currencyCode)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-500">Potential Margin</dt>
                          <dd className="mt-1 font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                            {formatMinorUnits(reports.inventoryValuation.potentialMarginMinor, currencyCode)}
                          </dd>
                        </div>
                      </dl>

                      {reports.inventoryValuation.lowStockItems.length === 0 ? (
                        <p className="mt-4 text-xs text-slate-500">All active SKUs are above reorder thresholds.</p>
                      ) : (
                        <div className="mt-4 space-y-2 text-xs">
                          {reports.inventoryValuation.lowStockItems.slice(0, 6).map((item) => (
                            <div
                              key={item.productId}
                              className="flex items-center justify-between border-b border-slate-100 pb-1.5 dark:border-slate-800"
                            >
                              <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                                {item.name} ({item.sku})
                              </span>
                              <span className="font-mono tabular-nums text-red-600 dark:text-red-400">
                                {item.onHand} / min {item.reorderLevel}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}

      {tab === 'accounting' && (
        <div className="space-y-6">
          {!canAccessFinancials ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
              Your role ({activeBusiness.roleName}) requires the Access Financials permission to view the double-entry ledger.
            </div>
          ) : !accounting ? (
            <p className="py-8 text-xs text-slate-500">Loading general ledger...</p>
          ) : (
            <>
              <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                <div>
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    {accounting.trialBalance.isBalanced ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                    ) : (
                      <AlertTriangle className="h-4 w-4 text-red-600" aria-hidden="true" />
                    )}
                    <span className="text-slate-900 dark:text-slate-100">
                      Trial Balance: {accounting.trialBalance.isBalanced ? 'Balanced (Debits = Credits)' : 'Out of Balance'}
                    </span>
                  </div>
                  <div className="mt-1 font-mono text-xs tabular-nums text-slate-500">
                    Debits {formatMinorUnits(accounting.trialBalance.totalDebitsMinor, currencyCode)} · Credits{' '}
                    {formatMinorUnits(accounting.trialBalance.totalCreditsMinor, currencyCode)}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleDownloadCsv('trial_balance')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Trial Balance CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setAccountModalOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Add Account</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setJournalModalOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap shrink-0"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Post Journal Entry</span>
                  </button>
                </div>
              </section>

              <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  <div className="text-xs text-slate-500">Assets</div>
                  <div className="mt-1.5 font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
                    {formatMinorUnits(accounting.statements.totalAssetsMinor, currencyCode)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  <div className="text-xs text-slate-500">Liabilities</div>
                  <div className="mt-1.5 font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
                    {formatMinorUnits(accounting.statements.totalLiabilitiesMinor, currencyCode)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  <div className="text-xs text-slate-500">Ledger Revenue</div>
                  <div className="mt-1.5 font-mono text-xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                    {formatMinorUnits(accounting.statements.totalRevenueMinor, currencyCode)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  <div className="text-xs text-slate-500">Ledger Net Income</div>
                  <div className="mt-1.5 font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
                    {formatMinorUnits(accounting.statements.netIncomeMinor, currencyCode)}
                  </div>
                </div>
              </section>

              <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Chart of Accounts ({accounting.accounts.length})
                </h3>
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                        <th className="py-2 pr-3 font-medium">Code</th>
                        <th className="px-3 py-2 font-medium">Account Name</th>
                        <th className="px-3 py-2 font-medium">Type</th>
                        <th className="px-3 py-2 text-right font-medium">Debits</th>
                        <th className="px-3 py-2 text-right font-medium">Credits</th>
                        <th className="py-2 pl-3 text-right font-medium">Balance</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {accounting.accounts.map((a) => (
                        <tr key={a.id}>
                          <td className="py-2.5 pr-3 font-mono font-medium text-slate-800 dark:text-slate-200">
                            {a.accountCode}
                          </td>
                          <td className="px-3 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                            {a.accountName}
                          </td>
                          <td className="px-3 py-2.5 capitalize text-slate-500">{a.accountType}</td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                            {formatMinorUnits(a.totalDebitsMinor, currencyCode)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                            {formatMinorUnits(a.totalCreditsMinor, currencyCode)}
                          </td>
                          <td className="py-2.5 pl-3 text-right font-mono font-semibold tabular-nums">
                            {formatMinorUnits(a.balanceMinor, currencyCode)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Recent Double-Entry Journal Postings ({accounting.entries.length})
                </h3>
                {accounting.entries.length === 0 ? (
                  <p className="mt-4 text-xs text-slate-500">
                    No journal entries yet. POS sales, repayments, approved expenses, and manual journals post automatically here.
                  </p>
                ) : (
                  <div className="mt-4 divide-y divide-slate-200 dark:divide-slate-800">
                    {accounting.entries.slice(0, 20).map((entry) => (
                      <div key={entry.id} className="py-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="font-medium text-slate-900 dark:text-slate-100">
                            <span className="font-mono text-emerald-700 dark:text-emerald-400">
                              {entry.entryNumber}
                            </span>{' '}
                            · {entry.description}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {entry.entryDate} · {entry.sourceType.replace('_', ' ')} · {entry.createdByName}
                          </div>
                        </div>
                        <div className="mt-2 space-y-1 pl-3 text-[11px]">
                          {entry.lines.map((line) => (
                            <div
                              key={line.id}
                              className="flex items-center justify-between text-slate-600 dark:text-slate-300"
                            >
                              <span>
                                {line.accountCode} {line.accountName}
                              </span>
                              <span className="font-mono tabular-nums">
                                {line.debitMinor > 0
                                  ? `DR ${formatMinorUnits(line.debitMinor, currencyCode)}`
                                  : `CR ${formatMinorUnits(line.creditMinor, currencyCode)}`}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      )}

      {tab === 'sync_backups' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">

            <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Subscription Plan &amp; Quotas
                </h3>
                {subData && (
                  <span className="text-xs font-medium capitalize text-emerald-700 dark:text-emerald-400">
                    {subData.subscription.planName} · {subData.subscription.status}
                  </span>
                )}
              </div>

              {subData ? (
                <div className="mt-4 space-y-4">
                  <dl className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
                    <div className="flex justify-between py-2">
                      <dt className="text-slate-500">Billing Cycle</dt>
                      <dd className="font-medium capitalize text-slate-900 dark:text-slate-100">
                        {subData.subscription.billingCycle} (
                        {formatMinorUnits(
                          subData.subscription.amountMinor,
                          subData.subscription.currencyCode
                        )}
                        )
                      </dd>
                    </div>
                    <div className="flex justify-between py-2">
                      <dt className="text-slate-500">Current Period Ends</dt>
                      <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        {subData.subscription.currentPeriodEnd.slice(0, 10)}
                      </dd>
                    </div>
                    <div className="flex justify-between py-2">
                      <dt className="text-slate-500">Branches Used</dt>
                      <dd className="font-mono tabular-nums">
                        {subData.subscription.usage.branchesUsed} / {subData.subscription.limits.maxBranches}
                      </dd>
                    </div>
                    <div className="flex justify-between py-2">
                      <dt className="text-slate-500">Active Staff Used</dt>
                      <dd className="font-mono tabular-nums">
                        {subData.subscription.usage.staffUsed} / {subData.subscription.limits.maxStaff}
                      </dd>
                    </div>
                    <div className="flex justify-between py-2">
                      <dt className="text-slate-500">Products Used</dt>
                      <dd className="font-mono tabular-nums">
                        {subData.subscription.usage.productsUsed} / {subData.subscription.limits.maxProducts}
                      </dd>
                    </div>
                  </dl>

                  {subData.invoices.length > 0 && (
                    <div className="border-t border-slate-200 pt-3 dark:border-slate-800">
                      <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        Recent Billing Invoices
                      </div>
                      <div className="mt-2 space-y-1.5 text-xs">
                        {subData.invoices.slice(0, 5).map((inv) => (
                          <div key={inv.id} className="flex justify-between text-slate-600 dark:text-slate-300">
                            <span className="font-mono">
                              {inv.invoiceNumber} · {inv.planName}
                            </span>
                            <span className="font-mono tabular-nums">
                              {formatMinorUnits(inv.amountMinor, inv.currencyCode)} ({inv.status})
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <p className="mt-4 text-xs text-slate-500">Loading subscription details...</p>
              )}
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Offline Sync Queue &amp; Desktop Packaging
                </h3>
                {canCreateRecords && (
                  <button
                    type="button"
                    disabled={pushingSync}
                    onClick={() => void handlePushSync()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{pushingSync ? 'Syncing...' : 'Sync Pending Queue'}</span>
                  </button>
                )}
              </div>

              {syncData && (
                <dl className="mt-4 grid grid-cols-3 gap-3 border-b border-slate-200 pb-4 text-xs dark:border-slate-800">
                  <div>
                    <dt className="text-slate-500">Pending</dt>
                    <dd className="mt-1 font-mono text-lg font-bold tabular-nums text-amber-700 dark:text-amber-400">
                      {syncData.summary.pendingCount}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Synced</dt>
                    <dd className="mt-1 font-mono text-lg font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {syncData.summary.syncedCount}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Conflicts</dt>
                    <dd className="mt-1 font-mono text-lg font-bold tabular-nums text-red-600 dark:text-red-400">
                      {syncData.summary.conflictCount}
                    </dd>
                  </div>
                </dl>
              )}

              <dl className="mt-4 divide-y divide-slate-100 text-xs dark:divide-slate-800">
                <div className="flex justify-between py-2">
                  <dt className="text-slate-500">Desktop Target</dt>
                  <dd className="font-mono text-slate-900 dark:text-slate-100">
                    Tauri 2 ({runtimeInfo.platform} · {runtimeInfo.arch})
                  </dd>
                </div>
                <div className="flex justify-between py-2">
                  <dt className="text-slate-500">Windows Installer Targets</dt>
                  <dd className="font-mono text-slate-900 dark:text-slate-100">MSI &amp; NSIS (.exe)</dd>
                </div>
              </dl>

              {syncData && syncData.items.length > 0 && (
                <div className="mt-4 space-y-2 border-t border-slate-200 pt-3 text-xs dark:border-slate-800">
                  {syncData.items.slice(0, 5).map((item) => (
                    <div key={item.id} className="space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-mono text-[11px] text-slate-700 dark:text-slate-300">
                          {item.entityType} · {item.idempotencyKey}
                        </span>
                        <span
                          className={`shrink-0 font-medium capitalize ${
                            item.syncStatus === 'synced'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : item.syncStatus === 'conflict'
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {item.syncStatus}
                        </span>
                      </div>
                      {item.conflictReason && (
                        <div className="text-[11px] text-red-600 dark:text-red-400">
                          {item.conflictReason}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Verified Database Backups &amp; Recovery Check
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  Export checksummed backups or validate archive integrity before restoration.
                </p>
              </div>

              {canManageSettings && (
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={verifyFileRef}
                    type="file"
                    accept="application/json"
                    onChange={handleVerifyBackupFile}
                    className="hidden"
                  />
                  <input
                    ref={restoreFileRef}
                    type="file"
                    accept="application/json"
                    onChange={handleSelectRestoreFile}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => verifyFileRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Verify Backup File</span>
                  </button>
                  <button
                    type="button"
                    disabled={restoringBackup}
                    onClick={() => restoreFileRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-50 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200 dark:hover:bg-amber-900/40 whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Restore Backup</span>
                  </button>
                  <button
                    type="button"
                    disabled={creatingBackup}
                    onClick={() => void handleExportBackup()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <DatabaseBackup className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{creatingBackup ? 'Generating...' : 'Create Backup Archive'}</span>
                  </button>
                </div>
              )}
            </div>

            {verifyMessage && (
              <div
                className={`mt-4 flex items-center gap-2 rounded-lg border px-3.5 py-2.5 text-xs font-medium ${
                  verifyMessage.valid
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300'
                    : 'border-red-200 bg-red-50 text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300'
                }`}
              >
                <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{verifyMessage.text}</span>
              </div>
            )}

            {snapshots.length === 0 ? (
              <p className="mt-4 text-xs text-slate-500">No backup snapshots generated yet.</p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                      <th className="py-2 pr-3 font-medium">Snapshot ID</th>
                      <th className="px-3 py-2 font-medium">Created By</th>
                      <th className="px-3 py-2 font-medium">Records</th>
                      <th className="px-3 py-2 font-medium">SHA-256 Checksum</th>
                      <th className="py-2 pl-3 text-right font-medium">Timestamp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {snapshots.map((snap) => (
                      <tr key={snap.id}>
                        <td className="py-2.5 pr-3 font-mono font-medium text-slate-900 dark:text-slate-100">
                          {snap.id}
                        </td>
                        <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300">{snap.createdByName}</td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-slate-500">
                          {snap.recordCounts.products ?? 0} prod · {snap.recordCounts.sales ?? 0} sales ·{' '}
                          {snap.recordCounts.journalEntries ?? 0} journals
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-slate-500">
                          {snap.checksumSha256.slice(0, 16)}...
                        </td>
                        <td className="py-2.5 pl-3 text-right font-mono text-[11px] text-slate-500">
                          {snap.createdAt.slice(0, 16).replace('T', ' ')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {accountModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-acc-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
        >
          <form
            onSubmit={handleCreateAccount}
            className="w-full max-w-md space-y-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
          >
            <h3 id="add-acc-title" className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
              Add Chart of Accounts Entry
            </h3>
            <div className="space-y-3">
              <div>
                <label htmlFor="acc-code" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Account Code
                </label>
                <input
                  id="acc-code"
                  type="text"
                  required
                  value={newAccCode}
                  onChange={(e) => setNewAccCode(e.target.value)}
                  placeholder="Account code"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="acc-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Account Name
                </label>
                <input
                  id="acc-name"
                  type="text"
                  required
                  value={newAccName}
                  onChange={(e) => setNewAccName(e.target.value)}
                  placeholder="Account name"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="acc-type" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Account Type
                </label>
                <select
                  id="acc-type"
                  value={newAccType}
                  onChange={(e) => setNewAccType(e.target.value as typeof newAccType)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="asset">Asset (Debit Normal)</option>
                  <option value="liability">Liability (Credit Normal)</option>
                  <option value="equity">Equity (Credit Normal)</option>
                  <option value="revenue">Revenue (Credit Normal)</option>
                  <option value="expense">Expense (Debit Normal)</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setAccountModalOpen(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingAccount}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {savingAccount ? 'Saving...' : 'Create Account'}
              </button>
            </div>
          </form>
        </div>
      )}

      {journalModalOpen && accounting && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="post-jrn-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
        >
          <form
            onSubmit={handlePostJournal}
            className="w-full max-w-lg space-y-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
          >
            <h3 id="post-jrn-title" className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
              Post Double-Entry Journal
            </h3>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label htmlFor="jrn-desc" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Description
                </label>
                <input
                  id="jrn-desc"
                  type="text"
                  required
                  value={jrnDesc}
                  onChange={(e) => setJrnDesc(e.target.value)}
                  placeholder="Journal description"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="jrn-date" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Entry Date
                </label>
                <input
                  id="jrn-date"
                  type="date"
                  value={jrnDate}
                  onChange={(e) => setJrnDate(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="jrn-amount" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Amount ({currencyCode})
                </label>
                <input
                  id="jrn-amount"
                  type="text"
                  required
                  value={jrnAmountMajor}
                  onChange={(e) => setJrnAmountMajor(e.target.value)}
                  placeholder="0.00"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="jrn-debit" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Debit Account
                </label>
                <select
                  id="jrn-debit"
                  value={jrnDebitAccId}
                  onChange={(e) => setJrnDebitAccId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {accounting.accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.accountCode} · {a.accountName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="jrn-credit" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Credit Account
                </label>
                <select
                  id="jrn-credit"
                  value={jrnCreditAccId}
                  onChange={(e) => setJrnCreditAccId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {accounting.accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.accountCode} · {a.accountName}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="jrn-ref" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Reference Code (Optional)
                </label>
                <input
                  id="jrn-ref"
                  type="text"
                  value={jrnRef}
                  onChange={(e) => setJrnRef(e.target.value)}
                  placeholder="Journal reference"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs tabular-nums text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
              Balanced Preview: DR {formatMinorUnits(journalPreviewMinor, currencyCode)} = CR{' '}
              {formatMinorUnits(journalPreviewMinor, currencyCode)}
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setJournalModalOpen(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingJournal || journalPreviewMinor <= 0}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {savingJournal ? 'Posting...' : 'Post Balanced Entry'}
              </button>
            </div>
          </form>
        </div>
      )}

      {pendingRestoreArchive && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm Backup Restore"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md space-y-4 rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Restore Business Backup?
                </h3>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                  Archive <span className="font-mono font-medium">{pendingRestoreArchive.filename}</span> passed SHA-256 verification. Restoring will replace this business&apos;s current catalog, sales, inventory, and ledger data with the snapshot contents.
                  {' '}A full pre-restore database copy will be saved locally before changes are applied.
                </p>
                <p className="mt-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                  Restore preview: {archiveRowCount(pendingRestoreArchive.archive, 'products')} products, {archiveRowCount(pendingRestoreArchive.archive, 'sales')} sales, {archiveRowCount(pendingRestoreArchive.archive, 'customers')} customers, {archiveRowCount(pendingRestoreArchive.archive, 'branches')} branches.
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
              <button
                type="button"
                disabled={restoringBackup}
                onClick={() => setPendingRestoreArchive(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={restoringBackup}
                onClick={() => void handleConfirmRestoreBackup()}
                className="rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
              >
                {restoringBackup ? 'Restoring...' : 'Confirm Restore'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
