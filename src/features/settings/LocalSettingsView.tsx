import React, { useRef, useState } from 'react';
import { Cpu, Download, RotateCcw, Save, ShieldCheck, SlidersHorizontal, Upload } from 'lucide-react';
import type {
  AppWorkspaceState,
  BusinessCategory,
  BusinessModuleKey,
  BusinessProfile,
  DesktopRuntimeInfo,
  HardwareSettingsPayload,
  LocalApplicationSettings,
  ReceiptPaperWidth,
  ThemeMode,
} from '../../types/pos';
import {
  BUSINESS_CATEGORIES,
  BUSINESS_MODULES,
  validateBusinessProfileInput,
  type ValidationErrors,
} from '../../utils/businessModules';
import { parseWorkspaceStateJson } from '../../services/storageService';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { HardwareDevicesSettings } from '../../components/hardware/HardwareDevicesSettings';
import { AccountSecuritySettings } from './AccountSecuritySettings';
import { SupportAccessApprovals } from './SupportAccessApprovals';

interface LocalSettingsViewProps {
  workspace: AppWorkspaceState;
  runtimeInfo: DesktopRuntimeInfo;
  canEditBusiness?: boolean;
  activeBusinessId?: string | null;
  activeBranchId?: string | null;
  activeBranchName?: string;
  currentUserEmail?: string;
  onHardwareSettingsUpdated?: (payload: HardwareSettingsPayload) => void;
  onUpdateProfile: (profile: BusinessProfile) => void | Promise<void>;
  onUpdateSettings: (settings: LocalApplicationSettings) => void;
  onImportWorkspace: (imported: AppWorkspaceState) => void;
  onResetWorkspace: () => void;
}

