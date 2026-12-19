import type {
  BusinessProfile,
  PosHeldCartRecord,
  ReceiptDocumentType,
  ReceiptPaperWidth,
  ReceiptPrinterSettings,
  SaleRecord,
  SaleRefundRecord,
} from '../../types/pos';
import { formatMinorUnits as formatMoney } from '../../utils/currency';
import { apiClient } from '../apiClient';
import {
  dispatchHardwarePrint,
  type EscposReceiptPayloadInput,
} from './printerService';

export interface PrintableDocumentContext {
  businessId: string;
  businessProfile: BusinessProfile | null;
  branchName?: string;
  currencyCode: string;
  settings: ReceiptPrinterSettings;
  paperWidthOverride?: ReceiptPaperWidth;
  copiesOverride?: number;
  onSystemPrintFallback?: () => Promise<void> | void;
}

export interface PrintExecutionResult {
  ok: boolean;
  documentType: ReceiptDocumentType;
  documentNumber: string;
  printerUsed: string;
  error?: string;
  warning?: string;
}

function buildContactLines(
  profile: BusinessProfile | null,
  settings: ReceiptPrinterSettings
): string[] {
  if (!profile) return [];
  const lines: string[] = [];
  if (settings.showContactDetails && profile.address) lines.push(profile.address);
  if (settings.showContactDetails) {
    const contactParts = [profile.phone, profile.email].filter(Boolean);
    if (contactParts.length > 0) lines.push(contactParts.join(' | '));
  }
  if (settings.showTaxPin && profile.taxId) lines.push(`Tax PIN: ${profile.taxId}`);
  return lines;
}

function receiptFooter(profile: BusinessProfile | null, settings: ReceiptPrinterSettings): string {
  const parts = [profile?.receiptFooter, settings.returnPolicyText].filter((value) => value?.trim());
  return parts.join('\n') || 'Thank you for your business.';
}

function duplicateLabel(settings: ReceiptPrinterSettings): string {
  switch (settings.duplicateMarking) {
    case 'duplicate':
      return ' (DUPLICATE)';
    case 'copy':
      return ' (COPY)';
    case 'none':
      return '';
    default:
      return ' (REPRINT)';
  }
}

export function verifySalePaymentsSafeForPaidReceipt(sale: SaleRecord): {
  safe: boolean;
  reason?: string;
} {
  if (!sale.payments || sale.payments.length === 0) {
    if (sale.creditDueMinor > 0 && sale.paidMinor === 0) {
      return { safe: true };
    }
    return {
      safe: false,
      reason: 'Payment has not been verified yet. Receipt cannot be marked as paid.',
    };
  }

  const unverified = sale.payments.find(
    (p) => p.status === 'pending' || p.status === 'failed'
  );
  if (unverified) {
    return {
      safe: false,
      reason: `Payment (${unverified.method.toUpperCase()}) is "${unverified.status}". Confirm payment completion before printing a paid receipt.`,
    };
  }
  return { safe: true };
}

