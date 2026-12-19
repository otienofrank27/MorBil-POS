import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  Boxes,
  CheckCircle2,
  ClipboardList,
  FolderTree,
  Package,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import type {
  HardwareSettingsPayload,
  InventoryBatchRecord,
  InventorySummaryData,
  ProductCategoryRecord,
  ProductRecord,
  StockMovementRecord,
  SupplierRecord,
  UserBusinessMembership,
} from '../../types/pos';
import { apiClient } from '../../services/apiClient';
import { getDefaultHardwareSettings } from '../../services/hardware/hardwareSettingsService';
import { formatMinorUnits } from '../../utils/currency';
import { CatalogTab } from './CatalogTab';
import { CategoriesSuppliersTab } from './CategoriesSuppliersTab';
import { StockControlTab } from './StockControlTab';
import { MovementLedgerTab } from './MovementLedgerTab';

type InventoryTabId = 'catalog' | 'categories' | 'stock' | 'ledger';

interface ProductsInventoryViewProps {
  activeBusiness: UserBusinessMembership;
  currencyCode: string;
  hardwareSettings?: HardwareSettingsPayload;
  onInventoryMutated?: () => void;
}

const EMPTY_SUMMARY: InventorySummaryData = {
  totalProducts: 0,
  lowStockProducts: 0,
  outOfStockProducts: 0,
  totalStockUnits: 0,
  totalStockValuationMinor: 0,
  expiredBatches: 0,
  expiringSoonBatches: 0,
};

