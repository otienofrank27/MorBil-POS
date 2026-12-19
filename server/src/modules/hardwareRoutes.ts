import { execFile } from 'node:child_process';
import dns from 'node:dns/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { promisify } from 'node:util';
import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { createAuthMiddleware } from '../middleware/authMiddleware.ts';
import { recordAuditLog } from '../services/auditService.ts';
import { newId } from '../services/security.ts';

const execFileAsync = promisify(execFile);

export interface BarcodeScannerSettingsDto {
  hidEnabled: boolean;
  suffixMode: 'Enter' | 'Tab' | 'EnterOrTab';
  maxInterKeyDelayMs: number;
  minBarcodeLength: number;
  duplicateCooldownMs: number;
  cameraEnabled: boolean;
  preferredCameraDeviceId: string;
  continuousCameraScan: boolean;
  beepOnScan: boolean;
}

export interface ReceiptPrinterSettingsDto {
  defaultPrinterName: string;
  printMethod: 'windows_driver' | 'windows_raw_escpos' | 'network_escpos' | 'system_dialog';
  paperWidth: '58mm' | '80mm' | 'A4';
  autoPrintAfterPayment: boolean;
  copies: number;
  openCashDrawer: boolean;
  networkHost: string;
  networkPort: number;
  businessLogoDataUrl: string;
  showLogo: boolean;
  showContactDetails: boolean;
  showTaxPin: boolean;
  showFiscalInformation: boolean;
  showCashier: boolean;
  showCustomer: boolean;
  showDiscounts: boolean;
  showTaxBreakdown: boolean;
  showPaymentDetails: boolean;
  showAmountReceived: boolean;
  showChange: boolean;
  headerAlignment: 'left' | 'center' | 'right';
  fontSize: 'small' | 'normal' | 'large';
  duplicateMarking: 'reprint' | 'duplicate' | 'copy' | 'none';
  returnPolicyText: string;
}

export interface InstalledPrinterDto {
  name: string;
  driverName: string;
  portName: string;
  status: string;
  isDefault: boolean;
  isOnline: boolean;
  isShared: boolean;
  connectionType: 'usb' | 'bluetooth' | 'network' | 'virtual' | 'unknown';
}

