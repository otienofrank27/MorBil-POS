import { useEffect, useRef, useState } from 'react';
import type {
  BarcodeFormat,
  BarcodeScannerSettings,
  HardwareConnectionStatus,
  LastScanEvent,
} from '../types/pos';
import { createBarcodeInputController } from '../services/hardware/barcodeInputService';
import {
  detectBarcodeFormat,
  playScanBeep,
  validateBarcodeValue,
} from '../services/hardware/barcodeScannerService';
import { DEFAULT_SCANNER_SETTINGS } from '../services/hardware/hardwareSettingsService';

export interface UseBarcodeScannerOptions {
  settings?: BarcodeScannerSettings;
  enabled?: boolean;
  onScanCode: (code: string, meta: { source: 'hid' | 'camera' | 'manual'; format: BarcodeFormat }) => void;
  onInvalidScan?: (raw: string, reason: string) => void;
}

export function useBarcodeScanner(options: UseBarcodeScannerOptions) {
  const settings = options.settings ?? DEFAULT_SCANNER_SETTINGS;
  const enabled = options.enabled ?? true;
  const onScanRef = useRef(options.onScanCode);
  const onInvalidRef = useRef(options.onInvalidScan);
  onScanRef.current = options.onScanCode;
  onInvalidRef.current = options.onInvalidScan;

  const [lastScan, setLastScan] = useState<LastScanEvent | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const controllerRef = useRef<ReturnType<typeof createBarcodeInputController> | null>(null);

  useEffect(() => {
    if (!enabled) {
      controllerRef.current?.dispose();
      controllerRef.current = null;
      return;
    }

    const controller = createBarcodeInputController({
      settings,
      onScan: (payload) => {
        const format = detectBarcodeFormat(payload.code);
        setScanError(null);
        setLastScan({
          code: payload.code,
          format,
          source: 'hid',
          timestamp: new Date().toISOString(),
        });
        if (settings.beepOnScan) {
          playScanBeep(true);
        }
        onScanRef.current(payload.code, { source: 'hid', format });
      },
      onInvalidScan: (raw, reason) => {
        setScanError(reason);
        if (settings.beepOnScan) {
          playScanBeep(false);
        }
        onInvalidRef.current?.(raw, reason);
      },
    });

    controllerRef.current = controller;
    return () => {
      controller.dispose();
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
    };
  }, [enabled, settings]);

  const handleCameraScan = (code: string, format: BarcodeFormat) => {
    const check = validateBarcodeValue(code, 'AUTO', settings.minBarcodeLength);
    if (!check.valid) {
      const msg = check.error || 'Malformed barcode detected.';
      setScanError(msg);
      if (settings.beepOnScan) playScanBeep(false);
      onInvalidRef.current?.(code, msg);
      return;
    }
    setScanError(null);
    setLastScan({
      code: check.normalized,
      format,
      source: 'camera',
      timestamp: new Date().toISOString(),
    });
    if (settings.beepOnScan) {
      playScanBeep(true);
    }
    onScanRef.current(check.normalized, { source: 'camera', format });
  };

  const handleManualScan = (rawCode: string): boolean => {
    const check = validateBarcodeValue(rawCode, 'AUTO', settings.minBarcodeLength);
    if (!check.valid) {
      const msg = check.error || 'Invalid barcode value.';
      setScanError(msg);
      onInvalidRef.current?.(rawCode, msg);
      return false;
    }
    setScanError(null);
    setLastScan({
      code: check.normalized,
      format: check.format,
      source: 'manual',
      timestamp: new Date().toISOString(),
    });
    if (settings.beepOnScan) {
      playScanBeep(true);
    }
    onScanRef.current(check.normalized, { source: 'manual', format: check.format });
    return true;
  };

  const hidStatus: HardwareConnectionStatus = !settings.hidEnabled
    ? 'Not configured'
    : enabled
      ? 'Ready'
      : 'Not configured';

  return {
    hidStatus,
    lastScan,
    scanError,
    clearScanError: () => setScanError(null),
    handleCameraScan,
    handleManualScan,
  };
}
