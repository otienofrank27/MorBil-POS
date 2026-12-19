import { invoke } from '@tauri-apps/api/core';
import type {
  HardwareConnectionStatus,
  InstalledPrinterInfo,
  ReceiptPaperWidth,
  ReceiptPrinterSettings,
} from '../../types/pos';
import { apiClient } from '../apiClient';
import { isTauriDesktop } from '../storageService';

export interface PrinterDiscoveryResult {
  supported: boolean;
  runtime: 'tauri_windows' | 'server_windows' | 'browser';
  printers: InstalledPrinterInfo[];
  reason?: string;
  error?: string;
}

export interface EscposLineItemInput {
  name: string;
  quantity: number;
  unitPriceFormatted: string;
  lineTotalFormatted: string;
  discountFormatted?: string;
}

export interface EscposReceiptPayloadInput {
  headerTitle: string;
  businessName: string;
  businessContactLines: string[];
  branchName: string;
  documentTitle: string;
  documentNumber: string;
  controlUnitInvoiceNumber?: string;
  qrVerificationCode?: string;
  dateTimeLabel: string;
  cashierName: string;
  customerName?: string;
  customerPhone?: string;
  items: EscposLineItemInput[];
  summaryLines: Array<{ label: string; value: string; emphasized?: boolean }>;
  paymentLines: Array<{ label: string; value: string; reference?: string }>;
  footerText: string;
  paperWidth: ReceiptPaperWidth;
  headerAlignment?: 'left' | 'center' | 'right';
  fontSize?: 'small' | 'normal' | 'large';
  openCashDrawer?: boolean;
}

const printerQueues = new Map<string, Promise<void>>();

async function withPrinterLock<T>(lockKey: string, task: () => Promise<T>): Promise<T> {
  const prev = printerQueues.get(lockKey) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((resolve) => {
    release = resolve;
  });
  printerQueues.set(lockKey, prev.then(() => next, () => next));
  await prev;
  try {
    return await task();
  } finally {
    release();
    if (printerQueues.get(lockKey) === next) {
      printerQueues.delete(lockKey);
    }
  }
}

export function getReceiptColumnWidth(paperWidth: ReceiptPaperWidth): number {
  if (paperWidth === '58mm') return 32;
  if (paperWidth === '80mm') return 42;
  return 64;
}

function padRight(text: string, width: number): string {
  if (text.length >= width) return text.slice(0, width);
  return text + ' '.repeat(width - text.length);
}

function alignText(text: string, width: number, alignment: 'left' | 'center' | 'right'): string {
  const clipped = text.slice(0, width);
  if (alignment === 'left') return clipped;
  const padding = Math.max(0, width - clipped.length);
  const left = alignment === 'center' ? Math.floor(padding / 2) : padding;
  return `${' '.repeat(left)}${clipped}`;
}

function formatTwoColumnLine(left: string, right: string, cols: number): string {
  const cleanLeft = left.replace(/[\r\n]+/g, ' ').trim();
  const cleanRight = right.replace(/[\r\n]+/g, ' ').trim();
  if (cleanRight.length >= cols) return cleanRight.slice(0, cols);
  const maxLeft = Math.max(1, cols - cleanRight.length - 1);
  const clippedLeft = cleanLeft.length > maxLeft ? cleanLeft.slice(0, maxLeft) : cleanLeft;
  const spaces = Math.max(1, cols - clippedLeft.length - cleanRight.length);
  return `${clippedLeft}${' '.repeat(spaces)}${cleanRight}`;
}

