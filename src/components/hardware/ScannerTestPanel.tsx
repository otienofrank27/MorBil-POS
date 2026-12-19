import React, { useState } from 'react';
import { Camera, Keyboard, ScanLine } from 'lucide-react';
import type { BarcodeFormat, LastScanEvent } from '../../types/pos';
import {
  detectBarcodeFormat,
  validateBarcodeValue,
} from '../../services/hardware/barcodeScannerService';
import { HardwareStatusBadge } from './HardwareStatusBadge';

interface ScannerTestPanelProps {
  hidEnabled: boolean;
  cameraEnabled: boolean;
  minBarcodeLength: number;
  lastScan: LastScanEvent | null;
  scanError: string | null;
  onManualOrHidScan: (code: string, format: BarcodeFormat) => void;
  onOpenCameraTest?: () => void;
}

export const ScannerTestPanel: React.FC<ScannerTestPanelProps> = ({
  hidEnabled,
  cameraEnabled,
  minBarcodeLength,
  lastScan,
  scanError,
  onManualOrHidScan,
  onOpenCameraTest,
}) => {
  const [testInput, setTestInput] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateBarcodeValue(testInput, 'AUTO', minBarcodeLength);
    if (!check.valid) {
      setLocalError(check.error || 'Malformed test barcode.');
      return;
    }
    setLocalError(null);
    onManualOrHidScan(check.normalized, detectBarcodeFormat(check.normalized));
    setTestInput('');
  };

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950/60">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ScanLine className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-200">
            Live Scanner Verification
          </h4>
        </div>
        <HardwareStatusBadge status={hidEnabled ? 'Ready' : 'Not configured'} />
      </div>

      <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400">
        Focus the box below (or anywhere on this panel when HID mode is enabled) and scan any 1D, 2D, or QR barcode with your USB or Bluetooth scanner.
      </p>

      <form onSubmit={handleSubmit} className="mt-3 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Keyboard
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <label htmlFor="scanner-test-input" className="sr-only">
            Test barcode scanner input
          </label>
          <input
            id="scanner-test-input"
            data-barcode-input="true"
            type="text"
            value={testInput}
            onChange={(e) => {
              setTestInput(e.target.value);
              if (localError) setLocalError(null);
            }}
            placeholder="Scan barcode here or type code + Enter..."
            className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 font-mono text-xs text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
        </div>

        <button
          type="submit"
          className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
        >
          Verify Input
        </button>

        {cameraEnabled && onOpenCameraTest && (
          <button
            type="button"
            onClick={onOpenCameraTest}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-medium text-white hover:bg-emerald-700 whitespace-nowrap shrink-0"
          >
            <Camera className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Test Camera Scan</span>
          </button>
        )}
      </form>

      {(localError || scanError) && (
        <div
          role="alert"
          className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
        >
          {localError || scanError}
        </div>
      )}

      {lastScan && (
        <div className="mt-3 grid grid-cols-1 gap-2 rounded-lg border border-emerald-200 bg-white p-3 text-xs sm:grid-cols-4 dark:border-emerald-900/50 dark:bg-slate-900">
          <div>
            <div className="text-[11px] text-slate-500">Scanned Value</div>
            <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 break-all">
              {lastScan.code}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500">Detected Format</div>
            <div className="font-mono text-emerald-700 dark:text-emerald-400">{lastScan.format}</div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500">Input Source</div>
            <div className="uppercase text-slate-700 dark:text-slate-300">{lastScan.source}</div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500">Captured At</div>
            <div className="text-slate-700 dark:text-slate-300">
              {new Date(lastScan.timestamp).toLocaleTimeString()}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