const DEFAULT_SCANNER_SETTINGS: BarcodeScannerSettingsDto = {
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

const DEFAULT_PRINTER_SETTINGS: ReceiptPrinterSettingsDto = {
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

const MAX_LOGO_DATA_URL_LENGTH = 512 * 1024;
const MAX_ESCPOS_PAYLOAD_BYTES = 256 * 1024;
const LOGO_DATA_URL_REGEX = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/;
const HOSTNAME_OR_IP_REGEX = /^[A-Za-z0-9.\-:[\]]{1,128}$/;

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' ? Math.round(val) : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function sanitizeScannerSettings(raw: unknown): BarcodeScannerSettingsDto {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const suffixMode =
    obj.suffixMode === 'Enter' || obj.suffixMode === 'Tab' || obj.suffixMode === 'EnterOrTab'
      ? obj.suffixMode
      : DEFAULT_SCANNER_SETTINGS.suffixMode;

  return {
    hidEnabled:
      typeof obj.hidEnabled === 'boolean' ? obj.hidEnabled : DEFAULT_SCANNER_SETTINGS.hidEnabled,
    suffixMode,
    maxInterKeyDelayMs: clampInt(
      obj.maxInterKeyDelayMs,
      15,
      300,
      DEFAULT_SCANNER_SETTINGS.maxInterKeyDelayMs
    ),
    minBarcodeLength: clampInt(
      obj.minBarcodeLength,
      2,
      20,
      DEFAULT_SCANNER_SETTINGS.minBarcodeLength
    ),
    duplicateCooldownMs: clampInt(
      obj.duplicateCooldownMs,
      0,
      5000,
      DEFAULT_SCANNER_SETTINGS.duplicateCooldownMs
    ),
    cameraEnabled:
      typeof obj.cameraEnabled === 'boolean'
        ? obj.cameraEnabled
        : DEFAULT_SCANNER_SETTINGS.cameraEnabled,
    preferredCameraDeviceId:
      typeof obj.preferredCameraDeviceId === 'string'
        ? obj.preferredCameraDeviceId.trim().slice(0, 256)
        : '',
    continuousCameraScan:
      typeof obj.continuousCameraScan === 'boolean'
        ? obj.continuousCameraScan
        : DEFAULT_SCANNER_SETTINGS.continuousCameraScan,
    beepOnScan:
      typeof obj.beepOnScan === 'boolean' ? obj.beepOnScan : DEFAULT_SCANNER_SETTINGS.beepOnScan,
  };
}

function sanitizePrinterSettings(raw: unknown): ReceiptPrinterSettingsDto {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const printMethod =
    obj.printMethod === 'windows_driver' ||
    obj.printMethod === 'windows_raw_escpos' ||
    obj.printMethod === 'network_escpos' ||
    obj.printMethod === 'system_dialog'
      ? obj.printMethod
      : DEFAULT_PRINTER_SETTINGS.printMethod;

  const paperWidth =
    obj.paperWidth === '58mm' || obj.paperWidth === '80mm' || obj.paperWidth === 'A4'
      ? obj.paperWidth
      : DEFAULT_PRINTER_SETTINGS.paperWidth;

  const rawLogo =
    typeof obj.businessLogoDataUrl === 'string' ? obj.businessLogoDataUrl.trim() : '';
  const validLogo =
    rawLogo &&
    rawLogo.length <= MAX_LOGO_DATA_URL_LENGTH &&
    LOGO_DATA_URL_REGEX.test(rawLogo)
      ? rawLogo
      : '';

  const rawHost = typeof obj.networkHost === 'string' ? obj.networkHost.trim() : '';
  const validHost = rawHost && HOSTNAME_OR_IP_REGEX.test(rawHost) ? rawHost : '';
  const headerAlignment =
    obj.headerAlignment === 'left' || obj.headerAlignment === 'right' || obj.headerAlignment === 'center'
      ? obj.headerAlignment
      : DEFAULT_PRINTER_SETTINGS.headerAlignment;
  const fontSize =
    obj.fontSize === 'small' || obj.fontSize === 'normal' || obj.fontSize === 'large'
      ? obj.fontSize
      : DEFAULT_PRINTER_SETTINGS.fontSize;
  const duplicateMarking =
    obj.duplicateMarking === 'reprint' ||
    obj.duplicateMarking === 'duplicate' ||
    obj.duplicateMarking === 'copy' ||
    obj.duplicateMarking === 'none'
      ? obj.duplicateMarking
      : DEFAULT_PRINTER_SETTINGS.duplicateMarking;

  return {
    defaultPrinterName:
      typeof obj.defaultPrinterName === 'string'
        ? obj.defaultPrinterName.trim().slice(0, 180)
        : '',
    printMethod,
    paperWidth,
    autoPrintAfterPayment:
      typeof obj.autoPrintAfterPayment === 'boolean'
        ? obj.autoPrintAfterPayment
        : DEFAULT_PRINTER_SETTINGS.autoPrintAfterPayment,
    copies: clampInt(obj.copies, 1, 5, DEFAULT_PRINTER_SETTINGS.copies),
    openCashDrawer:
      typeof obj.openCashDrawer === 'boolean'
        ? obj.openCashDrawer
        : DEFAULT_PRINTER_SETTINGS.openCashDrawer,
    networkHost: validHost,
    networkPort: clampInt(obj.networkPort, 9100, 9109, DEFAULT_PRINTER_SETTINGS.networkPort),
    businessLogoDataUrl: validLogo,
    showLogo: typeof obj.showLogo === 'boolean' ? obj.showLogo : true,
    showContactDetails: typeof obj.showContactDetails === 'boolean' ? obj.showContactDetails : true,
    showTaxPin: typeof obj.showTaxPin === 'boolean' ? obj.showTaxPin : true,
    showFiscalInformation:
      typeof obj.showFiscalInformation === 'boolean' ? obj.showFiscalInformation : true,
    showCashier: typeof obj.showCashier === 'boolean' ? obj.showCashier : true,
    showCustomer: typeof obj.showCustomer === 'boolean' ? obj.showCustomer : true,
    showDiscounts: typeof obj.showDiscounts === 'boolean' ? obj.showDiscounts : true,
    showTaxBreakdown: typeof obj.showTaxBreakdown === 'boolean' ? obj.showTaxBreakdown : true,
    showPaymentDetails: typeof obj.showPaymentDetails === 'boolean' ? obj.showPaymentDetails : true,
    showAmountReceived: typeof obj.showAmountReceived === 'boolean' ? obj.showAmountReceived : true,
    showChange: typeof obj.showChange === 'boolean' ? obj.showChange : true,
    headerAlignment,
    fontSize,
    duplicateMarking,
    returnPolicyText:
      typeof obj.returnPolicyText === 'string' ? obj.returnPolicyText.trim().slice(0, 600) : '',
  };
}

function inferConnectionType(
  portName: string,
  driverName: string
): InstalledPrinterDto['connectionType'] {
  const port = portName.toLowerCase();
  const driver = driverName.toLowerCase();
  if (
    port.includes('pdf') ||
    port.includes('xps') ||
    port.includes('nul:') ||
    port.includes('portprompt') ||
    driver.includes('pdf') ||
    driver.includes('onenote') ||
    driver.includes('fax')
  ) {
    return 'virtual';
  }
  if (port.includes('usb')) return 'usb';
  if (port.includes('bth') || port.includes('bluetooth')) return 'bluetooth';
  if (
    port.includes('wsd') ||
    port.includes('tcp') ||
    port.includes('ip_') ||
    /^\d{1,3}(\.\d{1,3}){3}/.test(port) ||
    port.startsWith('\\\\')
  ) {
    return 'network';
  }
  return 'unknown';
}

function mapWinPrinterStatus(code: unknown): { label: string; isOnline: boolean } {
  const n = typeof code === 'number' ? code : Number(code);
  switch (n) {
    case 0:
    case 3:
      return { label: 'Ready', isOnline: true };
    case 1:
      return { label: 'Paused', isOnline: false };
    case 2:
    case 7:
      return { label: 'Error / Offline', isOnline: false };
    case 4:
      return { label: 'Printing', isOnline: true };
    case 5:
      return { label: 'Warmup', isOnline: true };
    default:
      return { label: 'Installed', isOnline: true };
  }
}

const printLocks = new Map<string, Promise<void>>();

async function withPrintLock<T>(lockKey: string, task: () => Promise<T>): Promise<T> {
  const prev = printLocks.get(lockKey) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  printLocks.set(lockKey, prev.then(() => current, () => current));
  await prev;
  try {
    return await task();
  } finally {
    release();
    if (printLocks.get(lockKey) === current) {
      printLocks.delete(lockKey);
    }
  }
}

class NetworkPrinterValidationError extends Error {}

function isUnsafeIpv4(ip: string): boolean {
  const parts = ip.split('.').map((part) => Number(part));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;

  if (a === 0 || (a === 169 && b === 254) || a >= 224) {
    return true;
  }
  return false;
}

function isUnsafeNetworkPrinterIp(rawIp: string): boolean {
  const ip = rawIp.trim().replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  const kind = net.isIP(ip);
  if (kind === 4) {
    return isUnsafeIpv4(ip);
  }
  if (kind !== 6) {
    return true;
  }

  if (ip === '::' || ip === '0:0:0:0:0:0:0:0') {
    return true;
  }

  if (ip.startsWith('::ffff:')) {
    const rest = ip.slice('::ffff:'.length);
    if (net.isIP(rest) === 4) {
      return isUnsafeIpv4(rest);
    }
    const hexParts = rest.split(':');
    if (hexParts.length === 2) {
      const hi = parseInt(hexParts[0], 16);
      const lo = parseInt(hexParts[1], 16);
      if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
        const mappedIpv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return isUnsafeIpv4(mappedIpv4);
      }
    }
    return true;
  }

  const firstSegment = parseInt(ip.split(':')[0] || '0', 16);

  if ((firstSegment & 0xffc0) === 0xfe80 || (firstSegment & 0xff00) === 0xff00) {
    return true;
  }

  return false;
}

