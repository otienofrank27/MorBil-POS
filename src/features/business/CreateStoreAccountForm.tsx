import React, { useState } from 'react';
import { UserPlus } from 'lucide-react';
import type { BusinessCategory, BusinessModuleKey } from '../../types/pos';
import { apiClient } from '../../services/apiClient';
import { BUSINESS_CATEGORIES, getCategoryOption } from '../../utils/businessModules';
import { ISO_CURRENCIES } from '../../utils/currency';

interface CreateStoreAccountFormProps {
  onAccountCreated?: (result: {
    userId: string;
    businessId: string;
    businessName: string;
    ownerEmail: string;
  }) => void;
}

/**
 * Protected store & owner account provisioning form used inside authenticated admin views.
 */
export const CreateStoreAccountForm: React.FC<CreateStoreAccountFormProps> = ({
  onAccountCreated,
}) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regUsername, setRegUsername] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [showRegPassword, setShowRegPassword] = useState(false);
  const [regPin, setRegPin] = useState('');
  const [regBusinessName, setRegBusinessName] = useState('');
  const [regCategory, setRegCategory] = useState<BusinessCategory>('retail');
  const [regCustomCategory, setRegCustomCategory] = useState('');
  const [regBranchName, setRegBranchName] = useState('Main Branch');
  const [regCountry, setRegCountry] = useState('');
  const [regCurrency, setRegCurrency] = useState('KES');

  const passwordStrength = [
    regPassword.length >= 10,
    /[A-Z]/.test(regPassword),
    /[a-z]/.test(regPassword),
    /\d/.test(regPassword),
    /[^A-Za-z0-9]/.test(regPassword),
  ].filter(Boolean).length;

  const handleCreateAccount = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const recommendedModules: BusinessModuleKey[] =
        getCategoryOption(regCategory).recommendedModules;

      const result = await apiClient.register({
        email: regEmail,
        username: regUsername || regEmail,
        fullName: regName,
        password: regPassword,
        pin: regPin,
        businessName: regBusinessName,
        category: regCategory,
        customCategoryLabel: regCategory === 'other' ? regCustomCategory : '',
        branchName: regBranchName,
        country: regCountry,
        baseCurrencyCode: regCurrency,
        enabledModules: recommendedModules,
      });

      const createdBusinessName = result.business?.businessName ?? regBusinessName.trim();
      setNotice(
        `Created store account "${createdBusinessName}" for ${result.user.fullName} (${result.user.email}).`
      );
      setRegName('');
      setRegEmail('');
      setRegUsername('');
      setRegPassword('');
      setRegPin('');
      setRegBusinessName('');
      setRegCustomCategory('');
      setRegBranchName('Main Branch');
      setRegCountry('');

      onAccountCreated?.({
        userId: result.user.id,
        businessId: result.activeBusinessId,
        businessName: createdBusinessName,
        ownerEmail: result.user.email,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create store account.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
      <div className="border-b border-slate-200 pb-4 dark:border-slate-800">
        <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
          Create Your Store Account
        </h3>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Provision a new store workspace and owner account. Only authenticated administrators or store owners can create accounts.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
        >
          {error}
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
        >
          {notice}
        </div>
      )}

      <form onSubmit={handleCreateAccount} noValidate className="mt-6 space-y-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="reg-full-name"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Owner Full Name <span className="text-red-600">*</span>
            </label>
            <input
              id="reg-full-name"
              type="text"
              value={regName}
              onChange={(e) => setRegName(e.target.value)}
              placeholder="Full name"
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div>
            <label
              htmlFor="setup-username"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Username (optional)
            </label>
            <input
              id="setup-username"
              type="text"
              value={regUsername}
              onChange={(e) => setRegUsername(e.target.value)}
              placeholder="admin"
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div>
            <label
              htmlFor="reg-email"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Email Address <span className="text-red-600">*</span>
            </label>
            <input
              id="reg-email"
              type="email"
              value={regEmail}
              onChange={(e) => setRegEmail(e.target.value)}
              placeholder="owner@business.com"
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div>
            <label
              htmlFor="setup-admin-pin"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Initial Admin PIN (4 digits) <span className="text-red-600">*</span>
            </label>
            <input
              id="setup-admin-pin"
              type="password"
              inputMode="numeric"
              maxLength={4}
              pattern="[0-9]{4}"
              required
              value={regPin}
              onChange={(e) => setRegPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="••••"
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm tracking-[0.5em] text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div className="sm:col-span-2">
            <label
              htmlFor="reg-password"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Password (min 8 chars, letters &amp; numbers) <span className="text-red-600">*</span>
            </label>
            <input
              id="reg-password"
              type={showRegPassword ? 'text' : 'password'}
              value={regPassword}
              onChange={(e) => setRegPassword(e.target.value)}
              placeholder="Create a strong password"
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            <div className="mt-2 flex items-center justify-between gap-3">
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                <div
                  className={`h-full transition-all ${passwordStrength < 3 ? 'bg-red-500' : passwordStrength < 5 ? 'bg-amber-500' : 'bg-emerald-500'}`}
                  style={{ width: `${passwordStrength * 20}%` }}
                />
              </div>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                {passwordStrength < 3 ? 'Weak' : passwordStrength < 5 ? 'Good' : 'Strong'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowRegPassword((visible) => !visible)}
              className="mt-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400"
            >
              {showRegPassword ? 'Hide password' : 'Show password'}
            </button>
          </div>
        </div>

        <div className="border-t border-slate-200 pt-5 dark:border-slate-800">
          <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Initial Business Setup
          </h4>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="reg-business-name"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Business Name <span className="text-red-600">*</span>
              </label>
              <input
                id="reg-business-name"
                type="text"
                value={regBusinessName}
                onChange={(e) => setRegBusinessName(e.target.value)}
                placeholder="Business name"
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="reg-branch-name"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Primary Branch <span className="text-red-600">*</span>
              </label>
              <input
                id="reg-branch-name"
                type="text"
                value={regBranchName}
                onChange={(e) => setRegBranchName(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="reg-category"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Business Category
              </label>
              <select
                id="reg-category"
                value={regCategory}
                onChange={(e) => setRegCategory(e.target.value as BusinessCategory)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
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
                htmlFor="reg-country"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Country / Region <span className="text-red-600">*</span>
              </label>
              <input
                id="reg-country"
                type="text"
                value={regCountry}
                onChange={(e) => setRegCountry(e.target.value)}
                placeholder="Country / region"
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            {regCategory === 'other' && (
              <div className="sm:col-span-2">
                <label
                  htmlFor="reg-custom-category"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Custom Category Name
                </label>
                <input
                  id="reg-custom-category"
                  type="text"
                  value={regCustomCategory}
                  onChange={(e) => setRegCustomCategory(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            )}

            <div className="sm:col-span-2">
              <label
                htmlFor="reg-currency"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Base Currency (ISO 4217)
              </label>
              <select
                id="reg-currency"
                value={regCurrency}
                onChange={(e) => setRegCurrency(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {ISO_CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code} — {c.name} ({c.symbol})
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            <span>{busy ? 'Creating Account...' : 'Create Store Account'}</span>
          </button>
        </div>
      </form>
    </section>
  );
};
