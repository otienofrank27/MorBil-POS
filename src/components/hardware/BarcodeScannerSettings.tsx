import React, { useCallback, useEffect, useState } from 'react';
import { Camera, RefreshCw, Usb } from 'lucide-react';
import type {
  BarcodeFormat,
  BarcodeScannerSettings,
  BarcodeSuffixMode,
  LastScanEvent,
} from '../../types/pos';
import {
  checkCameraAvailability,
  type CameraAvailabilityState,
} from '../../services/hardware/cameraScannerService';
import { useBarcodeScanner } from '../../hooks/useBarcodeScanner';
import { CameraBarcodeModal } from './CameraBarcodeModal';
import { HardwareStatusBadge } from './HardwareStatusBadge';
import { ScannerTestPanel } from './ScannerTestPanel';

interface BarcodeScannerSettingsProps {
  settings: BarcodeScannerSettings;
  disabled?: boolean;
  onChange: (next: BarcodeScannerSettings) => void;
}

export const BarcodeScannerSettingsPanel: React.FC<BarcodeScannerSettingsProps> = ({
  settings,
  disabled = false,
  onChange,
}) => {
  const [cameraState, setCameraState] = useState<CameraAvailabilityState>({
    available: false,
    permissionState: 'prompt',
    status: settings.cameraEnabled ? 'Permission required' : 'Not configured',
    devices: [],
    message: 'Checking camera availability...',
  });
  const [cameraTestOpen, setCameraTestOpen] = useState(false);
  const [testScanOverride, setTestScanOverride] = useState<LastScanEvent | null>(null);

  const refreshCameras = useCallback(async () => {
    const state = await checkCameraAvailability();
    setCameraState(state);
  }, []);

  useEffect(() => {
    void refreshCameras();
  }, [refreshCameras]);

  const { lastScan, scanError, handleCameraScan, handleManualScan } = useBarcodeScanner({
    settings,
    enabled: settings.hidEnabled,
    onScanCode: (code, meta) => {
      setTestScanOverride({
        code,
        format: meta.format,
        source: meta.source,
        timestamp: new Date().toISOString(),
      });
    },
  });

  const effectiveLastScan = testScanOverride ?? lastScan;

  const update = <K extends keyof BarcodeScannerSettings>(
    key: K,
    value: BarcodeScannerSettings[K]
  ) => {
    onChange({ ...settings, [key]: value });
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div>
          <div className="flex items-center gap-2">
            <Usb className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Section A — Barcode Scanner Settings
            </h3>
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Configure USB wired, Bluetooth HID, 2.4GHz wireless keyboard-wedge scanners, and device camera decoding.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <HardwareStatusBadge status={settings.hidEnabled ? 'Ready' : 'Not configured'} />
        </div>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-5 md:grid-cols-2">
        <div className="space-y-4">
          <div className="flex items-start justify-between gap-3 rounded-lg border border-slate-200 p-3.5 dark:border-slate-800">
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                USB / Bluetooth HID Keyboard-Wedge Scanner
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                Detects rapid 1D, 2D &amp; QR scanner bursts cleanly without interfering with normal typing or requiring camera access.
              </div>
            </div>
            <input
              id="hid-scanner-enabled"
              type="checkbox"
              disabled={disabled}
              checked={settings.hidEnabled}
              onChange={(e) => update('hidEnabled', e.target.checked)}
              className="mt-1 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
            />
          </div>

          <div>
            <label
              htmlFor="scanner-suffix-mode"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Scanner Terminator / Suffix Key
            </label>
            <select
              id="scanner-suffix-mode"
              disabled={disabled}
              value={settings.suffixMode}
              onChange={(e) => update('suffixMode', e.target.value as BarcodeSuffixMode)}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="EnterOrTab">Enter or Tab (Recommended)</option>
              <option value="Enter">Enter (CR / LF) only</option>
              <option value="Tab">Tab only</option>
            </select>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label
                htmlFor="scanner-delay-ms"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Max Key Delay (ms)
              </label>
              <input
                id="scanner-delay-ms"
                type="number"
                min={15}
                max={300}
                disabled={disabled}
                value={settings.maxInterKeyDelayMs}
                onChange={(e) =>
                  update('maxInterKeyDelayMs', Math.max(15, Math.min(300, Number(e.target.value) || 65)))
                }
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="scanner-min-len"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Min Barcode Length
              </label>
              <input
                id="scanner-min-len"
                type="number"
                min={2}
                max={20}
                disabled={disabled}
                value={settings.minBarcodeLength}
                onChange={(e) =>
                  update('minBarcodeLength', Math.max(2, Math.min(20, Number(e.target.value) || 3)))
                }
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="scanner-cooldown-ms"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Repeat Guard (ms)
              </label>
              <input
                id="scanner-cooldown-ms"
                type="number"
                min={0}
                max={5000}
                disabled={disabled}
                value={settings.duplicateCooldownMs}
                onChange={(e) =>
                  update('duplicateCooldownMs', Math.max(0, Math.min(5000, Number(e.target.value) || 450)))
                }
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
            <label htmlFor="scanner-beep-toggle" className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Audible beep confirmation on barcode capture
            </label>
            <input
              id="scanner-beep-toggle"
              type="checkbox"
              disabled={disabled}
              checked={settings.beepOnScan}
              onChange={(e) => update('beepOnScan', e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
            />
          </div>
        </div>

        <div className="space-y-4">
          <div className="rounded-lg border border-slate-200 p-3.5 dark:border-slate-800">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                  <Camera className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                  <span>Camera Barcode &amp; QR Scanning</span>
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  {cameraState.message}
                </div>
              </div>
              <input
                id="camera-scanner-enabled"
                type="checkbox"
                disabled={disabled}
                checked={settings.cameraEnabled}
                onChange={(e) => update('cameraEnabled', e.target.checked)}
                className="mt-1 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
              />
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <HardwareStatusBadge
                status={!settings.cameraEnabled ? 'Not configured' : cameraState.status}
              />
              <button
                type="button"
                onClick={() => void refreshCameras()}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                <span>Refresh Cameras</span>
              </button>
            </div>
          </div>

          <div>
            <label
              htmlFor="preferred-camera-select"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Default Camera Device ({cameraState.devices.length} detected)
            </label>
            <select
              id="preferred-camera-select"
              disabled={disabled || !settings.cameraEnabled}
              value={settings.preferredCameraDeviceId}
              onChange={(e) => update('preferredCameraDeviceId', e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="">System Auto / Back Camera</option>
              {cameraState.devices.map((dev) => (
                <option key={dev.deviceId} value={dev.deviceId}>
                  {dev.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
            <div>
              <label
                htmlFor="camera-continuous-scan"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Continuous Camera Scanning
              </label>
              <span className="text-[11px] text-slate-500">
                Keep camera open after each scan for rapid multi-item checkout.
              </span>
            </div>
            <input
              id="camera-continuous-scan"
              type="checkbox"
              disabled={disabled || !settings.cameraEnabled}
              checked={settings.continuousCameraScan}
              onChange={(e) => update('continuousCameraScan', e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
            />
          </div>
        </div>
      </div>

      <div className="mt-5">
        <ScannerTestPanel
          hidEnabled={settings.hidEnabled}
          cameraEnabled={settings.cameraEnabled}
          minBarcodeLength={settings.minBarcodeLength}
          lastScan={effectiveLastScan}
          scanError={scanError}
          onManualOrHidScan={(code: string, format: BarcodeFormat) => {
            if (handleManualScan(code)) {
              setTestScanOverride({
                code,
                format,
                source: 'manual',
                timestamp: new Date().toISOString(),
              });
            }
          }}
          onOpenCameraTest={() => setCameraTestOpen(true)}
        />
      </div>

      <CameraBarcodeModal
        open={cameraTestOpen}
        preferredDeviceId={settings.preferredCameraDeviceId}
        continuous={settings.continuousCameraScan}
        duplicateCooldownMs={settings.duplicateCooldownMs}
        onDetected={(code, format) => {
          handleCameraScan(code, format);
          setTestScanOverride({
            code,
            format,
            source: 'camera',
            timestamp: new Date().toISOString(),
          });
          void refreshCameras();
        }}
        onClose={() => setCameraTestOpen(false)}
      />
    </div>
  );
};