async function resolveSafePrinterAddress(host: string): Promise<{ address: string; family: 4 | 6 }> {
  const cleanHost = host.trim().replace(/^\[|\]$/g, '');
  const ipFamily = net.isIP(cleanHost);
  if (ipFamily === 4 || ipFamily === 6) {
    if (isUnsafeNetworkPrinterIp(cleanHost)) {
      throw new NetworkPrinterValidationError(
        `Refusing connection to restricted or link-local printer address (${cleanHost}).`
      );
    }
    return { address: cleanHost, family: ipFamily };
  }

  let resolved: Array<{ address: string; family: number }>;
  try {
    resolved = await dns.lookup(cleanHost, { all: true, verbatim: true });
  } catch (err) {
    throw new NetworkPrinterValidationError(
      `Failed resolving printer hostname "${cleanHost}": ${err instanceof Error ? err.message : 'DNS error'}`
    );
  }

  if (!resolved || resolved.length === 0) {
    throw new NetworkPrinterValidationError(`No IP addresses resolved for printer host "${cleanHost}".`);
  }

  for (const entry of resolved) {
    if (isUnsafeNetworkPrinterIp(entry.address)) {
      throw new NetworkPrinterValidationError(
        `Refusing connection to restricted or link-local IP address (${entry.address}) resolved for "${cleanHost}".`
      );
    }
  }

  const primary = resolved[0];
  return {
    address: primary.address,
    family: primary.family === 6 ? 6 : 4,
  };
}

