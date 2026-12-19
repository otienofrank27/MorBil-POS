import React, { useEffect, useMemo, useState } from 'react';
import {
  Ban,
  Printer,
  RotateCcw,
  Search,
  ShieldAlert,
} from 'lucide-react';
import type { SaleRecord, SaleRefundRecord } from '../../types/pos';
import { formatMinorUnits } from '../../utils/currency';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';

interface ReceiptsRefundsTabProps {
  sales: SaleRecord[];
  currencyCode: string;
  canProcessRefunds: boolean;
  canApproveVoid: boolean;
  onSearchSales: (query: string, status: string) => void;
  onReprintReceipt: (sale: SaleRecord) => void;
  onPrintRefund?: (sale: SaleRecord, refund: SaleRefundRecord) => void;
  onSubmitRefund: (
    saleId: string,
    payload: {
      refundType: 'refund' | 'exchange';
      paymentMethod: 'cash' | 'mpesa' | 'card' | 'bank_transfer';
      reason: string;
      restockItems: boolean;
      items: Array<{ saleItemId: string; quantity: number }>;
      adminOverrideToken?: string;
    }
  ) => Promise<void>;
  onSubmitVoid: (saleId: string, reason: string, adminOverrideToken?: string) => Promise<void>;
  onAuthorizeAdminPin: (
    pin: string,
    action: 'refund' | 'void',
    reference: string
  ) => Promise<string>;
}

const STATUS_STYLE: Record<SaleRecord['status'], string> = {
  completed: 'text-emerald-700 dark:text-emerald-400',
  partially_refunded: 'text-amber-700 dark:text-amber-400',
  refunded: 'text-blue-700 dark:text-blue-400',
  voided: 'text-red-700 dark:text-red-400',
};

