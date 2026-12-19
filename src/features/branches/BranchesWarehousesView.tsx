import React, { useCallback, useEffect, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  Edit3,
  Plus,
  Warehouse,
  X,
} from 'lucide-react';
import type {
  BranchOverviewRecord,
  BusinessMemberRecord,
  UserBusinessMembership,
  WarehouseRecord,
} from '../../types/pos';
import { apiClient } from '../../services/apiClient';
import { formatMinorUnits } from '../../utils/currency';

interface BranchesWarehousesViewProps {
  activeBusiness: UserBusinessMembership;
  currencyCode: string;
  onBusinessesUpdated: (businesses: UserBusinessMembership[]) => void;
}

export const BranchesWarehousesView: React.FC<BranchesWarehousesViewProps> = ({
  activeBusiness,
  currencyCode,
  onBusinessesUpdated,
}) => {
  const canEdit = activeBusiness.permissions.includes('change_business_settings');

  const [branches, setBranches] = useState<BranchOverviewRecord[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseRecord[]>([]);
  const [members, setMembers] = useState<BusinessMemberRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [newBranchName, setNewBranchName] = useState('');
  const [newBranchAddress, setNewBranchAddress] = useState('');
  const [newBranchPhone, setNewBranchPhone] = useState('');

  const [editTarget, setEditTarget] = useState<BranchOverviewRecord | null>(null);
  const [editName, setEditName] = useState('');
  const [editAddress, setEditAddress] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editManagerId, setEditManagerId] = useState('');
  const [editActive, setEditActive] = useState(true);
  const [savingBranch, setSavingBranch] = useState(false);

  const [whName, setWhName] = useState('');
  const [whCode, setWhCode] = useState('');
  const [whBranchId, setWhBranchId] = useState(activeBusiness.branches[0]?.id ?? '');
  const [whAddress, setWhAddress] = useState('');
  const [creatingWh, setCreatingWh] = useState(false);

  const loadData = useCallback(async () => {
    setError('');
    try {
      const [overviewRes, membersRes] = await Promise.all([
        apiClient.getBranchesOverview(activeBusiness.businessId),
        apiClient.getMembers(activeBusiness.businessId),
      ]);
      setBranches(overviewRes.branches);
      setWarehouses(overviewRes.warehouses);
      setMembers(membersRes.members.filter((m) => m.status === 'active'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load branch & warehouse overview.');
    } finally {
      setLoading(false);
    }
  }, [activeBusiness.businessId]);

  useEffect(() => {
    setLoading(true);
    void loadData();
  }, [loadData]);

  const handleAddBranch = async (event: React.FormEvent) => {
    event.preventDefault();
    if (newBranchName.trim().length < 2) return;
    setError('');
    setNotice('');
    try {
      const res = await apiClient.addBranch(activeBusiness.businessId, {
        branchName: newBranchName.trim(),
        address: newBranchAddress.trim(),
        phone: newBranchPhone.trim(),
      });
      onBusinessesUpdated(res.businesses);
      setNewBranchName('');
      setNewBranchAddress('');
      setNewBranchPhone('');
      setNotice('New branch registered.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to register branch.');
    }
  };

  const openEditBranch = (b: BranchOverviewRecord) => {
    setEditTarget(b);
    setEditName(b.branchName);
    setEditAddress(b.address);
    setEditPhone(b.phone);
    setEditManagerId(b.managerUserId ?? '');
    setEditActive(b.isActive);
  };

  const handleSaveBranch = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editTarget) return;
    setSavingBranch(true);
    setError('');
    setNotice('');
    try {
      const res = await apiClient.updateBranch(activeBusiness.businessId, editTarget.id, {
        branchName: editName.trim(),
        address: editAddress.trim(),
        phone: editPhone.trim(),
        managerUserId: editManagerId || null,
        isActive: editActive,
      });
      onBusinessesUpdated(res.businesses);
      setEditTarget(null);
      setNotice(`Branch "${editName.trim()}" updated.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update branch.');
    } finally {
      setSavingBranch(false);
    }
  };

  const handleCreateWarehouse = async (event: React.FormEvent) => {
    event.preventDefault();
    if (whName.trim().length < 2) return;
    setCreatingWh(true);
    setError('');
    setNotice('');
    try {
      const res = await apiClient.createWarehouse(activeBusiness.businessId, {
        warehouseName: whName.trim(),
        warehouseCode: whCode.trim() || undefined,
        branchId: whBranchId || null,
        address: whAddress.trim(),
      });
      setWhName('');
      setWhCode('');
      setWhAddress('');
      setNotice(`Warehouse ${res.warehouseCode} registered.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create warehouse.');
    } finally {
      setCreatingWh(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="border-b border-slate-200 pb-5 dark:border-slate-800">
        <div className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
          Multi-Branch &amp; Storage Operations
        </div>
        <h2 className="mt-1 font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
          Branches, Managers &amp; Warehouses
        </h2>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Assign branch managers, register storage warehouses, and compare branch-level sales, stock valuation, staff counts, and approved operating expenses.
        </p>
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

      <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
          <Building2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Inter-Branch Performance &amp; Operations Comparison
          </h3>
        </div>

        {loading ? (
          <p className="py-6 text-xs text-slate-500">Loading branch metrics...</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="py-2.5 pr-4 font-medium">Branch</th>
                  <th className="px-3 py-2.5 font-medium">Branch Manager</th>
                  <th className="px-3 py-2.5 text-right font-medium">Staff</th>
                  <th className="px-3 py-2.5 text-right font-medium">Warehouses</th>
                  <th className="px-3 py-2.5 text-right font-medium">Stock Valuation</th>
                  <th className="px-3 py-2.5 text-right font-medium">Sales Revenue</th>
                  <th className="px-3 py-2.5 text-right font-medium">Expenses</th>
                  {canEdit && <th className="py-2.5 pl-3 text-right font-medium">Manage</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {branches.map((b) => (
                  <tr key={b.id} className="text-slate-700 dark:text-slate-300">
                    <td className="py-3 pr-4">
                      <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
                        <span>{b.branchName}</span>
                        {b.isPrimary && (
                          <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/50 dark:text-emerald-300">
                            Primary
                          </span>
                        )}
                        {!b.isActive && (
                          <span className="rounded border border-red-200 bg-red-50 px-1.5 py-0.5 text-[10px] font-medium text-red-700 dark:border-red-900/50 dark:bg-red-950/50 dark:text-red-300">
                            Inactive
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {b.address || 'No address'} {b.phone ? `· ${b.phone}` : ''}
                      </div>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">{b.managerName}</td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums">{b.staffCount}</td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums">{b.warehouseCount}</td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums">
                      <div>{formatMinorUnits(b.stockValueMinor, currencyCode)}</div>
                      <div className="text-[10px] text-slate-500">{b.stockUnits} units</div>
                    </td>
                    <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                      <div>{formatMinorUnits(b.salesRevenueMinor, currencyCode)}</div>
                      <div className="text-[10px] text-slate-500">{b.salesCount} orders</div>
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                      {formatMinorUnits(b.approvedExpensesMinor, currencyCode)}
                    </td>
                    {canEdit && (
                      <td className="py-3 pl-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openEditBranch(b)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                        >
                          <Edit3 className="h-3 w-3" aria-hidden="true" />
                          <span>Edit</span>
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">

        <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
            <Warehouse className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Warehouses &amp; Storage Facilities ({warehouses.length})
            </h3>
          </div>

          {warehouses.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-500">
              No warehouses registered yet. Add dedicated stock storage rooms or distribution hubs.
            </p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                    <th className="py-2 pr-3 font-medium">Code</th>
                    <th className="px-3 py-2 font-medium">Warehouse Name</th>
                    <th className="px-3 py-2 font-medium">Assigned Branch</th>
                    <th className="py-2 pl-3 font-medium">Location</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {warehouses.map((w) => (
                    <tr key={w.id}>
                      <td className="py-2.5 pr-3 font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                        {w.warehouseCode}
                      </td>
                      <td className="px-3 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                        {w.warehouseName}
                      </td>
                      <td className="px-3 py-2.5 text-slate-600 dark:text-slate-400">
                        {w.branchName}
                      </td>
                      <td className="py-2.5 pl-3 text-slate-500">{w.address || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {canEdit && (
            <form
              onSubmit={handleCreateWarehouse}
              className="mt-5 grid grid-cols-1 gap-3 border-t border-slate-200 pt-4 sm:grid-cols-4 dark:border-slate-800"
            >
              <div>
                <label htmlFor="wh-name" className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  Warehouse Name *
                </label>
                <input
                  id="wh-name"
                  type="text"
                  required
                  value={whName}
                  onChange={(e) => setWhName(e.target.value)}
                  placeholder="Central Cold Store"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="wh-code" className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  Code (Optional)
                </label>
                <input
                  id="wh-code"
                  type="text"
                  value={whCode}
                  onChange={(e) => setWhCode(e.target.value)}
                  placeholder="WH-01"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="wh-branch" className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  Linked Branch
                </label>
                <select
                  id="wh-branch"
                  value={whBranchId}
                  onChange={(e) => setWhBranchId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="">Central / Shared</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.branchName}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={creatingWh}
                  className="inline-flex w-full items-center justify-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{creatingWh ? 'Saving...' : 'Add Warehouse'}</span>
                </button>
              </div>
            </form>
          )}
        </section>

        {canEdit && (
          <form
            onSubmit={handleAddBranch}
            className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900"
          >
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Register New Branch
            </h3>
            <div className="mt-4 space-y-3">
              <div>
                <label htmlFor="new-br-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Branch Name *
                </label>
                <input
                  id="new-br-name"
                  type="text"
                  required
                  value={newBranchName}
                  onChange={(e) => setNewBranchName(e.target.value)}
                  placeholder="Branch name"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="new-br-addr" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Street Address
                </label>
                <input
                  id="new-br-addr"
                  type="text"
                  value={newBranchAddress}
                  onChange={(e) => setNewBranchAddress(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="new-br-phone" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Branch Phone
                </label>
                <input
                  id="new-br-phone"
                  type="tel"
                  value={newBranchPhone}
                  onChange={(e) => setNewBranchPhone(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <button
                type="submit"
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Create Branch</span>
              </button>
            </div>
          </form>
        )}
      </div>

      {editTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-branch-title"
        >
          <form
            onSubmit={handleSaveBranch}
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <h3
                id="edit-branch-title"
                className="font-display text-base font-semibold text-slate-900 dark:text-slate-100"
              >
                Edit Branch — {editTarget.branchName}
              </h3>
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                aria-label="Close branch editor"
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-4 space-y-3">
              <div>
                <label htmlFor="ed-br-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Branch Name
                </label>
                <input
                  id="ed-br-name"
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label htmlFor="ed-br-mgr" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Assigned Branch Manager
                </label>
                <select
                  id="ed-br-mgr"
                  value={editManagerId}
                  onChange={(e) => setEditManagerId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="">Unassigned</option>
                  {members.map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {m.fullName} ({m.roleName})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="ed-br-addr" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Address
                </label>
                <input
                  id="ed-br-addr"
                  type="text"
                  value={editAddress}
                  onChange={(e) => setEditAddress(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label htmlFor="ed-br-phone" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Phone
                </label>
                <input
                  id="ed-br-phone"
                  type="tel"
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              {!editTarget.isPrimary && (
                <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={editActive}
                    onChange={(e) => setEditActive(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                  />
                  <span>Branch active for sales and inventory</span>
                </label>
              )}
            </div>

            <div className="mt-6 flex justify-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingBranch}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {savingBranch ? 'Saving...' : 'Save Branch'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
