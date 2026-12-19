import React from 'react';
import { LogOut, Menu, Moon, Sun } from 'lucide-react';
import type { NavRouteId, UserBusinessMembership } from '../../types/pos';

interface TopBarProps {
  activeRoute: NavRouteId;
  businesses: UserBusinessMembership[];
  activeBusiness: UserBusinessMembership | null;
  effectiveTheme: 'light' | 'dark';
  onSelectBusiness: (businessId: string) => void;
  onToggleTheme: () => void;
  onOpenMobileMenu: () => void;
  onNavigate: (route: NavRouteId) => void;
  onLogout: () => void;
}

const ROUTE_TITLES: Record<NavRouteId, string> = {
  dashboard: 'Dashboard',
  pos: 'Point of Sale',
  products: 'Products & Inventory',
  customers: 'Customers & Suppliers',
  expenses: 'Expenses & Approvals',
  branches: 'Branches & Warehouses',
  restaurant: 'Restaurant & KDS',
  hotel: 'Hotel & Rooms',
  pharmacy: 'Pharmacy & Prescriptions',
  reports: 'Accounting & Reports',
  businesses: 'Businesses & Branches',
  roles: 'Roles & Permissions',
  employees: 'Team & Access',
  currencies: 'Multi-Currency Preferences',
  settings: 'Application Settings',
  super_admin: 'Super Administrator',
};

export const TopBar: React.FC<TopBarProps> = ({
  activeRoute,
  businesses,
  activeBusiness,
  effectiveTheme,
  onSelectBusiness,
  onToggleTheme,
  onOpenMobileMenu,
  onNavigate,
  onLogout,
}) => {
  const isCashier = activeBusiness?.roleSlug === 'cashier';

  return (
    <header className="flex h-16 shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 sm:px-6 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex min-w-0 items-center gap-3">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-emerald-600 lg:hidden dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
        >
          <Menu className="h-5 w-5" aria-hidden="true" />
        </button>

        {!isCashier && businesses.length > 0 && activeBusiness && (
          <div className="hidden items-center gap-2 sm:flex">
            <select
              aria-label="Switch active business"
              value={activeBusiness.businessId}
              onChange={(e) => onSelectBusiness(e.target.value)}
              className="max-w-[200px] truncate rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              {businesses.map((biz) => (
                <option key={biz.businessId} value={biz.businessId}>
                  {biz.businessName} ({biz.branchName})
                </option>
              ))}
            </select>
            <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
              /
            </span>
          </div>
        )}

        <h1 className="truncate font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
          {ROUTE_TITLES[activeRoute]}
        </h1>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {activeBusiness && !isCashier && (
          <button
            type="button"
            onClick={() => onNavigate('currencies')}
            aria-label={`Active currency ${activeBusiness.baseCurrencyCode}`}
            className="hidden rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-emerald-600 md:inline-flex dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
          >
            {activeBusiness.baseCurrencyCode}
          </button>
        )}

        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={effectiveTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-emerald-600 sm:px-3 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
        >
          {effectiveTheme === 'dark' ? (
            <>
              <Sun className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
              <span className="hidden sm:inline">Light Mode</span>
            </>
          ) : (
            <>
              <Moon className="h-3.5 w-3.5 text-slate-600" aria-hidden="true" />
              <span className="hidden sm:inline">Dark Mode</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={onLogout}
          aria-label="Sign out"
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-emerald-600 sm:px-3 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
        >
          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="hidden sm:inline">Sign Out</span>
        </button>
      </div>
    </header>
  );
};
