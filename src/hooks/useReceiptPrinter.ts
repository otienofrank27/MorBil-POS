import { useCallback, useEffect, useState } from 'react';
import type {
  BusinessProfile,
  HardwareConnectionStatus,
  InstalledPrinterInfo,
  PosHeldCartRecord,
  ReceiptPaperWidth,
  ReceiptPrinterSettings,
  SaleRecord,
  SaleRefundRecord,
} from '../types/pos';
import { DEFAULT_PRINTER_SETTINGS } from '../services/hardware/hardwareSettingsService';
import {
  discoverPrinters,
  resolvePrinterStatus,
} from '../services/hardware/printerService';
import {
  buildQuotationEscposInput,
  buildRefundEscposInput,
  buildTestReceiptEscposInput,
  printGenericHardwareDocument,
  printSaleReceipt,
  type PrintExecutionResult,
} from '../services/hardware/receiptPrintService';

export interface UseReceiptPrinterOptions {
  businessId: string | null;
  businessProfile: BusinessProfile | null;
  branchName?: string;
  currencyCode: string;
  settings?: ReceiptPrinterSettings;
}

export function useReceiptPrinter(options: UseReceiptPrinterOptions) {
  const settings = options.settings ?? DEFAULT_PRINTER_SETTINGS;
  const [installedPrinters, setInstalledPrinters] = useState<InstalledPrinterInfo[]>([]);
  const [discoveryNote, setDiscoveryNote] = useState<string>('');
  const [isDiscovering, setIsDiscovering] = useState(false);
  const [isPrinting, setIsPrinting] = useState(false);
  const [lastPrintError, setLastPrintError] = useState<string | null>(null);
  const [lastPrintSuccess, setLastPrintSuccess] = useState<string | null>(null);

  const refreshPrinters = useCallback(async () => {
    if (!options.businessId) return;
    setIsDiscovering(true);
    try {
      const res = await discoverPrinters(options.businessId);
      setInstalledPrinters(res.printers);
      setDiscoveryNote(res.error || res.reason || '');
    } finally {
      setIsDiscovering(false);
    }
  }, [options.businessId]);

  useEffect(() => {
    void refreshPrinters();
  }, [refreshPrinters]);

  const statusInfo = resolvePrinterStatus(
    settings,
    installedPrinters,
    isPrinting,
    lastPrintError
  );

  const executePrintSale = useCallback(
    async (
      sale: SaleRecord,
      overrides?: {
        documentType?: 'sale' | 'invoice' | 'credit';
        isReprint?: boolean;
        paperWidth?: ReceiptPaperWidth;
        copies?: number;
        onSystemPrintFallback?: () => Promise<void> | void;
      }
    ): Promise<PrintExecutionResult> => {
      if (!options.businessId) {
        const msg = 'No active business selected for receipt printing.';
        setLastPrintError(msg);
        return {
          ok: false,
          documentType: 'sale',
          documentNumber: sale.receiptNumber,
          printerUsed: 'None',
          error: msg,
        };
      }
      setIsPrinting(true);
      setLastPrintError(null);
      setLastPrintSuccess(null);
      try {
        const res = await printSaleReceipt(
          sale,
          {
            businessId: options.businessId,
            businessProfile: options.businessProfile,
            branchName: options.branchName,
            currencyCode: options.currencyCode,
            settings,
            paperWidthOverride: overrides?.paperWidth,
            copiesOverride: overrides?.copies,
            onSystemPrintFallback: overrides?.onSystemPrintFallback,
          },
          {
            documentType: overrides?.documentType,
            isReprint: overrides?.isReprint,
            branchId: sale.branchId,
          }
        );
        if (res.ok) {
          setLastPrintSuccess(
            `Printed #${res.documentNumber} on ${res.printerUsed}.${res.warning ? ` ${res.warning}` : ''}`
          );
          if (res.warning) setLastPrintError(res.warning);
        } else {
          setLastPrintError(res.error || 'Receipt print failed.');
        }
        return res;
      } finally {
        setIsPrinting(false);
      }
    },
    [options.branchName, options.businessId, options.businessProfile, options.currencyCode, settings]
  );

  const executePrintRefund = useCallback(
    async (
      sale: SaleRecord,
      refund: SaleRefundRecord,
      paperWidth?: ReceiptPaperWidth,
      onSystemPrintFallback?: () => Promise<void> | void
    ): Promise<PrintExecutionResult> => {
      if (!options.businessId) {
        return {
          ok: false,
          documentType: 'refund',
          documentNumber: refund.refundNumber,
          printerUsed: 'None',
          error: 'No active business selected.',
        };
      }
      setIsPrinting(true);
      setLastPrintError(null);
      setLastPrintSuccess(null);
      try {
        const ctx = {
          businessId: options.businessId,
          businessProfile: options.businessProfile,
          branchName: options.branchName,
          currencyCode: options.currencyCode,
          settings,
          paperWidthOverride: paperWidth,
          onSystemPrintFallback,
        };
        const res = await printGenericHardwareDocument({
          documentType: 'refund',
          documentId: refund.id,
          documentNumber: refund.refundNumber,
          branchId: sale.branchId,
          receiptInput: buildRefundEscposInput(sale, refund, ctx),
          ctx,
        });
        if (res.ok) {
          setLastPrintSuccess(
            `Printed refund #${res.documentNumber}.${res.warning ? ` ${res.warning}` : ''}`
          );
          if (res.warning) setLastPrintError(res.warning);
        }
        else setLastPrintError(res.error || 'Refund receipt print failed.');
        return res;
      } finally {
        setIsPrinting(false);
      }
    },
    [options.branchName, options.businessId, options.businessProfile, options.currencyCode, settings]
  );

  const executePrintQuotation = useCallback(
    async (
      record: PosHeldCartRecord,
      paperWidth?: ReceiptPaperWidth,
      onSystemPrintFallback?: () => Promise<void> | void
    ): Promise<PrintExecutionResult> => {
      if (!options.businessId) {
        return {
          ok: false,
          documentType: 'quotation',
          documentNumber: record.referenceNumber,
          printerUsed: 'None',
          error: 'No active business selected.',
        };
      }
      setIsPrinting(true);
      setLastPrintError(null);
      setLastPrintSuccess(null);
      try {
        const ctx = {
          businessId: options.businessId,
          businessProfile: options.businessProfile,
          branchName: options.branchName,
          currencyCode: options.currencyCode,
          settings,
          paperWidthOverride: paperWidth,
          onSystemPrintFallback,
        };
        const res = await printGenericHardwareDocument({
          documentType: 'quotation',
          documentId: record.id,
          documentNumber: record.referenceNumber,
          branchId: record.branchId,
          receiptInput: buildQuotationEscposInput(record, ctx),
          ctx,
        });
        if (res.ok) {
          setLastPrintSuccess(
            `Printed quotation #${res.documentNumber}.${res.warning ? ` ${res.warning}` : ''}`
          );
          if (res.warning) setLastPrintError(res.warning);
        }
        else setLastPrintError(res.error || 'Quotation print failed.');
        return res;
      } finally {
        setIsPrinting(false);
      }
    },
    [options.branchName, options.businessId, options.businessProfile, options.currencyCode, settings]
  );

  const executePrintTestReceipt = useCallback(
    async (
      overrideSettings?: ReceiptPrinterSettings,
      onSystemPrintFallback?: () => Promise<void> | void
    ): Promise<PrintExecutionResult> => {
      if (!options.businessId) {
        return {
          ok: false,
          documentType: 'test',
          documentNumber: 'TEST',
          printerUsed: 'None',
          error: 'No active business selected.',
        };
      }
      const effectiveSettings = overrideSettings ?? settings;
      setIsPrinting(true);
      setLastPrintError(null);
      setLastPrintSuccess(null);
      try {
        const ctx = {
          businessId: options.businessId,
          businessProfile: options.businessProfile,
          branchName: options.branchName,
          currencyCode: options.currencyCode,
          settings: effectiveSettings,
          copiesOverride: 1,
          onSystemPrintFallback,
        };
        const receiptInput = buildTestReceiptEscposInput(ctx);
        const res = await printGenericHardwareDocument({
          documentType: 'test',
          documentId: null,
          documentNumber: receiptInput.documentNumber,
          receiptInput,
          ctx,
        });
        if (res.ok) {
          setLastPrintSuccess(
            `Test receipt printed on ${res.printerUsed} (${effectiveSettings.paperWidth}).${res.warning ? ` ${res.warning}` : ''}`
          );
          if (res.warning) setLastPrintError(res.warning);
        } else {
          setLastPrintError(res.error || 'Test receipt failed.');
        }
        return res;
      } finally {
        setIsPrinting(false);
      }
    },
    [options.branchName, options.businessId, options.businessProfile, options.currencyCode, settings]
  );

  return {
    installedPrinters,
    discoveryNote,
    isDiscovering,
    isPrinting,
    printerStatus: statusInfo.status as HardwareConnectionStatus,
    printerStatusDetail: statusInfo.detail,
    lastPrintError,
    lastPrintSuccess,
    clearPrintStatus: () => {
      setLastPrintError(null);
      setLastPrintSuccess(null);
    },
    refreshPrinters,
    executePrintSale,
    executePrintRefund,
    executePrintQuotation,
    executePrintTestReceipt,
  };
}