async function sendNetworkEscpos(host: string, port: number, payload: Buffer): Promise<void> {
  const target = await resolveSafePrinterAddress(host);
  return new Promise((resolve, reject) => {
    const socket = new net.Socket();
    let settled = false;

    const cleanup = (err?: Error) => {
      if (settled) return;
      settled = true;
      socket.removeAllListeners();
      socket.destroy();
      if (err) reject(err);
      else resolve();
    };

    socket.setTimeout(4000);
    socket.on('timeout', () => {
      cleanup(new Error(`Timed out connecting to printer at ${host}:${port}.`));
    });
    socket.on('error', (err) => {
      cleanup(new Error(`Network printer error (${host}:${port}): ${err.message}`));
    });
    socket.connect({ port, host: target.address, family: target.family }, () => {
      socket.write(payload, (writeErr) => {
        if (writeErr) {
          cleanup(new Error(`Failed writing ESC/POS data: ${writeErr.message}`));
          return;
        }
        socket.end(() => {
          cleanup();
        });
      });
    });
  });
}

async function sendWindowsRawEscpos(printerName: string, payload: Buffer): Promise<void> {
  if (process.platform !== 'win32') {
    throw new Error('Windows raw spooler printing requires a Windows desktop host or Tauri runtime.');
  }
  const tmpFile = path.join(os.tmpdir(), `morbil_escpos_${newId('raw')}.bin`);
  await fs.writeFile(tmpFile, payload);

  try {
    const psScript = `
$ErrorActionPreference = 'Stop'
$printerName = $env:MORBIL_PRINTER_NAME
$filePath = $env:MORBIL_TMP_FILE
if ([string]::IsNullOrWhiteSpace($printerName) -or [string]::IsNullOrWhiteSpace($filePath)) {
  throw "Printer name and spool file path are required."
}
$bytes = [System.IO.File]::ReadAllBytes($filePath)
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class MorbilRawPrint {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DOCINFOW {
    [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
    [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
    [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
  }
  [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern bool OpenPrinter(string szPrinter, out IntPtr hPrinter, IntPtr pd);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool ClosePrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", EntryPoint = "StartDocPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern int StartDocPrinter(IntPtr hPrinter, int level, [In, MarshalAs(UnmanagedType.LPStruct)] DOCINFOW di);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool EndDocPrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool StartPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool EndPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", SetLastError = true)]
  public static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, int dwCount, out int dwWritten);
}
"@
$hPrinter = [IntPtr]::Zero
if (-not [MorbilRawPrint]::OpenPrinter($printerName, [ref]$hPrinter, [IntPtr]::Zero)) {
  throw "Could not open Windows printer '$printerName'."
}
try {
  $di = New-Object MorbilRawPrint+DOCINFOW
  $di.pDocName = "MorBil POS Receipt"
  $di.pDataType = "RAW"
  if ([MorbilRawPrint]::StartDocPrinter($hPrinter, 1, $di) -le 0) {
    throw "StartDocPrinter failed."
  }
  try {
    if (-not [MorbilRawPrint]::StartPagePrinter($hPrinter)) {
      throw "StartPagePrinter failed."
    }
    try {
      $ptr = [System.Runtime.InteropServices.Marshal]::AllocHGlobal($bytes.Length)
      try {
        [System.Runtime.InteropServices.Marshal]::Copy($bytes, 0, $ptr, $bytes.Length)
        $written = 0
        if (-not [MorbilRawPrint]::WritePrinter($hPrinter, $ptr, $bytes.Length, [ref]$written)) {
          throw "WritePrinter failed."
        }
      } finally {
        [System.Runtime.InteropServices.Marshal]::FreeHGlobal($ptr)
      }
    } finally {
      [MorbilRawPrint]::EndPagePrinter($hPrinter) | Out-Null
    }
  } finally {
    [MorbilRawPrint]::EndDocPrinter($hPrinter) | Out-Null
  }
} finally {
  [MorbilRawPrint]::ClosePrinter($hPrinter) | Out-Null
}
`;
    const safeEnv: Record<string, string> = {
      MORBIL_PRINTER_NAME: printerName,
      MORBIL_TMP_FILE: tmpFile,
    };
    for (const key of [
      'SystemRoot',
      'WINDIR',
      'ComSpec',
      'PATH',
      'Path',
      'TEMP',
      'TMP',
      'USERPROFILE',
      'APPDATA',
      'LOCALAPPDATA',
    ]) {
      const value = process.env[key];
      if (typeof value === 'string' && value.length > 0) {
        safeEnv[key] = value;
      }
    }

    await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
      {
        timeout: 10000,
        env: safeEnv,
      }
    );
  } finally {
    await fs.unlink(tmpFile).catch(() => undefined);
  }
}