export function buildSaleEscposInput(
  sale: SaleRecord,
  ctx: PrintableDocumentContext,
  docType: 'sale' | 'invoice' | 'credit' = 'sale',
  isReprint = false
): EscposReceiptPayloadInput {
  const paperWidth = ctx.paperWidthOverride ?? ctx.settings.paperWidth;
  const currency = sale.currencyCode || ctx.currencyCode;

  let documentTitle = 'CASH SALE RECEIPT';
  if (docType === 'invoice') documentTitle = 'CUSTOMER INVOICE';
  else if (docType === 'credit' || sale.creditDueMinor > 0) documentTitle = 'CREDIT / SPLIT RECEIPT';
  if (isReprint) documentTitle += duplicateLabel(ctx.settings);

  const summaryLines: EscposReceiptPayloadInput['summaryLines'] = [
    { label: 'Subtotal:', value: formatMoney(sale.subtotalMinor, currency) },
  ];
  const discountTotal = sale.itemDiscountTotalMinor + sale.cartDiscountMinor;
  if (ctx.settings.showDiscounts && discountTotal > 0) {
    summaryLines.push({
      label: 'Discounts:',
      value: `-${formatMoney(discountTotal, currency)}`,
    });
  }
  if (sale.serviceChargeMinor > 0) {
    summaryLines.push({
      label: 'Service Charge:',
      value: formatMoney(sale.serviceChargeMinor, currency),
    });
  }
  const taxByCategory = new Map<string, number>();
  for (const item of sale.items) {
    taxByCategory.set(
      item.taxCategory,
      (taxByCategory.get(item.taxCategory) ?? 0) + item.taxMinor
    );
  }
  if (ctx.settings.showTaxBreakdown) {
    for (const [category, amountMinor] of taxByCategory) {
      const item = sale.items.find((line) => line.taxCategory === category);
      const rate = item ? `${(item.taxRateBps / 100).toFixed(2)}%` : '';
      const label =
        category === 'standard'
          ? `VAT ${rate}`
          : category === 'zero_rated'
            ? 'Zero-rated tax'
            : category === 'exempt'
              ? 'Exempt'
              : `Custom tax ${rate}`;
      summaryLines.push({ label, value: formatMoney(amountMinor, currency) });
    }
  }
  if (ctx.settings.showTaxBreakdown) {
    summaryLines.push({
      label: 'Tax Total:',
      value: formatMoney(sale.taxTotalMinor, currency),
    });
  }
  summaryLines.push({
    label: 'TOTAL:',
    value: formatMoney(sale.totalMinor, currency),
    emphasized: true,
  });
  if (ctx.settings.showAmountReceived && sale.paidMinor > 0) {
    summaryLines.push({
      label: 'Amount Paid:',
      value: formatMoney(sale.paidMinor, currency),
    });
  }
  if (sale.creditDueMinor > 0) {
    summaryLines.push({
      label: 'Credit Balance Due:',
      value: formatMoney(sale.creditDueMinor, currency),
    });
  }
  if (ctx.settings.showChange && sale.changeMinor > 0) {
    summaryLines.push({
      label: 'Change Given:',
      value: formatMoney(sale.changeMinor, currency),
    });
  }

  return {
    headerTitle: documentTitle,
    businessName: ctx.businessProfile?.businessName || 'MorBil POS',
    businessContactLines: buildContactLines(ctx.businessProfile, ctx.settings),
    branchName: sale.branchName || ctx.branchName || ctx.businessProfile?.branchName || '',
    documentTitle,
    documentNumber: sale.receiptNumber,
    controlUnitInvoiceNumber: ctx.settings.showFiscalInformation
      ? sale.controlUnitInvoiceNumber
      : undefined,
    qrVerificationCode: ctx.settings.showFiscalInformation ? sale.qrVerificationCode : undefined,
    dateTimeLabel: new Date(sale.createdAt).toLocaleString(),
    cashierName: ctx.settings.showCashier ? sale.cashierName || 'Cashier' : '',
    customerName: ctx.settings.showCustomer ? sale.customerName || 'Walk-in Customer' : '',
    customerPhone: ctx.settings.showCustomer ? sale.customerPhone || '' : '',
    items: sale.items.map((item) => ({
      name: item.variantName ? `${item.productName} (${item.variantName})` : item.productName,
      quantity: item.quantity,
      unitPriceFormatted: formatMoney(item.unitPriceMinor, currency),
      lineTotalFormatted: formatMoney(item.lineTotalMinor, currency),
      discountFormatted:
        ctx.settings.showDiscounts && item.discountMinor > 0
          ? formatMoney(item.discountMinor, currency)
          : undefined,
    })),
    summaryLines,
    paymentLines: ctx.settings.showPaymentDetails ? sale.payments.map((p) => ({
      label: p.method.replace('_', ' ').toUpperCase(),
      value: formatMoney(p.baseEquivalentMinor, currency),
      reference: p.referenceCode || undefined,
    })) : [],
    footerText: receiptFooter(ctx.businessProfile, ctx.settings),
    paperWidth,
    headerAlignment: ctx.settings.headerAlignment,
    fontSize: ctx.settings.fontSize,
    openCashDrawer: ctx.settings.openCashDrawer && !isReprint && docType === 'sale',
  };
}

