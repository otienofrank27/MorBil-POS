import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  CreditCard,
  Edit3,
  FileText,
  Plus,
  Search,
  Truck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  CustomerCategory,
  CustomerRecord,
  CustomerStatementData,
  SupplierRecord,
  UserBusinessMembership,
} from '../../types/pos';
import { apiClient } from '../../services/apiClient';
import {
  formatMinorUnits,
  fromMinorUnits,
  getCurrencyByCode,
  toMinorUnits,
} from '../../utils/currency';

interface CustomersViewProps {
  activeBusiness: UserBusinessMembership;
  currencyCode: string;
  onCustomersMutated: () => void;
}

type CustomersTab = 'directory' | 'suppliers';

function safeToMinor(raw: string, decimals: 0 | 2 | 3): number {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '.') return 0;
  try {
    return Math.max(0, toMinorUnits(trimmed, decimals));
  } catch {
    return 0;
  }
}

export const CustomersView: React.FC<CustomersViewProps> = ({
  activeBusiness,
  currencyCode,
  onCustomersMutated,
}) => {
  const decimals = getCurrencyByCode(currencyCode).decimalPlaces;
  const canCreate = activeBusiness.permissions.includes('create_records');
  const canEdit = activeBusiness.permissions.includes('edit_records');
  const canApproveCredit = activeBusiness.permissions.includes('approve_transactions');

  const [tab, setTab] = useState<CustomersTab>('directory');
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<CustomerRecord | null>(null);
  const [fullName, setFullName] = useState('');
  const [customerCode, setCustomerCode] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [category, setCategory] = useState<CustomerCategory>('regular');
  const [customerGroup, setCustomerGroup] = useState('');
  const [creditLimitMajor, setCreditLimitMajor] = useState('0');
  const [defaultDiscountPct, setDefaultDiscountPct] = useState('0');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const [statementData, setStatementData] = useState<CustomerStatementData | null>(null);
  const [statementLoading, setStatementLoading] = useState(false);
  const [repayAmountMajor, setRepayAmountMajor] = useState('');
  const [repayMethod, setRepayMethod] = useState<'cash' | 'mpesa' | 'card' | 'bank_transfer'>('cash');
  const [repayRef, setRepayRef] = useState('');
  const [repayNotes, setRepayNotes] = useState('');
  const [repaying, setRepaying] = useState(false);

  const loadData = useCallback(async () => {
    setError('');
    try {
      const [custRes, supRes] = await Promise.all([
        apiClient.getCustomers(activeBusiness.businessId, {
          q: searchQuery.trim() || undefined,
          category: categoryFilter,
        }),
        apiClient.getSuppliers(activeBusiness.businessId),
      ]);
      setCustomers(custRes.customers);
      setSuppliers(supRes.suppliers);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load customer records.');
    } finally {
      setLoading(false);
    }
  }, [activeBusiness.businessId, searchQuery, categoryFilter]);

  useEffect(() => {
    setLoading(true);
    void loadData();
  }, [loadData]);

  const metrics = useMemo(() => {
    const totalReceivablesMinor = customers.reduce((s, c) => s + c.outstandingBalanceMinor, 0);
    const totalLoyaltyPoints = customers.reduce((s, c) => s + c.loyaltyPoints, 0);
    const creditAccountsCount = customers.filter((c) => c.creditLimitMinor > 0).length;
    const supplierPayablesMinor = suppliers.reduce((s, sup) => s + sup.balanceMinor, 0);
    return {
      totalCustomers: customers.length,
      totalReceivablesMinor,
      totalLoyaltyPoints,
      creditAccountsCount,
      supplierPayablesMinor,
    };
  }, [customers, suppliers]);

  const openCreateModal = () => {
    setEditingCustomer(null);
    setFullName('');
    setCustomerCode('');
    setPhone('');
    setEmail('');
    setAddress('');
    setCategory('regular');
    setCustomerGroup('');
    setCreditLimitMajor('0');
    setDefaultDiscountPct('0');
    setNotes('');
    setModalOpen(true);
  };

  const openEditModal = (c: CustomerRecord) => {
    setEditingCustomer(c);
    setFullName(c.fullName);
    setCustomerCode(c.customerCode);
    setPhone(c.phone);
    setEmail(c.email);
    setAddress(c.address);
    setCategory(c.category);
    setCustomerGroup(c.customerGroup);
    setCreditLimitMajor(fromMinorUnits(c.creditLimitMinor, decimals));
    setDefaultDiscountPct(String(c.defaultDiscountBps / 100));
    setNotes(c.notes);
    setModalOpen(true);
  };

  const handleSaveCustomer = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const creditLimitMinor = safeToMinor(creditLimitMajor, decimals);
      const discountBps = Math.min(5000, Math.max(0, Math.round(Number(defaultDiscountPct || 0) * 100)));

      if (editingCustomer) {
        const payload: Parameters<typeof apiClient.updateCustomer>[2] = {
          fullName: fullName.trim(),
          phone: phone.trim(),
          email: email.trim(),
          address: address.trim(),
          category,
          customerGroup: customerGroup.trim(),
          defaultDiscountBps: discountBps,
          notes: notes.trim(),
        };
        if (canApproveCredit) {
          payload.creditLimitMinor = creditLimitMinor;
        }
        await apiClient.updateCustomer(activeBusiness.businessId, editingCustomer.id, payload);
        setNotice(`Customer ${fullName.trim()} updated.`);
      } else {
        await apiClient.createCustomer(activeBusiness.businessId, {
          fullName: fullName.trim(),
          customerCode: customerCode.trim() || undefined,
          phone: phone.trim(),
          email: email.trim(),
          address: address.trim(),
          category,
          customerGroup: customerGroup.trim(),
          creditLimitMinor: canApproveCredit ? creditLimitMinor : 0,
          defaultDiscountBps: discountBps,
          notes: notes.trim(),
        });
        setNotice(`Customer ${fullName.trim()} registered.`);
      }
      setModalOpen(false);
      await loadData();
      onCustomersMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save customer.');
    } finally {
      setSaving(false);
    }
  };

  const openStatement = async (customerId: string) => {
    setStatementLoading(true);
    setError('');
    try {
      const data = await apiClient.getCustomerStatement(activeBusiness.businessId, customerId);
      setStatementData(data);
      setRepayAmountMajor(
        data.customer.outstandingBalanceMinor > 0
          ? fromMinorUnits(data.customer.outstandingBalanceMinor, decimals)
          : ''
      );
      setRepayRef('');
      setRepayNotes('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load customer statement.');
    } finally {
      setStatementLoading(false);
    }
  };

  const handleRecordRepayment = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!statementData) return;
    const amountMinor = safeToMinor(repayAmountMajor, decimals);
    if (amountMinor <= 0) {
      setError('Enter a positive repayment amount.');
      return;
    }

    setRepaying(true);
    setError('');
    setNotice('');
    try {
      await apiClient.recordCustomerRepayment(activeBusiness.businessId, statementData.customer.id, {
        amountMinor,
        paymentMethod: repayMethod,
        referenceCode: repayRef.trim(),
        notes: repayNotes.trim(),
      });
      setNotice(
        `Recorded repayment of ${formatMinorUnits(amountMinor, currencyCode)} for ${statementData.customer.fullName}.`
      );
      await openStatement(statementData.customer.id);
      await loadData();
      onCustomersMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to record repayment.');
    } finally {
      setRepaying(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end dark:border-slate-800">
        <div>
          <div className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
            Accounts Receivable &amp; CRM
          </div>
          <h2 className="mt-1 font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Customers, Credit Accounts &amp; Suppliers
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Manage customer categories, loyalty balances, credit limits, partial repayments, and purchase statements. Walk-in customers remain supported at POS without registration.
          </p>
        </div>

        {canCreate && (
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap shrink-0"
          >
            <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Register Customer</span>
          </button>
        )}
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

      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Registered Customers</span>
            <Users className="h-4 w-4 text-slate-400" aria-hidden="true" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
            {metrics.totalCustomers}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {metrics.creditAccountsCount} credit-enabled accounts
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Customer Credit Balance</span>
            <CreditCard className="h-4 w-4 text-amber-500" aria-hidden="true" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-amber-700 dark:text-amber-400">
            {formatMinorUnits(metrics.totalReceivablesMinor, currencyCode)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Outstanding receivables</div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Loyalty Points Pool</span>
            <Award className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
            {metrics.totalLoyaltyPoints.toLocaleString()} pts
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Accrued from completed POS sales</div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Supplier Balances</span>
            <Truck className="h-4 w-4 text-slate-400" aria-hidden="true" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
            {formatMinorUnits(metrics.supplierPayablesMinor, currencyCode)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Across {suppliers.length} registered suppliers
          </div>
        </div>
      </section>

      <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800">
        {[
          { id: 'directory', label: `Customer Accounts (${customers.length})` },
          { id: 'suppliers', label: `Suppliers & Payables (${suppliers.length})` },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id as CustomersTab)}
            className={`border-b-2 px-4 py-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              tab === item.id
                ? 'border-emerald-600 text-emerald-700 dark:border-emerald-400 dark:text-emerald-300'
                : 'border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'directory' && (
        <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1 max-w-md">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Search customers"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search customer name, code, phone, email, group..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div className="flex items-center gap-2">
              <label htmlFor="customer-cat-filter" className="text-xs text-slate-500">
                Category:
              </label>
              <select
                id="customer-cat-filter"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="all">All Categories</option>
                <option value="regular">Regular</option>
                <option value="vip">VIP</option>
                <option value="wholesale">Wholesale</option>
                <option value="corporate">Corporate</option>
              </select>
            </div>
          </div>

          {loading ? (
            <p className="py-6 text-xs text-slate-500">Loading customer accounts...</p>
          ) : customers.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-200 py-12 text-center dark:border-slate-800">
              <Users className="mx-auto h-6 w-6 text-slate-400" aria-hidden="true" />
              <p className="mt-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                No registered customers found
              </p>
              <p className="mt-1 text-[11px] text-slate-500">
                Register loyal, wholesale, or credit customers here, or continue serving walk-in guests directly in POS.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    <th className="py-2.5 pr-4 font-medium">Customer</th>
                    <th className="px-3 py-2.5 font-medium">Category / Group</th>
                    <th className="px-3 py-2.5 text-right font-medium">Discount</th>
                    <th className="px-3 py-2.5 text-right font-medium">Loyalty</th>
                    <th className="px-3 py-2.5 text-right font-medium">Credit Limit</th>
                    <th className="px-3 py-2.5 text-right font-medium">Balance Due</th>
                    <th className="py-2.5 pl-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {customers.map((c) => {
                    const utilization =
                      c.creditLimitMinor > 0
                        ? c.outstandingBalanceMinor / c.creditLimitMinor
                        : 0;
                    return (
                      <tr key={c.id} className="text-slate-700 dark:text-slate-300">
                        <td className="py-3 pr-4">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            {c.fullName}
                          </div>
                          <div className="font-mono text-[11px] text-slate-500">
                            {c.customerCode}
                            {c.phone ? ` · ${c.phone}` : ''}
                            {c.email ? ` · ${c.email}` : ''}
                          </div>
                        </td>
                        <td className="px-3 py-3 capitalize whitespace-nowrap">
                          <span className="font-medium text-slate-800 dark:text-slate-200">
                            {c.category}
                          </span>
                          {c.customerGroup && (
                            <div className="text-[11px] text-slate-500">{c.customerGroup}</div>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums">
                          {c.defaultDiscountBps > 0 ? `${(c.defaultDiscountBps / 100).toFixed(1)}%` : '0%'}
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums">
                          {c.loyaltyPoints} pts
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums">
                          {formatMinorUnits(c.creditLimitMinor, currencyCode)}
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums">
                          <span
                            className={
                              c.outstandingBalanceMinor > 0
                                ? utilization >= 0.9
                                  ? 'text-red-600 dark:text-red-400'
                                  : 'text-amber-700 dark:text-amber-400'
                                : 'text-slate-600 dark:text-slate-400'
                            }
                          >
                            {formatMinorUnits(c.outstandingBalanceMinor, currencyCode)}
                          </span>
                        </td>
                        <td className="py-3 pl-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void openStatement(c.id)}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                            >
                              <FileText className="h-3 w-3" aria-hidden="true" />
                              <span>Statement</span>
                            </button>
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => openEditModal(c)}
                                aria-label={`Edit ${c.fullName}`}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                              >
                                <Edit3 className="h-3 w-3" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {tab === 'suppliers' && (
        <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Registered Suppliers
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Supplier profiles and balances are shared with Products &amp; Inventory purchase receiving.
              </p>
            </div>
          </div>

          {suppliers.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-500">
              No suppliers registered yet. Create suppliers in Products &amp; Inventory.
            </p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    <th className="py-2 pr-4 font-medium">Supplier</th>
                    <th className="px-3 py-2 font-medium">Contact</th>
                    <th className="px-3 py-2 font-medium">Address</th>
                    <th className="py-2 pl-3 text-right font-medium">Outstanding Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {suppliers.map((s) => (
                    <tr key={s.id} className="text-slate-700 dark:text-slate-300">
                      <td className="py-3 pr-4 font-semibold text-slate-900 dark:text-slate-100">
                        {s.name}
                      </td>
                      <td className="px-3 py-3">
                        <div>{s.contactPerson || '—'}</div>
                        <div className="text-[11px] text-slate-500">
                          {s.phone} {s.email ? `· ${s.email}` : ''}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-slate-500">{s.address || '—'}</td>
                      <td className="py-3 pl-3 text-right font-mono font-semibold tabular-nums">
                        {formatMinorUnits(s.balanceMinor, currencyCode)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="customer-modal-title"
        >
          <form
            onSubmit={handleSaveCustomer}
            className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <h3
                id="customer-modal-title"
                className="font-display text-base font-semibold text-slate-900 dark:text-slate-100"
              >
                {editingCustomer ? `Edit Customer — ${editingCustomer.customerCode}` : 'Register Customer'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close customer modal"
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label htmlFor="cus-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Full Name / Business Name *
                </label>
                <input
                  id="cus-name"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Customer or company name"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              {!editingCustomer && (
                <div>
                  <label htmlFor="cus-code" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Customer Code (Optional)
                  </label>
                  <input
                    id="cus-code"
                    type="text"
                    value={customerCode}
                    onChange={(e) => setCustomerCode(e.target.value)}
                    placeholder="Auto-generated if blank"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              )}

              <div>
                <label htmlFor="cus-phone" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Phone Number
                </label>
                <input
                  id="cus-phone"
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+254 712 000 000"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label htmlFor="cus-email" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Email Address
                </label>
                <input
                  id="cus-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="billing@customer.com"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label htmlFor="cus-cat" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Customer Category
                </label>
                <select
                  id="cus-cat"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as CustomerCategory)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="regular">Regular</option>
                  <option value="vip">VIP</option>
                  <option value="wholesale">Wholesale</option>
                  <option value="corporate">Corporate</option>
                </select>
              </div>

              <div>
                <label htmlFor="cus-group" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Customer Group
                </label>
                <input
                  id="cus-group"
                  type="text"
                  value={customerGroup}
                  onChange={(e) => setCustomerGroup(e.target.value)}
                  placeholder="Customer group or tier"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label htmlFor="cus-discount" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Default Discount (%)
                </label>
                <input
                  id="cus-discount"
                  type="number"
                  min={0}
                  max={50}
                  step="0.5"
                  value={defaultDiscountPct}
                  onChange={(e) => setDefaultDiscountPct(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label htmlFor="cus-credit" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Credit Limit ({currencyCode})
                </label>
                <input
                  id="cus-credit"
                  type="number"
                  min={0}
                  step="0.01"
                  disabled={!canApproveCredit}
                  value={creditLimitMajor}
                  onChange={(e) => setCreditLimitMajor(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs tabular-nums disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                {!canApproveCredit && (
                  <p className="mt-1 text-[10px] text-amber-600 dark:text-amber-400">
                    Approve Transactions permission required to set credit limits.
                  </p>
                )}
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="cus-address" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Physical Address
                </label>
                <input
                  id="cus-address"
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="cus-notes" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Notes / Credit Terms
                </label>
                <input
                  id="cus-notes"
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Net 14 days settlement terms"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{saving ? 'Saving...' : editingCustomer ? 'Save Changes' : 'Register Customer'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {(statementData || statementLoading) && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="statement-title"
        >
          <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            {statementLoading || !statementData ? (
              <div className="py-12 text-center text-xs text-slate-500">Loading statement...</div>
            ) : (
              <div className="space-y-5">
                <div className="flex items-start justify-between border-b border-slate-200 pb-4 dark:border-slate-800">
                  <div>
                    <div className="font-mono text-xs text-emerald-700 dark:text-emerald-400">
                      Customer Statement · {statementData.customer.customerCode}
                    </div>
                    <h3
                      id="statement-title"
                      className="mt-1 font-display text-lg font-bold text-slate-900 dark:text-slate-50"
                    >
                      {statementData.customer.fullName}
                    </h3>
                    <p className="text-xs text-slate-500">
                      {statementData.customer.phone || 'No phone'} ·{' '}
                      {statementData.customer.email || 'No email'} · Loyalty:{' '}
                      <span className="font-mono font-semibold">
                        {statementData.customer.loyaltyPoints} pts
                      </span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setStatementData(null)}
                    aria-label="Close customer statement"
                    className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                {statementData.overdueEntriesCount > 0 && (
                  <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                    <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      Overdue credit indicator: {statementData.overdueEntriesCount} credit ledger entry(s) past scheduled due date.
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                    <div className="text-[11px] text-slate-500">Credit Limit</div>
                    <div className="mt-1 font-mono text-sm font-bold tabular-nums">
                      {formatMinorUnits(statementData.customer.creditLimitMinor, currencyCode)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                    <div className="text-[11px] text-slate-500">Outstanding Balance</div>
                    <div className="mt-1 font-mono text-sm font-bold tabular-nums text-amber-700 dark:text-amber-400">
                      {formatMinorUnits(statementData.customer.outstandingBalanceMinor, currencyCode)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                    <div className="text-[11px] text-slate-500">Available Credit</div>
                    <div className="mt-1 font-mono text-sm font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatMinorUnits(
                        Math.max(
                          0,
                          statementData.customer.creditLimitMinor -
                            statementData.customer.outstandingBalanceMinor
                        ),
                        currencyCode
                      )}
                    </div>
                  </div>
                </div>

                {statementData.customer.outstandingBalanceMinor > 0 && canCreate && (
                  <form
                    onSubmit={handleRecordRepayment}
                    className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 dark:border-emerald-900/50 dark:bg-emerald-950/20"
                  >
                    <h4 className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Record Partial or Full Credit Repayment
                    </h4>
                    <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-4">
                      <div>
                        <label htmlFor="repay-amount" className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                          Amount ({currencyCode})
                        </label>
                        <input
                          id="repay-amount"
                          type="number"
                          min="0.01"
                          step="0.01"
                          required
                          value={repayAmountMajor}
                          onChange={(e) => setRepayAmountMajor(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div>
                        <label htmlFor="repay-method" className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                          Payment Method
                        </label>
                        <select
                          id="repay-method"
                          value={repayMethod}
                          onChange={(e) =>
                            setRepayMethod(
                              e.target.value as 'cash' | 'mpesa' | 'card' | 'bank_transfer'
                            )
                          }
                          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        >
                          <option value="cash">Cash</option>
                          <option value="mpesa">M-Pesa</option>
                          <option value="card">Card</option>
                          <option value="bank_transfer">Bank Transfer</option>
                        </select>
                      </div>
                      <div>
                        <label htmlFor="repay-ref" className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                          Reference Code
                        </label>
                        <input
                          id="repay-ref"
                          type="text"
                          value={repayRef}
                          onChange={(e) => setRepayRef(e.target.value)}
                          placeholder={repayMethod === 'cash' ? 'Optional' : 'Required ref'}
                          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div className="flex items-end">
                        <button
                          type="submit"
                          disabled={repaying}
                          className="w-full rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                        >
                          {repaying ? 'Posting...' : 'Post Repayment'}
                        </button>
                      </div>
                    </div>
                  </form>
                )}

                <div>
                  <h4 className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Credit Ledger Transactions ({statementData.transactions.length})
                  </h4>
                  {statementData.transactions.length === 0 ? (
                    <p className="mt-2 text-xs text-slate-500">No credit ledger transactions recorded.</p>
                  ) : (
                    <div className="mt-2 overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                            <th className="py-2 pr-3 font-medium">Type</th>
                            <th className="px-3 py-2 font-medium">Notes / Method</th>
                            <th className="px-3 py-2 text-right font-medium">Amount</th>
                            <th className="px-3 py-2 text-right font-medium">Balance After</th>
                            <th className="py-2 pl-3 text-right font-medium">Date</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {statementData.transactions.map((t) => (
                            <tr key={t.id}>
                              <td className="py-2 pr-3 font-mono text-[11px] capitalize">
                                {t.txType.replace('_', ' ')}
                              </td>
                              <td className="px-3 py-2 text-slate-600 dark:text-slate-400">
                                {t.notes}
                                {t.referenceCode ? ` · Ref: ${t.referenceCode}` : ''}
                              </td>
                              <td
                                className={`px-3 py-2 text-right font-mono tabular-nums font-medium ${
                                  t.txType === 'repayment'
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-amber-700 dark:text-amber-400'
                                }`}
                              >
                                {t.txType === 'repayment' ? '-' : '+'}
                                {formatMinorUnits(t.amountMinor, currencyCode)}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums">
                                {formatMinorUnits(t.balanceAfterMinor, currencyCode)}
                              </td>
                              <td className="py-2 pl-3 text-right font-mono text-[11px] text-slate-500">
                                {new Date(t.createdAt).toLocaleDateString()}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div>
                  <h4 className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Purchase History ({statementData.purchases.length})
                  </h4>
                  {statementData.purchases.length === 0 ? (
                    <p className="mt-2 text-xs text-slate-500">No linked POS sales for this customer yet.</p>
                  ) : (
                    <div className="mt-2 overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                            <th className="py-2 pr-3 font-medium">Receipt</th>
                            <th className="px-3 py-2 font-medium">Branch</th>
                            <th className="px-3 py-2 text-right font-medium">Total</th>
                            <th className="px-3 py-2 text-right font-medium">Paid</th>
                            <th className="px-3 py-2 text-right font-medium">Credit Due</th>
                            <th className="py-2 pl-3 text-right font-medium">Date</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {statementData.purchases.map((p) => (
                            <tr key={p.id}>
                              <td className="py-2 pr-3 font-mono font-semibold">{p.receiptNumber}</td>
                              <td className="px-3 py-2">{p.branchName}</td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums">
                                {formatMinorUnits(p.totalMinor, currencyCode)}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums">
                                {formatMinorUnits(p.paidMinor, currencyCode)}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums">
                                {formatMinorUnits(p.creditDueMinor, currencyCode)}
                              </td>
                              <td className="py-2 pl-3 text-right font-mono text-[11px] text-slate-500">
                                {new Date(p.createdAt).toLocaleDateString()}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
