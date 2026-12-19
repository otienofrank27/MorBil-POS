import React, { useEffect, useRef, useState } from 'react';
import { Camera, RefreshCw, X } from 'lucide-react';
import type { BarcodeFormat, HardwareConnectionStatus } from '../../types/pos';
import {
  startCameraBarcodeSession,
  stopVideoElementTracks,
  type CameraDeviceSummary,
} from '../../services/hardware/cameraScannerService';
import { HardwareStatusBadge } from './HardwareStatusBadge';

interface CameraBarcodeModalProps {
  open: boolean;
  preferredDeviceId?: string;
  continuous?: boolean;
  duplicateCooldownMs?: number;
  title?: string;
  onDetected: (code: string, format: BarcodeFormat) => void;
  onClose: () => void;
}

export const CameraBarcodeModal: React.FC<CameraBarcodeModalProps> = ({
  open,
  preferredDeviceId = '',
  continuous = false,
  duplicateCooldownMs = 600,
  title = 'Camera Barcode & QR Scanner',
  onDetected,
  onClose,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const stopSessionRef = useRef<(() => void) | null>(null);
  const onDetectedRef = useRef(onDetected);
  const onCloseRef = useRef(onClose);
  onDetectedRef.current = onDetected;
  onCloseRef.current = onClose;

  const [selectedDeviceId, setSelectedDeviceId] = useState(preferredDeviceId);
  const [continuousMode, setContinuousMode] = useState(continuous);
  const [devices, setDevices] = useState<CameraDeviceSummary[]>([]);
  const [status, setStatus] = useState<HardwareConnectionStatus>('Permission required');
  const [statusMessage, setStatusMessage] = useState('Initializing camera scanner...');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lastDetected, setLastDetected] = useState<{ code: string; format: BarcodeFormat } | null>(
    null
  );
  const [restartToken, setRestartToken] = useState(0);

  useEffect(() => {
    setSelectedDeviceId(preferredDeviceId);
  }, [preferredDeviceId]);

  useEffect(() => {
    setContinuousMode(continuous);
  }, [continuous]);

  useEffect(() => {
    if (!open) {
      stopSessionRef.current?.();
      stopSessionRef.current = null;
      stopVideoElementTracks(videoRef.current);
      return;
    }

    let cancelled = false;
    const videoEl = videoRef.current;
    if (!videoEl) return;

    setErrorMessage(null);
    setStatus('Permission required');
    setStatusMessage('Requesting camera permission...');

    void startCameraBarcodeSession(videoEl, {
      deviceId: selectedDeviceId || undefined,
      continuous: continuousMode,
      duplicateCooldownMs,
      onStatusChange: (nextStatus, msg) => {
        if (cancelled) return;
        setStatus(nextStatus);
        if (msg) setStatusMessage(msg);
      },
      onError: (msg) => {
        if (cancelled) return;
        setErrorMessage(msg);
      },
      onDecode: (code, format) => {
        if (cancelled) return;
        setLastDetected({ code, format });
        onDetectedRef.current(code, format);
        if (!continuousMode) {
          onCloseRef.current();
        }
      },
    })
      .then((session) => {
        if (cancelled) {
          session.stop();
          return;
        }
        stopSessionRef.current = session.stop;
        setDevices(session.devices);
        if (!selectedDeviceId && session.devices[0]?.deviceId) {
          setSelectedDeviceId(session.devices[0].deviceId);
        }
      })
      .catch(() => {

      });

    return () => {
      cancelled = true;
      stopSessionRef.current?.();
      stopSessionRef.current = null;
      stopVideoElementTracks(videoEl);
    };
  }, [open, selectedDeviceId, continuousMode, duplicateCooldownMs, restartToken]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="camera-barcode-modal-title"
    >
      <div className="w-full max-w-lg overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Camera className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <h2
              id="camera-barcode-modal-title"
              className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100"
            >
              {title}
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <HardwareStatusBadge status={status} />
            <button
              type="button"
              onClick={onClose}
              aria-label="Close camera scanner"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="space-y-4 p-5">
          <div className="relative aspect-video overflow-hidden rounded-lg border border-slate-200 bg-slate-950 dark:border-slate-800">
            <video
              ref={videoRef}
              muted
              playsInline
              autoPlay
              className="h-full w-full object-cover"
            />
            {status === 'Connected' && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="h-28 w-64 rounded-lg border-2 border-emerald-400/80 shadow-[0_0_0_9999px_rgba(2,6,23,0.35)]" />
              </div>
            )}
          </div>

          <p className="text-xs text-slate-600 dark:text-slate-400">{statusMessage}</p>

          {errorMessage && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
            >
              <span>{errorMessage}</span>
              <button
                type="button"
                onClick={() => setRestartToken((t) => t + 1)}
                className="inline-flex items-center gap-1 rounded border border-red-300 bg-white px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50 dark:border-red-800 dark:bg-slate-900 dark:text-red-300"
              >
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                <span>Retry Camera</span>
              </button>
            </div>
          )}

          {lastDetected && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300">
              Last scanned: <span className="font-mono font-semibold">{lastDetected.code}</span> (
              {lastDetected.format})
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3 dark:border-slate-800">
            <div className="flex flex-1 items-center gap-2 min-w-[200px]">
              <label htmlFor="camera-device-switcher" className="sr-only">
                Select Camera
              </label>
              <select
                id="camera-device-switcher"
                value={selectedDeviceId}
                onChange={(e) => setSelectedDeviceId(e.target.value)}
                disabled={devices.length === 0}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {devices.length === 0 ? (
                  <option value="">No cameras detected</option>
                ) : (
                  devices.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label}
                    </option>
                  ))
                )}
              </select>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={continuousMode}
                onChange={(e) => setContinuousMode(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
              />
              <span>Continuous scan</span>
            </label>

            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              Close Camera
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
