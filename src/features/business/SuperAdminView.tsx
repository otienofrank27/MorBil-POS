import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, CreditCard, ShieldCheck } from 'lucide-react';
import type { AdminOverviewData, AdminSecurityAuditData } from '../../types/pos';
import { apiClient } from '../../services/apiClient';
import { formatMinorUnits } from '../../utils/currency';
import { CreateStoreAccountForm } from './CreateStoreAccountForm';

type AdminTab = 'tenants' | 'create_account' | 'subscriptions' | 'security' | 'support';

export const SuperAdminView: React.FC = () => {
  const [tab, setTab] = useState<AdminTab>('tenants');
  const [data, setData] = useState<AdminOverviewData | null>(null);
  const [auditData, setAuditData] = useState<AdminSecurityAuditData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [editingBizId, setEditingBizId] = useState<string | null>(null);
  const [editingBizName, setEditingBizName] = useState('');
  const [planCode, setPlanCode] = useState('pro');
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'annual'>('monthly');
  const [subStatus, setSubStatus] = useState<'trialing' | 'active' | 'past_due' | 'suspended' | 'cancelled'>('active');
  const [paymentRef, setPaymentRef] = useState('');
  const [savingSub, setSavingSub] = useState(false);
  const [testingSmtp, setTestingSmtp] = useState(false);
  const [smtpTestResult, setSmtpTestResult] = useState<string | null>(null);
  const [supportRequests, setSupportRequests] = useState<
    Awaited<ReturnType<typeof apiClient.getAdminSupportAccessRequests>>['requests']
  >([]);
  const [supportBusinessId, setSupportBusinessId] = useState('');
  const [supportScope, setSupportScope] = useState<
    'connection_diagnostics' | 'terminal_diagnostics' | 'payment_configuration_status'
  >('connection_diagnostics');
  const [supportTaskDescription, setSupportTaskDescription] = useState('');
  const [supportDiagnostics, setSupportDiagnostics] = useState<
    Record<string, Record<string, string | number | boolean>> 
  >({});

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [res, secRes] = await Promise.allSettled([
        apiClient.getAdminOverview(),
        apiClient.getAdminSecurityAudit(),
      ]);
      if (res.status === 'fulfilled') {
        setData(res.value);
      } else {
        throw res.reason;
      }
      if (secRes.status === 'fulfilled') {
        setAuditData(secRes.value);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load platform overview.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const loadSupportRequests = useCallback(async () => {
    try {
      const result = await apiClient.getAdminSupportAccessRequests();
      setSupportRequests(result.requests);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to load support access requests.');
    }
  }, []);

  useEffect(() => {
    if (tab === 'support') void loadSupportRequests();
  }, [tab, loadSupportRequests]);

  const handleRequestSupport = async (event: React.FormEvent) => {
    event.preventDefault();
    const businessId = supportBusinessId || data?.businesses[0]?.id || '';
    if (!businessId) return;
    setError(null);
    setNotice(null);
    try {
      const result = await apiClient.requestAdminSupportAccess({
        businessId,
        scope: supportScope,
        taskDescription: supportTaskDescription.trim(),
      });
      setSupportTaskDescription('');
      setNotice(`Support request sent to ${result.businessName} for explicit owner approval.`);
      await loadSupportRequests();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to request support access.');
    }
  };

  const handleReadDiagnostics = async (requestId: string) => {
    setError(null);
    try {
      const result = await apiClient.getAdminSupportDiagnostics(requestId);
      setSupportDiagnostics((previous) => ({ ...previous, [requestId]: result.diagnostics }));
      await loadSupportRequests();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Support access is not available.');
    }
  };

  const handleRevokeSupport = async (requestId: string) => {
    setError(null);
    try {
      await apiClient.revokeAdminSupportAccess(requestId);
      setNotice('Temporary support access revoked.');
      await loadSupportRequests();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to revoke support access.');
    }
  };

  const handleToggleBusiness = async (businessId: string, nextActive: boolean) => {
    setError(null);
    setNotice(null);
    try {
      await apiClient.setAdminBusinessStatus(businessId, nextActive);
      setNotice(`Business status updated to ${nextActive ? 'Active' : 'Suspended'}.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update business status.');
    }
  };

  const openSubModal = (biz: AdminOverviewData['businesses'][number]) => {
    setEditingBizId(biz.id);
    setEditingBizName(biz.businessName);
    setPlanCode(
      biz.subscription?.planCode === 'starter' || biz.subscription?.planCode === 'trial'
        ? biz.subscription.planCode
        : 'pro'
    );
    setBillingCycle(biz.subscription?.billingCycle ?? 'monthly');
    setSubStatus(biz.subscription?.status ?? 'active');
    setPaymentRef('');
  };

  const handleSaveSubscription = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editingBizId) return;
    setSavingSub(true);
    setError(null);
    setNotice(null);
    try {
      await apiClient.updateAdminSubscription(editingBizId, {
        planCode,
        billingCycle,
        status: subStatus,
        paymentRef: paymentRef.trim() || undefined,
      });
      setEditingBizId(null);
      setNotice(`Updated SaaS subscription for ${editingBizName}.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update subscription.');
    } finally {
      setSavingSub(false);
    }
  };

  const handleTestSmtp = async () => {
    setTestingSmtp(true);
    setSmtpTestResult(null);
    setError(null);
    try {
      const result = await apiClient.testAdminSmtpConnection();
      setSmtpTestResult(result.message);
    } catch (reason) {
      setSmtpTestResult(
        reason instanceof Error ? reason.message : 'SMTP connection could not be verified.'
      );
    } finally {
      setTestingSmtp(false);
    }
  };

  if (loading) {
    return <p className="text-sm text-slate-500">Loading Super Administrator console...</p>;
  }

  if (error && !data) {
    return (
      <div
        role="alert"
        className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
      >
        {error}
      </div>
    );
  }

  if (!data) return null;

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-5 dark:border-slate-800">
        <h2 className="font-display text-xl font-bold text-slate-900 dark:text-slate-50">
          Super Administrator Console
        </h2>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Manage businesses, subscription plans, billing status, and security logs.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
        >
          {error}
        </div>
      )}

      {notice && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}

      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-slate-200 bg-slate-200 lg:grid-cols-4 dark:border-slate-800 dark:bg-slate-800">
        <div className="bg-white p-4 dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">Registered Businesses</div>
          <div className="mt-2 font-mono text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-50">
            {data.stats.totalBusinesses}
          </div>
        </div>
        <div className="bg-white p-4 dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">Active Businesses</div>
          <div className="mt-2 font-mono text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-50">
            {data.stats.activeBusinesses}
          </div>
        </div>
        <div className="bg-white p-4 dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">Registered Users</div>
          <div className="mt-2 font-mono text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-50">
            {data.stats.totalUsers}
          </div>
        </div>
        <div className="bg-white p-4 dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">Active Sessions</div>
          <div className="mt-2 font-mono text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-50">
            {data.stats.activeSessions}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800">
        {[
          { id: 'tenants', label: `Tenant Businesses (${data.businesses.length})` },
          { id: 'create_account', label: 'Create Store Account' },
          { id: 'subscriptions', label: `SaaS Plans & Billing (${data.plans?.length ?? 0})` },
          { id: 'security', label: 'Security Audit & Logs' },
          { id: 'support', label: 'Owner-Approved Support' },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id as AdminTab)}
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

      {tab === 'tenants' && (
        <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            Tenant Businesses
          </h3>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="py-2.5 pr-4 font-medium">Business</th>
                  <th className="px-4 py-2.5 font-medium">Owner</th>
                  <th className="px-4 py-2.5 font-medium">Subscription</th>
                  <th className="px-4 py-2.5 font-medium">Currency</th>
                  <th className="px-4 py-2.5 text-right font-medium">Staff</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="py-2.5 pl-4 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.businesses.map((biz) => (
                  <tr key={biz.id} className="h-11 text-slate-700 dark:text-slate-300">
                    <td className="py-2.5 pr-4">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {biz.businessName}
                      </div>
                      <div className="text-slate-500 dark:text-slate-400">
                        {biz.category} · {biz.country}
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <div>{biz.ownerName}</div>
                      <div className="text-slate-500 dark:text-slate-400">{biz.ownerEmail}</div>
                    </td>
                    <td className="px-4 py-2.5">
                      {biz.subscription ? (
                        <div>
                          <span className="font-medium text-slate-900 dark:text-slate-100">
                            {biz.subscription.planName}
                          </span>
                          <div className="text-[11px] capitalize text-slate-500">
                            {biz.subscription.status} · {biz.subscription.billingCycle}
                          </div>
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 font-mono">{biz.baseCurrencyCode}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                      {biz.memberCount}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <span
                        className={
                          biz.isActive
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-red-600 dark:text-red-400'
                        }
                      >
                        {biz.isActive ? 'Active' : 'Suspended'}
                      </span>
                    </td>
                    <td className="py-2.5 pl-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openSubModal(biz)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                        >
                          <CreditCard className="h-3 w-3" aria-hidden="true" />
                          <span>Plan</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleToggleBusiness(biz.id, !biz.isActive)}
                          className="rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                        >
                          {biz.isActive ? 'Suspend' : 'Activate'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {tab === 'create_account' && (
        <CreateStoreAccountForm
          onAccountCreated={() => {
            void loadOverview();
          }}
        />
      )}

      {tab === 'subscriptions' && (
        <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {(data.plans ?? []).map((plan) => (
            <div
              key={plan.id}
              className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                {plan.code.toUpperCase()}
              </div>
              <h3 className="mt-1 font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                {plan.name}
              </h3>
              <p className="mt-1 text-xs text-slate-500">{plan.description}</p>
              <div className="mt-4 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
                {formatMinorUnits(plan.monthlyPriceMinor, plan.currencyCode)}{' '}
                <span className="text-xs font-normal text-slate-500">/ month</span>
              </div>
              <div className="mt-1 font-mono text-xs tabular-nums text-slate-500">
                {formatMinorUnits(plan.annualPriceMinor, plan.currencyCode)} / year
              </div>

              <dl className="mt-4 divide-y divide-slate-100 border-t border-slate-200 pt-2 text-xs dark:divide-slate-800 dark:border-slate-800">
                <div className="flex justify-between py-2">
                  <dt className="text-slate-500">Branch Limit</dt>
                  <dd className="font-mono font-medium tabular-nums">{plan.maxBranches}</dd>
                </div>
                <div className="flex justify-between py-2">
                  <dt className="text-slate-500">Staff Limit</dt>
                  <dd className="font-mono font-medium tabular-nums">{plan.maxStaff}</dd>
                </div>
                <div className="flex justify-between py-2">
                  <dt className="text-slate-500">Product Catalog Limit</dt>
                  <dd className="font-mono font-medium tabular-nums">
                    {plan.maxProducts.toLocaleString()}
                  </dd>
                </div>
              </dl>
            </div>
          ))}
        </section>
      )}

      {tab === 'security' && (
        <div className="space-y-6">
          <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                SMTP connection
              </h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Checks server-side SMTP settings without displaying credentials or sending a recovery code.
              </p>
              {smtpTestResult && (
                <p role="status" className="mt-2 text-xs text-slate-700 dark:text-slate-300">
                  {smtpTestResult}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => void handleTestSmtp()}
              disabled={testingSmtp}
              className="min-h-10 rounded-lg border border-slate-300 px-4 text-xs font-semibold text-slate-700 disabled:opacity-60 dark:border-slate-700 dark:text-slate-200"
            >
              {testingSmtp ? 'Testing...' : 'Test SMTP connection'}
            </button>
          </section>
          {auditData && (
            <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                <ShieldCheck className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                <span>Platform Security Posture</span>
              </div>
              <dl className="mt-4 grid grid-cols-1 gap-4 text-xs sm:grid-cols-2 lg:grid-cols-3">
                <div className="border-b border-slate-100 pb-2 dark:border-slate-800">
                  <dt className="text-slate-500">Password Hashing</dt>
                  <dd className="mt-1 font-medium text-slate-900 dark:text-slate-100">
                    {auditData.posture.passwordHashing}
                  </dd>
                </div>
                <div className="border-b border-slate-100 pb-2 dark:border-slate-800">
                  <dt className="text-slate-500">Session Enforcement</dt>
                  <dd className="mt-1 font-medium text-slate-900 dark:text-slate-100">
                    {auditData.posture.sessionIsolation}
                  </dd>
                </div>
                <div className="border-b border-slate-100 pb-2 dark:border-slate-800">
                  <dt className="text-slate-500">Tenant Isolation</dt>
                  <dd className="mt-1 font-medium text-slate-900 dark:text-slate-100">
                    {auditData.posture.tenantIsolation}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Revoked Sessions</dt>
                  <dd className="mt-1 font-mono font-semibold tabular-nums">
                    {auditData.posture.revokedSessions}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Locked Accounts (Rate Limit)</dt>
                  <dd className="mt-1 font-mono font-semibold tabular-nums">
                    {auditData.posture.lockedAccounts}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Verified Backups / Migrations</dt>
                  <dd className="mt-1 font-mono font-semibold tabular-nums">
                    {auditData.posture.backupSnapshotsCount} backups · {auditData.posture.migrationsApplied} migrations
                  </dd>
                </div>
              </dl>
            </section>
          )}

          <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Recent Platform &amp; Security Events
            </h3>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                    <th className="py-2 pr-3 font-medium">Action</th>
                    <th className="px-3 py-2 font-medium">Actor</th>
                    <th className="px-3 py-2 font-medium">Entity</th>
                    <th className="py-2 pl-3 text-right font-medium">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {(auditData?.events ?? data.recentLogs).map((ev) => (
                    <tr key={ev.id}>
                      <td className="py-2 pr-3 font-mono text-slate-900 dark:text-slate-100">{ev.action}</td>
                      <td className="px-3 py-2 text-slate-600 dark:text-slate-300">{ev.actorEmail}</td>
                      <td className="px-3 py-2 text-slate-500">{ev.entityType}</td>
                      <td className="py-2 pl-3 text-right font-mono text-[11px] text-slate-500">
                        {ev.createdAt.slice(0, 19).replace('T', ' ')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {tab === 'support' && (
        <div className="space-y-5">
          <section className="rounded-xl border border-amber-300 bg-amber-50 p-5 text-xs text-amber-950">
            Temporary support can only read the explicitly approved, sanitized diagnostic scope.
            It cannot impersonate users or access sales, customers, inventory, receipts, or financial records.
          </section>
          <form onSubmit={handleRequestSupport} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <label className="text-xs font-medium">
              Business
              <select
                required
                value={supportBusinessId || data.businesses[0]?.id || ''}
                onChange={(event) => setSupportBusinessId(event.target.value)}
                className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
              >
                {data.businesses.map((business) => <option key={business.id} value={business.id}>{business.businessName}</option>)}
              </select>
            </label>
            <label className="text-xs font-medium">
              Approved diagnostic scope
              <select value={supportScope} onChange={(event) => setSupportScope(event.target.value as typeof supportScope)} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950">
                <option value="connection_diagnostics">Connection and migration status</option>
                <option value="terminal_diagnostics">Terminal counts/status</option>
                <option value="payment_configuration_status">Payment integration readiness</option>
              </select>
            </label>
            <label className="text-xs font-medium">
              Task justification (10–500 characters)
              <textarea required minLength={10} maxLength={500} value={supportTaskDescription} onChange={(event) => setSupportTaskDescription(event.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950" />
            </label>
            <button type="submit" className="w-fit rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white dark:bg-emerald-700">
              Request owner approval
            </button>
          </form>
          <section className="space-y-3">
            <h3 className="text-sm font-semibold">Your support requests</h3>
            {supportRequests.map((request) => (
              <article key={request.id} className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold">{request.businessName} · {request.scope.replaceAll('_', ' ')}</p>
                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{request.taskDescription}</p>
                    <p className="mt-1 text-[11px] text-slate-500">Status: {request.status}{request.expiresAt ? ` · expires ${new Date(request.expiresAt).toLocaleString()}` : ''}</p>
                  </div>
                  {request.status === 'approved' && request.expiresAt && Date.parse(request.expiresAt) > Date.now() && (
                    <div className="flex gap-2">
                      <button type="button" onClick={() => void handleReadDiagnostics(request.id)} className="rounded bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white">Read approved diagnostics</button>
                      <button type="button" onClick={() => void handleRevokeSupport(request.id)} className="rounded border border-red-300 px-3 py-1.5 text-xs font-semibold text-red-700">Revoke</button>
                    </div>
                  )}
                </div>
                {supportDiagnostics[request.id] && (
                  <pre className="mt-3 overflow-x-auto rounded bg-slate-100 p-3 text-xs dark:bg-slate-950">{JSON.stringify(supportDiagnostics[request.id], null, 2)}</pre>
                )}
              </article>
            ))}
            {supportRequests.length === 0 && <p className="text-xs text-slate-500">No support requests have been made.</p>}
          </section>
        </div>
      )}

      {editingBizId && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="sub-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
        >
          <form
            onSubmit={handleSaveSubscription}
            className="w-full max-w-md space-y-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
          >
            <h3 id="sub-modal-title" className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
              Update Subscription — {editingBizName}
            </h3>

            <div className="space-y-3">
              <div>
                <label htmlFor="sub-plan" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Subscription Tier
                </label>
                <select
                  id="sub-plan"
                  value={planCode}
                  onChange={(e) => setPlanCode(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {(data.plans ?? []).map((p) => (
                    <option key={p.code} value={p.code}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="sub-cycle" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Billing Cycle
                  </label>
                  <select
                    id="sub-cycle"
                    value={billingCycle}
                    onChange={(e) => setBillingCycle(e.target.value as 'monthly' | 'annual')}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="monthly">Monthly</option>
                    <option value="annual">Annual</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="sub-status" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Status
                  </label>
                  <select
                    id="sub-status"
                    value={subStatus}
                    onChange={(e) => setSubStatus(e.target.value as typeof subStatus)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="trialing">Trialing</option>
                    <option value="active">Active (Paid)</option>
                    <option value="past_due">Past Due</option>
                    <option value="suspended">Suspended</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="sub-ref" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Payment Reference (Optional)
                </label>
                <input
                  id="sub-ref"
                  type="text"
                  value={paymentRef}
                  onChange={(e) => setPaymentRef(e.target.value)}
                  placeholder="Payment transaction reference"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setEditingBizId(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingSub}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {savingSub ? 'Saving...' : 'Save Subscription'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
