import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type {
  AppWorkspaceState,
  CurrencyPreferences,
  DesktopRuntimeInfo,
  ProductRecord,
  UserBusinessMembership,
} from '../src/types/pos';
import { createDefaultWorkspaceState } from '../src/services/storageService';
import { LocalSettingsView } from '../src/features/settings/LocalSettingsView';
import { CheckoutPanel } from '../src/features/pos/CheckoutPanel';
import { PosTerminalView } from '../src/features/pos/PosTerminalView';
import { StockControlTab } from '../src/features/inventory/StockControlTab';
import {
  lookupBarcodeOffline,
  saveOfflineBarcodeIndex,
} from '../src/services/hardware/barcodeScannerService';
import {
  DEFAULT_PRINTER_SETTINGS,
  DEFAULT_SCANNER_SETTINGS,
  getDefaultHardwareSettings,
} from '../src/services/hardware/hardwareSettingsService';

const mockBusiness: UserBusinessMembership = {
  businessId: 'biz_hw_ui',
  businessName: 'Kilimani Superstore',
  category: 'supermarket',
  customCategoryLabel: '',
  country: 'Kenya',
  address: 'Argwings Kodhek Rd',
  phone: '+254700999888',
  email: 'ops@kilimani.test',
  taxId: 'P051999111',
  baseCurrencyCode: 'KES',
  acceptedCurrencyCodes: ['KES'],
  receiptFooter: 'Asante sana!',
  enabledModules: ['retail_pos'],
  isActive: true,
  roleId: 'role_business_owner',
  roleSlug: 'business_owner',
  roleName: 'Business Owner',
  branchId: 'brn_hw_1',
  branchName: 'Kilimani Main',
  permissions: [
    'view_records',
    'create_records',
    'edit_records',
    'manage_stock',
    'change_business_settings',
    'process_refunds',
  ],
  branches: [
    {
      id: 'brn_hw_1',
      branchName: 'Kilimani Main',
      address: 'Kilimani',
      phone: '',
      isPrimary: true,
      isActive: true,
    },
  ],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const sampleProducts: ProductRecord[] = [
  {
    id: 'prod_hw_1',
    name: 'Unga Pembe 2kg',
    sku: 'FLR-PMB-2KG',
    barcode: '6161100112233',
    categoryId: null,
    categoryName: 'Pantry',
    supplierId: null,
    supplierName: '',
    unit: 'pack',
    description: '',
    costMinor: 14000,
    sellingPriceMinor: 19500,
    wholesalePriceMinor: 17500,
    taxRateBps: 0,
    taxCategory: 'exempt',
    reorderLevel: 5,
    trackBatches: false,
    hasVariations: false,
    variants: [],
    additionalBarcodes: [
      {
        id: 'pb_hw_1',
        productId: 'prod_hw_1',
        variantId: null,
        barcode: 'BAL-PMB-12PK',
        format: 'CODE128',
        label: 'Bale barcode',
        isPrimary: false,
        createdAt: new Date().toISOString(),
      },
    ],
    branchStocks: [
      {
        branchId: 'brn_hw_1',
        branchName: 'Kilimani Main',
        variantId: null,
        quantity: 25,
      },
    ],
    totalStock: 25,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
];

const currencyPreferences: CurrencyPreferences = {
  baseCurrencyCode: 'KES',
  acceptedCurrencyCodes: ['KES'],
  activeRates: {},
  rateHistory: [],
};

const runtimeInfo: DesktopRuntimeInfo = {
  platform: 'windows',
  arch: 'x86_64',
  appVersion: '0.1.0',
  storageMode: 'tauri-app-data-json',
};

describe('Hardware Integration UI & Offline Cache Tests', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('caches and resolves barcodes offline including multi-barcode records', () => {
    saveOfflineBarcodeIndex('biz_hw_ui', sampleProducts);

    const direct = lookupBarcodeOffline('biz_hw_ui', '6161100112233');
    expect(direct?.product.id).toBe('prod_hw_1');

    const extra = lookupBarcodeOffline('biz_hw_ui', 'BAL-PMB-12PK');
    expect(extra?.product.id).toBe('prod_hw_1');
  });

  it('renders Hardware & Devices settings tab, saves scanner & printer configuration, and displays honest unconfigured status', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/hardware/settings') && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify(getDefaultHardwareSettings('brn_hw_1')), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/hardware/settings') && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body || '{}'));
        return new Response(
          JSON.stringify({
            branchId: body.branchId ?? 'brn_hw_1',
            scopeKey: 'branch:brn_hw_1',
            scanner: body.scanner,
            printer: body.printer,
            updatedAt: new Date().toISOString(),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/hardware/printers')) {
        return new Response(
          JSON.stringify({
            supported: true,
            platform: 'win32',
            printers: [
              {
                name: 'EPSON TM-T20III Receipt',
                driverName: 'EPSON',
                portName: 'USB001',
                connectionType: 'usb',
                isDefault: true,
                isOnline: true,
                status: 'Ready',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/hardware/print-logs')) {
        return new Response(JSON.stringify({ logs: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const workspace: AppWorkspaceState = {
      ...createDefaultWorkspaceState(),
      businessProfile: {
        id: 'biz_hw_ui',
        businessName: mockBusiness.businessName,
        category: mockBusiness.category,
        customCategoryLabel: '',
        country: mockBusiness.country,
        branchName: mockBusiness.branchName,
        address: mockBusiness.address,
        phone: mockBusiness.phone,
        email: mockBusiness.email,
        taxId: mockBusiness.taxId,
        receiptFooter: mockBusiness.receiptFooter,
        enabledModules: mockBusiness.enabledModules,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    };
    const onUpdated = vi.fn();

    render(
      <LocalSettingsView
        workspace={workspace}
        runtimeInfo={runtimeInfo}
        canEditBusiness={true}
        activeBusinessId="biz_hw_ui"
        activeBranchId="brn_hw_1"
        activeBranchName="Kilimani Main"
        onHardwareSettingsUpdated={onUpdated}
        onUpdateProfile={vi.fn(async () => {})}
        onUpdateSettings={vi.fn()}
        onImportWorkspace={vi.fn()}
        onResetWorkspace={vi.fn()}
      />
    );

    const hwTab = screen.getByRole('button', { name: /Hardware & Devices/i });
    fireEvent.click(hwTab);

    await waitFor(() => {
      expect(screen.getByText(/Section A — Barcode Scanner Settings/i)).toBeInTheDocument();
      expect(screen.getByText(/Section B — Receipt Printer Settings/i)).toBeInTheDocument();
    });

    expect(screen.getAllByText('Not configured').length).toBeGreaterThan(0);

    await waitFor(() => {
      expect(screen.getByRole('option', { name: /EPSON TM-T20III Receipt/i })).toBeInTheDocument();
    });

    const printerSelect = screen.getByLabelText(/Default Receipt Printer/i);
    fireEvent.change(printerSelect, { target: { value: 'EPSON TM-T20III Receipt' } });

    const paperSelect = screen.getByLabelText(/Receipt Paper Width/i);
    fireEvent.change(paperSelect, { target: { value: '58mm' } });
    fireEvent.change(screen.getByLabelText(/Header Alignment/i), { target: { value: 'right' } });
    fireEvent.change(screen.getByLabelText(/Print Font Size/i), { target: { value: 'large' } });
    fireEvent.change(screen.getByLabelText(/Return Policy \/ Additional Receipt Message/i), {
      target: { value: 'Keep your receipt for returns.' },
    });
    fireEvent.click(screen.getByLabelText(/Cashier name/i));
    fireEvent.click(screen.getByRole('button', { name: /Preview Before Saving/i }));
    const receiptPreview = screen.getByRole('dialog', { name: /Receipt Preview — Unsaved Settings/i });
    expect(receiptPreview.textContent).toContain('Keep your');
    expect(receiptPreview.textContent).not.toContain('Cashier:');
    fireEvent.click(screen.getByRole('button', { name: /^Close$/i }));

    const testInput = screen.getByPlaceholderText(/Scan barcode here or type code/i);
    fireEvent.change(testInput, { target: { value: '6161100112233' } });
    fireEvent.click(screen.getByRole('button', { name: /Verify Input/i }));
    expect(screen.getByText(/Scanned Value/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Save Hardware Settings/i }));
    await waitFor(() => {
      expect(screen.getByText(/Hardware & Devices settings saved/i)).toBeInTheDocument();
      expect(onUpdated).toHaveBeenCalled();
    });
  });

  it('adds scanned product to CheckoutPanel cart, supports unknown barcode prompt, and handles StockControlTab counting scans', () => {
    const onAddCartItem = vi.fn();
    const onUnknownBarcode = vi.fn();
    const onHoldOrQuote = vi.fn(async () => {});

    const { rerender } = render(
      <CheckoutPanel
        businessId="biz_hw_ui"
        branchId="brn_hw_1"
        branchName="Kilimani Main"
        products={sampleProducts}
        categories={[]}
        currencyPreferences={currencyPreferences}
        soundEffectsEnabled={false}
        scannerSettings={DEFAULT_SCANNER_SETTINGS}
        cartItems={[
          {
            key: 'prod_hw_1::',
            productId: 'prod_hw_1',
            variantId: null,
            productName: 'Unga Pembe 2kg',
            variantName: '',
            sku: 'FLR-PMB-2KG',
            quantity: 1,
            maxStock: 10,
            unitPriceMinor: 19500,
            unitCostMinor: 14000,
            discountMinor: 0,
            taxRateBps: 0,
          },
        ]}
        pricingTier="retail"
        customers={[]}
        selectedCustomerId={null}
        customerName="Walk-in Customer"
        customerPhone=""
        cartDiscountMajor="0"
        serviceChargeMajor="0"
        notes=""
        convertingRecordRef={null}
        canCheckout={true}
        onChangePricingTier={vi.fn()}
        onSelectCustomer={vi.fn()}
        onChangeCustomerName={vi.fn()}
        onChangeCustomerPhone={vi.fn()}
        onChangeCartDiscountMajor={vi.fn()}
        onChangeServiceChargeMajor={vi.fn()}
        onChangeNotes={vi.fn()}
        onAddCartItem={onAddCartItem}
        onUpdateCartQty={vi.fn()}
        onUpdateCartItemDiscount={vi.fn()}
        onRemoveCartItem={vi.fn()}
        onClearCart={vi.fn()}
        onUnknownBarcode={onUnknownBarcode}
        onHoldOrQuote={onHoldOrQuote}
        onAuthorizeAdminPin={vi.fn(async () => 'override-token')}
        onCheckoutSubmit={vi.fn(async () => {})}
      />
    );

    const searchInput = screen.getByLabelText(/Scan barcode or search product name and SKU/i);
    expect(document.activeElement).toBe(searchInput);
    fireEvent.keyDown(window, { key: 'F2' });
    expect(document.activeElement).toBe(searchInput);

    fireEvent.change(searchInput, { target: { value: 'BAL-PMB-12PK' } });
    fireEvent.keyDown(searchInput, { key: 'Enter' });
    expect(onAddCartItem).toHaveBeenCalledTimes(1);
    expect(onAddCartItem.mock.calls[0][0].id).toBe('prod_hw_1');

    fireEvent.change(searchInput, { target: { value: '9998887776661' } });
    fireEvent.keyDown(searchInput, { key: 'Enter' });
    expect(onUnknownBarcode).toHaveBeenCalledWith('9998887776661');

    fireEvent.keyDown(window, { key: 'F4' });
    expect(onHoldOrQuote).toHaveBeenCalledWith('held_cart');
    fireEvent.keyDown(window, { key: 'F9' });
    expect(screen.getByRole('dialog', { name: /Complete Payment & Split Tender/i })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: /Complete Payment & Split Tender/i })).not.toBeInTheDocument();

    rerender(
      <StockControlTab
        businessId="biz_hw_ui"
        branches={mockBusiness.branches}
        currencyCode="KES"
        products={sampleProducts}
        suppliers={[]}
        batches={[]}
        scannerSettings={DEFAULT_SCANNER_SETTINGS}
        canManageStock={true}
        onError={vi.fn()}
        onDataChanged={vi.fn(async () => {})}
      />
    );

    const stockScanInput = screen.getByLabelText(/Scan barcode for stock receiving or inventory count/i);
    fireEvent.change(stockScanInput, { target: { value: '6161100112233' } });
    fireEvent.keyDown(stockScanInput, { key: 'Enter' });
    expect((screen.getByLabelText(/Quantity \*/i) as HTMLInputElement).value).toBe('1');

    fireEvent.change(stockScanInput, { target: { value: '6161100112233' } });
    fireEvent.keyDown(stockScanInput, { key: 'Enter' });
    expect((screen.getByLabelText(/Quantity \*/i) as HTMLInputElement).value).toBe('2');
  });

  it('preserves completed sale and displays Retry Print banner if auto-print fails in PosTerminalView', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/pos/overview')) {
        return new Response(
          JSON.stringify({
            totalSalesMinor: 0,
            todayRevenueMinor: 0,
            todayCount: 0,
            activeShift: {
              id: 'shf_1',
              branchId: 'brn_hw_1',
              branchName: 'Kilimani Main',
              cashierUserId: 'usr_1',
              cashierName: 'Owner',
              status: 'open',
              openingFloatMinor: 0,
              cashSalesMinor: 0,
              cashRefundsMinor: 0,
              expectedCashMinor: 0,
              closingCashMinor: null,
              varianceMinor: 0,
              notes: '',
              openedAt: new Date().toISOString(),
              closedAt: null,
            },
            openHeldCount: 0,
            openQuotationCount: 0,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/inventory/products')) {
        return new Response(JSON.stringify({ products: sampleProducts }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/inventory/categories')) {
        return new Response(JSON.stringify({ categories: [] }), { status: 200 });
      }
      if (url.includes('/customers')) {
        return new Response(JSON.stringify({ customers: [] }), { status: 200 });
      }
      if (url.includes('/pos/held-carts')) {
        return new Response(JSON.stringify({ records: [] }), { status: 200 });
      }
      if (url.includes('/pos/sales')) {
        return new Response(JSON.stringify({ sales: [] }), { status: 200 });
      }
      if (url.includes('/pos/shifts')) {
        return new Response(JSON.stringify({
          shifts: [{
            id: 'shf_1',
            branchId: 'brn_hw_1',
            branchName: 'Kilimani Main',
            cashierUserId: 'usr_1',
            isOwnShift: true,
            cashierName: 'Owner',
            openingFloatMinor: 0,
            expectedCashMinor: null,
            countedCashMinor: null,
            varianceMinor: null,
            status: 'open',
            notes: '',
            openedAt: new Date().toISOString(),
            closedAt: null,
          }],
        }), { status: 200 });
      }
      if (url.includes('/pos/checkout') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            idempotentReplay: false,
            sale: {
              id: 'sale_ok_1',
              businessId: 'biz_hw_ui',
              branchId: 'brn_hw_1',
              branchName: 'Kilimani Main',
              shiftId: 'shf_1',
              cashierUserId: 'usr_1',
              cashierName: 'Owner',
              customerId: null,
              customerName: 'Walk-in Customer',
              customerPhone: '',
              receiptNumber: 'RCP-SAFE-777',
              idempotencyKey: 'idem-ui-sale',
              controlUnitInvoiceNumber: '',
              qrVerificationCode: '',
              status: 'completed',
              pricingTier: 'retail',
              currencyCode: 'KES',
              subtotalMinor: 19500,
              itemDiscountTotalMinor: 0,
              cartDiscountMinor: 0,
              serviceChargeMinor: 0,
              taxTotalMinor: 0,
              totalMinor: 19500,
              costTotalMinor: 14000,
              paidMinor: 20000,
              creditDueMinor: 0,
              changeMinor: 500,
              refundedTotalMinor: 0,
              notes: '',
              items: [
                {
                  id: 'item_1',
                  productId: 'prod_hw_1',
                  variantId: null,
                  productName: 'Unga Pembe 2kg',
                  variantName: '',
                  sku: 'FLR-PMB-2KG',
                  quantity: 1,
                  unitPriceMinor: 19500,
                  unitCostMinor: 14000,
                  discountMinor: 0,
                  taxRateBps: 0,
                  lineTotalMinor: 19500,
                },
              ],
              payments: [
                {
                  id: 'pay_ok_1',
                  method: 'cash',
                  currencyCode: 'KES',
                  amountMinor: 20000,
                  exchangeRate: 1,
                  baseEquivalentMinor: 20000,
                  referenceCode: '',
                  status: 'completed',
                },
              ],
              refunds: [],
              createdAt: new Date().toISOString(),
            },
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/hardware/print-escpos')) {
        return new Response(JSON.stringify({ error: 'Printer offline: timeout' }), {
          status: 502,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/hardware/print-logs')) {
        return new Response(JSON.stringify({ log: {} }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <PosTerminalView
        activeBusiness={mockBusiness}
        currencyPreferences={currencyPreferences}
        paperWidth="80mm"
        soundEffectsEnabled={false}
        hardwareSettings={{
          branchId: 'brn_hw_1',
          scopeKey: 'branch:brn_hw_1',
          scanner: DEFAULT_SCANNER_SETTINGS,
          printer: {
            ...DEFAULT_PRINTER_SETTINGS,
            printMethod: 'network_escpos',
            networkHost: '192.168.1.50',
            networkPort: 9100,
            autoPrintAfterPayment: true,
          },
          updatedAt: null,
        }}
        onSaleCompleted={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('Unga Pembe 2kg')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Unga Pembe 2kg/i }));
    fireEvent.click(screen.getByRole('button', { name: /Pay & Complete Sale/i }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Confirm & Print Receipt/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Confirm & Print Receipt/i }));

    await waitFor(
      () => {
        expect(screen.getAllByText(/RCP-SAFE-777/i).length).toBeGreaterThan(0);
        expect(screen.getByText(/receipt printing failed/i)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Retry Print/i })).toBeInTheDocument();
      },
      { timeout: 4000 }
    );

    const checkoutCalls = fetchMock.mock.calls.filter((c) => String(c[0]).includes('/pos/checkout'));
    expect(checkoutCalls).toHaveLength(1);
    const escposCalls = fetchMock.mock.calls.filter((c) =>
      String(c[0]).includes('/hardware/print-escpos')
    );
    expect(escposCalls).toHaveLength(1);
  });
});
