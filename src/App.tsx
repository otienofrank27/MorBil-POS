import { Suspense, lazy, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type {
  AppWorkspaceState,
  AuthUser,
  BusinessProfile,
  CurrencyPreferences,
  DesktopRuntimeInfo,
  HardwareSettingsPayload,
  InventorySummaryData,
  LocalApplicationSettings,
  NavRouteId,
  PosOverviewData,
  ThemeMode,
  UserBusinessMembership,
} from './types/pos';
import {
  getDefaultHardwareSettings,
  loadHardwareSettings,
} from './services/hardware/hardwareSettingsService';
import {
  clearAuthToken,
  AUTH_SESSION_EXPIRED_EVENT,
  getAuthToken,
  setAuthToken,
  apiClient,
  type AuthSessionResponse,
} from './services/apiClient';
import {
  createDefaultWorkspaceState,
  createEmptyDashboardSnapshot,
  getRuntimeInfo,
  loadStoredThemePreference,
  loadWorkspaceState,
  resetWorkspaceState,
  saveWorkspaceState,
} from './services/storageService';
import { applyThemeToDocument } from './services/themeService';
import { Sidebar } from './components/layout/Sidebar';
import { TopBar } from './components/layout/TopBar';
import { AuthScreen } from './features/authentication/AuthScreen';
import { BusinessesView } from './features/business/BusinessesView';

const SuperAdminView = lazy(() =>
  import('./features/business/SuperAdminView').then((module) => ({ default: module.SuperAdminView }))
);
const DashboardView = lazy(() =>
  import('./features/dashboard/DashboardView').then((module) => ({ default: module.DashboardView }))
);
const ReportsAccountingView = lazy(() =>
  import('./features/reports/ReportsAccountingView').then((module) => ({
    default: module.ReportsAccountingView,
  }))
);
const EmployeesAccessView = lazy(() =>
  import('./features/employees/EmployeesAccessView').then((module) => ({
    default: module.EmployeesAccessView,
  }))
);
const RolesPermissionsView = lazy(() =>
  import('./features/employees/RolesPermissionsView').then((module) => ({
    default: module.RolesPermissionsView,
  }))
);
const CurrencyPreferencesView = lazy(() =>
  import('./features/settings/CurrencyPreferencesView').then((module) => ({
    default: module.CurrencyPreferencesView,
  }))
);
const LocalSettingsView = lazy(() =>
  import('./features/settings/LocalSettingsView').then((module) => ({
    default: module.LocalSettingsView,
  }))
);
const ProductsInventoryView = lazy(() =>
  import('./features/inventory/ProductsInventoryView').then((module) => ({
    default: module.ProductsInventoryView,
  }))
);
const PosTerminalView = lazy(() =>
  import('./features/pos/PosTerminalView').then((module) => ({ default: module.PosTerminalView }))
);
const CustomersView = lazy(() =>
  import('./features/customers/CustomersView').then((module) => ({ default: module.CustomersView }))
);
const ExpensesView = lazy(() =>
  import('./features/expenses/ExpensesView').then((module) => ({ default: module.ExpensesView }))
);
const BranchesWarehousesView = lazy(() =>
  import('./features/branches/BranchesWarehousesView').then((module) => ({
    default: module.BranchesWarehousesView,
  }))
);
const RestaurantModuleView = lazy(() =>
  import('./features/restaurant/RestaurantModuleView').then((module) => ({
    default: module.RestaurantModuleView,
  }))
);
const HotelModuleView = lazy(() =>
  import('./features/hotel/HotelModuleView').then((module) => ({ default: module.HotelModuleView }))
);
const PharmacyModuleView = lazy(() =>
  import('./features/pharmacy/PharmacyModuleView').then((module) => ({
    default: module.PharmacyModuleView,
  }))
);

function membershipToBusinessProfile(biz: UserBusinessMembership): BusinessProfile {
  return {
    id: biz.businessId,
    businessName: biz.businessName,
    category: biz.category,
    customCategoryLabel: biz.customCategoryLabel,
    branchName: biz.branchName,
    country: biz.country,
    address: biz.address,
    phone: biz.phone,
    email: biz.email,
    taxId: biz.taxId,
    receiptFooter: biz.receiptFooter,
    enabledModules: biz.enabledModules,
    createdAt: biz.createdAt,
    updatedAt: biz.updatedAt,
  };
}

const ROUTE_PATHS: Record<NavRouteId, string> = {
  dashboard: '/admin/dashboard',
  pos: '/pos/terminal',
  products: '/inventory',
  customers: '/customers',
  expenses: '/expenses',
  branches: '/branches',
  restaurant: '/restaurant',
  hotel: '/hotel',
  pharmacy: '/pharmacy',
  reports: '/reports',
  businesses: '/businesses',
  roles: '/roles',
  employees: '/employees',
  currencies: '/currencies',
  settings: '/settings',
  super_admin: '/super-admin/dashboard',
};

function resolveRouteFromPathname(pathname: string): NavRouteId | null {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  switch (normalized) {
    case '/admin/dashboard':
    case '/dashboard':
      return 'dashboard';
    case '/pos/terminal':
    case '/pos':
      return 'pos';
    case '/inventory':
    case '/products':
      return 'products';
    case '/customers':
      return 'customers';
    case '/expenses':
      return 'expenses';
    case '/branches':
      return 'branches';
    case '/restaurant':
      return 'restaurant';
    case '/hotel':
      return 'hotel';
    case '/pharmacy':
      return 'pharmacy';
    case '/reports':
    case '/shifts':
    case '/receipts':
      return 'reports';
    case '/businesses':
      return 'businesses';
    case '/roles':
      return 'roles';
    case '/employees':
      return 'employees';
    case '/currencies':
      return 'currencies';
    case '/settings':
    case '/admin/settings':
      return 'settings';
    case '/super-admin/dashboard':
    case '/super-admin':
      return 'super_admin';
    default:
      return null;
  }
}

function getDefaultRouteForSession(
  user: AuthUser,
  business: UserBusinessMembership | null
): NavRouteId {
  if (user.isSuperAdmin) return 'super_admin';
  if (business?.roleSlug === 'cashier') return 'pos';
  return 'dashboard';
}

function resolveAuthorizedRoute(
  requestedRoute: NavRouteId,
  user: AuthUser,
  business: UserBusinessMembership | null
): NavRouteId {
  if (user.isSuperAdmin) return 'super_admin';
  if (business?.roleSlug === 'cashier') return 'pos';
  if (requestedRoute === 'super_admin') return 'dashboard';
  const enabledModules = business?.enabledModules ?? [];
  if (requestedRoute === 'restaurant' && !enabledModules.includes('restaurant_tables')) {
    return 'dashboard';
  }
  if (requestedRoute === 'hotel' && !enabledModules.includes('hotel_rooms')) {
    return 'dashboard';
  }
  if (requestedRoute === 'pharmacy' && !enabledModules.includes('pharmacy_rx')) {
    return 'dashboard';
  }
  return requestedRoute;
}

function replaceAppPath(path: string): void {
  if (typeof window === 'undefined' || window.location.pathname === path) return;
  try {
    window.history.replaceState(null, '', path);
  } catch {
    // Keep the in-app route usable when the desktop runtime disallows URL updates.
  }
}

interface ProtectedRouteProps {
  authUser: AuthUser | null;
  activeBusiness: UserBusinessMembership | null;
  requestedRoute: NavRouteId;
  fallback: ReactNode;
  children: (authorizedRoute: NavRouteId) => ReactNode;
}

function ProtectedRoute({
  authUser,
  activeBusiness,
  requestedRoute,
  fallback,
  children,
}: ProtectedRouteProps) {
  useEffect(() => {
    if (!authUser) {
      replaceAppPath('/login');
    }
  }, [authUser]);

  if (!authUser) {
    return <>{fallback}</>;
  }

  const authorizedRoute = resolveAuthorizedRoute(requestedRoute, authUser, activeBusiness);
  return <>{children(authorizedRoute)}</>;
}

export default function App() {
  const [workspace, setWorkspace] = useState<AppWorkspaceState>(() => ({
    ...createDefaultWorkspaceState(),
    applicationSettings: {
      ...createDefaultWorkspaceState().applicationSettings,
      theme: loadStoredThemePreference(),
    },
  }));
  const [hydrated, setHydrated] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [businesses, setBusinesses] = useState<UserBusinessMembership[]>([]);
  const [activeBusinessId, setActiveBusinessId] = useState<string | null>(null);
  const [activeRoute, setActiveRoute] = useState<NavRouteId>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [effectiveTheme, setEffectiveTheme] = useState<'light' | 'dark'>(() =>
    applyThemeToDocument(loadStoredThemePreference())
  );
  const [runtimeInfo, setRuntimeInfo] = useState<DesktopRuntimeInfo>({
    platform: 'web',
    arch: 'browser',
    appVersion: '0.1.0',
    storageMode: 'browser-local-storage',
  });
  const [inventorySummary, setInventorySummary] = useState<InventorySummaryData | null>(null);
  const [posOverview, setPosOverview] = useState<PosOverviewData | null>(null);
  const [hardwareSettings, setHardwareSettings] = useState<HardwareSettingsPayload>(() =>
    getDefaultHardwareSettings(null)
  );

  useEffect(() => {
    const handleExpiredSession = () => {
      setAuthUser(null);
      setBusinesses([]);
      setActiveBusinessId(null);
      setActiveRoute('dashboard');
      setAuthError('Your session has expired. Please sign in again.');
      replaceAppPath('/login');
    };
    window.addEventListener(AUTH_SESSION_EXPIRED_EVENT, handleExpiredSession);
    return () => window.removeEventListener(AUTH_SESSION_EXPIRED_EVENT, handleExpiredSession);
  }, []);

  useEffect(() => {
    let active = true;
    async function hydrate() {
      try {
        const [loadedState, runtime] = await Promise.all([
          loadWorkspaceState().catch(() => createDefaultWorkspaceState()),
          getRuntimeInfo(),
        ]);

        if (!active) return;

        setWorkspace(loadedState);
        setRuntimeInfo(runtime);
        setEffectiveTheme(applyThemeToDocument(loadedState.applicationSettings.theme));

        if (getAuthToken()) {
          try {
            const session = await apiClient.getMe();
            if (!active) return;
            const initialBusiness = session.businesses[0] ?? null;
            const requestedFromPath =
              typeof window !== 'undefined'
                ? resolveRouteFromPathname(window.location.pathname)
                : null;
            const targetRoute = resolveAuthorizedRoute(
              requestedFromPath ?? getDefaultRouteForSession(session.user, initialBusiness),
              session.user,
              initialBusiness
            );
            setAuthUser(session.user);
            setBusinesses(session.businesses);
            setActiveBusinessId(initialBusiness?.businessId ?? null);
            setActiveRoute(targetRoute);
            replaceAppPath(ROUTE_PATHS[targetRoute]);
          } catch (err) {
            if (active) {
              clearAuthToken();
              replaceAppPath('/login');
              setAuthError(
                err instanceof Error
                  ? `Unable to restore your session: ${err.message}`
                  : 'Unable to restore your session. Please sign in again.'
              );
            }
          }
        } else {
          replaceAppPath('/login');
        }
      } catch (err) {
        if (active) {
          replaceAppPath('/login');
          setAuthError(
            err instanceof Error ? err.message : 'Unable to initialize the application.'
          );
        }
      } finally {
        if (active) setHydrated(true);
      }
    }

    void hydrate();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const mode = workspace.applicationSettings.theme;
    setEffectiveTheme(applyThemeToDocument(mode));

    if (mode !== 'system' || typeof window === 'undefined' || !window.matchMedia) {
      return;
    }

    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const handleMediaChange = () => {
      setEffectiveTheme(applyThemeToDocument('system'));
    };
    media.addEventListener('change', handleMediaChange);
    return () => media.removeEventListener('change', handleMediaChange);
  }, [workspace.applicationSettings.theme]);

  useEffect(() => {
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      try {
        window.scrollTo(0, 0);
      } catch {

      }
    }
  }, [activeRoute, authUser]);

  const persistWorkspace = useCallback(
    (updater: (prev: AppWorkspaceState) => AppWorkspaceState) => {
      setWorkspace((prev) => {
        const next = updater(prev);
        void saveWorkspaceState(next);
        return next;
      });
    },
    []
  );

  const handleToggleTheme = useCallback(() => {
    const nextTheme: ThemeMode = effectiveTheme === 'dark' ? 'light' : 'dark';
    persistWorkspace((prev) => ({
      ...prev,
      applicationSettings: {
        ...prev.applicationSettings,
        theme: nextTheme,
      },
    }));
  }, [effectiveTheme, persistWorkspace]);

  const handleAuthenticated = useCallback((session: AuthSessionResponse) => {
    setAuthToken(session.token, session.expiresAt);
    setAuthError(null);
    setAuthUser(session.user);
    setBusinesses(session.businesses);
    const activeMembership =
      session.businesses.find((biz) => biz.businessId === session.activeBusinessId) ??
      session.businesses[0] ??
      null;
    setActiveBusinessId(activeMembership?.businessId ?? null);
    const landingRoute = getDefaultRouteForSession(session.user, activeMembership);
    setActiveRoute(landingRoute);
    replaceAppPath(ROUTE_PATHS[landingRoute]);
  }, []);

  const handleLogout = useCallback(async () => {
    try {
      await apiClient.logout();
    } catch {

    }
    clearAuthToken();
    setAuthError(null);
    setAuthUser(null);
    setBusinesses([]);
    setActiveBusinessId(null);
    setActiveRoute('dashboard');
    replaceAppPath('/login');
  }, []);

  const activeBusiness = useMemo(() => {
    if (businesses.length === 0) return null;
    return businesses.find((b) => b.businessId === activeBusinessId) ?? businesses[0];
  }, [businesses, activeBusinessId]);
  const isCashier = activeBusiness?.roleSlug === 'cashier';
  const handleNavigate = useCallback(
    (route: NavRouteId) => {
      if (!authUser) {
        replaceAppPath('/login');
        return;
      }
      const safeRoute = resolveAuthorizedRoute(route, authUser, activeBusiness);
      setActiveRoute(safeRoute);
      replaceAppPath(ROUTE_PATHS[safeRoute]);
    },
    [authUser, activeBusiness]
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePopState = () => {
      if (!authUser) {
        replaceAppPath('/login');
        return;
      }
      const fromPath = resolveRouteFromPathname(window.location.pathname);
      const target = resolveAuthorizedRoute(
        fromPath ?? getDefaultRouteForSession(authUser, activeBusiness),
        authUser,
        activeBusiness
      );
      setActiveRoute(target);
      replaceAppPath(ROUTE_PATHS[target]);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [authUser, activeBusiness]);

  useEffect(() => {
    if (!hydrated) return;
    if (!authUser) {
      replaceAppPath('/login');
      return;
    }
    const safeRoute = resolveAuthorizedRoute(activeRoute, authUser, activeBusiness);
    if (safeRoute !== activeRoute) {
      setActiveRoute(safeRoute);
    }
    replaceAppPath(ROUTE_PATHS[safeRoute]);
  }, [hydrated, authUser, activeBusiness, activeRoute]);

  const refreshDashboardTelemetry = useCallback(async () => {
    if (!authUser || !activeBusiness) {
      setInventorySummary(null);
      setPosOverview(null);
      return;
    }
    if (activeBusiness.roleSlug === 'cashier') {
      setInventorySummary(null);
      setPosOverview(null);
      return;
    }
    const [invRes, posRes] = await Promise.allSettled([
      apiClient.getInventorySummary(activeBusiness.businessId),
      apiClient.getPosOverview(activeBusiness.businessId),
    ]);
    if (invRes.status === 'fulfilled') {
      setInventorySummary(invRes.value);
    }
    if (posRes.status === 'fulfilled') {
      setPosOverview(posRes.value);
    }
  }, [authUser, activeBusiness]);

  useEffect(() => {
    void refreshDashboardTelemetry();
  }, [refreshDashboardTelemetry]);

  useEffect(() => {
    if (!authUser || !activeBusiness) {
      setHardwareSettings(getDefaultHardwareSettings(null));
      return;
    }
    let active = true;
    void loadHardwareSettings(activeBusiness.businessId, activeBusiness.branchId).then(
      (loaded) => {
        if (active) setHardwareSettings(loaded);
      }
    );
    return () => {
      active = false;
    };
  }, [authUser, activeBusiness]);

  const handleUpdateProfile = useCallback(
    async (profile: BusinessProfile) => {
      if (!activeBusiness) return;
      const res = await apiClient.updateBusiness(activeBusiness.businessId, {
        businessName: profile.businessName,
        category: profile.category,
        customCategoryLabel: profile.customCategoryLabel,
        country: profile.country,
        address: profile.address,
        phone: profile.phone,
        email: profile.email,
        taxId: profile.taxId,
        receiptFooter: profile.receiptFooter,
        enabledModules: profile.enabledModules,
      });
      setBusinesses(res.businesses);
    },
    [activeBusiness]
  );

  const handleUpdateCurrencies = useCallback(
    async (nextPrefs: CurrencyPreferences) => {
      if (activeBusiness) {
        const res = await apiClient.updateBusiness(activeBusiness.businessId, {
          baseCurrencyCode: nextPrefs.baseCurrencyCode,
          acceptedCurrencyCodes: nextPrefs.acceptedCurrencyCodes,
        });
        setBusinesses(res.businesses);
      }
      persistWorkspace((prev) => ({
        ...prev,
        currencyPreferences: nextPrefs,
      }));
    },
    [activeBusiness, persistWorkspace]
  );

  const handleUpdateSettings = useCallback(
    (applicationSettings: LocalApplicationSettings) => {
      persistWorkspace((prev) => ({
        ...prev,
        applicationSettings,
      }));
    },
    [persistWorkspace]
  );

  const handleImportWorkspace = useCallback((imported: AppWorkspaceState) => {
    setWorkspace(imported);
    void saveWorkspaceState(imported);
    setActiveRoute('dashboard');
  }, []);

  const handleResetWorkspace = useCallback(async () => {
    const fresh = await resetWorkspaceState();
    setWorkspace(fresh);
    setActiveRoute('dashboard');
  }, []);

  if (!hydrated) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-slate-600 dark:bg-slate-950 dark:text-slate-400">
        <div className="text-sm font-medium">Loading MorBil POS workspace...</div>
      </div>
    );
  }

  const authScreenFallback = (
    <AuthScreen
      initialError={authError}
      effectiveTheme={effectiveTheme}
      onToggleTheme={handleToggleTheme}
      onAuthenticated={handleAuthenticated}
    />
  );

  if (!authUser) {
    return authScreenFallback;
  }

  const activeProfile = activeBusiness ? membershipToBusinessProfile(activeBusiness) : null;
  const effectiveCurrencyPrefs: CurrencyPreferences = {
    baseCurrencyCode: activeBusiness?.baseCurrencyCode ?? workspace.currencyPreferences.baseCurrencyCode,
    acceptedCurrencyCodes:
      activeBusiness?.acceptedCurrencyCodes ?? workspace.currencyPreferences.acceptedCurrencyCodes,
    activeRates: workspace.currencyPreferences.activeRates,
    rateHistory: workspace.currencyPreferences.rateHistory,
  };
  const dashboardSnapshot = {
    ...createEmptyDashboardSnapshot(),
    totalProducts: inventorySummary?.totalProducts ?? 0,
    lowStockProducts: inventorySummary?.lowStockProducts ?? 0,
    totalSalesMinor: posOverview?.totalSalesMinor ?? 0,
    todayRevenueMinor: posOverview?.todayRevenueMinor ?? 0,
    grossProfitMinor: posOverview?.grossProfitMinor ?? 0,
    netProfitMinor: posOverview?.netProfitMinor ?? null,
    transactionCount: posOverview?.transactionCount ?? 0,
    pendingCustomerPaymentsMinor: posOverview?.pendingCustomerPaymentsMinor ?? 0,
    outstandingSupplierBalancesMinor: posOverview?.outstandingSupplierBalancesMinor ?? 0,
    totalExpensesMinor: posOverview?.totalExpensesMinor ?? 0,
    hasRecordedTransactions: posOverview?.hasRecordedTransactions ?? false,
    recentSales: posOverview?.recentSales ?? [],
    topSellingProducts: posOverview?.topSellingProducts ?? [],
    branchPerformance: posOverview?.branchPerformance ?? [],
    salesTrend: posOverview?.salesTrend ?? [],
  };

  return (
    <ProtectedRoute
      authUser={authUser}
      activeBusiness={activeBusiness}
      requestedRoute={activeRoute}
      fallback={authScreenFallback}
    >
      {(authorizedRoute) => (
    <div className="flex min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <Sidebar
        activeRoute={authorizedRoute}
        onNavigate={handleNavigate}
        authUser={authUser}
        activeBusiness={activeBusiness}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          activeRoute={authorizedRoute}
          businesses={businesses}
          activeBusiness={activeBusiness}
          effectiveTheme={effectiveTheme}
          onSelectBusiness={(id) => {
            setActiveBusinessId(id);
            const selectedMembership = businesses.find((biz) => biz.businessId === id);
            const nextRoute = selectedMembership?.roleSlug === 'cashier' ? 'pos' : 'dashboard';
            setActiveRoute(nextRoute);
            replaceAppPath(ROUTE_PATHS[nextRoute]);
          }}
          onToggleTheme={handleToggleTheme}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onNavigate={handleNavigate}
          onLogout={() => void handleLogout()}
        />

        <main className="mx-auto w-full max-w-[1360px] flex-1 px-4 py-6 sm:px-6 lg:px-8">
          <Suspense
            fallback={
              <div role="status" className="py-8 text-sm text-slate-500">
                Loading workspace...
              </div>
            }
          >
            {authorizedRoute === 'super_admin' && authUser.isSuperAdmin ? (
              <SuperAdminView />
            ) : !activeBusiness || !activeProfile ? (
              <BusinessesView
                businesses={businesses}
                activeBusinessId=""
                onSelectBusiness={setActiveBusinessId}
                onBusinessesUpdated={(nextList, selectId) => {
                  setBusinesses(nextList);
                  if (selectId) setActiveBusinessId(selectId);
                }}
              />
            ) : (
              <>
              {authorizedRoute === 'dashboard' && (
                <DashboardView
                  key={activeBusiness.businessId}
                  businessProfile={activeProfile}
                  currencyPreferences={effectiveCurrencyPrefs}
                  snapshot={dashboardSnapshot}
                  runtimeInfo={runtimeInfo}
                  onNavigate={handleNavigate}
                />
              )}

              {authorizedRoute === 'businesses' && (
                <BusinessesView
                  key={activeBusiness.businessId}
                  businesses={businesses}
                  activeBusinessId={activeBusiness.businessId}
                  onSelectBusiness={(id) => {
                    setActiveBusinessId(id);
                    setActiveRoute('dashboard');
                  }}
                  onBusinessesUpdated={(nextList, selectId) => {
                    setBusinesses(nextList);
                    if (selectId) setActiveBusinessId(selectId);
                  }}
                />
              )}

              {authorizedRoute === 'roles' && (
                <RolesPermissionsView
                  key={activeBusiness.businessId}
                  activeBusiness={activeBusiness}
                />
              )}

              {authorizedRoute === 'employees' && (
                <EmployeesAccessView
                  key={activeBusiness.businessId}
                  activeBusiness={activeBusiness}
                  currentUserId={authUser.id}
                />
              )}

              {authorizedRoute === 'currencies' && (
                <CurrencyPreferencesView
                  key={activeBusiness.businessId}
                  currencyPreferences={effectiveCurrencyPrefs}
                  canEditBusiness={activeBusiness.permissions.includes('change_business_settings')}
                  onUpdateCurrencies={handleUpdateCurrencies}
                />
              )}

              {authorizedRoute === 'settings' && (
                <LocalSettingsView
                  key={activeBusiness.businessId}
                  workspace={{
                    ...workspace,
                    businessProfile: activeProfile,
                    currencyPreferences: effectiveCurrencyPrefs,
                  }}
                  runtimeInfo={runtimeInfo}
                  canEditBusiness={activeBusiness.permissions.includes('change_business_settings')}
                  activeBusinessId={activeBusiness.businessId}
                  activeBranchId={activeBusiness.branchId}
                  activeBranchName={activeBusiness.branchName}
                  currentUserEmail={authUser.email}
                  onHardwareSettingsUpdated={setHardwareSettings}
                  onUpdateProfile={handleUpdateProfile}
                  onUpdateSettings={handleUpdateSettings}
                  onImportWorkspace={handleImportWorkspace}
                  onResetWorkspace={() => void handleResetWorkspace()}
                />
              )}

              {authorizedRoute === 'products' && (
                <ProductsInventoryView
                  key={activeBusiness.businessId}
                  activeBusiness={activeBusiness}
                  currencyCode={effectiveCurrencyPrefs.baseCurrencyCode}
                  hardwareSettings={hardwareSettings}
                  onInventoryMutated={() => void refreshDashboardTelemetry()}
                />
              )}

              {authorizedRoute === 'pos' && (
                <PosTerminalView
                  key={activeBusiness.businessId}
                  activeBusiness={activeBusiness}
                  currencyPreferences={effectiveCurrencyPrefs}
                  paperWidth={hardwareSettings.printer.paperWidth || workspace.applicationSettings.paperWidth}
                  soundEffectsEnabled={workspace.applicationSettings.soundEffectsEnabled}
                  hardwareSettings={hardwareSettings}
                  onSaleCompleted={() => void refreshDashboardTelemetry()}
                />
              )}

              {authorizedRoute === 'customers' && (
                <CustomersView
                  key={activeBusiness.businessId}
                  activeBusiness={activeBusiness}
                  currencyCode={effectiveCurrencyPrefs.baseCurrencyCode}
                  onCustomersMutated={() => void refreshDashboardTelemetry()}
                />
              )}

              {authorizedRoute === 'expenses' && (
                <ExpensesView
                  key={activeBusiness.businessId}
                  activeBusiness={activeBusiness}
                  currencyCode={effectiveCurrencyPrefs.baseCurrencyCode}
                  onExpensesMutated={() => void refreshDashboardTelemetry()}
                />
              )}

              {authorizedRoute === 'branches' && (
                <BranchesWarehousesView
                  key={activeBusiness.businessId}
                  activeBusiness={activeBusiness}
                  currencyCode={effectiveCurrencyPrefs.baseCurrencyCode}
                  onBusinessesUpdated={(nextList) => setBusinesses(nextList)}
                />
              )}

              {authorizedRoute === 'restaurant' && (
                <RestaurantModuleView
                  key={activeBusiness.businessId}
                  activeBusiness={activeBusiness}
                  currencyCode={effectiveCurrencyPrefs.baseCurrencyCode}
                />
              )}

              {authorizedRoute === 'hotel' && (
                <HotelModuleView
                  key={activeBusiness.businessId}
                  activeBusiness={activeBusiness}
                  currencyCode={effectiveCurrencyPrefs.baseCurrencyCode}
                />
              )}

              {authorizedRoute === 'pharmacy' && (
                <PharmacyModuleView
                  key={activeBusiness.businessId}
                  activeBusiness={activeBusiness}
                  currencyCode={effectiveCurrencyPrefs.baseCurrencyCode}
                  onInventoryMutated={() => void refreshDashboardTelemetry()}
                />
              )}

              {authorizedRoute === 'reports' && (
                <ReportsAccountingView
                  key={activeBusiness.businessId}
                  activeBusiness={activeBusiness}
                  currencyCode={effectiveCurrencyPrefs.baseCurrencyCode}
                  runtimeInfo={runtimeInfo}
                  onDataMutated={() => void refreshDashboardTelemetry()}
                />
              )}
              </>
            )}
          </Suspense>
        </main>
      </div>
    </div>
      )}
    </ProtectedRoute>
  );
}
