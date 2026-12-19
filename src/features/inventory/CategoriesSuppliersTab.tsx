import React, { useState } from 'react';
import { FolderPlus, Trash2, Truck } from 'lucide-react';
import type { ProductCategoryRecord, SupplierRecord } from '../../types/pos';
import { apiClient } from '../../services/apiClient';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { formatMinorUnits } from '../../utils/currency';

interface CategoriesSuppliersTabProps {
  businessId: string;
  currencyCode: string;
  categories: ProductCategoryRecord[];
  suppliers: SupplierRecord[];
  canEditCatalog: boolean;
  canManageStock: boolean;
  canDeleteCatalog: boolean;
  onError: (message: string) => void;
  onDataChanged: (notice?: string) => Promise<void>;
}

export const CategoriesSuppliersTab: React.FC<CategoriesSuppliersTabProps> = ({
  businessId,
  currencyCode,
  categories,
  suppliers,
  canEditCatalog,
  canManageStock,
  canDeleteCatalog,
  onError,
  onDataChanged,
}) => {
  const [catName, setCatName] = useState('');
  const [catDesc, setCatDesc] = useState('');
  const [savingCat, setSavingCat] = useState(false);
  const [deleteCatTarget, setDeleteCatTarget] = useState<ProductCategoryRecord | null>(null);

  const [supName, setSupName] = useState('');
  const [supContact, setSupContact] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supEmail, setSupEmail] = useState('');
  const [supAddress, setSupAddress] = useState('');
  const [savingSup, setSavingSup] = useState(false);

  const handleCreateCategory = async (event: React.FormEvent) => {
    event.preventDefault();
    onError('');
    setSavingCat(true);
    try {
      await apiClient.createCategory(businessId, {
        name: catName.trim(),
        description: catDesc.trim(),
      });
      const createdName = catName.trim();
      setCatName('');
      setCatDesc('');
      await onDataChanged(`Added category "${createdName}".`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to create category.');
    } finally {
      setSavingCat(false);
    }
  };

  const handleConfirmDeleteCategory = async () => {
    if (!deleteCatTarget) return;
    onError('');
    try {
      await apiClient.deleteCategory(businessId, deleteCatTarget.id);
      const removedName = deleteCatTarget.name;
      setDeleteCatTarget(null);
      await onDataChanged(`Removed category "${removedName}".`);
    } catch (err) {
      setDeleteCatTarget(null);
      onError(err instanceof Error ? err.message : 'Unable to delete category.');
    }
  };

  const handleCreateSupplier = async (event: React.FormEvent) => {
    event.preventDefault();
    onError('');
    setSavingSup(true);
    try {
      await apiClient.createSupplier(businessId, {
        name: supName.trim(),
        contactPerson: supContact.trim(),
        phone: supPhone.trim(),
        email: supEmail.trim(),
        address: supAddress.trim(),
      });
      const createdName = supName.trim();
      setSupName('');
      setSupContact('');
      setSupPhone('');
      setSupEmail('');
      setSupAddress('');
      await onDataChanged(`Registered supplier "${createdName}".`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to register supplier.');
    } finally {
      setSavingSup(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 pb-4 dark:border-slate-800">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Product Categories
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Organize catalog items for faster POS lookup and margin reporting.
            </p>
          </div>
          <FolderPlus className="h-4 w-4 text-slate-400" aria-hidden="true" />
        </div>

        {canEditCatalog && (
          <form onSubmit={(e) => void handleCreateCategory(e)} className="mt-4 space-y-3 border-b border-slate-200 pb-5 dark:border-slate-800">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="cat-name-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Category Name *
                </label>
                <input
                  id="cat-name-input"
                  type="text"
                  required
                  value={catName}
                  onChange={(e) => setCatName(e.target.value)}
                  placeholder="Category name"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="cat-desc-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Description
                </label>
                <input
                  id="cat-desc-input"
                  type="text"
                  value={catDesc}
                  onChange={(e) => setCatDesc(e.target.value)}
                  placeholder="Optional aisle or tax note"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingCat}
                className="rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                {savingCat ? 'Saving...' : 'Add Category'}
              </button>
            </div>
          </form>
        )}

        <div className="mt-4">
          {categories.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              No product categories created yet.
            </p>
          ) : (
            <ul className="divide-y divide-slate-200 dark:divide-slate-800">
              {categories.map((cat) => (
                <li key={cat.id} className="flex items-center justify-between gap-3 py-3 text-xs">
                  <div>
                    <div className="font-medium text-slate-900 dark:text-slate-100">{cat.name}</div>
                    {cat.description && (
                      <div className="mt-0.5 text-slate-500 dark:text-slate-400">
                        {cat.description}
                      </div>
                    )}
                  </div>
                  {canDeleteCatalog && (
                    <button
                      type="button"
                      onClick={() => setDeleteCatTarget(cat)}
                      aria-label={`Delete category ${cat.name}`}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 pb-4 dark:border-slate-800">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Suppliers &amp; Vendors
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Track approved wholesale distributors and stock replenishment sources.
            </p>
          </div>
          <Truck className="h-4 w-4 text-slate-400" aria-hidden="true" />
        </div>

        {canManageStock && (
          <form onSubmit={(e) => void handleCreateSupplier(e)} className="mt-4 space-y-3 border-b border-slate-200 pb-5 dark:border-slate-800">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="sup-name-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Supplier Company *
                </label>
                <input
                  id="sup-name-input"
                  type="text"
                  required
                  value={supName}
                  onChange={(e) => setSupName(e.target.value)}
                  placeholder="Supplier or distributor name"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="sup-contact-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Contact Person
                </label>
                <input
                  id="sup-contact-input"
                  type="text"
                  value={supContact}
                  onChange={(e) => setSupContact(e.target.value)}
                  placeholder="Account representative"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="sup-phone-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Phone Number
                </label>
                <input
                  id="sup-phone-input"
                  type="text"
                  value={supPhone}
                  onChange={(e) => setSupPhone(e.target.value)}
                  placeholder="+254 700 000 000"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="sup-email-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Email Address
                </label>
                <input
                  id="sup-email-input"
                  type="email"
                  value={supEmail}
                  onChange={(e) => setSupEmail(e.target.value)}
                  placeholder="Email address"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex-1">
                <label htmlFor="sup-address-input" className="sr-only">
                  Supplier Address
                </label>
                <input
                  id="sup-address-input"
                  type="text"
                  value={supAddress}
                  onChange={(e) => setSupAddress(e.target.value)}
                  placeholder="Warehouse or billing address"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <button
                type="submit"
                disabled={savingSup}
                className="rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                {savingSup ? 'Saving...' : 'Add Supplier'}
              </button>
            </div>
          </form>
        )}

        <div className="mt-4">
          {suppliers.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              No suppliers registered yet.
            </p>
          ) : (
            <ul className="divide-y divide-slate-200 dark:divide-slate-800">
              {suppliers.map((sup) => (
                <li key={sup.id} className="flex items-start justify-between gap-3 py-3 text-xs">
                  <div>
                    <div className="font-medium text-slate-900 dark:text-slate-100">{sup.name}</div>
                    <div className="mt-0.5 text-slate-500 dark:text-slate-400">
                      {sup.contactPerson || 'No primary contact'}
                      {sup.phone && ` · ${sup.phone}`}
                      {sup.email && ` · ${sup.email}`}
                    </div>
                  </div>
                  <div className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 shrink-0">
                    <div>{formatMinorUnits(sup.balanceMinor, currencyCode)}</div>
                    <div className="text-[11px] text-slate-400">Balance</div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <ConfirmDialog
        open={Boolean(deleteCatTarget)}
        title="Delete Category?"
        description={
          deleteCatTarget
            ? `Delete "${deleteCatTarget.name}"? Products previously tagged with this category will remain intact and revert to Uncategorized.`
            : ''
        }
        confirmLabel="Delete Category"
        destructive
        onConfirm={() => void handleConfirmDeleteCategory()}
        onCancel={() => setDeleteCatTarget(null)}
      />
    </div>
  );
};