export const LocalSettingsView: React.FC<LocalSettingsViewProps> = ({
  workspace,
  runtimeInfo,
  canEditBusiness = true,
  activeBusinessId = null,
  activeBranchId = null,
  activeBranchName,
  currentUserEmail = '',
  onHardwareSettingsUpdated,
  onUpdateProfile,
  onUpdateSettings,
  onImportWorkspace,
  onResetWorkspace,
}) => {
  const profile = workspace.businessProfile!;
  const settings = workspace.applicationSettings;

  const [settingsTab, setSettingsTab] = useState<'general' | 'hardware' | 'security' | 'support'>('general');
  const [businessName, setBusinessName] = useState(profile.businessName);
  const [category, setCategory] = useState<BusinessCategory>(profile.category);
  const [customCategoryLabel, setCustomCategoryLabel] = useState(profile.customCategoryLabel);
  const [branchName, setBranchName] = useState(profile.branchName);
  const [country, setCountry] = useState(profile.country);
  const [address, setAddress] = useState(profile.address);
  const [phone, setPhone] = useState(profile.phone);
  const [email, setEmail] = useState(profile.email);
  const [taxId, setTaxId] = useState(profile.taxId);
  const [receiptFooter, setReceiptFooter] = useState(profile.receiptFooter);
  const [enabledModules, setEnabledModules] = useState<BusinessModuleKey[]>(profile.enabledModules);
  const [errors, setErrors] = useState<ValidationErrors>({});
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [resetDialogOpen, setResetDialogOpen] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleSaveProfile = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canEditBusiness) return;
    setProfileError(null);
    setStatusMessage(null);

    const validation = validateBusinessProfileInput({
      businessName,
      category,
      customCategoryLabel,
      branchName,
      country,
      address,
      phone,
      email,
      taxId,
      baseCurrencyCode: workspace.currencyPreferences.baseCurrencyCode,
      receiptFooter,
      enabledModules,
    });

    if (!validation.valid) {
      setErrors(validation.errors);
      return;
    }

    setErrors({});
    setSavingProfile(true);
    try {
      await onUpdateProfile({
        ...profile,
        businessName: businessName.trim(),
        category,
        customCategoryLabel: category === 'other' ? customCategoryLabel.trim() : '',
        branchName: branchName.trim(),
        country: country.trim(),
        address: address.trim(),
        phone: phone.trim(),
        email: email.trim(),
        taxId: taxId.trim(),
        receiptFooter: receiptFooter.trim(),
        enabledModules,
        updatedAt: new Date().toISOString(),
      });
      setStatusMessage('Business profile and module settings saved.');
    } catch (err) {
      setProfileError(
        err instanceof Error ? err.message : 'Unable to save business profile settings.'
      );
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSettingChange = <K extends keyof LocalApplicationSettings>(
    key: K,
    value: LocalApplicationSettings[K]
  ) => {
    onUpdateSettings({
      ...settings,
      [key]: value,
    });
    setStatusMessage('Application preference updated.');
  };

  const toggleModule = (key: BusinessModuleKey) => {
    setEnabledModules((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]
    );
  };

  const handleExportSettings = () => {
    const blob = new Blob([JSON.stringify(workspace, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `morbil-pos-settings-${profile.businessName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')}.json`;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatusMessage('Exported local workspace configuration.');
  };

  const handleImportFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    try {
      const content = await file.text();
      const parsed = parseWorkspaceStateJson(content);
      if (!parsed || !parsed.businessProfile) {
        setImportError('Selected file is not a valid MorBil POS configuration export.');
        return;
      }
      setImportError(null);
      onImportWorkspace(parsed);
      setStatusMessage('Imported workspace configuration.');
    } catch {
      setImportError('Failed to read selected JSON file.');
    } finally {
      event.target.value = '';
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col justify-between gap-3 border-b border-slate-200 pb-5 sm:flex-row sm:items-center dark:border-slate-800">
        <div>
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-slate-50">
            Local Application Settings
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Manage your business profile, appearance theme, receipt layout defaults, and local
            storage preferences.
          </p>
        </div>
        {statusMessage && (
          <div
            role="status"
            className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300"
          >
            {statusMessage}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 dark:border-slate-800">
        <button
          type="button"
          onClick={() => setSettingsTab('general')}
          className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            settingsTab === 'general'
              ? 'border-emerald-600 text-emerald-700 dark:border-emerald-400 dark:text-emerald-300'
              : 'border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
          }`}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Business &amp; Preferences</span>
        </button>

        <button
          type="button"
          onClick={() => setSettingsTab('hardware')}
          className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            settingsTab === 'hardware'
              ? 'border-emerald-600 text-emerald-700 dark:border-emerald-400 dark:text-emerald-300'
              : 'border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
          }`}
        >
          <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Hardware &amp; Devices</span>
        </button>
        <button
          type="button"
          onClick={() => setSettingsTab('security')}
          className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            settingsTab === 'security'
              ? 'border-emerald-600 text-emerald-700 dark:border-emerald-400 dark:text-emerald-300'
              : 'border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
          }`}
        >
          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Account Security</span>
        </button>
        {canEditBusiness && (
          <button
            type="button"
            onClick={() => setSettingsTab('support')}
            className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              settingsTab === 'support'
                ? 'border-emerald-600 text-emerald-700 dark:border-emerald-400 dark:text-emerald-300'
                : 'border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Support Approvals</span>
          </button>
        )}
      </div>

      {settingsTab === 'support' && activeBusinessId ? (
        <SupportAccessApprovals businessId={activeBusinessId} />
      ) : settingsTab === 'security' ? (
        <AccountSecuritySettings accountEmail={currentUserEmail} />
      ) : settingsTab === 'hardware' ? (
        activeBusinessId ? (
          <HardwareDevicesSettings
            businessId={activeBusinessId}
            branchId={activeBranchId}
            branchName={activeBranchName || profile.branchName}
            businessProfile={profile}
            currencyCode={workspace.currencyPreferences.baseCurrencyCode}
            canEditSettings={canEditBusiness}
            onSettingsSaved={(saved) => {
              onHardwareSettingsUpdated?.(saved);
              handleSettingChange('paperWidth', saved.printer.paperWidth);
            }}
          />
        ) : (
          <div className="rounded-xl border border-slate-200 bg-white p-6 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
            Select or create an active business workspace to configure persistent barcode scanner and receipt printer devices.
          </div>
        )
      ) : (
        <>
      <form
        onSubmit={handleSaveProfile}
        noValidate
        className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Business Profile & Receipt Branding
            </h3>
            {!canEditBusiness && (
              <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                Read-only view: requires Change Business Settings permission to modify business details.
              </p>
            )}
          </div>
          <button
            type="submit"
            disabled={!canEditBusiness || savingProfile}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 focus-visible:outline-2 focus-visible:outline-emerald-600 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{savingProfile ? 'Saving...' : 'Save Profile'}</span>
          </button>
        </div>

        {profileError && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
          >
            {profileError}
          </div>
        )}

        <fieldset disabled={!canEditBusiness} className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 disabled:opacity-75">
          <div>
            <label
              htmlFor="set-business-name"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Business Name
            </label>
            <input
              id="set-business-name"
              type="text"
              value={businessName}
              onChange={(e) => setBusinessName(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            {errors.businessName && (
              <p className="mt-1 text-xs text-red-600 dark:text-red-400">{errors.businessName}</p>
            )}
          </div>

          <div>
            <label
              htmlFor="set-branch-name"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Active Branch Name
            </label>
            <input
              id="set-branch-name"
              type="text"
              value={branchName}
              onChange={(e) => setBranchName(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            {errors.branchName && (
              <p className="mt-1 text-xs text-red-600 dark:text-red-400">{errors.branchName}</p>
            )}
          </div>

          <div>
            <label
              htmlFor="set-category"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Business Category
            </label>
            <select
              id="set-category"
              value={category}
              onChange={(e) => setCategory(e.target.value as BusinessCategory)}
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              {BUSINESS_CATEGORIES.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="set-country"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Country / Region
            </label>
            <input
              id="set-country"
              type="text"
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            {errors.country && (
              <p className="mt-1 text-xs text-red-600 dark:text-red-400">{errors.country}</p>
            )}
          </div>

          {category === 'other' && (
            <div className="sm:col-span-2">
              <label
                htmlFor="set-custom-category"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Custom Category Label
              </label>
              <input
                id="set-custom-category"
                type="text"
                value={customCategoryLabel}
                onChange={(e) => setCustomCategoryLabel(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          )}

          <div>
            <label
              htmlFor="set-tax-id"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Tax Identification
            </label>
            <input
              id="set-tax-id"
              type="text"
              value={taxId}
              onChange={(e) => setTaxId(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div>
            <label
              htmlFor="set-phone"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Contact Phone
            </label>
            <input
              id="set-phone"
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div>
            <label
              htmlFor="set-email"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Contact Email
            </label>
            <input
              id="set-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            {errors.email && (
              <p className="mt-1 text-xs text-red-600 dark:text-red-400">{errors.email}</p>
            )}
          </div>

          <div>
            <label
              htmlFor="set-address"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Branch Address
            </label>
            <input
              id="set-address"
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div className="sm:col-span-2">
            <label
              htmlFor="set-receipt-footer"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Receipt Footer Message
            </label>
            <input
              id="set-receipt-footer"
              type="text"
              value={receiptFooter}
              onChange={(e) => setReceiptFooter(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
        </fieldset>

        <div className="mt-6 border-t border-slate-200 pt-5 dark:border-slate-800">
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            Enabled Workflow Modules
          </div>
          <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {BUSINESS_MODULES.map((mod) => {
              const checked = enabledModules.includes(mod.key);
              return (
                <label
                  key={mod.key}
                  className={`flex items-center gap-2.5 rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700 dark:border-slate-800 dark:text-slate-300 ${
                    canEditBusiness
                      ? 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50'
                      : 'cursor-not-allowed opacity-70'
                  }`}
                >
                  <input
                    type="checkbox"
                    disabled={!canEditBusiness}
                    checked={checked}
                    onChange={() => toggleModule(mod.key)}
                    className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                  />
                  <span className="truncate">{mod.label}</span>
                </label>
              );
            })}
          </div>
        </div>
      </form>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            Appearance & Desktop Behavior
          </h3>

          <div className="mt-4 space-y-5">
            <div>
              <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Color Theme
              </div>
              <div className="mt-2 grid grid-cols-3 gap-2 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                {(['light', 'dark', 'system'] as ThemeMode[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => handleSettingChange('theme', mode)}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium capitalize transition-colors ${
                      settings.theme === mode
                        ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label
                htmlFor="set-paper-width"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Default Receipt / Document Layout
              </label>
              <select
                id="set-paper-width"
                value={settings.paperWidth}
                onChange={(e) =>
                  handleSettingChange('paperWidth', e.target.value as ReceiptPaperWidth)
                }
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="58mm">58mm Thermal Receipt</option>
                <option value="80mm">80mm Thermal Receipt</option>
                <option value="A4">A4 Standard Invoice</option>
              </select>
            </div>

            <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
              <label className="flex cursor-pointer items-center justify-between gap-4">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Keyboard-Wedge Barcode Scanner Support
                </span>
                <input
                  type="checkbox"
                  checked={settings.barcodeWedgeEnabled}
                  onChange={(e) => handleSettingChange('barcodeWedgeEnabled', e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-4">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Checkout Audio Confirmation Beeps
                </span>
                <input
                  type="checkbox"
                  checked={settings.soundEffectsEnabled}
                  onChange={(e) => handleSettingChange('soundEffectsEnabled', e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-4">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Confirm Before Closing Desktop Window
                </span>
                <input
                  type="checkbox"
                  checked={settings.confirmBeforeExit}
                  onChange={(e) => handleSettingChange('confirmBeforeExit', e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                />
              </label>
            </div>
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            Local Storage & Portability
          </h3>

          <dl className="mt-4 divide-y divide-slate-100 text-xs dark:divide-slate-800">
            <div className="flex items-center justify-between py-2.5">
              <dt className="text-slate-500 dark:text-slate-400">Runtime Environment</dt>
              <dd className="font-mono font-medium text-slate-900 dark:text-slate-100">
                {runtimeInfo.platform} ({runtimeInfo.arch})
              </dd>
            </div>
            <div className="flex items-center justify-between py-2.5">
              <dt className="text-slate-500 dark:text-slate-400">Persistence Engine</dt>
              <dd className="font-mono font-medium text-slate-900 dark:text-slate-100">
                {runtimeInfo.storageMode}
              </dd>
            </div>
            <div className="flex items-center justify-between py-2.5">
              <dt className="text-slate-500 dark:text-slate-400">App Version</dt>
              <dd className="font-mono font-medium text-slate-900 dark:text-slate-100">
                {runtimeInfo.appVersion}
              </dd>
            </div>
          </dl>

          <div className="mt-5 flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={handleExportSettings}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export Settings JSON</span>
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept="application/json"
              onChange={handleImportFile}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Import Settings JSON</span>
            </button>
          </div>

          {importError && (
            <p className="mt-2 text-xs text-red-600 dark:text-red-400" role="alert">
              {importError}
            </p>
          )}

          <div className="mt-6 border-t border-slate-200 pt-5 dark:border-slate-800">
            <div className="text-xs font-semibold text-red-700 dark:text-red-400">
              Reset Local Workspace
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Clears business onboarding, currency exchange history, and local settings from this
              workstation so you can start setup fresh.
            </p>
            <button
              type="button"
              onClick={() => setResetDialogOpen(true)}
              className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-medium text-red-700 transition-colors hover:bg-red-100 focus-visible:outline-2 focus-visible:outline-red-600 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300 dark:hover:bg-red-950/70 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reset Local Settings</span>
            </button>
          </div>
        </section>
      </div>

      <ConfirmDialog
        open={resetDialogOpen}
        title="Reset all local workspace settings?"
        description="This will remove your saved business profile, currency rate history, and theme preferences from local storage and return to the onboarding wizard."
        confirmLabel="Reset Workspace"
        destructive
        onConfirm={() => {
          setResetDialogOpen(false);
          onResetWorkspace();
        }}
        onCancel={() => setResetDialogOpen(false)}
      />
        </>
      )}
    </div>
  );
};
