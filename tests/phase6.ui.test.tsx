import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { DesktopRuntimeInfo, UserBusinessMembership } from '../src/types/pos';
import { ReportsAccountingView } from '../src/features/reports/ReportsAccountingView';
import { SuperAdminView } from '../src/features/business/SuperAdminView';

const mockBusiness: UserBusinessMembership = {
  businessId: 'biz_p6',
  businessName: 'Savanna Enterprise',
  category: 'supermarket',
  customCategoryLabel: '',
  country: 'Kenya',
  address: 'Kimathi St',
  phone: '+254700000000',
  email: 'finance@savanna.test',
  taxId: 'P05112299',
  baseCurrencyCode: 'KES',
  acceptedCurrencyCodes: ['KES'],
  receiptFooter: 'Thank you',
  enabledModules: ['retail_pos'],
  isActive: true,
  roleId: 'role_business_owner',
  roleSlug: 'business_owner',
  roleName: 'Business Owner',
  branchId: 'brn_1',
  branchName: 'HQ',
  permissions: [
    'view_records',
    'create_records',
    'view_reports',
    'access_financials',
    'change_business_settings',
  ],
  branches: [
    {
      id: 'brn_1',
      branchName: 'HQ',
      address: 'CBD',
      phone: '',
      isPrimary: true,
      isActive: true,
    },
  ],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const runtimeInfo: DesktopRuntimeInfo = {
  platform: 'windows',
  arch: 'x86_64',
  appVersion: '0.1.0',
  storageMode: 'tauri-app-data-json',
};

describe('Phase 6 UI Components', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('renders ReportsAccountingView with Reports, Double-Entry Ledger, and Sync & Backups tabs', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/reports/overview')) {
        return new Response(
          JSON.stringify({
            filters: { fromDate: '2026-11-15', toDate: '2026-12-15', branchId: null },
            summary: {
              transactionCount: 2,
              grossSalesMinor: 300000,
              refundsMinor: 0,
              netSalesMinor: 300000,
              taxCollectedMinor: 0,
              cogsMinor: 160000,
              grossProfitMinor: 140000,
              approvedExpensesMinor: 30000,
              expenseCount: 1,
              netProfitMinor: 110000,
              averageTicketMinor: 150000,
              creditSalesMinor: 0,
            },
            paymentBreakdown: [{ method: 'cash', paymentCount: 2, totalMinor: 300000 }],
            cashierPerformance: [
              { cashierName: 'Daniel', salesCount: 2, netRevenueMinor: 300000, averageTicketMinor: 150000 },
            ],
            branchComparison: [
              {
                branchId: 'brn_1',
                branchName: 'HQ',
                salesCount: 2,
                netRevenueMinor: 300000,
                approvedExpensesMinor: 30000,
                netContributionMinor: 270000,
              },
            ],
            topProducts: [],
            inventoryValuation: {
              totalSkus: 4,
              totalUnits: 20,
              costValuationMinor: 400000,
              retailValuationMinor: 750000,
              potentialMarginMinor: 350000,
              lowStockItems: [],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/accounting/overview')) {
        return new Response(
          JSON.stringify({
            accounts: [
              {
                id: 'acc_1',
                accountCode: '1000',
                accountName: 'Cash on Hand',
                accountType: 'asset',
                normalBalance: 'debit',
                isSystem: true,
                isActive: true,
                totalDebitsMinor: 300000,
                totalCreditsMinor: 30000,
                balanceMinor: 270000,
              },
            ],
            entries: [],
            trialBalance: {
              totalDebitsMinor: 300000,
              totalCreditsMinor: 300000,
              isBalanced: true,
            },
            statements: {
              totalAssetsMinor: 270000,
              totalLiabilitiesMinor: 0,
              totalEquityMinor: 0,
              retainedNetIncomeMinor: 110000,
              totalRevenueMinor: 300000,
              totalExpensesMinor: 190000,
              netIncomeMinor: 110000,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/sync/status')) {
        return new Response(
          JSON.stringify({
            summary: { pendingCount: 1, syncedCount: 4, conflictCount: 0, failedCount: 0, lastSyncedAt: null },
            items: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/subscription')) {
        return new Response(
          JSON.stringify({
            subscription: {
              id: 'sub_1',
              planId: 'plan_enterprise',
              planCode: 'enterprise',
              planName: 'Enterprise Suite',
              planDescription: 'Unlimited branches',
              billingCycle: 'annual',
              status: 'active',
              currentPeriodStart: '2026-01-01T00:00:00Z',
              currentPeriodEnd: '2027-01-01T00:00:00Z',
              amountMinor: 199000,
              currencyCode: 'USD',
              lastPaymentRef: 'PAY-1',
              notes: '',
              limits: { maxBranches: 100, maxStaff: 500, maxProducts: 250000 },
              usage: { branchesUsed: 1, staffUsed: 3, productsUsed: 12 },
            },
            invoices: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/backups/history')) {
        return new Response(JSON.stringify({ snapshots: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ error: 'Not mocked' }), { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <ReportsAccountingView
        activeBusiness={mockBusiness}
        currencyCode="KES"
        runtimeInfo={runtimeInfo}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('KES 1,100.00')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Double-Entry Ledger' }));
    await waitFor(() => {
      expect(screen.getByText(/Trial Balance: Balanced/i)).toBeInTheDocument();
    });
    expect(screen.getByText('Cash on Hand')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Offline Sync, Backups & Plan' }));
    await waitFor(() => {
      expect(screen.getByText(/Enterprise Suite/i)).toBeInTheDocument();
    });
    expect(screen.getByText('MSI & NSIS (.exe)')).toBeInTheDocument();
  });

  it('renders SuperAdminView SaaS plans and security audit posture tabs', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/admin/overview')) {
        return new Response(
          JSON.stringify({
            stats: { totalBusinesses: 1, activeBusinesses: 1, totalUsers: 2, activeSessions: 1 },
            plans: [
              {
                id: 'plan_growth',
                code: 'growth',
                name: 'Growth Multi-Branch',
                description: 'Multi-branch operations',
                monthlyPriceMinor: 7900,
                annualPriceMinor: 79000,
                currencyCode: 'USD',
                maxBranches: 5,
                maxStaff: 25,
                maxProducts: 10000,
                includedModules: ['retail_pos'],
              },
            ],
            businesses: [
              {
                id: 'biz_p6',
                businessName: 'Savanna Enterprise',
                category: 'supermarket',
                country: 'Kenya',
                baseCurrencyCode: 'KES',
                isActive: true,
                ownerEmail: 'owner@savanna.test',
                ownerName: 'Daniel Mwangi',
                memberCount: 2,
                branchCount: 1,
                createdAt: new Date().toISOString(),
                subscription: {
                  planCode: 'growth',
                  planName: 'Growth Multi-Branch',
                  billingCycle: 'monthly',
                  status: 'active',
                  amountMinor: 7900,
                  currencyCode: 'USD',
                  currentPeriodEnd: '2027-01-01T00:00:00Z',
                },
              },
            ],
            recentLogs: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/admin/security-audit')) {
        return new Response(
          JSON.stringify({
            posture: {
              passwordHashing: 'scrypt + 16-byte per-user salt (timingSafeEqual)',
              sessionIsolation: 'Server-hashed bearer tokens',
              tenantIsolation: 'Strict business_id query scoping + PostgreSQL RLS migrations (001–005)',
              superAdminCount: 1,
              activeSessions: 1,
              revokedSessions: 0,
              lockedAccounts: 0,
              backupSnapshotsCount: 2,
              syncConflictsCount: 0,
              migrationsApplied: 5,
            },
            events: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ error: 'Not mocked' }), { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<SuperAdminView />);

    await waitFor(() => {
      expect(screen.getByText('Savanna Enterprise')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /SaaS Plans & Billing/i }));
    await waitFor(() => {
      expect(screen.getByText('$79.00')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Security Audit & Logs/i }));
    await waitFor(() => {
      expect(screen.getByText('Platform Security Posture')).toBeInTheDocument();
    });
    expect(screen.getByText(/2 backups · 5 migrations/i)).toBeInTheDocument();
  });
});
