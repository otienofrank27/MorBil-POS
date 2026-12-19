import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  FolderPlus,
  Paperclip,
  Plus,
  Receipt,
  XCircle,
} from 'lucide-react';
import type {
  ExpenseCategoryRecord,
  ExpenseRecord,
  UserBusinessMembership,
} from '../../types/pos';
import { apiClient } from '../../services/apiClient';
import { formatMinorUnits, getCurrencyByCode, toMinorUnits } from '../../utils/currency';

interface ExpensesViewProps {
  activeBusiness: UserBusinessMembership;
  currencyCode: string;
  onExpensesMutated: () => void;
}

function safeToMinor(raw: string, decimals: 0 | 2 | 3): number {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '.') return 0;
  try {
    return Math.max(0, toMinorUnits(trimmed, decimals));
  } catch {
    return 0;
  }
}

export const ExpensesView: React.FC<ExpensesViewProps> = ({
  activeBusiness,
  currencyCode,
  onExpensesMutated,
}) => {
  const decimals = getCurrencyByCode(currencyCode).decimalPlaces;
  const canCreate = activeBusiness.permissions.includes('create_records');
  const canEdit = activeBusiness.permissions.includes('edit_records');
  const canApprove = activeBusiness.permissions.includes('approve_transactions');

  const [categories, setCategories] = useState<ExpenseCategoryRecord[]>([]);
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [branchFilter, setBranchFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  const [newCatName, setNewCatName] = useState('');
  const [creatingCat, setCreatingCat] = useState(false);

  const [branchId, setBranchId] = useState(
    activeBusiness.branchId ?? activeBusiness.branches[0]?.id ?? ''
  );
  const [categoryId, setCategoryId] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [amountMajor, setAmountMajor] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'mpesa' | 'card' | 'bank_transfer'>(
    'cash'
  );
  const [expenseDate, setExpenseDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [attachmentName, setAttachmentName] = useState('');
  const [autoApprove, setAutoApprove] = useState(canApprove);
  const [submitting, setSubmitting] = useState(false);

  const loadData = useCallback(async () => {
    setError('');
    try {
      const [catRes, expRes] = await Promise.all([
        apiClient.getExpenseCategories(activeBusiness.businessId),
        apiClient.getExpenses(activeBusiness.businessId, {
          branchId: branchFilter || undefined,
          status: statusFilter,
        }),
      ]);
      setCategories(catRes.categories);
      setExpenses(expRes.expenses);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load expense records.');
    } finally {
      setLoading(false);
    }
  }, [activeBusiness.businessId, branchFilter, statusFilter]);

  useEffect(() => {
    setLoading(true);
    void loadData();
  }, [loadData]);

  const summary = useMemo(() => {
    const approvedMinor = expenses
      .filter((e) => e.status === 'approved')
      .reduce((s, e) => s + e.amountMinor, 0);
    const pendingMinor = expenses
      .filter((e) => e.status === 'pending')
      .reduce((s, e) => s + e.amountMinor, 0);
    const pendingCount = expenses.filter((e) => e.status === 'pending').length;
    return { approvedMinor, pendingMinor, pendingCount };
  }, [expenses]);

  const handleCreateCategory = async (event: React.FormEvent) => {
    event.preventDefault();
    if (newCatName.trim().length < 2) return;
    setCreatingCat(true);
    setError('');
    setNotice('');
    try {
      const res = await apiClient.createExpenseCategory(activeBusiness.businessId, {
        name: newCatName.trim(),
      });
      setNewCatName('');
      setCategoryId(res.category.id);
      setNotice(`Expense category "${res.category.name}" created.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create expense category.');
    } finally {
      setCreatingCat(false);
    }
  };

  const handleRecordExpense = async (event: React.FormEvent) => {
    event.preventDefault();
    const amountMinor = safeToMinor(amountMajor, decimals);
    if (!branchId || title.trim().length < 2 || amountMinor <= 0) {
      setError('Select a branch, enter a title, and enter a positive amount.');
      return;
    }

    setSubmitting(true);
    setError('');
    setNotice('');
    try {
      const res = await apiClient.createExpense(activeBusiness.businessId, {
        branchId,
        categoryId: categoryId || null,
        title: title.trim(),
        description: description.trim(),
        amountMinor,
        paymentMethod,
        expenseDate,
        attachmentName: attachmentName.trim(),
        autoApprove: canApprove && autoApprove,
      });
      setTitle('');
      setDescription('');
      setAmountMajor('');
      setAttachmentName('');
      setNotice(
        res.status === 'approved'
          ? 'Operating expense recorded and approved (reflected in Net Profit).'
          : 'Expense submitted for manager approval.'
      );
      await loadData();
      onExpensesMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to record expense.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDecision = async (expenseId: string, decision: 'approved' | 'rejected') => {
    setError('');
    setNotice('');
    try {
      await apiClient.decideExpense(activeBusiness.businessId, expenseId, decision);
      setNotice(`Expense ${decision}.`);
      await loadData();
      onExpensesMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update expense decision.');
    }
  };

  return (
    <div className="space-y-6">
      <section className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end dark:border-slate-800">
        <div>
          <div className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
            Operating Expense Tracking
          </div>
          <h2 className="mt-1 font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Expenses &amp; Approval Workflow
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Operating expenses are tracked separately from sales and Cost of Goods Sold (COGS). Only approved expenses deduct from Net Profit on the Dashboard.
          </p>
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
        >
          {error}
        </div>
      )}

      {notice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}

      <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">Approved Operating Expenses</div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
            {formatMinorUnits(summary.approvedMinor, currencyCode)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Included in Net Profit calculation</div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">Pending Approval</div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-amber-700 dark:text-amber-400">
            {formatMinorUnits(summary.pendingMinor, currencyCode)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {summary.pendingCount} awaiting manager sign-off
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">Expense Categories</div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
            {categories.length}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Organized operating cost buckets</div>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {canCreate && (
          <div className="space-y-4 lg:col-span-5">
            <form
              onSubmit={handleRecordExpense}
              className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="flex items-center gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
                <Receipt className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Record Business Expense
                </h3>
              </div>

              <div className="mt-4 space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="exp-branch" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Branch *
                    </label>
                    <select
                      id="exp-branch"
                      value={branchId}
                      onChange={(e) => setBranchId(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    >
                      {activeBusiness.branches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.branchName}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="exp-cat" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Category
                    </label>
                    <select
                      id="exp-cat"
                      value={categoryId}
                      onChange={(e) => setCategoryId(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    >
                      <option value="">General Operating</option>
                      {categories.map((cat) => (
                        <option key={cat.id} value={cat.id}>
                          {cat.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label htmlFor="exp-title" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Expense Title *
                  </label>
                  <input
                    id="exp-title"
                    type="text"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Expense title"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label htmlFor="exp-amount" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Amount ({currencyCode}) *
                    </label>
                    <input
                      id="exp-amount"
                      type="number"
                      min="0.01"
                      step="0.01"
                      required
                      value={amountMajor}
                      onChange={(e) => setAmountMajor(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>

                  <div>
                    <label htmlFor="exp-method" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Method
                    </label>
                    <select
                      id="exp-method"
                      value={paymentMethod}
                      onChange={(e) =>
                        setPaymentMethod(
                          e.target.value as 'cash' | 'mpesa' | 'card' | 'bank_transfer'
                        )
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    >
                      <option value="cash">Cash</option>
                      <option value="mpesa">M-Pesa</option>
                      <option value="card">Card</option>
                      <option value="bank_transfer">Bank Transfer</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="exp-date" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Expense Date
                    </label>
                    <input
                      id="exp-date"
                      type="date"
                      value={expenseDate}
                      onChange={(e) => setExpenseDate(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="exp-attachment" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Receipt / Voucher Reference (Optional)
                  </label>
                  <div className="relative mt-1">
                    <Paperclip
                      className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                      aria-hidden="true"
                    />
                    <input
                      id="exp-attachment"
                      type="text"
                      value={attachmentName}
                      onChange={(e) => setAttachmentName(e.target.value)}
                      placeholder="Receipt or invoice reference"
                      className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-8 pr-3 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="exp-desc" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Notes
                  </label>
                  <input
                    id="exp-desc"
                    type="text"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Operational details..."
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>

                {canApprove && (
                  <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={autoApprove}
                      onChange={(e) => setAutoApprove(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                    />
                    <span>Approve immediately on submission</span>
                  </label>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{submitting ? 'Submitting...' : 'Submit Expense'}</span>
                </button>
              </div>
            </form>

            {canEdit && (
              <form
                onSubmit={handleCreateCategory}
                className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                  <FolderPlus className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  <span>Add Expense Category</span>
                </div>
                <div className="mt-3 flex gap-2">
                  <input
                    type="text"
                    aria-label="New expense category name"
                    value={newCatName}
                    onChange={(e) => setNewCatName(e.target.value)}
                    placeholder="Expense category name"
                    className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <button
                    type="submit"
                    disabled={creatingCat || newCatName.trim().length < 2}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    Add
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        <section
          className={`rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 ${
            canCreate ? 'lg:col-span-7' : 'lg:col-span-12'
          }`}
        >
          <div className="flex flex-col gap-3 border-b border-slate-200 pb-3 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Expense Ledger ({expenses.length})
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter expenses by branch"
                value={branchFilter}
                onChange={(e) => setBranchFilter(e.target.value)}
                className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="">All Branches</option>
                {activeBusiness.branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.branchName}
                  </option>
                ))}
              </select>
              <select
                aria-label="Filter expenses by approval status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="all">All Statuses</option>
                <option value="pending">Pending</option>
                <option value="approved">Approved</option>
                <option value="rejected">Rejected</option>
              </select>
            </div>
          </div>

          {loading ? (
            <p className="py-8 text-center text-xs text-slate-500">Loading expenses...</p>
          ) : expenses.length === 0 ? (
            <p className="py-12 text-center text-xs text-slate-500">
              No operating expenses recorded for the current filter.
            </p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    <th className="py-2 pr-3 font-medium">Expense</th>
                    <th className="px-3 py-2 font-medium">Branch &amp; Date</th>
                    <th className="px-3 py-2 text-right font-medium">Amount</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                    <th className="py-2 pl-3 text-right font-medium">Approval</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {expenses.map((exp) => (
                    <tr key={exp.id}>
                      <td className="py-3 pr-3">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          {exp.title}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {exp.categoryName} · {exp.paymentMethod.replace('_', ' ')}
                          {exp.attachmentName ? ` · Ref: ${exp.attachmentName}` : ''}
                        </div>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <div>{exp.branchName}</div>
                        <div className="font-mono text-[11px] text-slate-500">{exp.expenseDate}</div>
                      </td>
                      <td className="px-3 py-3 text-right font-mono font-bold tabular-nums">
                        {formatMinorUnits(exp.amountMinor, exp.currencyCode)}
                      </td>
                      <td className="px-3 py-3 capitalize whitespace-nowrap">
                        <span
                          className={
                            exp.status === 'approved'
                              ? 'font-medium text-emerald-700 dark:text-emerald-400'
                              : exp.status === 'rejected'
                                ? 'font-medium text-red-600 dark:text-red-400'
                                : 'font-medium text-amber-700 dark:text-amber-400'
                          }
                        >
                          {exp.status}
                        </span>
                      </td>
                      <td className="py-3 pl-3 text-right whitespace-nowrap">
                        {exp.status === 'pending' && canApprove ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => void handleDecision(exp.id, 'approved')}
                              aria-label={`Approve ${exp.title}`}
                              className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-emerald-700"
                            >
                              <Check className="h-3 w-3" aria-hidden="true" />
                              <span>Approve</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDecision(exp.id, 'rejected')}
                              aria-label={`Reject ${exp.title}`}
                              className="inline-flex items-center gap-1 rounded-md border border-red-200 px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50 dark:border-red-900/50 dark:text-red-400"
                            >
                              <XCircle className="h-3 w-3" aria-hidden="true" />
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400">
                            {exp.approvedByName || exp.recordedByName}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
