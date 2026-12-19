import React, { useState } from 'react';
import { Building2, Check, Plus } from 'lucide-react';
import type {
  BusinessCategory,
  UserBusinessMembership,
} from '../../types/pos';
import { apiClient } from '../../services/apiClient';
import { BUSINESS_CATEGORIES, getCategoryOption } from '../../utils/businessModules';
import { ISO_CURRENCIES } from '../../utils/currency';

interface BusinessesViewProps {
  businesses: UserBusinessMembership[];
  activeBusinessId: string;
  onSelectBusiness: (businessId: string) => void;
  onBusinessesUpdated: (businesses: UserBusinessMembership[], selectId?: string) => void;
}

export const BusinessesView: React.FC<BusinessesViewProps> = ({
  businesses,
  activeBusinessId,
  onSelectBusiness,
  onBusinessesUpdated,
}) => {
  const activeBusiness = businesses.find((b) => b.businessId === activeBusinessId);
  const canEditSettings = activeBusiness?.permissions.includes('change_business_settings') ?? false;

  const [businessName, setBusinessName] = useState('');
  const [category, setCategory] = useState<BusinessCategory>('retail');
  const [branchName, setBranchName] = useState('Main Branch');
  const [country, setCountry] = useState('');
  const [baseCurrencyCode, setBaseCurrencyCode] = useState('USD');

  const [newBranchName, setNewBranchName] = useState('');
  const [newBranchAddress, setNewBranchAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const handleCreateBusiness = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await apiClient.createBusiness({
        businessName,
        category,
        branchName,
        country,
        baseCurrencyCode,
        enabledModules: getCategoryOption(category).recommendedModules,
      });
      onBusinessesUpdated(res.businesses, res.business.businessId);
      setBusinessName('');
      setCountry('');
      setNotice(`Registered "${res.business.businessName}" and switched active workspace.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create business.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddBranch = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeBusiness) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await apiClient.addBranch(activeBusiness.businessId, {
        branchName: newBranchName,
        address: newBranchAddress,
      });
      onBusinessesUpdated(res.businesses);
      setNewBranchName('');
      setNewBranchAddress('');
      setNotice(`Added branch to ${activeBusiness.businessName}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add branch.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col justify-between gap-3 border-b border-slate-200 pb-5 sm:flex-row sm:items-center dark:border-slate-800">
        <div>
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-slate-50">
            Businesses & Branches
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Manage your businesses and branches. Each business keeps its own currency, roles,
            staff, and financial records.
          </p>
        </div>
        {notice && (
          <div
            role="status"
            className="shrink-0 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300"
          >
            {notice}
          </div>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
        >
          {error}
        </div>
      )}

      <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
          Your Authorized Businesses ({businesses.length})
        </h3>
        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
          {businesses.map((biz) => {
            const isSelected = biz.businessId === activeBusinessId;
            return (
              <div
                key={biz.businessId}
                className={`flex flex-col justify-between rounded-xl border p-5 ${
                  isSelected
                    ? 'border-emerald-600 bg-emerald-50/40 dark:border-emerald-500 dark:bg-emerald-950/20'
                    : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950/40'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                      {biz.businessName}
                    </h4>
                    <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                      {biz.baseCurrencyCode}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                    <span>{getCategoryOption(biz.category).label}</span>
                    <span aria-hidden="true">·</span>
                    <span>{biz.country}</span>
                    <span aria-hidden="true">·</span>
                    <span>Role: {biz.roleName}</span>
                  </div>
                  <div className="mt-3 text-xs text-slate-600 dark:text-slate-400">
                    Branches: {biz.branches.map((br) => br.branchName).join(', ')}
                  </div>
                </div>

                <div className="mt-4 flex justify-end">
                  {isSelected ? (
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Active Workspace</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onSelectBusiness(biz.businessId)}
                      className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
                    >
                      Switch Workspace
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <form
          onSubmit={handleCreateBusiness}
          className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="flex items-center gap-2 border-b border-slate-200 pb-4 dark:border-slate-800">
            <Building2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Register Additional Business
            </h3>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="new-biz-name"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Business Name
              </label>
              <input
                id="new-biz-name"
                type="text"
                required
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
                placeholder="Business name"
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="new-biz-branch"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Primary Branch
              </label>
              <input
                id="new-biz-branch"
                type="text"
                required
                value={branchName}
                onChange={(e) => setBranchName(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="new-biz-category"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Category
              </label>
              <select
                id="new-biz-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as BusinessCategory)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {BUSINESS_CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="new-biz-country"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Country
              </label>
              <input
                id="new-biz-country"
                type="text"
                required
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                placeholder="Country / region"
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="new-biz-currency"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Base Currency
              </label>
              <select
                id="new-biz-currency"
                value={baseCurrencyCode}
                onChange={(e) => setBaseCurrencyCode(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {ISO_CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code} — {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="mt-5 flex justify-end">
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Register Business</span>
            </button>
          </div>
        </form>

        <form
          onSubmit={handleAddBranch}
          className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="border-b border-slate-200 pb-4 dark:border-slate-800">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Add Branch to {activeBusiness?.businessName}
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Requires Change Business Settings permission.
            </p>
          </div>

          <div className="mt-4 space-y-4">
            <div>
              <label
                htmlFor="add-branch-name"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Branch Name
              </label>
              <input
                id="add-branch-name"
                type="text"
                required
                disabled={!canEditSettings}
                value={newBranchName}
                onChange={(e) => setNewBranchName(e.target.value)}
                placeholder="Primary branch name"
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="add-branch-address"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Branch Address (optional)
              </label>
              <input
                id="add-branch-address"
                type="text"
                disabled={!canEditSettings}
                value={newBranchAddress}
                onChange={(e) => setNewBranchAddress(e.target.value)}
                placeholder="Street or mall location"
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="mt-5 flex justify-end">
            <button
              type="submit"
              disabled={busy || !canEditSettings}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Add Branch</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