export const ReceiptsRefundsTab: React.FC<ReceiptsRefundsTabProps> = ({
  sales,
  currencyCode,
  canProcessRefunds,
  canApproveVoid,
  onSearchSales,
  onReprintReceipt,
  onPrintRefund,
  onSubmitRefund,
  onSubmitVoid,
  onAuthorizeAdminPin,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selectedSaleId, setSelectedSaleId] = useState<string | null>(null);

  const [refundTarget, setRefundTarget] = useState<SaleRecord | null>(null);
  const [refundType, setRefundType] = useState<'refund' | 'exchange'>('refund');
  const [refundMethod, setRefundMethod] = useState<'cash' | 'mpesa' | 'card' | 'bank_transfer'>('cash');
  const [restockItems, setRestockItems] = useState(true);
  const [refundReason, setRefundReason] = useState('');
  const [refundQuantities, setRefundQuantities] = useState<Record<string, number>>({});
  const [refundError, setRefundError] = useState('');
  const [submittingRefund, setSubmittingRefund] = useState(false);

  const [voidTarget, setVoidTarget] = useState<SaleRecord | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voidError, setVoidError] = useState('');
  const [confirmVoidOpen, setConfirmVoidOpen] = useState(false);
  const [adminPinOpen, setAdminPinOpen] = useState(false);
  const [adminPin, setAdminPin] = useState('');
  const [adminPinError, setAdminPinError] = useState('');
  const [pendingOverride, setPendingOverride] = useState<
    | { action: 'refund'; saleId: string; payload: Parameters<typeof onSubmitRefund>[1] }
    | { action: 'void'; saleId: string; reason: string }
    | null
  >(null);

  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (adminPinOpen) setAdminPinOpen(false);
      else if (confirmVoidOpen) setConfirmVoidOpen(false);
      else if (refundTarget) setRefundTarget(null);
      else if (voidTarget) setVoidTarget(null);
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [adminPinOpen, confirmVoidOpen, refundTarget, voidTarget]);

  const selectedSale = useMemo(() => {
    if (sales.length === 0) return null;
    return sales.find((s) => s.id === selectedSaleId) ?? sales[0];
  }, [sales, selectedSaleId]);

  const handleOpenRefundModal = (sale: SaleRecord) => {
    const initialQty: Record<string, number> = {};
    for (const item of sale.items) {
      const remaining = Math.max(0, item.quantity - item.refundedQuantity);
      initialQty[item.id] = remaining > 0 ? 1 : 0;
    }
    setRefundTarget(sale);
    setRefundType('refund');
    setRefundMethod('cash');
    setRestockItems(true);
    setRefundReason('');
    setRefundQuantities(initialQty);
    setRefundError('');
  };

  const handleConfirmRefund = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!refundTarget) return;
    const selectedItems = Object.entries(refundQuantities)
      .filter(([, qty]) => qty > 0)
      .map(([saleItemId, quantity]) => ({ saleItemId, quantity }));

    if (selectedItems.length === 0) {
      setRefundError('Select at least one item quantity to return.');
      return;
    }
    if (refundReason.trim().length < 3) {
      setRefundError('Enter a clear reason (minimum 3 characters).');
      return;
    }

    setSubmittingRefund(true);
    setRefundError('');
    try {
      await onSubmitRefund(refundTarget.id, {
        refundType,
        paymentMethod: refundMethod,
        reason: refundReason.trim(),
        restockItems,
        items: selectedItems,
      });
      setRefundTarget(null);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to process refund.';
      if (message === 'ADMIN_PIN_REQUIRED:refund') {
        setPendingOverride({
          action: 'refund',
          saleId: refundTarget.id,
          payload: {
            refundType,
            paymentMethod: refundMethod,
            reason: refundReason.trim(),
            restockItems,
            items: selectedItems,
          },
        });
        setAdminPin('');
        setAdminPinError('');
        setAdminPinOpen(true);
      } else {
        setRefundError(message);
      }
    } finally {
      setSubmittingRefund(false);
    }
  };

  const handleProceedVoid = async () => {
    if (!voidTarget) return;
    if (voidReason.trim().length < 3) {
      setVoidError('Enter a void reason (minimum 3 characters).');
      return;
    }
    try {
      await onSubmitVoid(voidTarget.id, voidReason.trim());
      setConfirmVoidOpen(false);
      setVoidTarget(null);
      setVoidReason('');
      setVoidError('');
    } catch (err) {
      setConfirmVoidOpen(false);
      const message = err instanceof Error ? err.message : 'Failed to void sale.';
      if (message === 'ADMIN_PIN_REQUIRED:void') {
        setPendingOverride({ action: 'void', saleId: voidTarget.id, reason: voidReason.trim() });
        setAdminPin('');
        setAdminPinError('');
        setAdminPinOpen(true);
      } else {
        setVoidError(message);
      }
    }
  };

  const handleAdminPinSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!pendingOverride) return;
    setAdminPinError('');
    try {
      const token = await onAuthorizeAdminPin(
        adminPin,
        pendingOverride.action,
        pendingOverride.saleId
      );
      if (pendingOverride.action === 'refund') {
        await onSubmitRefund(pendingOverride.saleId, {
          ...pendingOverride.payload,
          adminOverrideToken: token,
        });
        setRefundTarget(null);
      } else {
        await onSubmitVoid(pendingOverride.saleId, pendingOverride.reason, token);
        setVoidTarget(null);
        setVoidReason('');
        setVoidError('');
      }
      setAdminPinOpen(false);
      setPendingOverride(null);
    } catch (err) {
      setAdminPinError(err instanceof Error ? err.message : 'Admin PIN authorization failed.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative min-w-[260px] flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <label htmlFor="pos-sales-search" className="sr-only">
            Search receipts
          </label>
          <input
            id="pos-sales-search"
            type="search"
            value={searchQuery}
            onChange={(e) => {
              const val = e.target.value;
              setSearchQuery(val);
              onSearchSales(val, statusFilter);
            }}
            placeholder="Search by receipt #, customer, phone, or cashier..."
            className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
          />
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="pos-sales-status" className="sr-only">
            Filter by sale status
          </label>
          <select
            id="pos-sales-status"
            value={statusFilter}
            onChange={(e) => {
              const next = e.target.value;
              setStatusFilter(next);
              onSearchSales(searchQuery, next);
            }}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 focus:border-emerald-600 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
          >
            <option value="all">All Statuses</option>
            <option value="completed">Completed</option>
            <option value="partially_refunded">Partially Refunded</option>
            <option value="refunded">Refunded</option>
            <option value="voided">Voided</option>
          </select>
        </div>
      </div>

      {sales.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-14 text-center dark:border-slate-800 dark:bg-slate-900">
          <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            No POS sales receipts found
          </h4>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Completed checkout receipts will appear here for reprinting, partial/full refunds, exchanges, and authorized cancellations.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white lg:col-span-3 dark:border-slate-800 dark:bg-slate-900">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                    <th className="px-4 py-3 font-medium">Receipt #</th>
                    <th className="px-4 py-3 font-medium">Customer</th>
                    <th className="px-4 py-3 font-medium">Branch</th>
                    <th className="px-4 py-3 text-right font-medium">Total</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {sales.map((sale) => {
                    const isSelected = selectedSale?.id === sale.id;
                    return (
                      <tr
                        key={sale.id}
                        onClick={() => setSelectedSaleId(sale.id)}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-emerald-50/70 dark:bg-emerald-950/30'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <td className="px-4 py-3">
                          <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {sale.receiptNumber}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {new Date(sale.createdAt).toLocaleString()}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                          <div>{sale.customerName}</div>
                          <div className="text-[11px] text-slate-400">Cashier: {sale.cashierName}</div>
                        </td>
                        <td className="px-4 py-3 text-slate-600 dark:text-slate-400">
                          {sale.branchName}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                          {formatMinorUnits(sale.totalMinor, sale.currencyCode || currencyCode)}
                          {sale.refundedTotalMinor > 0 && (
                            <div className="text-[11px] font-normal text-amber-700 dark:text-amber-400">
                              -{formatMinorUnits(sale.refundedTotalMinor, sale.currencyCode)}
                            </div>
                          )}
                        </td>
                        <td className={`px-4 py-3 font-medium capitalize ${STATUS_STYLE[sale.status]}`}>
                          {sale.status.replace('_', ' ')}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {selectedSale && (
            <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 lg:col-span-2 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 pb-4 dark:border-slate-800">
                <div>
                  <div className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                    {selectedSale.receiptNumber}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {selectedSale.branchName} · {selectedSale.customerName}
                  </div>
                </div>
                <span className={`text-xs font-semibold capitalize ${STATUS_STYLE[selectedSale.status]}`}>
                  {selectedSale.status.replace('_', ' ')}
                </span>
              </div>

              <div className="space-y-2 text-xs">
                <div className="font-semibold text-slate-700 dark:text-slate-300">Items Sold</div>
                <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                  {selectedSale.items.map((item) => (
                    <li key={item.id} className="flex items-start justify-between gap-2 py-2">
                      <div>
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {item.productName}
                          {item.variantName ? ` (${item.variantName})` : ''}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Qty {item.quantity} ×{' '}
                          {formatMinorUnits(item.unitPriceMinor, selectedSale.currencyCode)}
                          {item.refundedQuantity > 0 ? ` · Refunded: ${item.refundedQuantity}` : ''}
                        </div>
                      </div>
                      <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                        {formatMinorUnits(item.lineTotalMinor, selectedSale.currencyCode)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="space-y-1 border-t border-slate-200 pt-3 text-xs dark:border-slate-800">
                <div className="flex justify-between text-slate-500">
                  <span>Tax</span>
                  <span className="font-mono tabular-nums">
                    {formatMinorUnits(selectedSale.taxTotalMinor, selectedSale.currencyCode)}
                  </span>
                </div>
                <div className="flex justify-between font-semibold text-slate-900 dark:text-slate-100">
                  <span>Receipt Total</span>
                  <span className="font-mono tabular-nums">
                    {formatMinorUnits(selectedSale.totalMinor, selectedSale.currencyCode)}
                  </span>
                </div>
                {selectedSale.creditDueMinor > 0 && (
                  <div className="flex justify-between text-amber-700 dark:text-amber-400">
                    <span>Credit Balance Due</span>
                    <span className="font-mono tabular-nums">
                      {formatMinorUnits(selectedSale.creditDueMinor, selectedSale.currencyCode)}
                    </span>
                  </div>
                )}
              </div>

              {selectedSale.refunds.length > 0 && (
                <div className="space-y-1.5 border-t border-slate-200 pt-3 text-xs dark:border-slate-800">
                  <div className="font-semibold text-slate-700 dark:text-slate-300">
                    Refund &amp; Exchange History
                  </div>
                  {selectedSale.refunds.map((rf) => (
                    <div
                      key={rf.id}
                      className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-800 dark:bg-slate-950/60"
                    >
                      <div className="flex items-center justify-between gap-2 font-medium text-slate-900 dark:text-slate-100">
                        <span className="font-mono">{rf.refundNumber}</span>
                        <div className="flex items-center gap-2">
                          <span className="font-mono tabular-nums text-red-700 dark:text-red-400">
                            -{formatMinorUnits(rf.refundAmountMinor, selectedSale.currencyCode)}
                          </span>
                          {onPrintRefund && (
                            <button
                              type="button"
                              onClick={() => onPrintRefund(selectedSale, rf)}
                              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                            >
                              <Printer className="h-3 w-3" aria-hidden="true" />
                              <span>Print Refund</span>
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        {rf.refundType === 'exchange' ? 'Exchange' : 'Refund'} ·{' '}
                        {rf.restockItems ? 'Restocked' : 'Damaged/No Restock'} · {rf.reason}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {selectedSale.voidReason && (
                <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
                  Void Reason: {selectedSale.voidReason}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => onReprintReceipt(selectedSale)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
                >
                  <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Reprint Receipt</span>
                </button>

                {selectedSale.status !== 'voided' && selectedSale.status !== 'refunded' && (
                  <button
                    type="button"
                    disabled={!canProcessRefunds}
                    onClick={() => handleOpenRefundModal(selectedSale)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800 hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300 whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Refund / Exchange</span>
                  </button>
                )}

                {selectedSale.status === 'completed' && selectedSale.refundedTotalMinor === 0 && (
                  <button
                    type="button"
                    disabled={!canApproveVoid}
                    onClick={() => {
                      setVoidTarget(selectedSale);
                      setVoidReason('');
                      setVoidError('');
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300 whitespace-nowrap shrink-0"
                  >
                    <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Void Sale</span>
                  </button>
                )}
              </div>

              {(!canProcessRefunds || !canApproveVoid) && (
                <div className="flex items-start gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                  <span>
                    Refunds require <span className="font-mono">process_refunds</span> and cancellations require{' '}
                    <span className="font-mono">approve_transactions</span>.
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {refundTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="refund-modal-title"
        >
          <form
            onSubmit={handleConfirmRefund}
            className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
          >
            <h3
              id="refund-modal-title"
              className="font-display text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              Process Refund or Exchange — <span className="font-mono">{refundTarget.receiptNumber}</span>
            </h3>

            {refundError && (
              <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                {refundError}
              </div>
            )}

            <div className="mt-4 grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="refund-type" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Action Type
                </label>
                <select
                  id="refund-type"
                  value={refundType}
                  onChange={(e) => setRefundType(e.target.value as 'refund' | 'exchange')}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="refund">Customer Refund</option>
                  <option value="exchange">Item Exchange Return</option>
                </select>
              </div>
              <div>
                <label htmlFor="refund-method" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Payout Method
                </label>
                <select
                  id="refund-method"
                  value={refundMethod}
                  onChange={(e) =>
                    setRefundMethod(e.target.value as 'cash' | 'mpesa' | 'card' | 'bank_transfer')
                  }
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="cash">Cash Drawer</option>
                  <option value="mpesa">M-Pesa</option>
                  <option value="card">Card Reversal</option>
                  <option value="bank_transfer">Bank Transfer</option>
                </select>
              </div>
            </div>

            <div className="mt-4 space-y-2">
              <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Select Quantities to Return
              </div>
              <div className="max-h-48 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                {refundTarget.items.map((item) => {
                  const maxReturnable = Math.max(0, item.quantity - item.refundedQuantity);
                  return (
                    <div key={item.id} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                      <div className="min-w-0">
                        <div className="truncate font-medium text-slate-900 dark:text-slate-100">
                          {item.productName}
                          {item.variantName ? ` (${item.variantName})` : ''}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Sold: {item.quantity} · Remaining returnable: {maxReturnable}
                        </div>
                      </div>
                      <input
                        type="number"
                        min={0}
                        max={maxReturnable}
                        aria-label={`Return quantity for ${item.productName}`}
                        value={refundQuantities[item.id] ?? 0}
                        onChange={(e) =>
                          setRefundQuantities((prev) => ({
                            ...prev,
                            [item.id]: Math.max(
                              0,
                              Math.min(maxReturnable, Number.parseInt(e.target.value || '0', 10) || 0)
                            ),
                          }))
                        }
                        className="w-20 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-right font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                      />
                    </div>
                  );
                })}
              </div>
            </div>

            <label className="mt-4 flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={restockItems}
                onChange={(e) => setRestockItems(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
              />
              <span>Restock returned units back into {refundTarget.branchName} inventory</span>
            </label>

            <div className="mt-4">
              <label htmlFor="refund-reason" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Reason for Refund / Exchange
              </label>
              <input
                id="refund-reason"
                type="text"
                required
                value={refundReason}
                onChange={(e) => setRefundReason(e.target.value)}
                placeholder="Reason for refund or exchange"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>

            <div className="mt-6 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setRefundTarget(null)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingRefund}
                className="rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
              >
                {submittingRefund ? 'Processing...' : 'Confirm Return'}
              </button>
            </div>
          </form>
        </div>
      )}

      {voidTarget && !confirmVoidOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="void-modal-title"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <h3
              id="void-modal-title"
              className="font-display text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              Void Sale <span className="font-mono">{voidTarget.receiptNumber}</span>
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Cancelling this receipt restores all sold units back to branch stock and marks the sale voided in the audit log.
            </p>
            {voidError && (
              <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                {voidError}
              </div>
            )}
            <div className="mt-4">
              <label htmlFor="void-reason-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Cancellation Reason
              </label>
              <input
                id="void-reason-input"
                type="text"
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder="Reason for voiding sale"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setVoidTarget(null)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  if (voidReason.trim().length < 3) {
                    setVoidError('Enter a void reason (minimum 3 characters).');
                    return;
                  }
                  setVoidError('');
                  setConfirmVoidOpen(true);
                }}
                className="rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700"
              >
                Review Void
              </button>
            </div>
          </div>
        </div>
      )}

      {adminPinOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="refund-admin-pin-title"
        >
          <form
            onSubmit={handleAdminPinSubmit}
            className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-slate-900"
          >
            <h3 id="refund-admin-pin-title" className="font-display text-base font-semibold">
              Supervisor Approval
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Enter the Admin PIN to authorize this {pendingOverride?.action ?? 'restricted'} action once.
            </p>
            {adminPinError && (
              <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-950/40 dark:text-red-300">
                {adminPinError}
              </p>
            )}
            <input
              type="password"
              inputMode="numeric"
              pattern="[0-9]{4}"
              maxLength={4}
              autoComplete="one-time-code"
              autoFocus
              required
              aria-label="Four-digit Admin PIN"
              value={adminPin}
              onChange={(event) => setAdminPin(event.target.value.replace(/\D/g, '').slice(0, 4))}
              className="mt-4 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-center font-mono text-lg tracking-[0.5em] dark:border-slate-700 dark:bg-slate-950"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAdminPinOpen(false)}
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={adminPin.length !== 4}
                className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                Approve Once
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={confirmVoidOpen}
        title={`Confirm void of ${voidTarget?.receiptNumber ?? ''}?`}
        description="This action cannot be undone and restores sold stock back into branch inventory."
        confirmLabel="Void Sale Now"
        destructive
        onCancel={() => setConfirmVoidOpen(false)}
        onConfirm={() => void handleProceedVoid()}
      />
    </div>
  );
};