export function buildQuotationEscposInput(
  record: PosHeldCartRecord,
  ctx: PrintableDocumentContext
): EscposReceiptPayloadInput {
  const paperWidth = ctx.paperWidthOverride ?? ctx.settings.paperWidth;
  const subtotalMinor = record.items.reduce(
    (sum, item) => sum + item.quantity * item.unitPriceMinor,
    0
  );

  return {
    headerTitle: record.recordType === 'quotation' ? 'CUSTOMER QUOTATION' : 'HELD ORDER SLIP',
    businessName: ctx.businessProfile?.businessName || 'MorBil POS',
    businessContactLines: buildContactLines(ctx.businessProfile, ctx.settings),
    branchName: record.branchName || ctx.branchName || '',
    documentTitle: record.recordType === 'quotation' ? 'QUOTATION (UNPAID)' : 'HELD ORDER',
    documentNumber: record.referenceNumber,
    dateTimeLabel: new Date(record.createdAt).toLocaleString(),
    cashierName: record.cashierName || 'Staff',
    customerName: record.customerName || 'Walk-in Customer',
    customerPhone: record.customerPhone || '',
    items: record.items.map((item) => ({
      name: item.variantName ? `${item.productName} (${item.variantName})` : item.productName,
      quantity: item.quantity,
      unitPriceFormatted: formatMoney(item.unitPriceMinor, ctx.currencyCode),
      lineTotalFormatted: formatMoney(
        Math.max(0, item.quantity * item.unitPriceMinor - item.discountMinor),
        ctx.currencyCode
      ),
      discountFormatted:
        item.discountMinor > 0 ? formatMoney(item.discountMinor, ctx.currencyCode) : undefined,
    })),
    summaryLines: [
      { label: 'Subtotal:', value: formatMoney(subtotalMinor, ctx.currencyCode) },
      ...(record.cartDiscountMinor > 0
        ? [
            {
              label: 'Cart Discount:',
              value: `-${formatMoney(record.cartDiscountMinor, ctx.currencyCode)}`,
            },
          ]
        : []),
      ...(record.serviceChargeMinor > 0
        ? [
            {
              label: 'Service Charge:',
              value: formatMoney(record.serviceChargeMinor, ctx.currencyCode),
            },
          ]
        : []),
      {
        label: 'QUOTED TOTAL:',
        value: formatMoney(record.totalMinor, ctx.currencyCode),
        emphasized: true,
      },
    ],
    paymentLines: [
      {
        label: 'Status',
        value: 'QUOTATION / NOT PAID',
        reference: record.validUntil
          ? `Valid until ${new Date(record.validUntil).toLocaleDateString()}`
          : undefined,
      },
    ],
    footerText: receiptFooter(ctx.businessProfile, ctx.settings),
    paperWidth,
    headerAlignment: ctx.settings.headerAlignment,
    fontSize: ctx.settings.fontSize,
    openCashDrawer: false,
  };
}

export function buildRefundEscposInput(
  sale: SaleRecord,
  refund: SaleRefundRecord,
  ctx: PrintableDocumentContext
): EscposReceiptPayloadInput {
  const paperWidth = ctx.paperWidthOverride ?? ctx.settings.paperWidth;
  const currency = sale.currencyCode || ctx.currencyCode;

  return {
    headerTitle: 'REFUND RECEIPT',
    businessName: ctx.businessProfile?.businessName || 'MorBil POS',
    businessContactLines: buildContactLines(ctx.businessProfile, ctx.settings),
    branchName: sale.branchName || ctx.branchName || '',
    documentTitle: refund.refundType === 'exchange' ? 'EXCHANGE RECEIPT' : 'REFUND RECEIPT',
    documentNumber: refund.refundNumber,
    dateTimeLabel: new Date(refund.createdAt).toLocaleString(),
    cashierName: ctx.settings.showCashier ? refund.processedByName || sale.cashierName || 'Staff' : '',
    customerName: ctx.settings.showCustomer ? sale.customerName || 'Walk-in Customer' : '',
    customerPhone: ctx.settings.showCustomer ? sale.customerPhone || '' : '',
    items: [
      {
        name: `Refund against Receipt #${sale.receiptNumber}`,
        quantity: 1,
        unitPriceFormatted: formatMoney(refund.refundAmountMinor, currency),
        lineTotalFormatted: `-${formatMoney(refund.refundAmountMinor, currency)}`,
      },
    ],
    summaryLines: [
      {
        label: 'REFUND TOTAL:',
        value: `-${formatMoney(refund.refundAmountMinor, currency)}`,
        emphasized: true,
      },
      { label: 'Original Sale:', value: formatMoney(sale.totalMinor, currency) },
    ],
    paymentLines: [
      {
        label: `Refund Method (${refund.paymentMethod.toUpperCase()})`,
        value: formatMoney(refund.refundAmountMinor, currency),
        reference: refund.reason || undefined,
      },
    ],
    footerText: receiptFooter(ctx.businessProfile, ctx.settings),
    paperWidth,
    headerAlignment: ctx.settings.headerAlignment,
    fontSize: ctx.settings.fontSize,
    openCashDrawer: ctx.settings.openCashDrawer && refund.paymentMethod === 'cash',
  };
}

