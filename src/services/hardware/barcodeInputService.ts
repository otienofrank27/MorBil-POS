import type { BarcodeScannerSettings, BarcodeSuffixMode } from '../../types/pos';
import { normalizeBarcodeValue, validateBarcodeValue } from './barcodeScannerService';

export interface HidScanPayload {
  code: string;
  rawLength: number;
  elapsedMs: number;
}

export interface BarcodeInputControllerOptions {
  settings: BarcodeScannerSettings;
  onScan: (payload: HidScanPayload) => void;
  onInvalidScan?: (raw: string, reason: string) => void;
  targetWindow?: Window;
  attachGlobalListener?: boolean;
}

function matchesSuffix(key: string, mode: BarcodeSuffixMode): boolean {
  if (mode === 'Enter') return key === 'Enter';
  if (mode === 'Tab') return key === 'Tab';
  return key === 'Enter' || key === 'Tab';
}

function isEditableElement(target: EventTarget | null): {
  editable: boolean;
  explicitScannerInput: boolean;
} {
  if (!target || typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) {
    return { editable: false, explicitScannerInput: false };
  }
  const explicitScannerInput = target.dataset.barcodeInput === 'true';
  if (target.isContentEditable) {
    return { editable: true, explicitScannerInput };
  }
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return { editable: true, explicitScannerInput };
  }
  return { editable: false, explicitScannerInput };
}

export function createBarcodeInputController(options: BarcodeInputControllerOptions) {
  let currentSettings = { ...options.settings };
  let buffer = '';
  let lastKeyAt = 0;
  let burstStartedAt = 0;
  let lastAcceptedCode = '';
  let lastAcceptedAt = 0;
  let resetTimer: ReturnType<typeof setTimeout> | null = null;

  const clearBuffer = () => {
    buffer = '';
    lastKeyAt = 0;
    burstStartedAt = 0;
    if (resetTimer) {
      clearTimeout(resetTimer);
      resetTimer = null;
    }
  };

  const scheduleBufferReset = () => {
    if (resetTimer) clearTimeout(resetTimer);
    resetTimer = setTimeout(() => {
      clearBuffer();
    }, Math.max(220, currentSettings.maxInterKeyDelayMs * 4));
  };

  const processKeyEvent = (event: {
    key: string;
    ctrlKey?: boolean;
    altKey?: boolean;
    metaKey?: boolean;
    target?: EventTarget | null;
    timeStamp?: number;
    preventDefault?: () => void;
    stopPropagation?: () => void;
  }): boolean => {
    if (!currentSettings.hidEnabled) {
      clearBuffer();
      return false;
    }

    if (event.ctrlKey || event.altKey || event.metaKey) {
      return false;
    }

    const now =
      typeof event.timeStamp === 'number' && event.timeStamp > 0
        ? event.timeStamp
        : performance.now();

    const { editable, explicitScannerInput } = isEditableElement(event.target ?? null);

    if (matchesSuffix(event.key, currentSettings.suffixMode)) {
      if (!buffer) {
        return false;
      }

      const candidateRaw = buffer;
      const totalElapsed = Math.max(0, Math.round(now - burstStartedAt));
      const sinceLast = now - lastKeyAt;
      clearBuffer();

      if (editable && !explicitScannerInput && sinceLast > currentSettings.maxInterKeyDelayMs * 2) {
        return false;
      }

      const validation = validateBarcodeValue(
        candidateRaw,
        'AUTO',
        currentSettings.minBarcodeLength
      );
      if (!validation.valid) {

        if (!editable || explicitScannerInput) {
          options.onInvalidScan?.(
            candidateRaw,
            validation.error || 'Malformed barcode scan ignored.'
          );
        }
        return false;
      }

      const wallNow = Date.now();
      if (
        lastAcceptedCode === validation.normalized &&
        wallNow - lastAcceptedAt < currentSettings.duplicateCooldownMs
      ) {
        event.preventDefault?.();
        return true;
      }

      lastAcceptedCode = validation.normalized;
      lastAcceptedAt = wallNow;
      event.preventDefault?.();
      event.stopPropagation?.();
      options.onScan({
        code: validation.normalized,
        rawLength: candidateRaw.length,
        elapsedMs: totalElapsed,
      });
      return true;
    }

    if (event.key.length === 1) {
      const gap = lastKeyAt > 0 ? now - lastKeyAt : 0;

      if (buffer.length === 0) {
        buffer = event.key;
        burstStartedAt = now;
        lastKeyAt = now;
        scheduleBufferReset();
        return false;
      }

      if (gap > currentSettings.maxInterKeyDelayMs * (editable && !explicitScannerInput ? 1 : 2.2)) {
        buffer = event.key;
        burstStartedAt = now;
        lastKeyAt = now;
        scheduleBufferReset();
        return false;
      }

      buffer += event.key;
      lastKeyAt = now;
      scheduleBufferReset();

      if (buffer.length > 160) {
        clearBuffer();
      }
      return false;
    }

    if (event.key === 'Escape' || event.key === 'Backspace') {
      clearBuffer();
    }
    return false;
  };

  const handleDomKeyDown = (e: KeyboardEvent) => {
    processKeyEvent(e);
  };

  const win = options.targetWindow ?? (typeof window !== 'undefined' ? window : undefined);
  const attachGlobal = options.attachGlobalListener !== false;
  if (attachGlobal && win) {
    win.addEventListener('keydown', handleDomKeyDown, true);
  }

  return {
    updateSettings(nextSettings: BarcodeScannerSettings) {
      currentSettings = { ...nextSettings };
    },
    processKeyEvent,
    submitManualString(raw: string): boolean {
      const normalized = normalizeBarcodeValue(raw);
      const validation = validateBarcodeValue(
        normalized,
        'AUTO',
        currentSettings.minBarcodeLength
      );
      if (!validation.valid) {
        options.onInvalidScan?.(raw, validation.error || 'Invalid barcode value.');
        return false;
      }
      options.onScan({
        code: validation.normalized,
        rawLength: raw.length,
        elapsedMs: 0,
      });
      return true;
    },
    reset: clearBuffer,
    dispose() {
      clearBuffer();
      if (attachGlobal && win) {
        win.removeEventListener('keydown', handleDomKeyDown, true);
      }
    },
  };
}