export function createHardwareRouter(db: DatabaseSync): Router {
  const router = Router();
  const { requireAuth, requireBusinessPermission } = createAuthMiddleware(db);

  router.use(requireAuth);

  router.get(
    '/:businessId/hardware/settings',
    requireBusinessPermission('view_records'),
    (req, res) => {
      const { businessId } = req.params;
      const requestedBranchId =
        typeof req.query.branchId === 'string' && req.query.branchId.trim()
          ? req.query.branchId.trim()
          : null;

      if (requestedBranchId) {
        const branchExists = db
          .prepare('SELECT id FROM branches WHERE id = ? AND business_id = ?')
          .get(requestedBranchId, businessId) as { id: string } | undefined;
        if (!branchExists) {
          res.status(404).json({ error: 'Branch not found in this business.' });
          return;
        }
      }

      const branchScopeKey = requestedBranchId ? `branch:${requestedBranchId}` : 'business_default';
      let row = db
        .prepare(`
          SELECT branch_id, scope_key, scanner_settings_json, printer_settings_json, updated_at
          FROM hardware_settings
          WHERE business_id = ? AND scope_key = ?
          LIMIT 1
        `)
        .get(businessId, branchScopeKey) as
        | {
            branch_id: string | null;
            scope_key: string;
            scanner_settings_json: string;
            printer_settings_json: string;
            updated_at: string;
          }
        | undefined;

      if (!row && requestedBranchId) {
        row = db
          .prepare(`
            SELECT branch_id, scope_key, scanner_settings_json, printer_settings_json, updated_at
            FROM hardware_settings
            WHERE business_id = ? AND scope_key = 'business_default'
            LIMIT 1
          `)
          .get(businessId) as typeof row;
      }

      let parsedScanner: unknown = {};
      let parsedPrinter: unknown = {};
      if (row) {
        try {
          parsedScanner = JSON.parse(row.scanner_settings_json || '{}');
        } catch {
          parsedScanner = {};
        }
        try {
          parsedPrinter = JSON.parse(row.printer_settings_json || '{}');
        } catch {
          parsedPrinter = {};
        }
      }

      res.json({
        branchId: row?.branch_id ?? requestedBranchId,
        scopeKey: row?.scope_key ?? branchScopeKey,
        scanner: sanitizeScannerSettings(parsedScanner),
        printer: sanitizePrinterSettings(parsedPrinter),
        updatedAt: row?.updated_at ?? null,
      });
    }
  );

  router.put(
    '/:businessId/hardware/settings',
    requireBusinessPermission('change_business_settings'),
    (req, res) => {
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const branchId =
        typeof body?.branchId === 'string' && body.branchId.trim() ? body.branchId.trim() : null;

      if (branchId) {
        const branchExists = db
          .prepare('SELECT id FROM branches WHERE id = ? AND business_id = ?')
          .get(branchId, businessId) as { id: string } | undefined;
        if (!branchExists) {
          res.status(404).json({ error: 'Branch not found in this business.' });
          return;
        }
      }

      if (body?.printer && typeof body.printer === 'object') {
        const rawLogo = (body.printer as Record<string, unknown>).businessLogoDataUrl;
        if (typeof rawLogo === 'string' && rawLogo.trim()) {
          if (rawLogo.trim().length > MAX_LOGO_DATA_URL_LENGTH) {
            res.status(400).json({ error: 'Receipt business logo must be 512KB or smaller.' });
            return;
          }
          if (!LOGO_DATA_URL_REGEX.test(rawLogo.trim())) {
            res.status(400).json({
              error: 'Receipt business logo must be a valid PNG, JPEG, or WebP base64 image.',
            });
            return;
          }
        }
        const rawHost = (body.printer as Record<string, unknown>).networkHost;
        if (typeof rawHost === 'string' && rawHost.trim() && !HOSTNAME_OR_IP_REGEX.test(rawHost.trim())) {
          res.status(400).json({ error: 'Network printer host contains invalid characters.' });
          return;
        }
      }

      const scanner = sanitizeScannerSettings(body?.scanner);
      const printer = sanitizePrinterSettings(body?.printer);
      const scopeKey = branchId ? `branch:${branchId}` : 'business_default';
      const now = new Date().toISOString();

      db.prepare(`
        INSERT INTO hardware_settings (
          id, business_id, branch_id, scope_key, scanner_settings_json, printer_settings_json, updated_by_user_id, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(business_id, scope_key) DO UPDATE SET
          branch_id = excluded.branch_id,
          scanner_settings_json = excluded.scanner_settings_json,
          printer_settings_json = excluded.printer_settings_json,
          updated_by_user_id = excluded.updated_by_user_id,
          updated_at = excluded.updated_at
      `).run(
        newId('hws'),
        businessId,
        branchId,
        scopeKey,
        JSON.stringify(scanner),
        JSON.stringify(printer),
        req.authUser!.id,
        now
      );

      recordAuditLog(db, {
        businessId,
        actorUserId: req.authUser!.id,
        action: 'hardware.settings_updated',
        entityType: 'hardware_settings',
        entityId: scopeKey,
        metadata: {
          branchId,
          defaultPrinterName: printer.defaultPrinterName,
          printMethod: printer.printMethod,
          paperWidth: printer.paperWidth,
        },
      });

      res.json({
        branchId,
        scopeKey,
        scanner,
        printer,
        updatedAt: now,
      });
    }
  );

  router.get(
    '/:businessId/hardware/printers',
    requireBusinessPermission('view_records'),
    async (_req, res) => {
      if (process.platform !== 'win32') {
        res.json({
          supported: false,
          platform: process.platform,
          printers: [] as InstalledPrinterDto[],
          reason:
            'Host OS is not Windows. Run the MorBil POS Windows desktop application (Tauri) or Windows host to enumerate installed Windows printers.',
        });
        return;
      }

      try {
        const { stdout } = await execFileAsync(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            `Get-Printer | Select-Object Name,DriverName,PortName,PrinterStatus,Default,Shared | ConvertTo-Json -Compress`,
          ],
          { timeout: 6000 }
        );
        const trimmed = stdout.trim();
        if (!trimmed) {
          res.json({ supported: true, platform: 'win32', printers: [] });
          return;
        }
        const parsed = JSON.parse(trimmed) as
          | Record<string, unknown>
          | Array<Record<string, unknown>>;
        const list = Array.isArray(parsed) ? parsed : [parsed];
        const printers: InstalledPrinterDto[] = list
          .filter((item) => item && typeof item.Name === 'string' && item.Name.trim())
          .map((item) => {
            const name = String(item.Name).trim();
            const driverName = typeof item.DriverName === 'string' ? item.DriverName : '';
            const portName = typeof item.PortName === 'string' ? item.PortName : '';
            const statusInfo = mapWinPrinterStatus(item.PrinterStatus);
            return {
              name,
              driverName,
              portName,
              status: statusInfo.label,
              isDefault: Boolean(item.Default),
              isOnline: statusInfo.isOnline,
              isShared: Boolean(item.Shared),
              connectionType: inferConnectionType(portName, driverName),
            };
          });

        res.json({
          supported: true,
          platform: 'win32',
          printers,
        });
      } catch (err) {
        console.error('Windows printer discovery failed:', err);
        res.status(502).json({
          supported: true,
          platform: 'win32',
          printers: [],
          error: 'Failed to query Windows printers. Check the Windows Print Spooler and permissions.',
        });
      }
    }
  );

  router.post(
    '/:businessId/hardware/print-escpos',
    requireBusinessPermission('create_records'),
    async (req, res) => {
      const body = req.body as Record<string, unknown> | undefined;
      const targetType =
        body?.targetType === 'network' || body?.targetType === 'windows_raw'
          ? body.targetType
          : null;

      if (!targetType) {
        res.status(400).json({ error: 'targetType must be "network" or "windows_raw".' });
        return;
      }

      const payloadBase64 = typeof body?.payloadBase64 === 'string' ? body.payloadBase64.trim() : '';
      if (!payloadBase64 || payloadBase64.length > MAX_ESCPOS_PAYLOAD_BYTES * 2) {
        res.status(400).json({ error: 'Invalid or oversized ESC/POS payload.' });
        return;
      }

      const payload = Buffer.from(payloadBase64, 'base64');
      if (payload.length === 0 || payload.length > MAX_ESCPOS_PAYLOAD_BYTES) {
        res.status(400).json({ error: 'ESC/POS payload is empty or exceeds 256KB.' });
        return;
      }

      const copies = clampInt(body?.copies, 1, 5, 1);

      try {
        if (targetType === 'network') {
          const host = typeof body?.host === 'string' ? body.host.trim() : '';
          const port = clampInt(body?.port, 9100, 9109, 9100);
          if (!host || !HOSTNAME_OR_IP_REGEX.test(host)) {
            res.status(400).json({ error: 'A valid LAN printer IP address or hostname is required.' });
            return;
          }
          await withPrintLock(`tcp:${host}:${port}`, async () => {
            for (let i = 0; i < copies; i += 1) {
              await sendNetworkEscpos(host, port, payload);
            }
          });
          res.json({ ok: true, targetType, target: `${host}:${port}`, bytesSent: payload.length * copies });
          return;
        }

        const printerName = typeof body?.printerName === 'string' ? body.printerName.trim() : '';
        if (!printerName || printerName.length > 180) {
          res.status(400).json({ error: 'A valid Windows printer name is required.' });
          return;
        }
        await withPrintLock(`win:${printerName}`, async () => {
          for (let i = 0; i < copies; i += 1) {
            await sendWindowsRawEscpos(printerName, payload);
          }
        });
        res.json({ ok: true, targetType, target: printerName, bytesSent: payload.length * copies });
      } catch (err) {
        const status = err instanceof NetworkPrinterValidationError ? 400 : 502;
        res.status(status).json({
          error: err instanceof Error ? err.message : 'Failed to send ESC/POS print job.',
        });
      }
    }
  );

  router.get(
    '/:businessId/hardware/print-logs',
    requireBusinessPermission('view_records'),
    (req, res) => {
      const { businessId } = req.params;
      const limit = clampInt(req.query.limit, 1, 200, 50);
      const rows = db
        .prepare(`
          SELECT
            id, branch_id, document_type, document_id, document_number,
            printer_name, print_method, paper_width, copies, status, error_message, created_at
          FROM receipt_print_logs
          WHERE business_id = ?
          ORDER BY created_at DESC
          LIMIT ?
        `)
        .all(businessId, limit) as Array<{
        id: string;
        branch_id: string | null;
        document_type: string;
        document_id: string | null;
        document_number: string;
        printer_name: string;
        print_method: string;
        paper_width: string;
        copies: number;
        status: string;
        error_message: string;
        created_at: string;
      }>;

      res.json({
        logs: rows.map((r) => ({
          id: r.id,
          branchId: r.branch_id,
          documentType: r.document_type,
          documentId: r.document_id,
          documentNumber: r.document_number,
          printerName: r.printer_name,
          printMethod: r.print_method,
          paperWidth: r.paper_width,
          copies: r.copies,
          status: r.status,
          errorMessage: r.error_message,
          createdAt: r.created_at,
        })),
      });
    }
  );

  router.post(
    '/:businessId/hardware/print-logs',
    requireBusinessPermission('create_records'),
    (req, res) => {
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;

      const validDocTypes = new Set([
        'sale',
        'refund',
        'credit',
        'quotation',
        'invoice',
        'test',
        'label',
      ]);
      const documentType =
        typeof body?.documentType === 'string' && validDocTypes.has(body.documentType)
          ? body.documentType
          : 'sale';
      const documentId =
        typeof body?.documentId === 'string' && body.documentId.trim()
          ? body.documentId.trim().slice(0, 120)
          : null;
      const documentNumber =
        typeof body?.documentNumber === 'string' ? body.documentNumber.trim().slice(0, 80) : '';
      const branchId =
        typeof body?.branchId === 'string' && body.branchId.trim() ? body.branchId.trim() : null;
      const printerName =
        typeof body?.printerName === 'string' ? body.printerName.trim().slice(0, 180) : '';
      const printMethod =
        typeof body?.printMethod === 'string'
          ? body.printMethod.trim().slice(0, 40)
          : 'windows_driver';
      const paperWidth =
        body?.paperWidth === '58mm' || body?.paperWidth === '80mm' || body?.paperWidth === 'A4'
          ? body.paperWidth
          : '80mm';
      const copies = clampInt(body?.copies, 1, 5, 1);
      const status = body?.status === 'failed' ? 'failed' : 'printed';
      const errorMessage =
        typeof body?.errorMessage === 'string' ? body.errorMessage.trim().slice(0, 500) : '';
      const now = new Date().toISOString();
      const id = newId('rpl');

      let validBranchId: string | null = null;
      if (branchId) {
        const b = db
          .prepare('SELECT id FROM branches WHERE id = ? AND business_id = ?')
          .get(branchId, businessId) as { id: string } | undefined;
        if (b) validBranchId = b.id;
      }

      db.prepare(`
        INSERT INTO receipt_print_logs (
          id, business_id, branch_id, document_type, document_id, document_number,
          printer_name, print_method, paper_width, copies, status, error_message, printed_by_user_id, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        businessId,
        validBranchId,
        documentType,
        documentId,
        documentNumber,
        printerName,
        printMethod,
        paperWidth,
        copies,
        status,
        errorMessage,
        req.authUser!.id,
        now
      );

      res.status(201).json({
        log: {
          id,
          branchId: validBranchId,
          documentType,
          documentId,
          documentNumber,
          printerName,
          printMethod,
          paperWidth,
          copies,
          status,
          errorMessage,
          createdAt: now,
        },
      });
    }
  );

  return router;
}