function wrapText(text: string, cols: number): string[] {
  const words = text.replace(/[\r\n]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    if (!line) {
      line = word.length > cols ? word.slice(0, cols) : word;
    } else if (line.length + 1 + word.length <= cols) {
      line += ` ${word}`;
    } else {
      lines.push(line);
      line = word.length > cols ? word.slice(0, cols) : word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

export function formatReceiptTextLines(input: EscposReceiptPayloadInput): string[] {
  const baseCols = getReceiptColumnWidth(input.paperWidth);
  const cols = input.fontSize === 'large' ? Math.max(12, Math.floor(baseCols / 2)) : baseCols;
  const alignment = input.headerAlignment ?? 'center';
  const sep = '-'.repeat(cols);
  const eqSep = '='.repeat(cols);
  const lines: string[] = [];

  lines.push(alignText(input.businessName.toUpperCase(), cols, alignment));
  if (input.branchName) lines.push(alignText(`Branch: ${input.branchName}`, cols, alignment));
  for (const c of input.businessContactLines) {
    for (const w of wrapText(c, cols)) lines.push(alignText(w, cols, alignment));
  }
  lines.push(eqSep);
  lines.push(alignText(input.documentTitle.toUpperCase(), cols, alignment));
  lines.push(formatTwoColumnLine('Ref #:', input.documentNumber, cols));
  lines.push(formatTwoColumnLine('Date:', input.dateTimeLabel, cols));
  if (input.cashierName) {
    lines.push(formatTwoColumnLine('Cashier:', input.cashierName, cols));
  }
  if (input.controlUnitInvoiceNumber) {
    for (const line of wrapText(`Control Unit Invoice: ${input.controlUnitInvoiceNumber}`, cols)) {
      lines.push(line);
    }
  }
  if (input.qrVerificationCode) {
    for (const line of wrapText(`QR Verify: ${input.qrVerificationCode}`, cols)) {
      lines.push(line);
    }
  }
  if (input.customerName) {
    lines.push(
      formatTwoColumnLine(
        'Customer:',
        input.customerPhone ? `${input.customerName} (${input.customerPhone})` : input.customerName,
        cols
      )
    );
  }
  lines.push(sep);

  for (const item of input.items) {
    for (const w of wrapText(item.name, cols)) {
      lines.push(w);
    }
    lines.push(
      formatTwoColumnLine(
        `  ${item.quantity} x ${item.unitPriceFormatted}`,
        item.lineTotalFormatted,
        cols
      )
    );
    if (item.discountFormatted) {
      for (const line of wrapText(`  Discount: -${item.discountFormatted}`, cols)) {
        lines.push(line);
      }
    }
  }

  lines.push(sep);
  for (const row of input.summaryLines) {
    lines.push(formatTwoColumnLine(row.label, row.value, cols));
  }

  if (input.paymentLines.length > 0) {
    lines.push(sep);
    for (const p of input.paymentLines) {
      lines.push(formatTwoColumnLine(p.label, p.value, cols));
      if (p.reference) {
        for (const line of wrapText(`  Ref: ${p.reference}`, cols)) lines.push(line);
      }
    }
  }

  lines.push(eqSep);
  if (input.footerText) {
    for (const w of wrapText(input.footerText, cols)) {
      lines.push(padRight(w, cols).trimEnd());
    }
  }
  for (const line of wrapText('Powered by MorBil POS', cols)) {
    lines.push(padRight(line, cols).trimEnd());
  }
  return lines;
}

function asciiBytes(text: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    out.push(code >= 32 && code <= 126 ? code : 63);
  }
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function buildEscposReceiptBytes(input: EscposReceiptPayloadInput): Uint8Array {
  const bytes: number[] = [];
  const pushLine = (line: string) => {
    bytes.push(...asciiBytes(line), 0x0a);
  };

  bytes.push(0x1b, 0x40);

  const alignment = input.headerAlignment ?? 'center';
  bytes.push(0x1b, 0x61, alignment === 'left' ? 0x00 : alignment === 'right' ? 0x02 : 0x01);
  bytes.push(0x1b, 0x4d, input.fontSize === 'small' ? 0x01 : 0x00);
  if (input.fontSize === 'large') bytes.push(0x1d, 0x21, 0x11);
  bytes.push(0x1b, 0x45, 0x01);
  const cols =
    input.fontSize === 'large'
      ? Math.max(12, Math.floor(getReceiptColumnWidth(input.paperWidth) / 2))
      : getReceiptColumnWidth(input.paperWidth);
  for (const line of wrapText(input.businessName.toUpperCase(), cols)) pushLine(line);
  bytes.push(0x1b, 0x45, 0x00);
  if (input.fontSize === 'large') bytes.push(0x1d, 0x21, 0x00);
  bytes.push(0x1b, 0x4d, 0x00);
  if (input.branchName) {
    for (const line of wrapText(`Branch: ${input.branchName}`, cols)) pushLine(line);
  }
  for (const c of input.businessContactLines) {
    for (const w of wrapText(c, cols)) {
      pushLine(w);
    }
  }

  bytes.push(0x1b, 0x61, 0x00);
  bytes.push(0x1b, 0x4d, input.fontSize === 'small' ? 0x01 : 0x00);
  if (input.fontSize === 'large') bytes.push(0x1d, 0x21, 0x11);
  const lines = formatReceiptTextLines(input);

  const eqIndex = lines.findIndex((l) => l.startsWith('==='));
  const bodyLines = eqIndex >= 0 ? lines.slice(eqIndex) : lines;
  for (const line of bodyLines) {
    if (line.startsWith('TOTAL') || line.startsWith('NET TOTAL')) {
      bytes.push(0x1b, 0x45, 0x01);
      pushLine(line);
      bytes.push(0x1b, 0x45, 0x00);
    } else {
      pushLine(line);
    }
  }

  if (input.fontSize === 'large') bytes.push(0x1d, 0x21, 0x00);
  bytes.push(0x1b, 0x4d, 0x00);
  bytes.push(0x0a, 0x0a, 0x0a, 0x0a);
  bytes.push(0x1d, 0x56, 0x42, 0x00);

  if (input.openCashDrawer) {
    bytes.push(0x1b, 0x70, 0x00, 0x19, 0xfa);
  }

  return new Uint8Array(bytes);
}

export async function discoverPrinters(businessId?: string): Promise<PrinterDiscoveryResult> {
  if (isTauriDesktop()) {
    try {
      const printers = await invoke<InstalledPrinterInfo[]>('list_installed_printers');
      return {
        supported: true,
        runtime: 'tauri_windows',
        printers: Array.isArray(printers) ? printers : [],
        reason:
          printers.length === 0
            ? 'No Windows printers reported on this machine. Verify printer drivers are installed in Windows Settings.'
            : undefined,
      };
    } catch (err) {
      return {
        supported: false,
        runtime: 'tauri_windows',
        printers: [],
        error: err instanceof Error ? err.message : 'Failed to inspect Windows printers.',
      };
    }
  }

  if (businessId) {
    try {
      const res = await apiClient.getServerPrinters(businessId);
      return {
        supported: res.supported,
        runtime: res.supported ? 'server_windows' : 'browser',
        printers: res.printers ?? [],
        reason: res.reason,
        error: res.error,
      };
    } catch (err) {
      return {
        supported: false,
        runtime: 'browser',
        printers: [],
        error: err instanceof Error ? err.message : 'Failed to query server printers.',
      };
    }
  }

  return {
    supported: false,
    runtime: 'browser',
    printers: [],
    reason: 'Direct Windows printer discovery requires running the Windows desktop build.',
  };
}

export async function queryPrinterStatus(printerName: string): Promise<{
  status: string;
  isOnline: boolean;
  detail: string;
}> {
  if (!printerName.trim()) {
    return { status: 'Not configured', isOnline: false, detail: 'No printer selected.' };
  }

  if (isTauriDesktop()) {
    try {
      const res = await invoke<{
        printerName: string;
        status: string;
        isOnline: boolean;
        detail: string;
      }>('get_printer_status', { printerName });
      return res;
    } catch (err) {
      return {
        status: 'Unavailable',
        isOnline: false,
        detail: err instanceof Error ? err.message : 'Printer status query failed.',
      };
    }
  }

  return {
    status: 'Configured',
    isOnline: true,
    detail: 'Windows Spooler status inspection is available in the Tauri Windows app.',
  };
}

export function resolvePrinterStatus(
  settings: ReceiptPrinterSettings,
  installedPrinters: InstalledPrinterInfo[],
  isPrintingNow: boolean,
  lastPrintError: string | null
): { status: HardwareConnectionStatus; detail: string } {
  if (isPrintingNow) {
    return { status: 'Printing', detail: 'Sending print job to configured printer...' };
  }
  if (lastPrintError) {
    return { status: 'Printing failed', detail: lastPrintError };
  }

  if (settings.printMethod === 'network_escpos') {
    if (!settings.networkHost.trim()) {
      return {
        status: 'Not configured',
        detail: 'Enter a LAN thermal printer IP address or hostname.',
      };
    }
    return {
      status: 'Ready',
      detail: `LAN ESC/POS configured at ${settings.networkHost}:${settings.networkPort}`,
    };
  }

  if (settings.printMethod === 'system_dialog') {
    return {
      status: 'Ready',
      detail: 'System print / PDF dialog ready.',
    };
  }

  if (!settings.defaultPrinterName.trim()) {
    return {
      status: 'Not configured',
      detail: 'Select a default Windows printer for direct receipt printing.',
    };
  }

  if (installedPrinters.length > 0) {
    const match = installedPrinters.find(
      (p) => p.name.toLowerCase() === settings.defaultPrinterName.trim().toLowerCase()
    );
    if (!match) {
      return {
        status: 'Unavailable',
        detail: `Configured printer "${settings.defaultPrinterName}" is not currently installed.`,
      };
    }
    if (!match.isOnline) {
      return {
        status: 'Unavailable',
        detail: `${match.name} reports "${match.status}" (${match.portName || 'Windows Spooler'}).`,
      };
    }
    return {
      status: 'Connected',
      detail: `${match.name} (${match.status} • ${match.connectionType.toUpperCase()})`,
    };
  }

  return {
    status: isTauriDesktop() ? 'Unavailable' : 'Ready',
    detail: isTauriDesktop()
      ? `No local Windows printer found matching "${settings.defaultPrinterName}".`
      : `Configured "${settings.defaultPrinterName}" (${settings.paperWidth}).`,
  };
}

export async function dispatchHardwarePrint(params: {
  businessId: string;
  settings: ReceiptPrinterSettings;
  receiptInput: EscposReceiptPayloadInput;
  copies?: number;
  onSystemPrintFallback?: () => Promise<void> | void;
}): Promise<{ printerUsed: string; methodUsed: ReceiptPrinterSettings['printMethod'] }> {
  const { businessId, settings, receiptInput } = params;
  const copies = Math.max(1, Math.min(5, Math.round(params.copies ?? settings.copies ?? 1)));
  const lockKey =
    settings.printMethod === 'network_escpos'
      ? `net:${settings.networkHost}:${settings.networkPort}`
      : `win:${settings.defaultPrinterName || 'system'}`;

  return withPrinterLock(lockKey, async () => {

    if (receiptInput.paperWidth === 'A4' || settings.printMethod === 'system_dialog') {
      if (isTauriDesktop() && settings.printMethod === 'windows_driver' && settings.defaultPrinterName) {
        const lines = formatReceiptTextLines(receiptInput);
        await invoke('print_windows_document', {
          request: {
            printerName: settings.defaultPrinterName,
            documentTitle: `${receiptInput.documentTitle} ${receiptInput.documentNumber}`,
            lines,
            paperWidth: receiptInput.paperWidth,
            fontSize: receiptInput.fontSize ?? 'normal',
            copies,
          },
        });
        return {
          printerUsed: settings.defaultPrinterName,
          methodUsed: 'windows_driver',
        };
      }

      if (params.onSystemPrintFallback) {
        await params.onSystemPrintFallback();
        return {
          printerUsed: settings.defaultPrinterName || 'System Print Dialog',
          methodUsed: 'system_dialog',
        };
      }
      if (typeof window !== 'undefined' && typeof window.print === 'function') {
        window.print();
        return {
          printerUsed: 'System Print Dialog',
          methodUsed: 'system_dialog',
        };
      }
      throw new Error('System print dialog is unavailable in this environment.');
    }

    if (settings.printMethod === 'network_escpos') {
      const host = settings.networkHost.trim();
      const port = settings.networkPort || 9100;
      if (!host) {
        throw new Error('LAN thermal printer IP address is not configured.');
      }
      const bytes = buildEscposReceiptBytes(receiptInput);
      const payloadBase64 = bytesToBase64(bytes);

      if (isTauriDesktop()) {
        await invoke('print_network_escpos', {
          host,
          port,
          payloadBase64,
          copies,
        });
      } else {
        await apiClient.printServerEscpos(businessId, {
          targetType: 'network',
          host,
          port,
          copies,
          payloadBase64,
        });
      }
      return {
        printerUsed: `${host}:${port}`,
        methodUsed: 'network_escpos',
      };
    }

    if (settings.printMethod === 'windows_raw_escpos') {
      const printerName = settings.defaultPrinterName.trim();
      if (!printerName) {
        throw new Error('No default Windows thermal printer selected.');
      }
      const bytes = buildEscposReceiptBytes(receiptInput);
      const payloadBase64 = bytesToBase64(bytes);

      if (isTauriDesktop()) {
        await invoke('print_raw_escpos', {
          printerName,
          payloadBase64,
          copies,
        });
      } else {
        await apiClient.printServerEscpos(businessId, {
          targetType: 'windows_raw',
          printerName,
          copies,
          payloadBase64,
        });
      }
      return {
        printerUsed: printerName,
        methodUsed: 'windows_raw_escpos',
      };
    }

    const printerName = settings.defaultPrinterName.trim();
    if (isTauriDesktop()) {
      if (!printerName) {
        throw new Error('No default Windows printer configured in Hardware & Devices settings.');
      }
      const lines = formatReceiptTextLines(receiptInput);
      await invoke('print_windows_document', {
        request: {
          printerName,
          documentTitle: `${receiptInput.documentTitle} ${receiptInput.documentNumber}`,
          lines,
          paperWidth: receiptInput.paperWidth,
          fontSize: receiptInput.fontSize ?? 'normal',
          copies,
        },
      });
      return {
        printerUsed: printerName,
        methodUsed: 'windows_driver',
      };
    }

    if (params.onSystemPrintFallback) {
      await params.onSystemPrintFallback();
      return {
        printerUsed: printerName || 'System Print Dialog',
        methodUsed: 'system_dialog',
      };
    }

    throw new Error(
      'Direct Windows spooler driver printing requires the Windows desktop app or System Print Dialog.'
    );
  });
}
