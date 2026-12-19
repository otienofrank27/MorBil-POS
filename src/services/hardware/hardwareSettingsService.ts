import type {
  BarcodeScannerSettings,
  HardwareSettingsPayload,
  ReceiptPrinterSettings,
} from '../../types/pos';
import { apiClient } from '../apiClient';

export const DEFAULT_SCANNER_SETTINGS: BarcodeScannerSettings = {
  hidEnabled: true,
  suffixMode: 'EnterOrTab',
  maxInterKeyDelayMs: 65,
  minBarcodeLength: 3,
  duplicateCooldownMs: 450,
  cameraEnabled: true,
  preferredCameraDeviceId: '',
  continuousCameraScan: false,
  beepOnScan: true,
};

export const DEFAULT_PRINTER_SETTINGS: ReceiptPrinterSettings = {
  defaultPrinterName: '',
  printMethod: 'windows_driver',
  paperWidth: '80mm',
  autoPrintAfterPayment: false,
  copies: 1,
  openCashDrawer: false,
  networkHost: '',
  networkPort: 9100,
  businessLogoDataUrl: '',
  showLogo: true,
  showContactDetails: true,
  showTaxPin: true,
  showFiscalInformation: true,
  showCashier: true,
  showCustomer: true,
  showDiscounts: true,
  showTaxBreakdown: true,
  showPaymentDetails: true,
  showAmountReceived: true,
  showChange: true,
  headerAlignment: 'center',
  fontSize: 'normal',
  duplicateMarking: 'reprint',
  returnPolicyText: '',
};

const CACHE_PREFIX = 'morbil_hardware_settings_v1';

function cacheKey(businessId: string, branchId?: string | null): string {
  return `${CACHE_PREFIX}:${businessId}:${branchId ? `branch:${branchId}` : 'business_default'}`;
}

export function getDefaultHardwareSettings(branchId: string | null = null): HardwareSettingsPayload {
  return {
    branchId,
    scopeKey: branchId ? `branch:${branchId}` : 'business_default',
    scanner: { ...DEFAULT_SCANNER_SETTINGS },
    printer: { ...DEFAULT_PRINTER_SETTINGS },
    updatedAt: null,
  };
}

export function loadCachedHardwareSettings(
  businessId: string,
  branchId?: string | null
): HardwareSettingsPayload {
  if (typeof window === 'undefined' || !window.localStorage) {
    return getDefaultHardwareSettings(branchId ?? null);
  }

  const keysToTry = [cacheKey(businessId, branchId), cacheKey(businessId, null)];
  for (const key of keysToTry) {
    const raw = window.localStorage.getItem(key);
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw) as Partial<HardwareSettingsPayload>;
      return {
        branchId: parsed.branchId ?? branchId ?? null,
        scopeKey: parsed.scopeKey ?? (branchId ? `branch:${branchId}` : 'business_default'),
        scanner: { ...DEFAULT_SCANNER_SETTINGS, ...(parsed.scanner ?? {}) },
        printer: { ...DEFAULT_PRINTER_SETTINGS, ...(parsed.printer ?? {}) },
        updatedAt: parsed.updatedAt ?? null,
      };
    } catch {

    }
  }
  return getDefaultHardwareSettings(branchId ?? null);
}

export function writeCachedHardwareSettings(
  businessId: string,
  payload: HardwareSettingsPayload
): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(
      cacheKey(businessId, payload.branchId),
      JSON.stringify(payload)
    );
  } catch {

  }
}

export async function loadHardwareSettings(
  businessId: string,
  branchId?: string | null
): Promise<HardwareSettingsPayload> {
  try {
    const remote = await apiClient.getHardwareSettings(businessId, branchId);
    const merged: HardwareSettingsPayload = {
      branchId: remote.branchId ?? branchId ?? null,
      scopeKey: remote.scopeKey,
      scanner: { ...DEFAULT_SCANNER_SETTINGS, ...remote.scanner },
      printer: { ...DEFAULT_PRINTER_SETTINGS, ...remote.printer },
      updatedAt: remote.updatedAt ?? null,
    };
    writeCachedHardwareSettings(businessId, merged);
    return merged;
  } catch {
    return loadCachedHardwareSettings(businessId, branchId);
  }
}

export async function saveHardwareSettings(
  businessId: string,
  payload: {
    branchId?: string | null;
    scanner: BarcodeScannerSettings;
    printer: ReceiptPrinterSettings;
  }
): Promise<HardwareSettingsPayload> {
  const saved = await apiClient.saveHardwareSettings(businessId, payload);
  writeCachedHardwareSettings(businessId, saved);
  return saved;
}
