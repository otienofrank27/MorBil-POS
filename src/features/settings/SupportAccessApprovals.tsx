import React, { useCallback, useEffect, useState } from 'react';
import { apiClient } from '../../services/apiClient';

type SupportRequest = Awaited<ReturnType<typeof apiClient.getBusinessSupportAccessRequests>>['requests'][number];

export const SupportAccessApprovals: React.FC<{ businessId: string }> = ({ businessId }) => {
  const [requests, setRequests] = useState<SupportRequest[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const result = await apiClient.getBusinessSupportAccessRequests(businessId);
      setRequests(result.requests);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to load support requests.');
    }
  }, [businessId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const decide = async (request: SupportRequest, decision: 'approve' | 'deny' | 'revoke') => {
    const confirmation = decision === 'approve'
      ? `Approve ${request.requesterName}'s ${request.scope.replaceAll('_', ' ')} task for 30 minutes?`
      : `${decision === 'deny' ? 'Deny' : 'Revoke'} this support request?`;
    if (!window.confirm(confirmation)) return;
    setBusyId(request.id);
    setError(null);
    setNotice(null);
    try {
      await apiClient.decideBusinessSupportAccess(businessId, request.id, decision, 30);
      setNotice(`Support access ${decision === 'approve' ? 'approved for 30 minutes' : `${decision}d`}.`);
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to update support access.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
      <div>
        <h3 className="text-base font-semibold">Temporary Technical Support Access</h3>
        <p className="mt-1 text-xs text-slate-500">
          Platform support receives only the explicitly approved diagnostic scope. No sales,
          customer, inventory, or financial records are exposed by this workflow.
        </p>
      </div>
      {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
      {notice && <p role="status" className="text-xs text-emerald-700">{notice}</p>}
      {requests.length === 0 ? (
        <p className="text-xs text-slate-500">No support access requests.</p>
      ) : (
        <div className="space-y-3">
          {requests.map((request) => (
            <article key={request.id} className="rounded-lg border border-slate-200 p-4 dark:border-slate-700">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold">{request.scope.replaceAll('_', ' ')}</p>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{request.taskDescription}</p>
                  <p className="mt-2 text-[11px] text-slate-500">
                    Requested by {request.requesterName} ({request.requesterEmail}) ·{' '}
                    {new Date(request.createdAt).toLocaleString()}
                  </p>
                </div>
                <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium capitalize dark:bg-slate-800">
                  {request.status}
                </span>
              </div>
              {request.status === 'pending' && (
                <div className="mt-3 flex gap-2">
                  <button disabled={busyId === request.id} onClick={() => void decide(request, 'approve')} className="rounded bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">
                    Approve for 30 minutes
                  </button>
                  <button disabled={busyId === request.id} onClick={() => void decide(request, 'deny')} className="rounded border border-slate-300 px-3 py-1.5 text-xs font-semibold dark:border-slate-700">
                    Deny
                  </button>
                </div>
              )}
              {request.status === 'approved' && (
                <button disabled={busyId === request.id} onClick={() => void decide(request, 'revoke')} className="mt-3 rounded border border-red-300 px-3 py-1.5 text-xs font-semibold text-red-700 disabled:opacity-50">
                  Revoke access now
                </button>
              )}
              {request.expiresAt && (
                <p className="mt-2 text-[11px] text-slate-500">Expires {new Date(request.expiresAt).toLocaleString()}</p>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  );
};
