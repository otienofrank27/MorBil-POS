import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import type { UserBusinessMembership } from '../src/types/pos';
import { Sidebar } from '../src/components/layout/Sidebar';
import { CustomersView } from '../src/features/customers/CustomersView';
import { PharmacyModuleView } from '../src/features/pharmacy/PharmacyModuleView';

const mockBusiness: UserBusinessMembership = {
  businessId: 'biz_p5',
  businessName: 'CarePlus Operations',
  category: 'pharmacy',
  customCategoryLabel: '',
  country: 'Kenya',
  address: 'Kenyatta Ave',
  phone: '+254700000000',
  email: 'ops@careplus.test',
  taxId: 'P05112233',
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
  permissions: [
    'view_records',
    'create_records',
    'edit_records',
    'approve_transactions',
    'manage_employees',
    'change_business_settings',
  ],
  branches: [
    {
      id: 'brn_1',
      branchName: 'Main Branch',
      address: 'CBD',
      phone: '',
      isPrimary: true,
      isActive: true,
    },
  ],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

describe('Phase 5 UI Components & Module Gating', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('shows only enabled optional vertical modules in Sidebar', () => {
    render(
      <Sidebar
        activeRoute="customers"
        onNavigate={vi.fn()}
        authUser={{
          id: 'usr_1',
          email: 'owner@careplus.test',
          fullName: 'Dr. Jane',
          isSuperAdmin: false,
        }}
        activeBusiness={mockBusiness}
        mobileOpen={false}
        onCloseMobile={vi.fn()}
      />
    );

    expect(screen.getByText('Customers & Suppliers')).toBeInTheDocument();
    expect(screen.getByText('Expenses & Approvals')).toBeInTheDocument();
    expect(screen.getByText('Branches & Warehouses')).toBeInTheDocument();
    expect(screen.getByText('Pharmacy & Rx')).toBeInTheDocument();
    expect(screen.queryByText('Restaurant & KDS')).not.toBeInTheDocument();
    expect(screen.queryByText('Hotel & Rooms')).not.toBeInTheDocument();
  });

  it('renders CustomersView with live customer account balances and credit limit summary', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/operations/customers')) {
        return new Response(
          JSON.stringify({
            customers: [
              {
                id: 'cus_1',
                customerCode: 'CUS-100',
                fullName: 'Nairobi Clinic',
                phone: '+254711000111',
                email: 'accounts@clinic.test',
                address: 'Upper Hill',
                category: 'corporate',
                customerGroup: 'Medical Tier',
                creditLimitMinor: 500000,
                outstandingBalanceMinor: 120000,
                loyaltyPoints: 45,
                defaultDiscountBps: 500,
                notes: '',
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/inventory/suppliers')) {
        return new Response(JSON.stringify({ suppliers: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ error: 'Not mocked' }), { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <CustomersView
        activeBusiness={mockBusiness}
        currencyCode="KES"
        onCustomersMutated={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('Nairobi Clinic')).toBeInTheDocument();
    });
    expect(screen.getAllByText('KES 1,200.00').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('45 pts').length).toBeGreaterThanOrEqual(1);
  });

  it('renders PharmacyModuleView with clinical verification safeguard banner', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/vertical/pharmacy/overview')) {
        return new Response(JSON.stringify({ medicines: [], prescriptions: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/inventory/products')) {
        return new Response(JSON.stringify({ products: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/inventory/batches')) {
        return new Response(JSON.stringify({ batches: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ error: 'Not mocked' }), { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <PharmacyModuleView
        activeBusiness={mockBusiness}
        currencyCode="KES"
        onInventoryMutated={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.getByText(/clinical verification safeguard/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/dispense prescription/i)).toBeInTheDocument();
  });
});