export function buildTestReceiptEscposInput(
  ctx: PrintableDocumentContext
): EscposReceiptPayloadInput {
  const paperWidth = ctx.paperWidthOverride ?? ctx.settings.paperWidth;
  return {
    headerTitle: 'PRINTER TEST RECEIPT',
    businessName: ctx.businessProfile?.businessName || 'MorBil POS',
    businessContactLines: buildContactLines(ctx.businessProfile, ctx.settings),
    branchName: ctx.branchName || ctx.businessProfile?.branchName || 'Main Branch',
    documentTitle: 'HARDWARE TEST RECEIPT',
    documentNumber: `TEST-${Date.now().toString().slice(-6)}`,
    dateTimeLabel: new Date().toLocaleString(),
    cashierName: ctx.settings.showCashier ? 'System Diagnostics' : '',
    customerName: ctx.settings.showCustomer ? 'Test Print Verification' : '',
    items: [
      {
        name: `Thermal Width Check (${paperWidth})`,
        quantity: 1,
        unitPriceFormatted: formatMoney(1000, ctx.currencyCode),
        lineTotalFormatted: formatMoney(1000, ctx.currencyCode),
      },
      {
        name: 'ESC/POS & Windows Spooler Alignment',
        quantity: 2,
        unitPriceFormatted: formatMoney(500, ctx.currencyCode),
        lineTotalFormatted: formatMoney(1000, ctx.currencyCode),
      },
    ],
    summaryLines: [
      { label: 'Subtotal:', value: formatMoney(2000, ctx.currencyCode) },
      ...(ctx.settings.showTaxBreakdown
        ? [{ label: 'Tax (16%):', value: formatMoney(320, ctx.currencyCode) }]
        : []),
      { label: 'TOTAL:', value: formatMoney(2320, ctx.currencyCode), emphasized: true },
      ...(ctx.settings.showAmountReceived
        ? [{ label: 'Amount Received:', value: formatMoney(2500, ctx.currencyCode) }]
        : []),
      ...(ctx.settings.showChange
        ? [{ label: 'Change Given:', value: formatMoney(180, ctx.currencyCode) }]
        : []),
    ],
    paymentLines: ctx.settings.showPaymentDetails
      ? [{ label: 'CASH', value: formatMoney(2500, ctx.currencyCode), reference: 'TEST-REF-001' }]
      : [],
    footerText: receiptFooter(ctx.businessProfile, ctx.settings) || 'Printer test completed successfully.',
    paperWidth,
    headerAlignment: ctx.settings.headerAlignment,
    fontSize: ctx.settings.fontSize,
    openCashDrawer: false,
  };
}

async function logPrintAttempt(
  businessId: string,
  payload: {
    branchId?: string | null;
    documentType: ReceiptDocumentType;
    documentId?: string | null;
    documentNumber: string;
    printerName: string;
    printMethod: ReceiptPrinterSettings['printMethod'];
    paperWidth: ReceiptPaperWidth;
    copies: number;
    status: 'printed' | 'failed';
    errorMessage?: string;
  }
): Promise<boolean> {
  try {
    await apiClient.recordPrintLog(businessId, payload);
    return true;
  } catch (error) {
    console.error(
      'Receipt print attempt could not be recorded.',
      error instanceof Error ? error.message : 'Unknown logging error.'
    );
    return false;
  }
}

