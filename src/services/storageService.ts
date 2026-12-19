import { invoke, isTauri } from '@tauri-apps/api/core';
import type {
  AppWorkspaceState,
  DashboardSnapshot,
  DesktopRuntimeInfo,
  ThemeMode,
} from '../types/pos';

export const WORKSPACE_STORAGE_KEY = 'morbil_pos_workspace_v1';
export const THEME_STORAGE_KEY = 'morbil_pos_theme_v1';
export const CURRENT_SCHEMA_VERSION = 1;

export function createDefaultWorkspaceState(): AppWorkspaceState {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    onboardingCompleted: false,
    businessProfile: null,
    currencyPreferences: {
      baseCurrencyCode: 'USD',
      acceptedCurrencyCodes: ['USD'],
      activeRates: {},
      rateHistory: [],
    },
    applicationSettings: {
      theme: 'light',
      paperWidth: '80mm',
      barcodeWedgeEnabled: true,
      soundEffectsEnabled: true,
      compactDensity: false,
      confirmBeforeExit: true,
    },
  };
}

export function createEmptyDashboardSnapshot(): DashboardSnapshot {
  return {
    totalSalesMinor: 0,
    todayRevenueMinor: 0,
    grossProfitMinor: 0,
    netProfitMinor: null,
    transactionCount: 0,
    totalProducts: 0,
    lowStockProducts: 0,
    pendingCustomerPaymentsMinor: 0,
    outstandingSupplierBalancesMinor: 0,
    totalExpensesMinor: 0,
    hasRecordedTransactions: false,
    recentSales: [],
    topSellingProducts: [],
    branchPerformance: [],
    salesTrend: [],
  };
}

export function isTauriDesktop(): boolean {
  try {
    return typeof window !== 'undefined' && isTauri();
  } catch {
    return false;
  }
}

export async function getRuntimeInfo(): Promise<DesktopRuntimeInfo> {
  if (isTauriDesktop()) {
    try {
      return await invoke<DesktopRuntimeInfo>('get_desktop_runtime_info');
    } catch {

    }
  }
  return {
    platform: typeof navigator !== 'undefined' ? navigator.platform || 'web' : 'web',
    arch: 'browser',
    appVersion: '0.1.0',
    storageMode: 'browser-local-storage',
  };
}

function readLocalStorageRaw(): string | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    return window.localStorage.getItem(WORKSPACE_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeLocalStorageRaw(raw: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(WORKSPACE_STORAGE_KEY, raw);
  } catch {
    // Tauri app-data storage remains available when browser storage is blocked.
  }
}

export function parseWorkspaceStateJson(raw: string): AppWorkspaceState | null {
  try {
    const parsed = JSON.parse(raw) as Partial<AppWorkspaceState>;
    if (!parsed || typeof parsed !== 'object') {
      return null;
    }
    const defaults = createDefaultWorkspaceState();
    return {
      schemaVersion: typeof parsed.schemaVersion === 'number' ? parsed.schemaVersion : CURRENT_SCHEMA_VERSION,
      onboardingCompleted: Boolean(parsed.onboardingCompleted && parsed.businessProfile),
      businessProfile: parsed.businessProfile ?? null,
      currencyPreferences: {
        baseCurrencyCode: parsed.currencyPreferences?.baseCurrencyCode || defaults.currencyPreferences.baseCurrencyCode,
        acceptedCurrencyCodes: Array.isArray(parsed.currencyPreferences?.acceptedCurrencyCodes) &&
          parsed.currencyPreferences.acceptedCurrencyCodes.length > 0
          ? parsed.currencyPreferences.acceptedCurrencyCodes
          : defaults.currencyPreferences.acceptedCurrencyCodes,
        activeRates: parsed.currencyPreferences?.activeRates ?? {},
        rateHistory: Array.isArray(parsed.currencyPreferences?.rateHistory)
          ? parsed.currencyPreferences.rateHistory
          : [],
      },
      applicationSettings: {
        theme: parsed.applicationSettings?.theme ?? defaults.applicationSettings.theme,
        paperWidth: parsed.applicationSettings?.paperWidth ?? defaults.applicationSettings.paperWidth,
        barcodeWedgeEnabled:
          parsed.applicationSettings?.barcodeWedgeEnabled ?? defaults.applicationSettings.barcodeWedgeEnabled,
        soundEffectsEnabled:
          parsed.applicationSettings?.soundEffectsEnabled ?? defaults.applicationSettings.soundEffectsEnabled,
        compactDensity: parsed.applicationSettings?.compactDensity ?? defaults.applicationSettings.compactDensity,
        confirmBeforeExit:
          parsed.applicationSettings?.confirmBeforeExit ?? defaults.applicationSettings.confirmBeforeExit,
      },
    };
  } catch {
    return null;
  }
}

export async function loadWorkspaceState(): Promise<AppWorkspaceState> {
  if (isTauriDesktop()) {
    try {
      const tauriJson = await invoke<string | null>('load_local_settings');
      if (tauriJson) {
        const parsed = parseWorkspaceStateJson(tauriJson);
        if (parsed) {
          writeLocalStorageRaw(tauriJson);
          return parsed;
        }
      }
    } catch {

    }
  }

  const localRaw = readLocalStorageRaw();
  if (localRaw) {
    const parsed = parseWorkspaceStateJson(localRaw);
    if (parsed) {
      return parsed;
    }
  }

  return createDefaultWorkspaceState();
}

export async function saveWorkspaceState(state: AppWorkspaceState): Promise<void> {
  const serialized = JSON.stringify(state, null, 2);
  writeLocalStorageRaw(serialized);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, state.applicationSettings.theme);
    } catch {
      // Browser storage is best-effort; the desktop app also persists settings through Tauri.
    }
  }

  if (isTauriDesktop()) {
    try {
      await invoke('save_local_settings', { payload: serialized });
    } catch {

    }
  }
}

export async function resetWorkspaceState(): Promise<AppWorkspaceState> {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(WORKSPACE_STORAGE_KEY);
    } catch {
      // Reset the in-memory workspace even when browser storage is unavailable.
    }
  }

  if (isTauriDesktop()) {
    try {
      await invoke('clear_local_settings');
    } catch {

    }
  }

  return createDefaultWorkspaceState();
}

export function loadStoredThemePreference(): ThemeMode {
  if (typeof window === 'undefined') {
    return 'light';
  }
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === 'light' || raw === 'dark' || raw === 'system') {
      return raw;
    }
  } catch {
    return 'light';
  }
  return 'light';
}