export const ProductsInventoryView: React.FC<ProductsInventoryViewProps> = ({
  activeBusiness,
  currencyCode,
  hardwareSettings,
  onInventoryMutated,
}) => {
  const effectiveHardware = hardwareSettings ?? getDefaultHardwareSettings(activeBusiness.branchId);
  const [activeTab, setActiveTab] = useState<InventoryTabId>('catalog');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [summary, setSummary] = useState<InventorySummaryData>(EMPTY_SUMMARY);
  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [categories, setCategories] = useState<ProductCategoryRecord[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierRecord[]>([]);
  const [batches, setBatches] = useState<InventoryBatchRecord[]>([]);
  const [movements, setMovements] = useState<StockMovementRecord[]>([]);

  const canEditCatalog = activeBusiness.permissions.includes('edit_records');
  const canManageStock = activeBusiness.permissions.includes('manage_stock');
  const canDeleteCatalog = activeBusiness.permissions.includes('delete_records');

  const loadAll = useCallback(
    async (silent: boolean = false) => {
      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError('');

      try {
        const [sumRes, prodRes, catRes, supRes, batRes, movRes] = await Promise.all([
          apiClient.getInventorySummary(activeBusiness.businessId),
          apiClient.getProducts(activeBusiness.businessId),
          apiClient.getCategories(activeBusiness.businessId),
          apiClient.getSuppliers(activeBusiness.businessId),
          apiClient.getBatches(activeBusiness.businessId),
          apiClient.getStockMovements(activeBusiness.businessId),
        ]);

        setSummary(sumRes);
        setProducts(prodRes.products);
        setCategories(catRes.categories);
        setSuppliers(supRes.suppliers);
        setBatches(batRes.batches);
        setMovements(movRes.movements);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load inventory data.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [activeBusiness.businessId]
  );

  useEffect(() => {
    void loadAll(false);
  }, [loadAll]);

  const handleDataChanged = useCallback(
    async (successMessage?: string) => {
      if (successMessage) {
        setNotice(successMessage);
      }
      await loadAll(true);
      onInventoryMutated?.();
    },
    [loadAll, onInventoryMutated]
  );

  const tabs: Array<{ id: InventoryTabId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'catalog', label: 'Catalog & Pricing', icon: Package },
    { id: 'categories', label: 'Categories & Suppliers', icon: FolderTree },
    { id: 'stock', label: 'Stock Control & Transfers', icon: ArrowLeftRight },
    { id: 'ledger', label: 'Movement Ledger', icon: ClipboardList },
  ];

  const batchAlertsCount = summary.expiredBatches + summary.expiringSoonBatches;

  return (
    <div className="space-y-6">
      <section className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end dark:border-slate-800">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>{activeBusiness.businessName}</span>
            <span aria-hidden="true">·</span>
            <span>{activeBusiness.branches.length} {activeBusiness.branches.length === 1 ? 'Branch' : 'Branches'}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">{currencyCode}</span>
          </div>
          <h2 className="mt-1 font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Products &amp; Inventory
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Manage multi-branch SKUs, variations, barcode lookup, stock transfers, batch expiry, and immutable stock movements.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadAll(true)}
          disabled={refreshing}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>{refreshing ? 'Refreshing...' : 'Refresh Inventory'}</span>
        </button>
      </section>

      {!canEditCatalog && !canManageStock && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Read-only inventory mode ({activeBusiness.roleName}). You can search products, inspect branch availability, and scan barcodes, while price edits, stock adjustments, and transfers require Inventory Manager or Storekeeper permissions.
          </span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => setError('')}
            className="font-medium underline hover:no-underline whitespace-nowrap shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{notice}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice('')}
            className="font-medium underline hover:no-underline whitespace-nowrap shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      <section aria-label="Inventory Summary">
        <div className="grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-slate-200 bg-slate-200 sm:grid-cols-2 lg:grid-cols-5 dark:border-slate-800 dark:bg-slate-800">
          <div className="bg-white p-4 dark:bg-slate-900">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Active SKUs</div>
            <div className="mt-1.5 font-mono text-xl font-semibold text-slate-900 tabular-nums dark:text-slate-50">
              {summary.totalProducts}
            </div>
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {categories.length} {categories.length === 1 ? 'category' : 'categories'}
            </div>
          </div>

          <div className="bg-white p-4 dark:bg-slate-900">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Total Stock Units</div>
            <div className="mt-1.5 font-mono text-xl font-semibold text-slate-900 tabular-nums dark:text-slate-50">
              {summary.totalStockUnits}
            </div>
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Across all active branches
            </div>
          </div>

          <div className="bg-white p-4 dark:bg-slate-900">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Stock Valuation (Cost)</div>
            <div className="mt-1.5 font-mono text-xl font-semibold text-slate-900 tabular-nums dark:text-slate-50">
              {formatMinorUnits(summary.totalStockValuationMinor, currencyCode)}
            </div>
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Valued at unit cost in {currencyCode}
            </div>
          </div>

          <div className="bg-white p-4 dark:bg-slate-900">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Low / Out-of-Stock</div>
            <div
              className={`mt-1.5 font-mono text-xl font-semibold tabular-nums ${
                summary.lowStockProducts > 0
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-slate-900 dark:text-slate-50'
              }`}
            >
              {summary.lowStockProducts}
            </div>
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {summary.outOfStockProducts} out of stock
            </div>
          </div>

          <div className="bg-white p-4 dark:bg-slate-900">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Batch Expiry Alerts</div>
            <div
              className={`mt-1.5 font-mono text-xl font-semibold tabular-nums ${
                summary.expiredBatches > 0
                  ? 'text-red-600 dark:text-red-400'
                  : batchAlertsCount > 0
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-slate-900 dark:text-slate-50'
              }`}
            >
              {batchAlertsCount}
            </div>
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {summary.expiredBatches} expired · {summary.expiringSoonBatches} within 30d
            </div>
          </div>
        </div>
      </section>

      <div
        role="tablist"
        aria-label="Inventory Sections"
        className="flex flex-wrap gap-1 border-b border-slate-200 dark:border-slate-800"
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isSelected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                isSelected
                  ? 'border-emerald-600 text-emerald-700 dark:border-emerald-400 dark:text-emerald-400'
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="flex items-center justify-center rounded-xl border border-slate-200 bg-white py-16 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
          <Boxes className="mr-2 h-4 w-4" aria-hidden="true" />
          <span>Loading business inventory records...</span>
        </div>
      ) : (
        <>
          {activeTab === 'catalog' && (
            <CatalogTab
              businessId={activeBusiness.businessId}
              branches={activeBusiness.branches}
              currencyCode={currencyCode}
              products={products}
              categories={categories}
              suppliers={suppliers}
              scannerSettings={effectiveHardware.scanner}
              canEditCatalog={canEditCatalog}
              canManageStock={canManageStock}
              canDeleteCatalog={canDeleteCatalog}
              onError={setError}
              onDataChanged={handleDataChanged}
            />
          )}

          {activeTab === 'categories' && (
            <CategoriesSuppliersTab
              businessId={activeBusiness.businessId}
              currencyCode={currencyCode}
              categories={categories}
              suppliers={suppliers}
              canEditCatalog={canEditCatalog}
              canManageStock={canManageStock}
              canDeleteCatalog={canDeleteCatalog}
              onError={setError}
              onDataChanged={handleDataChanged}
            />
          )}

          {activeTab === 'stock' && (
            <StockControlTab
              businessId={activeBusiness.businessId}
              branches={activeBusiness.branches}
              currencyCode={currencyCode}
              products={products}
              suppliers={suppliers}
              batches={batches}
              scannerSettings={effectiveHardware.scanner}
              canManageStock={canManageStock}
              onError={setError}
              onDataChanged={handleDataChanged}
            />
          )}

          {activeTab === 'ledger' && (
            <MovementLedgerTab
              branches={activeBusiness.branches}
              currencyCode={currencyCode}
              movements={movements}
            />
          )}
        </>
      )}
    </div>
  );
};
