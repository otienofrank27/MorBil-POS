import {
  BrowserMultiFormatReader,
  type IScannerControls,
} from '@zxing/browser';
import { BarcodeFormat as ZxingFormat, DecodeHintType, NotFoundException } from '@zxing/library';
import type { BarcodeFormat, HardwareConnectionStatus } from '../../types/pos';
import { detectBarcodeFormat, normalizeBarcodeValue } from './barcodeScannerService';

export interface CameraDeviceSummary {
  deviceId: string;
  label: string;
}

export interface CameraAvailabilityState {
  available: boolean;
  permissionState: 'granted' | 'prompt' | 'denied' | 'unsupported';
  status: HardwareConnectionStatus;
  devices: CameraDeviceSummary[];
  message: string;
}

export interface CameraScanStartOptions {
  deviceId?: string;
  continuous: boolean;
  duplicateCooldownMs: number;
  onDecode: (code: string, format: BarcodeFormat) => void;
  onStatusChange?: (status: HardwareConnectionStatus, message?: string) => void;
  onError?: (message: string) => void;
}

function mapZxingFormat(fmt: ZxingFormat | undefined, rawText: string): BarcodeFormat {
  switch (fmt) {
    case ZxingFormat.EAN_13:
      return 'EAN13';
    case ZxingFormat.EAN_8:
      return 'EAN8';
    case ZxingFormat.UPC_A:
      return 'UPCA';
    case ZxingFormat.UPC_E:
      return 'UPCE';
    case ZxingFormat.CODE_128:
      return 'CODE128';
    case ZxingFormat.CODE_39:
      return 'CODE39';
    case ZxingFormat.QR_CODE:
      return 'QR';
    default:
      return detectBarcodeFormat(rawText);
  }
}

export async function listVideoInputDevices(): Promise<CameraDeviceSummary[]> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
    return [];
  }
  const allDevices = await navigator.mediaDevices.enumerateDevices();
  return allDevices
    .filter((d) => d.kind === 'videoinput')
    .map((d, idx) => ({
      deviceId: d.deviceId,
      label: d.label?.trim() || `Camera ${idx + 1}`,
    }));
}

export async function checkCameraAvailability(): Promise<CameraAvailabilityState> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return {
      available: false,
      permissionState: 'unsupported',
      status: 'Unavailable',
      devices: [],
      message: 'Camera scanning is not supported by this browser or WebView runtime.',
    };
  }

  let permissionState: CameraAvailabilityState['permissionState'] = 'prompt';
  if (navigator.permissions?.query) {
    try {
      const status = await navigator.permissions.query({
        name: 'camera' as PermissionName,
      });
      if (status.state === 'granted' || status.state === 'denied' || status.state === 'prompt') {
        permissionState = status.state;
      }
    } catch {

    }
  }

  const devices = await listVideoInputDevices().catch(() => [] as CameraDeviceSummary[]);
  if (permissionState === 'denied') {
    return {
      available: false,
      permissionState: 'denied',
      status: 'Permission required',
      devices,
      message: 'Camera permission was denied. Allow camera access in Windows or browser privacy settings.',
    };
  }

  if (devices.length === 0) {
    return {
      available: false,
      permissionState,
      status: 'Unavailable',
      devices: [],
      message: 'No camera device detected on this machine.',
    };
  }

  return {
    available: true,
    permissionState,
    status: permissionState === 'granted' ? 'Ready' : 'Permission required',
    devices,
    message:
      permissionState === 'granted'
        ? `${devices.length} camera(s) ready for barcode scanning.`
        : 'Camera detected. Permission will be requested when camera scanning opens.',
  };
}

export function stopVideoElementTracks(videoEl: HTMLVideoElement | null): void {
  if (!videoEl) return;
  const stream = videoEl.srcObject as MediaStream | null;
  if (stream && typeof stream.getTracks === 'function') {
    for (const track of stream.getTracks()) {
      try {
        track.stop();
      } catch {

      }
    }
  }
  videoEl.srcObject = null;
}

export async function startCameraBarcodeSession(
  videoElement: HTMLVideoElement,
  options: CameraScanStartOptions
): Promise<{ stop: () => void; devices: CameraDeviceSummary[] }> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    const msg = 'Camera access is unavailable on this device.';
    options.onStatusChange?.('Unavailable', msg);
    options.onError?.(msg);
    throw new Error(msg);
  }

  const hints = new Map<DecodeHintType, unknown>();
  hints.set(DecodeHintType.POSSIBLE_FORMATS, [
    ZxingFormat.EAN_13,
    ZxingFormat.EAN_8,
    ZxingFormat.UPC_A,
    ZxingFormat.UPC_E,
    ZxingFormat.CODE_128,
    ZxingFormat.CODE_39,
    ZxingFormat.QR_CODE,
  ]);
  hints.set(DecodeHintType.TRY_HARDER, true);

  const reader = new BrowserMultiFormatReader(hints);
  let controls: IScannerControls | null = null;
  let stopped = false;
  let lastCode = '';
  let lastAt = 0;

  const stopAll = () => {
    if (stopped) return;
    stopped = true;
    try {
      controls?.stop();
    } catch {

    }
    controls = null;
    stopVideoElementTracks(videoElement);
  };

  try {
    options.onStatusChange?.('Permission required', 'Requesting camera access...');

    const probeStream = await navigator.mediaDevices.getUserMedia({
      video: options.deviceId
        ? { deviceId: { exact: options.deviceId } }
        : { facingMode: 'environment' },
      audio: false,
    });
    for (const track of probeStream.getTracks()) {
      track.stop();
    }

    const devices = await listVideoInputDevices();
    const chosenId = options.deviceId && devices.some((d) => d.deviceId === options.deviceId)
      ? options.deviceId
      : devices[0]?.deviceId;

    if (!chosenId) {
      const msg = 'No active camera device was found.';
      options.onStatusChange?.('Unavailable', msg);
      options.onError?.(msg);
      throw new Error(msg);
    }

    const onFrameDecoded: Parameters<BrowserMultiFormatReader['decodeFromVideoDevice']>[2] = (
      result,
      err
    ) => {
      if (stopped) return;
        if (result) {
          const text = normalizeBarcodeValue(result.getText());
          if (!text) return;

          const now = Date.now();
          if (lastCode === text && now - lastAt < Math.max(300, options.duplicateCooldownMs)) {
            return;
          }
          lastCode = text;
          lastAt = now;

          const fmt = mapZxingFormat(result.getBarcodeFormat(), text);
          options.onDecode(text, fmt);

          if (!options.continuous) {
            stopAll();
          }
          return;
        }

        if (err && !(err instanceof NotFoundException)) {

        }
    };

    controls = await reader.decodeFromVideoDevice(
      chosenId,
      videoElement,
      onFrameDecoded
    );

    options.onStatusChange?.('Connected', 'Camera active — point a barcode into the frame.');
    return { stop: stopAll, devices };
  } catch (err) {
    stopAll();
    const rawMsg = err instanceof Error ? err.message : String(err);
    const isPermissionError =
      rawMsg.toLowerCase().includes('permission') ||
      rawMsg.toLowerCase().includes('notallowed') ||
      (err instanceof DOMException && err.name === 'NotAllowedError');

    const friendly = isPermissionError
      ? 'Camera permission was denied. Enable camera access to scan barcodes.'
      : `Unable to start camera scanner: ${rawMsg}`;

    options.onStatusChange?.(isPermissionError ? 'Permission required' : 'Unavailable', friendly);
    options.onError?.(friendly);
    throw new Error(friendly);
  }
}
