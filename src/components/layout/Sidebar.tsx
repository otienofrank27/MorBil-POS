import React from 'react';
import {
  BarChart3,
  BedDouble,
  Building2,
  Coins,
  LayoutDashboard,
  MapPin,
  Package,
  Pill,
  Receipt,
  Settings,
  Shield,
  ShieldCheck,
  ShoppingCart,
  UserCog,
  Users,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import type {
  AuthUser,
  BusinessModuleKey,
  NavRouteId,
  UserBusinessMembership,
} from '../../types/pos';
import { MorBilLogo } from '../shared/MorBilLogo';

interface SidebarProps {
  activeRoute: NavRouteId;
  onNavigate: (route: NavRouteId) => void;
  authUser: AuthUser;
  activeBusiness: UserBusinessMembership | null;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

interface NavItemConfig {
  id: NavRouteId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  section: 'workspace' | 'modules' | 'verticals' | 'management' | 'configuration' | 'platform';
  requiredModule?: BusinessModuleKey;
}

const NAV_ITEMS: readonly NavItemConfig[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, section: 'workspace' },
  { id: 'pos', label: 'Point of Sale', icon: ShoppingCart, section: 'modules' },
  { id: 'products', label: 'Products & Inventory', icon: Package, section: 'modules' },
  { id: 'customers', label: 'Customers & Suppliers', icon: Users, section: 'modules' },
  { id: 'expenses', label: 'Expenses & Approvals', icon: Receipt, section: 'modules' },
  { id: 'branches', label: 'Branches & Warehouses', icon: MapPin, section: 'modules' },
  {
    id: 'restaurant',
    label: 'Restaurant & KDS',
    icon: UtensilsCrossed,
    section: 'verticals',
    requiredModule: 'restaurant_tables',
  },
  {
    id: 'hotel',
    label: 'Hotel & Rooms',
    icon: BedDouble,
    section: 'verticals',
    requiredModule: 'hotel_rooms',
  },
  {
    id: 'pharmacy',
    label: 'Pharmacy & Rx',
    icon: Pill,
    section: 'verticals',
    requiredModule: 'pharmacy_rx',
  },
  { id: 'reports', label: 'Accounting & Reports', icon: BarChart3, section: 'modules' },
  { id: 'businesses', label: 'Businesses', icon: Building2, section: 'management' },
  { id: 'roles', label: 'Roles & Permissions', icon: ShieldCheck, section: 'management' },
  { id: 'employees', label: 'Team & Access', icon: UserCog, section: 'management' },
  { id: 'currencies', label: 'Currencies', icon: Coins, section: 'configuration' },
  { id: 'settings', label: 'Settings', icon: Settings, section: 'configuration' },
  { id: 'super_admin', label: 'Super Admin', icon: Shield, section: 'platform' },
];

export const Sidebar: React.FC<SidebarProps> = ({
  activeRoute,
  onNavigate,
  authUser,
  activeBusiness,
  mobileOpen,
  onCloseMobile,
}) => {
  const isCashier = activeBusiness?.roleSlug === 'cashier';
  const isBusinessAdmin =
    activeBusiness?.roleSlug === 'business_owner' ||
    activeBusiness?.roleSlug === 'business_administrator';

  const handleSelect = (route: NavRouteId) => {
    onNavigate(route);
    onCloseMobile();
  };

  const renderSection = (sectionKey: NavItemConfig['section'], heading: string) => {
    if (authUser.isSuperAdmin && sectionKey !== 'platform') return null;
    if (isCashier && sectionKey !== 'modules') return null;
    const enabledModules = activeBusiness?.enabledModules ?? [];
    const items = NAV_ITEMS.filter(
      (item) =>
        item.section === sectionKey &&
        (!isCashier || item.id === 'pos') &&
        (!item.requiredModule || enabledModules.includes(item.requiredModule))
    );
    if (items.length === 0) return null;
    if (sectionKey === 'platform' && !authUser.isSuperAdmin) return null;

    return (
      <div className="space-y-1">
        <div className="px-3 pb-1 pt-3 text-xs font-medium text-slate-400 dark:text-slate-500">
          {heading}
        </div>
        {items.map((item) => {
          const Icon = item.icon;
          const isActive = activeRoute === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelect(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-emerald-600 ${
                isActive
                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/70 dark:hover:text-slate-100'
              }`}
            >
              <Icon
                className={`h-4 w-4 shrink-0 ${
                  isActive
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-400 dark:text-slate-500'
                }`}
              />
              <span className="truncate whitespace-nowrap">
                {item.id === 'pos' && isBusinessAdmin ? 'Switch to POS Terminal' : item.label}
              </span>
            </button>
          );
        })}
      </div>
    );
  };

  const sidebarContent = (
    <div className="flex h-full flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
      <div className="flex h-16 items-center justify-between border-b border-slate-200 px-5 dark:border-slate-800">
        <MorBilLogo />
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 lg:hidden dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      <nav aria-label="Primary Sidebar" className="flex-1 overflow-y-auto px-3 py-2">
        {renderSection('workspace', 'Overview')}
        {renderSection('management', 'Organization')}
        {renderSection('modules', 'Business Operations')}
        {renderSection('verticals', 'Industry Modules')}
        {renderSection('configuration', 'Preferences')}
        {renderSection('platform', 'Platform')}
      </nav>

      <div className="border-t border-slate-200 p-4 dark:border-slate-800">
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/60">
          <div className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
            {authUser.fullName}
          </div>
          <div className="mt-1 flex items-center gap-1.5 truncate text-xs text-slate-500 dark:text-slate-400">
            <span className="truncate">{activeBusiness?.roleName ?? 'Platform User'}</span>
            {authUser.isSuperAdmin && (
              <>
                <span aria-hidden="true">·</span>
                <span className="shrink-0 text-emerald-700 dark:text-emerald-400">Super Admin</span>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden w-64 shrink-0 lg:block">{sidebarContent}</aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/50"
            aria-hidden="true"
            onClick={onCloseMobile}
          />
          <aside className="relative z-50 w-72 max-w-[85vw]">{sidebarContent}</aside>
        </div>
      )}
    </>
  );
};
