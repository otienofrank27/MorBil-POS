import React, { useCallback, useEffect, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  ChefHat,
  Plus,
  Split,
  Trash2,
  UtensilsCrossed,
} from 'lucide-react';
import type {
  BusinessMemberRecord,
  KitchenOrderRecord,
  ProductRecord,
  RestaurantReservationRecord,
  RestaurantTableRecord,
  UserBusinessMembership,
} from '../../types/pos';
import { apiClient } from '../../services/apiClient';
import { formatMinorUnits, getCurrencyByCode, toMinorUnits } from '../../utils/currency';

interface RestaurantModuleViewProps {
  activeBusiness: UserBusinessMembership;
  currencyCode: string;
}

type RestaurantTab = 'kds' | 'tables' | 'reservations';

interface DraftOrderLine {
  key: string;
  productId: string | null;
  name: string;
  unitPriceMinor: number;
  quantity: number;
  kitchenNote: string;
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

export const RestaurantModuleView: React.FC<RestaurantModuleViewProps> = ({
  activeBusiness,
  currencyCode,
}) => {
  const decimals = getCurrencyByCode(currencyCode).decimalPlaces;
  const canCreate = activeBusiness.permissions.includes('create_records');
  const canEdit = activeBusiness.permissions.includes('edit_records');

  const [tab, setTab] = useState<RestaurantTab>('kds');
  const [branchId, setBranchId] = useState(
    activeBusiness.branchId ?? activeBusiness.branches[0]?.id ?? ''
  );
  const [tables, setTables] = useState<RestaurantTableRecord[]>([]);
  const [reservations, setReservations] = useState<RestaurantReservationRecord[]>([]);
  const [orders, setOrders] = useState<KitchenOrderRecord[]>([]);
  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [members, setMembers] = useState<BusinessMemberRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [orderType, setOrderType] = useState<'dine_in' | 'takeaway' | 'delivery'>('dine_in');
  const [orderTableId, setOrderTableId] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [serviceChargeMajor, setServiceChargeMajor] = useState('0');
  const [splitCount, setSplitCount] = useState('1');
  const [orderNotes, setOrderNotes] = useState('');
  const [draftLines, setDraftLines] = useState<DraftOrderLine[]>([]);
  const [selectedProductId, setSelectedProductId] = useState('');
  const [customItemName, setCustomItemName] = useState('');
  const [customItemPriceMajor, setCustomItemPriceMajor] = useState('');
  const [customKitchenNote, setCustomKitchenNote] = useState('');

  const [tableNumber, setTableNumber] = useState('');
  const [tableArea, setTableArea] = useState('Main Dining');
  const [tableCapacity, setTableCapacity] = useState('4');
  const [tableWaiterId, setTableWaiterId] = useState('');

  const [resGuestName, setResGuestName] = useState('');
  const [resGuestPhone, setResGuestPhone] = useState('');
  const [resPartySize, setResPartySize] = useState('2');
  const [resTime, setResTime] = useState(() => new Date().toISOString().slice(0, 16));
  const [resTableId, setResTableId] = useState('');
  const [resNotes, setResNotes] = useState('');

  const loadData = useCallback(async () => {
    setError('');
    try {
      const [restRes, prodRes, memRes] = await Promise.all([
        apiClient.getRestaurantOverview(activeBusiness.businessId, branchId || undefined),
        apiClient.getProducts(activeBusiness.businessId),
        apiClient.getMembers(activeBusiness.businessId),
      ]);
      setTables(restRes.tables);
      setReservations(restRes.reservations);
      setOrders(restRes.orders);
      setProducts(prodRes.products);
      setMembers(memRes.members.filter((m) => m.status === 'active'));
      if (!orderTableId && restRes.tables.length > 0) {
        setOrderTableId(restRes.tables[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load restaurant operations.');
    } finally {
      setLoading(false);
    }
  }, [activeBusiness.businessId, branchId, orderTableId]);

  useEffect(() => {
    setLoading(true);
    void loadData();
  }, [loadData]);

  const addProductLine = () => {
    const prod = products.find((p) => p.id === selectedProductId);
    if (!prod) return;
    setDraftLines((prev) => {
      const existing = prev.find((l) => l.productId === prod.id && !l.kitchenNote);
      if (existing) {
        return prev.map((l) =>
          l.key === existing.key ? { ...l, quantity: l.quantity + 1 } : l
        );
      }
      return [
        ...prev,
        {
          key: `line_${Date.now()}_${prev.length}`,
          productId: prod.id,
          name: prod.name,
          unitPriceMinor: prod.sellingPriceMinor,
          quantity: 1,
          kitchenNote: '',
        },
      ];
    });
  };

  const addCustomLine = () => {
    const priceMinor = safeToMinor(customItemPriceMajor, decimals);
    if (customItemName.trim().length < 2 || priceMinor <= 0) {
      setError('Enter menu item name and positive price.');
      return;
    }
    setError('');
    setDraftLines((prev) => [
      ...prev,
      {
        key: `custom_${Date.now()}_${prev.length}`,
        productId: null,
        name: customItemName.trim(),
        unitPriceMinor: priceMinor,
        quantity: 1,
        kitchenNote: customKitchenNote.trim(),
      },
    ]);
    setCustomItemName('');
    setCustomItemPriceMajor('');
    setCustomKitchenNote('');
  };

  const handleSubmitOrder = async (event: React.FormEvent) => {
    event.preventDefault();
    if (draftLines.length === 0) {
      setError('Add at least one dish or beverage to send to the kitchen.');
      return;
    }
    setError('');
    setNotice('');
    try {
      const res = await apiClient.createKitchenOrder(activeBusiness.businessId, {
        branchId,
        orderType,
        tableId: orderType === 'dine_in' ? orderTableId : null,
        customerName: customerName.trim() || undefined,
        customerPhone: customerPhone.trim() || undefined,
        deliveryAddress: orderType === 'delivery' ? deliveryAddress.trim() : undefined,
        serviceChargeMinor: safeToMinor(serviceChargeMajor, decimals),
        splitCount: Math.max(1, Number(splitCount || 1)),
        notes: orderNotes.trim() || undefined,
        items: draftLines.map((l) => ({
          productId: l.productId,
          name: l.name,
          unitPriceMinor: l.unitPriceMinor,
          quantity: l.quantity,
          kitchenNote: l.kitchenNote,
        })),
      });
      setDraftLines([]);
      setCustomerName('');
      setCustomerPhone('');
      setDeliveryAddress('');
      setOrderNotes('');
      setNotice(`Kitchen ticket ${res.orderNumber} queued for preparation.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send kitchen order.');
    }
  };

  const handleOrderStatus = async (
    orderId: string,
    status: KitchenOrderRecord['status']
  ) => {
    setError('');
    setNotice('');
    try {
      await apiClient.updateKitchenOrder(activeBusiness.businessId, orderId, { status });
      setNotice(`Kitchen ticket updated to "${status}".`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update kitchen ticket.');
    }
  };

  const handleSplitChange = async (orderId: string, nextSplit: number) => {
    if (nextSplit < 1) return;
    try {
      await apiClient.updateKitchenOrder(activeBusiness.businessId, orderId, {
        splitCount: nextSplit,
      });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update bill split.');
    }
  };

  const handleCreateTable = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!tableNumber.trim()) return;
    setError('');
    setNotice('');
    try {
      await apiClient.createRestaurantTable(activeBusiness.businessId, {
        branchId,
        tableNumber: tableNumber.trim(),
        area: tableArea.trim() || 'Main Dining',
        capacity: Math.max(1, Number(tableCapacity || 4)),
        assignedWaiterUserId: tableWaiterId || null,
      });
      setTableNumber('');
      setNotice('Dining table added.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add table.');
    }
  };

  const handleCreateReservation = async (event: React.FormEvent) => {
    event.preventDefault();
    if (resGuestName.trim().length < 2) return;
    setError('');
    setNotice('');
    try {
      await apiClient.createRestaurantReservation(activeBusiness.businessId, {
        branchId,
        tableId: resTableId || null,
        guestName: resGuestName.trim(),
        guestPhone: resGuestPhone.trim(),
        partySize: Math.max(1, Number(resPartySize || 2)),
        reservedFor: resTime,
        notes: resNotes.trim(),
      });
      setResGuestName('');
      setResGuestPhone('');
      setResNotes('');
      setNotice('Table reservation confirmed.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save reservation.');
    }
  };

  const activeKdsOrders = orders.filter((o) => o.status !== 'billed' && o.status !== 'cancelled');

  return (
    <div className="space-y-6">
      <section className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end dark:border-slate-800">
        <div>
          <div className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
            Hospitality Vertical · Restaurant Operations
          </div>
          <h2 className="mt-1 font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Restaurant Tables, Reservations &amp; Kitchen Display
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Manage floor seating, waiter assignments, reservations, dine-in/takeaway/delivery kitchen tickets, service charges, and split bills.
          </p>
        </div>

        <select
          aria-label="Filter restaurant by branch"
          value={branchId}
          onChange={(e) => setBranchId(e.target.value)}
          className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
        >
          {activeBusiness.branches.map((b) => (
            <option key={b.id} value={b.id}>
              Branch: {b.branchName}
            </option>
          ))}
        </select>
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

      <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 dark:border-slate-800">
        {[
          { id: 'kds', label: `Kitchen Display & Orders (${activeKdsOrders.length})`, icon: ChefHat },
          { id: 'tables', label: `Tables & Waiters (${tables.length})`, icon: UtensilsCrossed },
          { id: 'reservations', label: `Reservations (${reservations.length})`, icon: CalendarClock },
        ].map((item) => {
          const Icon = item.icon;
          const isActive = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as RestaurantTab)}
              className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                isActive
                  ? 'border-emerald-600 text-emerald-700 dark:border-emerald-400 dark:text-emerald-300'
                  : 'border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="py-10 text-center text-xs text-slate-500">Loading restaurant floor...</div>
      ) : (
        <>
          {tab === 'kds' && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              {canCreate && (
                <form
                  onSubmit={handleSubmitOrder}
                  className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900"
                >
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                    New Kitchen Order Ticket
                  </h3>

                  <div className="grid grid-cols-3 gap-1.5 rounded-lg border border-slate-200 bg-slate-50 p-1 dark:border-slate-700 dark:bg-slate-950">
                    {(
                      [
                        { id: 'dine_in', label: 'Dine-In' },
                        { id: 'takeaway', label: 'Takeaway' },
                        { id: 'delivery', label: 'Delivery' },
                      ] as const
                    ).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setOrderType(t.id)}
                        className={`rounded-md py-1.5 text-xs font-medium ${
                          orderType === t.id
                            ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                            : 'text-slate-500'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>

                  {orderType === 'dine_in' && (
                    <div>
                      <label htmlFor="kds-table" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Select Table *
                      </label>
                      <select
                        id="kds-table"
                        value={orderTableId}
                        onChange={(e) => setOrderTableId(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      >
                        <option value="">Choose a table...</option>
                        {tables.map((t) => (
                          <option key={t.id} value={t.id}>
                            Table {t.tableNumber} ({t.area} · {t.status})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      aria-label="Guest or customer name"
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="Guest name"
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <input
                      type="tel"
                      aria-label="Guest phone"
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      placeholder="Phone"
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>

                  {orderType === 'delivery' && (
                    <input
                      type="text"
                      required
                      aria-label="Delivery address"
                      value={deliveryAddress}
                      onChange={(e) => setDeliveryAddress(e.target.value)}
                      placeholder="Delivery street / apartment..."
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  )}

                  <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                    <div className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      Add from Catalog or Custom Kitchen Item
                    </div>
                    <div className="flex gap-2">
                      <select
                        aria-label="Select catalog dish"
                        value={selectedProductId}
                        onChange={(e) => setSelectedProductId(e.target.value)}
                        className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      >
                        <option value="">Choose catalog item...</option>
                        {products.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({formatMinorUnits(p.sellingPriceMinor, currencyCode)})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={addProductLine}
                        disabled={!selectedProductId}
                        className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800"
                      >
                        Add
                      </button>
                    </div>

                    <div className="grid grid-cols-3 gap-1.5">
                      <input
                        type="text"
                        aria-label="Custom dish name"
                        value={customItemName}
                        onChange={(e) => setCustomItemName(e.target.value)}
                        placeholder="Custom dish"
                        className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                      <input
                        type="number"
                        step="0.01"
                        aria-label="Custom dish price"
                        value={customItemPriceMajor}
                        onChange={(e) => setCustomItemPriceMajor(e.target.value)}
                        placeholder="Price"
                        className="rounded-lg border border-slate-300 bg-white px-2 py-1 font-mono text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                      <button
                        type="button"
                        onClick={addCustomLine}
                        className="rounded-lg bg-slate-800 px-2 py-1 text-xs font-medium text-white hover:bg-slate-700"
                      >
                        + Dish
                      </button>
                    </div>
                  </div>

                  {draftLines.length > 0 && (
                    <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 px-3 dark:divide-slate-800 dark:border-slate-800">
                      {draftLines.map((line) => (
                        <div key={line.key} className="flex items-center justify-between py-2 text-xs">
                          <div>
                            <div className="font-medium">
                              {line.quantity}x {line.name}
                            </div>
                            <div className="font-mono text-[11px] text-slate-500">
                              {formatMinorUnits(line.unitPriceMinor * line.quantity, currencyCode)}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              setDraftLines((prev) => prev.filter((l) => l.key !== line.key))
                            }
                            aria-label={`Remove ${line.name}`}
                            className="text-slate-400 hover:text-red-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label htmlFor="kds-service" className="block text-[11px] text-slate-500">
                        Service Charge ({currencyCode})
                      </label>
                      <input
                        id="kds-service"
                        type="number"
                        min={0}
                        step="0.01"
                        value={serviceChargeMajor}
                        onChange={(e) => setServiceChargeMajor(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label htmlFor="kds-split" className="block text-[11px] text-slate-500">
                        Split Bill Ways
                      </label>
                      <input
                        id="kds-split"
                        type="number"
                        min={1}
                        max={20}
                        value={splitCount}
                        onChange={(e) => setSplitCount(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Send to Kitchen Display</span>
                  </button>
                </form>
              )}

              <div className={canCreate ? 'lg:col-span-7' : 'lg:col-span-12'}>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  {orders.length === 0 ? (
                    <div className="col-span-full rounded-xl border border-slate-200 bg-white py-14 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900">
                      No kitchen orders queued yet.
                    </div>
                  ) : (
                    orders.map((order) => {
                      const perSplitMinor = Math.ceil(order.totalMinor / Math.max(1, order.splitCount));
                      const nextActionMap: Record<
                        KitchenOrderRecord['status'],
                        { label: string; next: KitchenOrderRecord['status'] } | null
                      > = {
                        queued: { label: 'Start Preparing', next: 'preparing' },
                        preparing: { label: 'Mark Ready', next: 'ready' },
                        ready: { label: 'Mark Served', next: 'served' },
                        served: { label: 'Settle & Free Table', next: 'billed' },
                        billed: null,
                        cancelled: null,
                      };
                      const nextStep = nextActionMap[order.status];

                      return (
                        <div
                          key={order.id}
                          className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
                        >
                          <div>
                            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-2.5 dark:border-slate-800">
                              <div>
                                <div className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100">
                                  {order.orderNumber} ·{' '}
                                  <span className="capitalize">
                                    {order.orderType.replace('_', ' ')}
                                  </span>
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  {order.tableNumber ? `Table ${order.tableNumber}` : order.customerName}
                                  {order.waiterName ? ` · Waiter: ${order.waiterName}` : ''}
                                </div>
                              </div>
                              <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase dark:border-slate-700 dark:bg-slate-800">
                                {order.status}
                              </span>
                            </div>

                            <ul className="mt-2.5 space-y-1 text-xs">
                              {order.items.map((item, idx) => (
                                <li key={`${order.id}_${idx}`} className="flex justify-between">
                                  <span>
                                    <span className="font-mono font-semibold">{item.quantity}x</span>{' '}
                                    {item.name}
                                  </span>
                                  <span className="font-mono tabular-nums text-slate-500">
                                    {formatMinorUnits(item.lineTotalMinor, currencyCode)}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </div>

                          <div className="mt-3 border-t border-slate-100 pt-3 text-xs dark:border-slate-800">
                            <div className="flex items-center justify-between">
                              <span className="font-semibold">
                                Total: {formatMinorUnits(order.totalMinor, currencyCode)}
                              </span>
                              <div className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400">
                                <Split className="h-3 w-3" aria-hidden="true" />
                                <span>Split {order.splitCount}x:</span>
                                <span className="font-mono font-semibold">
                                  {formatMinorUnits(perSplitMinor, currencyCode)}
                                </span>
                                {order.status !== 'billed' && order.status !== 'cancelled' && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleSplitChange(order.id, order.splitCount + 1)
                                    }
                                    className="rounded border border-slate-200 px-1.5 py-0.5 text-[10px] hover:bg-slate-50 dark:border-slate-700"
                                  >
                                    +1
                                  </button>
                                )}
                              </div>
                            </div>

                            {nextStep && canCreate && (
                              <div className="mt-3 flex gap-2">
                                <button
                                  type="button"
                                  onClick={() => void handleOrderStatus(order.id, nextStep.next)}
                                  className="flex-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                                >
                                  {nextStep.label}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleOrderStatus(order.id, 'cancelled')}
                                  className="rounded-lg border border-red-200 px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 dark:border-red-900/50 dark:text-red-400"
                                >
                                  Cancel
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          )}

          {tab === 'tables' && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              {canEdit && (
                <form
                  onSubmit={handleCreateTable}
                  className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 lg:col-span-4 dark:border-slate-800 dark:bg-slate-900"
                >
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Register Dining Table
                  </h3>
                  <div>
                    <label htmlFor="tbl-num" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Table Number / Label *
                    </label>
                    <input
                      id="tbl-num"
                      type="text"
                      required
                      value={tableNumber}
                      onChange={(e) => setTableNumber(e.target.value)}
                      placeholder="Table number"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label htmlFor="tbl-area" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Section / Area
                      </label>
                      <input
                        id="tbl-area"
                        type="text"
                        value={tableArea}
                        onChange={(e) => setTableArea(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label htmlFor="tbl-cap" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Seats
                      </label>
                      <input
                        id="tbl-cap"
                        type="number"
                        min={1}
                        value={tableCapacity}
                        onChange={(e) => setTableCapacity(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="tbl-waiter" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Assign Waiter
                    </label>
                    <select
                      id="tbl-waiter"
                      value={tableWaiterId}
                      onChange={(e) => setTableWaiterId(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    >
                      <option value="">Unassigned</option>
                      {members.map((m) => (
                        <option key={m.userId} value={m.userId}>
                          {m.fullName} ({m.roleName})
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="submit"
                    className="w-full rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    Add Table
                  </button>
                </form>
              )}

              <div className={canEdit ? 'lg:col-span-8' : 'lg:col-span-12'}>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3">
                  {tables.map((t) => (
                    <div
                      key={t.id}
                      className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-display text-sm font-bold text-slate-900 dark:text-slate-50">
                          Table {t.tableNumber}
                        </span>
                        <span
                          className={`font-mono text-[11px] font-semibold uppercase ${
                            t.status === 'available'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : t.status === 'occupied'
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {t.status}
                        </span>
                      </div>
                      <div className="mt-1 text-xs text-slate-500">
                        {t.area} · {t.capacity} seats
                      </div>
                      <div className="mt-3 space-y-2 border-t border-slate-100 pt-2.5 dark:border-slate-800">
                        <select
                          aria-label={`Assign waiter for table ${t.tableNumber}`}
                          value={t.assignedWaiterUserId ?? ''}
                          onChange={(e) =>
                            void apiClient
                              .updateRestaurantTable(activeBusiness.businessId, t.id, {
                                assignedWaiterUserId: e.target.value || null,
                              })
                              .then(loadData)
                              .catch((err) =>
                                setError(
                                  err instanceof Error
                                    ? err.message
                                    : 'Unable to assign waiter to table.'
                                )
                              )
                          }
                          className="w-full rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-950"
                        >
                          <option value="">Unassigned Waiter</option>
                          {members.map((m) => (
                            <option key={m.userId} value={m.userId}>
                              {m.fullName}
                            </option>
                          ))}
                        </select>
                        <select
                          aria-label={`Status for table ${t.tableNumber}`}
                          value={t.status}
                          onChange={(e) =>
                            void apiClient
                              .updateRestaurantTable(activeBusiness.businessId, t.id, {
                                status: e.target.value as RestaurantTableRecord['status'],
                              })
                              .then(loadData)
                              .catch((err) =>
                                setError(
                                  err instanceof Error
                                    ? err.message
                                    : 'Unable to update table status.'
                                )
                              )
                          }
                          className="w-full rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-950"
                        >
                          <option value="available">Available</option>
                          <option value="occupied">Occupied</option>
                          <option value="reserved">Reserved</option>
                        </select>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {tab === 'reservations' && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              {canCreate && (
                <form
                  onSubmit={handleCreateReservation}
                  className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 lg:col-span-4 dark:border-slate-800 dark:bg-slate-900"
                >
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Book Table Reservation
                  </h3>
                  <input
                    type="text"
                    required
                    aria-label="Reservation guest name"
                    value={resGuestName}
                    onChange={(e) => setResGuestName(e.target.value)}
                    placeholder="Guest full name *"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <input
                    type="tel"
                    aria-label="Reservation guest phone"
                    value={resGuestPhone}
                    onChange={(e) => setResGuestPhone(e.target.value)}
                    placeholder="Guest phone"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="number"
                      min={1}
                      aria-label="Party size"
                      value={resPartySize}
                      onChange={(e) => setResPartySize(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <select
                      aria-label="Preferred table"
                      value={resTableId}
                      onChange={(e) => setResTableId(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    >
                      <option value="">Any Table</option>
                      {tables.map((t) => (
                        <option key={t.id} value={t.id}>
                          Table {t.tableNumber}
                        </option>
                      ))}
                    </select>
                  </div>
                  <input
                    type="datetime-local"
                    required
                    aria-label="Reservation date and time"
                    value={resTime}
                    onChange={(e) => setResTime(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <input
                    type="text"
                    aria-label="Reservation notes"
                    value={resNotes}
                    onChange={(e) => setResNotes(e.target.value)}
                    placeholder="Dietary / seating notes"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <button
                    type="submit"
                    className="w-full rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    Confirm Reservation
                  </button>
                </form>
              )}

              <section
                className={`rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 ${
                  canCreate ? 'lg:col-span-8' : 'lg:col-span-12'
                }`}
              >
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Upcoming &amp; Recent Reservations
                </h3>
                {reservations.length === 0 ? (
                  <p className="py-10 text-center text-xs text-slate-500">
                    No table reservations booked yet.
                  </p>
                ) : (
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                          <th className="py-2 pr-3 font-medium">Guest</th>
                          <th className="px-3 py-2 font-medium">Table &amp; Party</th>
                          <th className="px-3 py-2 font-medium">Scheduled</th>
                          <th className="px-3 py-2 font-medium">Status</th>
                          <th className="py-2 pl-3 text-right font-medium">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {reservations.map((r) => (
                          <tr key={r.id}>
                            <td className="py-2.5 pr-3 font-medium">
                              <div>{r.guestName}</div>
                              <div className="text-[11px] text-slate-500">{r.guestPhone}</div>
                            </td>
                            <td className="px-3 py-2.5">
                              {r.tableNumber} · {r.partySize} guests
                            </td>
                            <td className="px-3 py-2.5 font-mono text-[11px]">
                              {r.reservedFor.replace('T', ' ')}
                            </td>
                            <td className="px-3 py-2.5 capitalize font-medium">{r.status}</td>
                            <td className="py-2.5 pl-3 text-right whitespace-nowrap">
                              {r.status === 'confirmed' && (
                                <div className="inline-flex gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void apiClient
                                        .updateRestaurantReservation(
                                          activeBusiness.businessId,
                                          r.id,
                                          'seated'
                                        )
                                        .then(loadData)
                                        .catch((err) =>
                                          setError(
                                            err instanceof Error
                                              ? err.message
                                              : 'Unable to seat reservation guest.'
                                          )
                                        )
                                    }
                                    className="rounded bg-emerald-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-emerald-700"
                                  >
                                    Seat Guest
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void apiClient
                                        .updateRestaurantReservation(
                                          activeBusiness.businessId,
                                          r.id,
                                          'cancelled'
                                        )
                                        .then(loadData)
                                        .catch((err) =>
                                          setError(
                                            err instanceof Error
                                              ? err.message
                                              : 'Unable to cancel reservation.'
                                          )
                                        )
                                    }
                                    className="rounded border border-slate-200 px-2 py-1 text-[11px] dark:border-slate-700"
                                  >
                                    Cancel
                                  </button>
                                </div>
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
          )}
        </>
      )}
    </div>
  );
};
