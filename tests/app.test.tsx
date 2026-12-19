import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import App from '../src/App';
import { clearAuthToken, setAuthToken } from '../src/services/apiClient';

const authUser = {
  id: 'usr_1',
  email: 'owner@summit.test',
  fullName: 'Amina Hassan',
  isSuperAdmin: false,
};

const authBusiness = {
  businessId: 'biz_1',
  businessName: 'Summit Pharmacy',
  category: 'pharmacy',
  customCategoryLabel: '',
  country: 'Kenya',
  address: '',
  phone: '',
  email: '',
  taxId: '',
  baseCurrencyCode: 'KES',
  acceptedCurrencyCodes: ['KES'],
  receiptFooter: 'Thank you',
  enabledModules: ['retail_pos', 'pharmacy_rx'],
  isActive: true,
  roleId: 'role_business_owner',
  roleSlug: 'business_owner',
  roleName: 'Business Owner',
  branchId: 'brn_1',
  branchName: 'Main Branch',
  permissions: ['view_records', 'change_business_settings'],
  branches: [
    {
      id: 'brn_1',
      branchName: 'Main Branch',
      address: '',
      phone: '',
      isPrimary: true,
      isActive: true,
    },
  ],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function dashboardResponse(url: string): Response | null {
  if (url.endsWith('/inventory/summary')) {
    return jsonResponse({
      totalProducts: 2,
      lowStockProducts: 1,
      outOfStockProducts: 0,
      totalStockUnits: 14,
      totalStockValuationMinor: 35000,
      expiredBatches: 0,
      expiringSoonBatches: 0,
    });
  }
  if (url.endsWith('/pos/overview')) {
    return jsonResponse({
      totalSalesMinor: 0,
      todayRevenueMinor: 0,
      grossProfitMinor: 0,
      netProfitMinor: null,
      transactionCount: 0,
      pendingCustomerPaymentsMinor: 0,
      outstandingSupplierBalancesMinor: 0,
      totalExpensesMinor: 0,
      hasRecordedTransactions: false,
      recentSales: [],
      topSellingProducts: [],
      branchPerformance: [],
      salesTrend: [],
    });
  }
  return null;
}

describe('MorBil POS Phase 2 UI Auth & Workspace Flow', () => {
  beforeEach(() => {
    window.localStorage.clear();
    clearAuthToken();
    document.documentElement.classList.remove('dark');
    window.history.replaceState(null, '', '/');
    vi.restoreAllMocks();
  });

  it('redirects /, /register, and /signup to /login, renders login-only auth screen with password toggle, and moves store account creation inside authenticated admin views', async () => {
    let registerAuthHeader: string | null = null;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/auth/login') && init?.method === 'POST') {
        return jsonResponse({
          token: 'mem_token_123',
          expiresAt: new Date(Date.now() + 86400000).toISOString(),
          user: authUser,
          activeBusinessId: 'biz_1',
          businesses: [authBusiness],
        });
      }
      if (url.includes('/members')) {
        return jsonResponse({ members: [] });
      }
      if (url.includes('/roles')) {
        return jsonResponse({ roles: [], availablePermissions: [] });
      }
      if (url.includes('/audit-logs')) {
        return jsonResponse({ logs: [] });
      }
      if (url.includes('/operations/attendance')) {
        return jsonResponse({ records: [] });
      }
      if (url.includes('/operations/registers')) {
        return jsonResponse({ registers: [] });
      }
      if (url.includes('/terminal-registrations')) {
        return jsonResponse({ registrations: [] });
      }
      if (url.endsWith('/api/auth/register') && init?.method === 'POST') {
        registerAuthHeader = new Headers(init.headers).get('Authorization');
        return jsonResponse(
          {
            ok: true,
            user: {
              id: 'usr_2',
              email: 'newstore@summit.test',
              fullName: 'Grace Wanjiku',
              isSuperAdmin: false,
            },
            activeBusinessId: 'biz_2',
            business: {
              ...authBusiness,
              businessId: 'biz_2',
              businessName: 'Savanna Grocers',
            },
            businesses: [
              {
                ...authBusiness,
                businessId: 'biz_2',
                businessName: 'Savanna Grocers',
              },
            ],
          },
          201
        );
      }
      return dashboardResponse(url) ?? jsonResponse({ error: 'Not mocked' }, 404);
    });

    vi.stubGlobal('fetch', fetchMock);

    window.history.replaceState(null, '', '/register');
    const firstRender = render(<App />);

    expect(await screen.findByRole('heading', { name: /sign in to morbil pos/i })).toBeInTheDocument();
    await waitFor(() => {
      expect(window.location.pathname).toBe('/login');
    });
    expect(screen.queryByRole('button', { name: /create account/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /platform admin/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/14-day free trial/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/thermal receipt support/i)).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /reset password/i }).length).toBeGreaterThanOrEqual(1);

    const passwordInput = screen.getByLabelText(/^password$/i) as HTMLInputElement;
    expect(passwordInput.type).toBe('password');
    fireEvent.click(screen.getByRole('button', { name: /show password/i }));
    expect(passwordInput.type).toBe('text');
    fireEvent.click(screen.getByRole('button', { name: /hide password/i }));
    expect(passwordInput.type).toBe('password');

    firstRender.unmount();

    window.history.replaceState(null, '', '/signup');
    render(<App />);
    expect(await screen.findByRole('heading', { name: /sign in to morbil pos/i })).toBeInTheDocument();
    await waitFor(() => {
      expect(window.location.pathname).toBe('/login');
    });

    fireEvent.change(screen.getByLabelText(/username \/ email/i), {
      target: { value: 'owner@summit.test' },
    });
    fireEvent.change(screen.getByLabelText(/^password$/i), {
      target: { value: 'StrongPass1' },
    });
    fireEvent.submit(screen.getByLabelText(/username \/ email/i).closest('form')!);

    expect(await screen.findByRole('heading', { name: /summit pharmacy/i })).toBeInTheDocument();
    expect(screen.getAllByText('KES 0.00').length).toBeGreaterThanOrEqual(4);
    expect(await screen.findByText(/2 active catalog SKUs synced from database/i)).toBeInTheDocument();

    const toggle = screen.getByRole('button', { name: /switch to dark mode/i });
    fireEvent.click(toggle);

    await waitFor(() => {
      expect(document.documentElement.classList.contains('dark')).toBe(true);
    });
    expect(window.localStorage.getItem('morbil_pos_theme_v1')).toBe('dark');

    fireEvent.click(screen.getByRole('button', { name: /team & access/i }));
    const createAccountTab = await screen.findByRole('button', { name: /create store account/i });
    fireEvent.click(createAccountTab);

    expect(await screen.findByRole('heading', { name: /create your store account/i })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/owner full name/i), {
      target: { value: 'Grace Wanjiku' },
    });
    fireEvent.change(screen.getByLabelText(/username \(optional\)/i), {
      target: { value: 'gracew' },
    });
    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: 'newstore@summit.test' },
    });
    fireEvent.change(screen.getByLabelText(/initial admin pin/i), {
      target: { value: '8642' },
    });
    fireEvent.change(screen.getByLabelText(/password \(min 8 chars/i), {
      target: { value: 'StrongPass1' },
    });
    fireEvent.change(screen.getByLabelText(/business name/i), {
      target: { value: 'Savanna Grocers' },
    });
    fireEvent.change(screen.getByLabelText(/country/i), {
      target: { value: 'Kenya' },
    });
    fireEvent.submit(screen.getByLabelText(/owner full name/i).closest('form')!);

    expect(await screen.findByText(/created store account "savanna grocers"/i)).toBeInTheDocument();
    expect(registerAuthHeader).toBe('Bearer mem_token_123');
    expect(screen.getByText('Amina Hassan')).toBeInTheDocument();
  }, 20_000);

  it('keeps login errors visible, navigates successful login to Dashboard, and clears the session on logout', async () => {
    let loginAttempts = 0;
    let logoutCalled = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/auth/bootstrap-status')) {
        return jsonResponse({ hasUsers: true, hasSuperAdmin: true, smtpConfigured: false });
      }
      if (url.endsWith('/api/auth/login')) {
        loginAttempts += 1;
        if (loginAttempts === 1) return jsonResponse({ error: 'Invalid email or password.' }, 401);
        return jsonResponse({
          token: 'login-token',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          user: authUser,
          businesses: [authBusiness],
          activeBusinessId: 'biz_1',
        });
      }
      if (url.endsWith('/api/auth/logout')) {
        logoutCalled = true;
        return jsonResponse({ ok: true });
      }
      return dashboardResponse(url) ?? jsonResponse({ error: 'Not mocked' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<App />);
    expect(await screen.findByRole('heading', { name: /sign in to morbil pos/i })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/username \/ email/i), {
      target: { value: authUser.email },
    });
    fireEvent.change(screen.getByLabelText(/^password$/i), {
      target: { value: 'StrongPass1' },
    });

    fireEvent.submit(screen.getByLabelText(/username \/ email/i).closest('form')!);
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password.');
    expect(screen.getByRole('heading', { name: /sign in to morbil pos/i })).toBeInTheDocument();

    fireEvent.submit(screen.getByLabelText(/username \/ email/i).closest('form')!);
    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /summit pharmacy/i })).toBeInTheDocument();
    expect(window.sessionStorage.getItem('morbil_pos_auth_session_v1')).toContain('login-token');

    fireEvent.click(screen.getByRole('button', { name: /sign out/i }));
    expect(await screen.findByRole('heading', { name: /sign in to morbil pos/i })).toBeInTheDocument();
    expect(logoutCalled).toBe(true);
    expect(window.sessionStorage.getItem('morbil_pos_auth_session_v1')).toBeNull();
  });

  it('restores a valid stored session through the API and opens the dashboard', async () => {
    setAuthToken('restored-token', new Date(Date.now() + 60_000).toISOString());
    let restoredWithAuthorization = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/auth/bootstrap-status')) {
        return jsonResponse({ hasUsers: true, hasSuperAdmin: true, smtpConfigured: false });
      }
      if (url.endsWith('/api/auth/me')) {
        restoredWithAuthorization =
          new Headers(init?.headers).get('Authorization') === 'Bearer restored-token';
        return jsonResponse({ user: authUser, businesses: [authBusiness] });
      }
      return dashboardResponse(url) ?? jsonResponse({ error: 'Not mocked' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /summit pharmacy/i })).toBeInTheDocument();
    expect(restoredWithAuthorization).toBe(true);
  });

  it('returns an expired stored session to login with a clear message', async () => {
    window.sessionStorage.setItem(
      'morbil_pos_auth_session_v1',
      JSON.stringify({
        token: 'expired-token',
        expiresAt: new Date(Date.now() - 60_000).toISOString(),
      })
    );
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/auth/bootstrap-status')) {
        return jsonResponse({ hasUsers: true, hasSuperAdmin: true, smtpConfigured: false });
      }
      return jsonResponse({ error: 'Not mocked' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<App />);
    expect(await screen.findByRole('heading', { name: /sign in to morbil pos/i })).toBeInTheDocument();
    expect(await screen.findByText(/session has expired/i)).toBeInTheDocument();
    expect(window.sessionStorage.getItem('morbil_pos_auth_session_v1')).toBeNull();
  });

  it('clears a restored token and returns to login when the API rejects the session', async () => {
    setAuthToken('revoked-token', new Date(Date.now() + 60_000).toISOString());
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/auth/bootstrap-status')) {
        return jsonResponse({ hasUsers: true, hasSuperAdmin: true, smtpConfigured: false });
      }
      if (url.endsWith('/api/auth/me')) {
        return jsonResponse({ error: 'Session is invalid or revoked.' }, 401);
      }
      return jsonResponse({ error: 'Not mocked' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<App />);
    expect(await screen.findByRole('heading', { name: /sign in to morbil pos/i })).toBeInTheDocument();
    expect(await screen.findByText(/unable to restore your session/i)).toBeInTheDocument();
    expect(window.sessionStorage.getItem('morbil_pos_auth_session_v1')).toBeNull();
  });

  it('redirects root (/) and protected internal paths to /login when unauthenticated', async () => {
    for (const protectedPath of ['/', '/inventory', '/reports', '/settings', '/super-admin/dashboard']) {
      window.history.replaceState(null, '', protectedPath);
      const view = render(<App />);
      expect(await screen.findByRole('heading', { name: /sign in to morbil pos/i })).toBeInTheDocument();
      await waitFor(() => {
        expect(window.location.pathname).toBe('/login');
      });
      view.unmount();
    }
  });

  it('routes Super Admin to SuperAdminView with Create Store Account and blocks non-admin roles from account creation', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/auth/login')) {
        return jsonResponse({
          token: 'super-admin-token',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          user: { id: 'usr_sa', email: 'platform@morbil.test', fullName: 'Platform Owner', isSuperAdmin: true },
          businesses: [],
          activeBusinessId: null,
        });
      }
      if (url.endsWith('/api/admin/overview')) {
        return jsonResponse({
          stats: { totalBusinesses: 1, activeBusinesses: 1, totalUsers: 2, activeSessions: 1 },
          plans: [],
          businesses: [],
          recentLogs: [],
        });
      }
      if (url.endsWith('/api/admin/security-audit')) {
        return jsonResponse({
          posture: {
            passwordHashing: 'scrypt',
            sessionIsolation: 'bearer',
            tenantIsolation: 'scoped',
            superAdminCount: 1,
            activeSessions: 1,
            revokedSessions: 0,
            lockedAccounts: 0,
            backupSnapshotsCount: 0,
            syncConflictsCount: 0,
            migrationsApplied: 13,
          },
          events: [],
        });
      }
      if (url.endsWith('/api/auth/me')) {
        return jsonResponse({
          user: { id: 'usr_cashier', email: 'cashier@summit.test', fullName: 'Cashier', isSuperAdmin: false },
          businesses: [
            {
              ...authBusiness,
              roleId: 'role_cashier',
              roleSlug: 'cashier',
              roleName: 'Cashier',
              permissions: ['view_records', 'create_records'],
            },
          ],
        });
      }
      return jsonResponse({ error: 'Not mocked' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    const saView = render(<App />);
    expect(await screen.findByRole('heading', { name: /sign in to morbil pos/i })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/username \/ email/i), {
      target: { value: 'platform@morbil.test' },
    });
    fireEvent.change(screen.getByLabelText(/^password$/i), {
      target: { value: 'PlatformStrong2026' },
    });
    fireEvent.submit(screen.getByLabelText(/username \/ email/i).closest('form')!);

    expect(await screen.findByRole('heading', { name: /super administrator console/i })).toBeInTheDocument();
    expect(window.location.pathname).toBe('/super-admin/dashboard');
    fireEvent.click(screen.getByRole('button', { name: /create store account/i }));
    expect(await screen.findByRole('heading', { name: /create your store account/i })).toBeInTheDocument();
    saView.unmount();

    clearAuthToken();
    setAuthToken('cashier-token', new Date(Date.now() + 60_000).toISOString());
    window.history.replaceState(null, '', '/employees');
    render(<App />);
    await waitFor(() => {
      expect(window.location.pathname).toBe('/pos/terminal');
    });
    expect(screen.queryByRole('button', { name: /create store account/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /team & access/i })).not.toBeInTheDocument();
  });
});
