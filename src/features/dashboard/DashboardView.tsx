import React from 'react';
import {
  ArrowUpRight,
  Coins,
  Package,
  ReceiptText,
  ShoppingCart,
  Store,
} from 'lucide-react';
import type {
  BusinessProfile,
  CurrencyPreferences,
  DashboardSnapshot,
  DesktopRuntimeInfo,
  NavRouteId,
} from '../../types/pos';
import { BUSINESS_MODULES, getCategoryOption } from '../../utils/businessModules';
import { formatMinorUnits } from '../../utils/currency';

interface DashboardViewProps {
  businessProfile: BusinessProfile;
  currencyPreferences: CurrencyPreferences;
  snapshot: DashboardSnapshot;
  runtimeInfo: DesktopRuntimeInfo;
  onNavigate: (route: NavRouteId) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  businessProfile,
  currencyPreferences,
  snapshot,
  runtimeInfo,
  onNavigate,
}) => {
  const baseCode = currencyPreferences.baseCurrencyCode;
  const categoryLabel =
    businessProfile.category === 'other' && businessProfile.customCategoryLabel
      ? businessProfile.customCategoryLabel
      : getCategoryOption(businessProfile.category).label;

  const primaryKpis = [
    {
      label: 'Total Sales',
      value: formatMinorUnits(snapshot.totalSalesMinor, baseCode),
      context: 'Cumulative recorded sales',
    },
    {
      label: "Today's Revenue",
      value: formatMinorUnits(snapshot.todayRevenueMinor, baseCode),
      context: 'Current business day',
    },
    {
      label: 'Gross Profit',
      value: formatMinorUnits(snapshot.grossProfitMinor, baseCode),
      context: 'Net revenue minus cost of goods',
    },
    {
      label: 'Net Profit',
      value:
        snapshot.netProfitMinor === null
          ? 'N/A'
          : formatMinorUnits(snapshot.netProfitMinor, baseCode),
      context:
        snapshot.netProfitMinor === null
          ? 'Available once sales & expenses post'
          : 'Gross profit less recorded expenses',
    },
    {
      label: 'Transactions',
      value: String(snapshot.transactionCount),
      context: 'Completed sales receipts',
    },
  ];

  const operationalKpis = [
    {
      label: 'Total Products',
      value: String(snapshot.totalProducts),
      context: 'Active catalog SKUs',
    },
    {
      label: 'Low-Stock Alerts',
      value: String(snapshot.lowStockProducts),
      context: 'Below reorder threshold',
    },
    {
      label: 'Pending Customer Payments',
      value: formatMinorUnits(snapshot.pendingCustomerPaymentsMinor, baseCode),
      context: 'Open credit receivables',
    },
    {
      label: 'Supplier Balances',
      value: formatMinorUnits(snapshot.outstandingSupplierBalancesMinor, baseCode),
      context: 'Accounts payable',
    },
    {
      label: 'Total Expenses',
      value: formatMinorUnits(snapshot.totalExpensesMinor, baseCode),
      context: 'Approved operating expenses',
    },
  ];

  const activeModuleList = BUSINESS_MODULES.filter((mod) =>
    businessProfile.enabledModules.includes(mod.key)
  );

  const maxTrendRevenue = Math.max(
    1,
    ...snapshot.salesTrend.map((point) => point.revenueMinor)
  );

  const branchRows =
    snapshot.branchPerformance.length > 0
      ? snapshot.branchPerformance
      : [
          {
            branchId: 'default',
            branchName: businessProfile.branchName,
            transactionCount: 0,
            revenueMinor: 0,
          },
        ];

  return (
    <div className="space-y-8">
      <section className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-6 sm:flex-row sm:items-end dark:border-slate-800">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>{categoryLabel}</span>
            <span aria-hidden="true">·</span>
            <span>{businessProfile.country}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">{baseCode}</span>
            <span aria-hidden="true">·</span>
            <span>
              {runtimeInfo.storageMode === 'tauri-app-data-json'
                ? 'Desktop Storage'
                : 'SQLite Database'}
            </span>
          </div>
          <h2 className="mt-1.5 font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            {businessProfile.businessName}
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Active Branch: {businessProfile.branchName} —{' '}
            {snapshot.transactionCount > 0
              ? `${snapshot.transactionCount} live POS ${snapshot.transactionCount === 1 ? 'sale' : 'sales'} and ${snapshot.totalProducts} active catalog ${snapshot.totalProducts === 1 ? 'SKU' : 'SKUs'} synced.`
              : snapshot.totalProducts > 0
                ? `${snapshot.totalProducts} active catalog ${snapshot.totalProducts === 1 ? 'SKU' : 'SKUs'} synced from database.`
                : 'Ready for sales and inventory.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('products')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-emerald-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <Package className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Products &amp; Stock</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('currencies')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-emerald-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <Coins className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Manage Currencies</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('pos')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 whitespace-nowrap shrink-0"
          >
            <ShoppingCart className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Open POS Checkout</span>
          </button>
        </div>
      </section>

      <section aria-label="Financial Summary">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Financial Overview
          </h3>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Reported in {baseCode}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-slate-200 bg-slate-200 sm:grid-cols-2 lg:grid-cols-5 dark:border-slate-800 dark:bg-slate-800">
          {primaryKpis.map((kpi) => (
            <div key={kpi.label} className="bg-white p-4 dark:bg-slate-900">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                {kpi.label}
              </div>
              <div className="mt-2 font-mono text-xl font-semibold tracking-tight text-slate-900 tabular-nums dark:text-slate-50">
                {kpi.value}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {kpi.context}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section aria-label="Operational Summary">
        <h3 className="mb-3 font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
          Inventory &amp; Accounts
        </h3>

        <div className="grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-slate-200 bg-slate-200 sm:grid-cols-2 lg:grid-cols-5 dark:border-slate-800 dark:bg-slate-800">
          {operationalKpis.map((kpi) => (
            <div key={kpi.label} className="bg-white p-4 dark:bg-slate-900">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                {kpi.label}
              </div>
              <div className="mt-2 font-mono text-xl font-semibold tracking-tight text-slate-900 tabular-nums dark:text-slate-50">
                {kpi.value}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {kpi.context}
              </div>
            </div>
          ))}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-2 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between border-b border-slate-200 pb-4 dark:border-slate-800">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Sales &amp; Revenue Trends
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Live transaction telemetry from recorded POS sales
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('pos')}
              className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 hover:text-emerald-700 dark:text-emerald-400 dark:hover:text-emerald-300 whitespace-nowrap shrink-0"
            >
              <span>Open POS Terminal</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          {!snapshot.hasRecordedTransactions ? (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-400 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-500">
                <ReceiptText className="h-6 w-6" aria-hidden="true" />
              </div>
              <h4 className="mt-4 font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                No transactions recorded yet
              </h4>
              <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                MorBil POS displays only verified database records. Complete a checkout sale in the
                Point of Sale terminal to see live revenue trends and receipts here.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('pos')}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <ShoppingCart className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Launch POS Checkout</span>
              </button>
            </div>
          ) : (
            <div className="space-y-6 py-5">
              {snapshot.salesTrend.length > 0 && (
                <div>
                  <div className="mb-3 text-xs font-semibold text-slate-700 dark:text-slate-300">
                    7-Day Revenue Trend
                  </div>
                  <div className="grid grid-cols-7 items-end gap-2 rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950/60">
                    {snapshot.salesTrend.map((point) => {
                      const heightPct =
                        point.revenueMinor > 0
                          ? Math.max(10, Math.round((point.revenueMinor / maxTrendRevenue) * 100))
                          : 4;
                      return (
                        <div key={point.date} className="flex flex-col items-center gap-1.5">
                          <div className="flex h-24 w-full items-end justify-center">
                            <div
                              title={`${point.date}: ${formatMinorUnits(point.revenueMinor, baseCode)} (${point.transactionCount} sales)`}
                              style={{ height: `${heightPct}%` }}
                              className={`w-full max-w-[28px] rounded-t ${
                                point.revenueMinor > 0
                                  ? 'bg-emerald-600 dark:bg-emerald-500'
                                  : 'bg-slate-200 dark:bg-slate-800'
                              }`}
                            />
                          </div>
                          <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                            {point.date.slice(5)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div>
                <div className="mb-2 flex items-center justify-between">
                  <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Recent Transactions
                  </h4>
                  <button
                    type="button"
                    onClick={() => onNavigate('pos')}
                    className="text-xs font-medium text-emerald-600 hover:underline dark:text-emerald-400"
                  >
                    View all receipts
                  </button>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                        <th className="py-2 pr-3 font-medium">Receipt</th>
                        <th className="px-3 py-2 font-medium">Customer</th>
                        <th className="px-3 py-2 font-medium">Branch</th>
                        <th className="px-3 py-2 text-right font-medium">Net Amount</th>
                        <th className="py-2 pl-3 text-right font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {snapshot.recentSales.map((sale) => (
                        <tr key={sale.id} className="h-10">
                          <td className="py-2 pr-3 font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {sale.receiptNumber}
                          </td>
                          <td className="px-3 py-2 text-slate-700 dark:text-slate-300">
                            {sale.customerName}
                          </td>
                          <td className="px-3 py-2 text-slate-500 dark:text-slate-400">
                            {sale.branchName}
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                            {formatMinorUnits(sale.netMinor, baseCode)}
                          </td>
                          <td className="py-2 pl-3 text-right capitalize text-slate-600 dark:text-slate-400">
                            {sale.status.replace('_', ' ')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
            <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Branch Performance
            </h4>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    <th className="py-2 pr-4 font-medium">Branch</th>
                    <th className="px-4 py-2 font-medium">Category</th>
                    <th className="px-4 py-2 text-right font-medium">Transactions</th>
                    <th className="py-2 pl-4 text-right font-medium">Revenue</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {branchRows.map((branch) => (
                    <tr key={branch.branchId} className="h-10 text-slate-700 dark:text-slate-300">
                      <td className="py-2 pr-4 font-medium text-slate-900 dark:text-slate-100">
                        {branch.branchName}
                      </td>
                      <td className="px-4 py-2">{categoryLabel}</td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums">
                        {branch.transactionCount}
                      </td>
                      <td className="py-2 pl-4 text-right font-mono tabular-nums">
                        {formatMinorUnits(branch.revenueMinor, baseCode)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <section className="space-y-6">
          <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4 dark:border-slate-800">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Top-Selling Products
              </h3>
              <Package className="h-4 w-4 text-slate-400" aria-hidden="true" />
            </div>

            {snapshot.topSellingProducts.length > 0 ? (
              <ul className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
                {snapshot.topSellingProducts.map((item, idx) => (
                  <li key={item.productId} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-slate-900 dark:text-slate-100">
                        {idx + 1}. {item.productName}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {item.sku} · {item.unitsSold} {item.unitsSold === 1 ? 'unit' : 'units'} sold
                      </div>
                    </div>
                    <span className="font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400 shrink-0">
                      {formatMinorUnits(item.revenueMinor, baseCode)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="py-8 text-center">
                {snapshot.totalProducts > 0 ? (
                  <div className="space-y-3">
                    <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                      <span className="font-mono font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                        {snapshot.totalProducts}
                      </span>{' '}
                      active product {snapshot.totalProducts === 1 ? 'SKU is' : 'SKUs are'} stocked in
                      your catalog. Rankings populate once POS sales are recorded.
                    </p>
                    <button
                      type="button"
                      onClick={() => onNavigate('pos')}
                      className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 hover:text-emerald-700 dark:text-emerald-400"
                    >
                      <span>Open POS Terminal</span>
                      <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                      No product SKUs have been registered yet. Add catalog products, variations,
                      and opening branch stock in Products &amp; Inventory.
                    </p>
                    <button
                      type="button"
                      onClick={() => onNavigate('products')}
                      className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 hover:text-emerald-700 dark:text-emerald-400"
                    >
                      <span>Set up Product Catalog</span>
                      <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4 dark:border-slate-800">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Configured Modules
              </h3>
              <Store className="h-4 w-4 text-slate-400" aria-hidden="true" />
            </div>

            <ul className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
              {activeModuleList.length === 0 ? (
                <li className="py-3 text-xs text-slate-500 dark:text-slate-400">
                  No optional modules selected. Configure modules in Settings.
                </li>
              ) : (
                activeModuleList.map((mod) => (
                  <li key={mod.key} className="flex items-center justify-between gap-3 py-2.5">
                    <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
                      {mod.label}
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400 shrink-0">
                      {mod.phase}
                    </span>
                  </li>
                ))
              )}
            </ul>
          </div>
        </section>
      </div>
    </div>
  );
};