export async function printSaleReceipt(
  sale: SaleRecord,
  ctx: PrintableDocumentContext,
  options: {
    documentType?: 'sale' | 'invoice' | 'credit';
    isReprint?: boolean;
    branchId?: string | null;
    copiesOverride?: number;
  } = {}
): Promise<PrintExecutionResult> {
  const docType =
    options.documentType ?? (sale.creditDueMinor > 0 ? 'credit' : 'sale');

  if (docType === 'sale' || docType === 'credit') {
    const safety = verifySalePaymentsSafeForPaidReceipt(sale);
    if (!safety.safe) {
      const logged = await logPrintAttempt(ctx.businessId, {
        branchId: options.branchId ?? sale.branchId,
        documentType: docType,
        documentId: sale.id,
        documentNumber: sale.receiptNumber,
        printerName: ctx.settings.defaultPrinterName || ctx.settings.networkHost || 'Unconfigured',
        printMethod: ctx.settings.printMethod,
        paperWidth: ctx.paperWidthOverride ?? ctx.settings.paperWidth,
        copies: options.copiesOverride ?? ctx.settings.copies,
        status: 'failed',
        errorMessage: safety.reason || 'Payment verification failed.',
      });
      return {
        ok: false,
        documentType: docType,
        documentNumber: sale.receiptNumber,
        printerUsed: ctx.settings.defaultPrinterName || 'None',
        error: safety.reason,
        ...(!logged ? { warning: 'The failed print attempt could not be recorded.' } : {}),
      };
    }
  }

  const receiptInput = buildSaleEscposInput(sale, ctx, docType, options.isReprint);
  const copies = Math.max(1, Math.min(5, options.copiesOverride ?? ctx.settings.copies ?? 1));

  try {
    const res = await dispatchHardwarePrint({
      businessId: ctx.businessId,
      settings: ctx.settings,
      receiptInput,
      copies,
      onSystemPrintFallback: ctx.onSystemPrintFallback,
    });

    const logged = await logPrintAttempt(ctx.businessId, {
      branchId: options.branchId ?? sale.branchId,
      documentType: docType,
      documentId: sale.id,
      documentNumber: sale.receiptNumber,
      printerName: res.printerUsed,
      printMethod: res.methodUsed,
      paperWidth: receiptInput.paperWidth,
      copies,
      status: 'printed',
    });

    return {
      ok: true,
      documentType: docType,
      documentNumber: sale.receiptNumber,
      printerUsed: res.printerUsed,
      ...(!logged ? { warning: 'Receipt printed, but its print attempt could not be recorded.' } : {}),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Receipt printing failed.';
    const logged = await logPrintAttempt(ctx.businessId, {
      branchId: options.branchId ?? sale.branchId,
      documentType: docType,
      documentId: sale.id,
      documentNumber: sale.receiptNumber,
      printerName: ctx.settings.defaultPrinterName || ctx.settings.networkHost || 'Unconfigured',
      printMethod: ctx.settings.printMethod,
      paperWidth: receiptInput.paperWidth,
      copies,
      status: 'failed',
      errorMessage: message,
    });
    return {
      ok: false,
      documentType: docType,
      documentNumber: sale.receiptNumber,
      printerUsed: ctx.settings.defaultPrinterName || 'Unconfigured',
      error: logged ? message : `${message} The failed print attempt could not be recorded.`,
    };
  }
}

export async function printGenericHardwareDocument(params: {
  documentType: Exclude<ReceiptDocumentType, 'sale'>;
  documentId?: string | null;
  documentNumber: string;
  branchId?: string | null;
  receiptInput: EscposReceiptPayloadInput;
  ctx: PrintableDocumentContext;
}): Promise<PrintExecutionResult> {
  const { documentType, documentId, documentNumber, branchId, receiptInput, ctx } = params;
  const copies = Math.max(1, Math.min(5, ctx.copiesOverride ?? ctx.settings.copies ?? 1));

  try {
    const res = await dispatchHardwarePrint({
      businessId: ctx.businessId,
      settings: ctx.settings,
      receiptInput,
      copies,
      onSystemPrintFallback: ctx.onSystemPrintFallback,
    });

    const logged = await logPrintAttempt(ctx.businessId, {
      branchId,
      documentType,
      documentId,
      documentNumber,
      printerName: res.printerUsed,
      printMethod: res.methodUsed,
      paperWidth: receiptInput.paperWidth,
      copies,
      status: 'printed',
    });

    return {
      ok: true,
      documentType,
      documentNumber,
      printerUsed: res.printerUsed,
      ...(!logged ? { warning: 'Document printed, but its print attempt could not be recorded.' } : {}),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Document printing failed.';
    const logged = await logPrintAttempt(ctx.businessId, {
      branchId,
      documentType,
      documentId,
      documentNumber,
      printerName: ctx.settings.defaultPrinterName || ctx.settings.networkHost || 'Unconfigured',
      printMethod: ctx.settings.printMethod,
      paperWidth: receiptInput.paperWidth,
      copies,
      status: 'failed',
      errorMessage: message,
    });
    return {
      ok: false,
      documentType,
      documentNumber,
      printerUsed: ctx.settings.defaultPrinterName || 'Unconfigured',
      error: logged ? message : `${message} The failed print attempt could not be recorded.`,
    };
  }
}
