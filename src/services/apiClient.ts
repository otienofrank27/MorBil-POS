import type {
  AccountingAccountRecord,
  AccountingOverviewData,
  AdminOverviewData,
  AdminSecurityAuditData,
  AuditLogRecord,
  AuthUser,
  BackupSnapshotRecord,
  BarcodeFormat,
  BarcodeScannerSettings,
  BranchOverviewRecord,
  BusinessCategory,
  BusinessMemberRecord,
  BusinessModuleKey,
  BusinessSubscriptionOverview,
  CashRegisterRecord,
  CustomerCategory,
  CustomerRecord,
  CustomerStatementData,
  EmployeeAttendanceRecord,
  ExpenseCategoryRecord,
  ExpenseRecord,
  HardwareSettingsPayload,
  HotelReservationRecord,
  HotelRoomRecord,
  InstalledPrinterInfo,
  InventoryBatchRecord,
  InventorySummaryData,
  KitchenOrderRecord,
  PermissionDefinition,
  PermissionKey,
  PharmacyMedicineRecord,
  PharmacyPrescriptionRecord,
  PosHeldCartRecord,
  PosOverviewData,
  PosShiftRecord,
  PosShiftSummary,
  ProductBarcodeRecord,
  ProductCategoryRecord,
  ProductRecord,
  ReceiptDocumentType,
  ReceiptPaperWidth,
  ReceiptPrintLogRecord,
  ReceiptPrintMethod,
  ReceiptPrinterSettings,
  ReportsOverviewData,
  RestaurantReservationRecord,
  RestaurantTableRecord,
  RoleRecord,
  SaleRecord,
  StockMovementRecord,
  SupplierRecord,
  SyncQueueStatusData,
  UserBusinessMembership,
  WarehouseRecord,
} from '../types/pos';
import type { PosPaymentMethod, PosPricingTier } from '../utils/posCheckout';

const AUTH_SESSION_STORAGE_KEY = 'morbil_pos_auth_session_v1';
export const AUTH_SESSION_EXPIRED_EVENT = 'morbil:auth-session-expired';

interface StoredAuthSession {
  token: string;
  expiresAt: string;
}

let inMemoryToken: string | null = null;
let inMemoryExpiresAt: string | null = null;

export function setAuthToken(token: string | null, expiresAt?: string): void {
  const validExpiresAt = typeof expiresAt === 'string' ? expiresAt : '';
  const expiration = validExpiresAt ? new Date(validExpiresAt).getTime() : Number.NaN;
  if (!token || !Number.isFinite(expiration) || expiration <= Date.now()) {
    clearAuthToken();
    return;
  }
  inMemoryToken = token;
  inMemoryExpiresAt = validExpiresAt;
  if (typeof window === 'undefined') return;

  try {
    const session: StoredAuthSession = { token, expiresAt: validExpiresAt };
    window.sessionStorage.setItem(AUTH_SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Keep the in-memory session usable when session storage is unavailable.
  }
  try {
    window.localStorage.removeItem(AUTH_SESSION_STORAGE_KEY);
  } catch {
    // Remove legacy persistent credentials when browser storage is available.
  }
}

export function getAuthToken(): string | null {
  if (
    inMemoryToken &&
    inMemoryExpiresAt &&
    new Date(inMemoryExpiresAt).getTime() <= Date.now()
  ) {
    clearAuthToken();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(AUTH_SESSION_EXPIRED_EVENT));
    }
    return null;
  }

  if (!inMemoryToken && typeof window !== 'undefined') {
    try {
      const raw = window.sessionStorage.getItem(AUTH_SESSION_STORAGE_KEY);
      if (raw) {
        const session = JSON.parse(raw) as Partial<StoredAuthSession>;
        const expiration =
          typeof session.expiresAt === 'string' ? new Date(session.expiresAt).getTime() : Number.NaN;
        if (
          typeof session.token === 'string' &&
          session.token.length > 0 &&
          typeof session.expiresAt === 'string' &&
          Number.isFinite(expiration) &&
          expiration > Date.now()
        ) {
          inMemoryToken = session.token;
          inMemoryExpiresAt = session.expiresAt;
        } else {
          clearAuthToken();
          window.dispatchEvent(new Event(AUTH_SESSION_EXPIRED_EVENT));
        }
      }
    } catch {
      clearAuthToken();
    }
    try {
      window.localStorage.removeItem(AUTH_SESSION_STORAGE_KEY);
    } catch {
      // Ignore unavailable legacy storage.
    }
  }
  return inMemoryToken;
}

export function clearAuthToken(): void {
  inMemoryToken = null;
  inMemoryExpiresAt = null;
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(AUTH_SESSION_STORAGE_KEY);
  } catch {
    // Clearing the in-memory credential still signs out the current session.
  }
  try {
    window.localStorage.removeItem(AUTH_SESSION_STORAGE_KEY);
  } catch {
    // Remove legacy persistent credentials when browser storage is available.
  }
}

async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }
  const token = getAuthToken();
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const response = await fetch(path, {
    ...init,
    headers,
  });

  const payload = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) {
    if (response.status === 401 && inMemoryToken) {
      clearAuthToken();
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event(AUTH_SESSION_EXPIRED_EVENT));
      }
    }
    throw new Error(payload.error || `Request failed with status ${response.status}`);
  }
  return payload;
}

export interface BootstrapStatusResponse {
  hasUsers: boolean;
  hasSuperAdmin: boolean;
  smtpConfigured: boolean;
}

export interface AuthSessionResponse {
  token: string;
  expiresAt: string;
  user: AuthUser;
  businesses: UserBusinessMembership[];
  activeBusinessId: string | null;
}

export interface AuthMfaChallengeResponse {
  mfaRequired: true;
  challengeToken: string;
  expiresAt: string;
}

export type AuthLoginResponse = AuthSessionResponse | AuthMfaChallengeResponse;

export const apiClient = {
  getBootstrapStatus(): Promise<BootstrapStatusResponse> {
    return apiRequest('/api/auth/bootstrap-status');
  },

  setup(payload: {
    email: string;
    username?: string;
    fullName: string;
    password: string;
    pin: string;
    businessName: string;
    category: BusinessCategory;
    customCategoryLabel?: string;
    branchName: string;
    country: string;
    baseCurrencyCode: string;
    enabledModules: BusinessModuleKey[];
  }): Promise<AuthSessionResponse> {
    return apiRequest('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  register(payload: {
    email: string;
    username?: string;
    fullName: string;
    password: string;
    pin: string;
    businessName: string;
    category: BusinessCategory;
    customCategoryLabel?: string;
    branchName: string;
    country: string;
    baseCurrencyCode: string;
    enabledModules: BusinessModuleKey[];
  }): Promise<{
    ok: boolean;
    user: AuthUser;
    business: UserBusinessMembership | null;
    businesses: UserBusinessMembership[];
    activeBusinessId: string;
  }> {
    return apiRequest('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  login(payload: { email?: string; username?: string; password: string }): Promise<AuthLoginResponse> {
    return apiRequest('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  loginWithPin(payload: { email?: string; username?: string; pin: string }): Promise<AuthLoginResponse> {
    return apiRequest('/api/auth/pin-login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  loginWithPairedPin(payload: {
    userId: string;
    pairingToken: string;
    pin: string;
  }): Promise<AuthLoginResponse> {
    return apiRequest('/api/auth/pin-login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getPairedTerminalStaff(pairingToken: string): Promise<{
    storeName: string;
    branchName: string;
    staff: Array<{ id: string; fullName: string; initials: string }>;
  }> {
    return apiRequest('/api/auth/paired-terminal/staff', {
      headers: { 'X-Terminal-Token': pairingToken },
    });
  },

  loginSuperAdmin(payload: { email: string; password: string }): Promise<AuthLoginResponse> {
    return apiRequest('/api/auth/super-admin/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  pairTerminal(businessId: string, branchId: string, terminalLabel?: string): Promise<{
    registrationId: string;
    pairingId: string;
    pairingToken: string;
    businessId: string;
    branchId: string;
    branchName: string;
    terminalLabel: string;
    pairedAt: string;
  }> {
    return apiRequest(`/api/businesses/${businessId}/branches/${branchId}/terminal-pair`, {
      method: 'POST',
      body: JSON.stringify({ terminalLabel }),
    });
  },

  getTerminalRegistrations(businessId: string): Promise<{
    registrations: Array<{
      id: string;
      branchId: string;
      branchName: string;
      pairingId: string;
      terminalLabel: string;
      status: 'active' | 'revoked';
      registeredAt: string;
      revokedAt: string | null;
      registeredBy: string;
    }>;
  }> {
    return apiRequest(`/api/businesses/${businessId}/terminal-registrations`);
  },

  unpairTerminal(businessId: string, branchId: string): Promise<{ ok: boolean }> {
    return apiRequest(`/api/businesses/${businessId}/branches/${branchId}/terminal-pair`, {
      method: 'DELETE',
    });
  },

  logout(): Promise<{ ok: boolean }> {
    return apiRequest('/api/auth/logout', { method: 'POST' });
  },

  getMe(): Promise<{ user: AuthUser; businesses: UserBusinessMembership[] }> {
    return apiRequest('/api/auth/me');
  },

  getMfaStatus(): Promise<{ enabled: boolean; recoveryCodesRemaining: number }> {
    return apiRequest('/api/auth/mfa/status');
  },

  startMfaEnrollment(): Promise<{
    secret: string;
    otpauthUri: string;
    issuer: string;
    digits: number;
    periodSeconds: number;
  }> {
    return apiRequest('/api/auth/mfa/enroll/start', { method: 'POST' });
  },

  confirmMfaEnrollment(code: string): Promise<{
    enabled: boolean;
    recoveryCodes: string[];
    message: string;
  }> {
    return apiRequest('/api/auth/mfa/enroll/confirm', {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
  },

  verifyMfaChallenge(payload: {
    challengeToken: string;
    code?: string;
    recoveryCode?: string;
  }): Promise<AuthSessionResponse> {
    return apiRequest('/api/auth/mfa/challenge', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  disableMfa(payload: {
    password: string;
    code?: string;
    recoveryCode?: string;
  }): Promise<{ enabled: boolean }> {
    return apiRequest('/api/auth/mfa/disable', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  rotateMfaRecoveryCodes(payload: {
    password: string;
    code?: string;
    recoveryCode?: string;
  }): Promise<{ recoveryCodes: string[] }> {
    return apiRequest('/api/auth/mfa/recovery-codes/rotate', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  requestPasswordRecovery(email: string): Promise<{
    ok: boolean;
    deliveryMode: string;
    message: string;
    localRecoveryCode?: string;
  }> {
    return apiRequest('/api/auth/password-recovery/request', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
  },

  confirmPasswordRecovery(payload: {
    email: string;
    recoveryCode: string;
    newPassword: string;
  }): Promise<{ ok: boolean; message: string }> {
    return apiRequest('/api/auth/password-recovery/confirm', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  createBusiness(payload: {
    businessName: string;
    category: BusinessCategory;
    customCategoryLabel?: string;
    branchName: string;
    country: string;
    baseCurrencyCode: string;
    enabledModules: BusinessModuleKey[];
  }): Promise<{ business: UserBusinessMembership; businesses: UserBusinessMembership[] }> {
    return apiRequest('/api/businesses', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateBusiness(
    businessId: string,
    payload: Partial<{
      businessName: string;
      category: BusinessCategory;
      customCategoryLabel: string;
      country: string;
      address: string;
      phone: string;
      email: string;
      taxId: string;
      receiptFooter: string;
      baseCurrencyCode: string;
      acceptedCurrencyCodes: string[];
      enabledModules: BusinessModuleKey[];
    }>
  ): Promise<{ business: UserBusinessMembership; businesses: UserBusinessMembership[] }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  addBranch(
    businessId: string,
    payload: { branchName: string; address?: string; phone?: string }
  ): Promise<{ branchId: string; businesses: UserBusinessMembership[] }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/branches`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateBranch(
    businessId: string,
    branchId: string,
    payload: Partial<{
      branchName: string;
      address: string;
      phone: string;
      managerUserId: string | null;
      isActive: boolean;
    }>
  ): Promise<{ ok: boolean; businesses: UserBusinessMembership[] }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/branches/${encodeURIComponent(branchId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    );
  },

  getRoles(
    businessId: string
  ): Promise<{ roles: RoleRecord[]; availablePermissions: PermissionDefinition[] }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/roles`);
  },

  createCustomRole(
    businessId: string,
    payload: { name: string; description: string; permissions: PermissionKey[] }
  ): Promise<{ role: RoleRecord }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/roles`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  deleteCustomRole(businessId: string, roleId: string): Promise<{ ok: boolean }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/roles/${encodeURIComponent(roleId)}`,
      { method: 'DELETE' }
    );
  },

  getMembers(businessId: string): Promise<{ members: BusinessMemberRecord[] }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/members`);
  },

  addMember(
    businessId: string,
    payload: {
      email: string;
      username?: string;
      fullName: string;
      password: string;
      pin: string;
      roleId: string;
      branchId?: string | null;
      status?: 'active' | 'suspended';
    }
  ): Promise<{ memberId: string; userId: string }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/members`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateMember(
    businessId: string,
    memberId: string,
    payload: {
      fullName?: string;
      email?: string;
      username?: string;
      roleId?: string;
      branchId?: string | null;
      status?: 'active' | 'suspended';
      pin?: string;
    }
  ): Promise<{ ok: boolean }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/members/${encodeURIComponent(memberId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    );
  },

  resetMemberPassword(
    businessId: string,
    memberId: string,
    newPassword: string
  ): Promise<{ ok: boolean }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/members/${encodeURIComponent(memberId)}/reset-password`,
      {
        method: 'POST',
        body: JSON.stringify({ newPassword }),
      }
    );
  },

  getAuditLogs(businessId: string): Promise<{ logs: AuditLogRecord[] }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/audit-logs`);
  },

  getAdminOverview(): Promise<AdminOverviewData> {
    return apiRequest('/api/admin/overview');
  },

  setAdminBusinessStatus(
    businessId: string,
    isActive: boolean
  ): Promise<{ ok: boolean; isActive: boolean }> {
    return apiRequest(`/api/admin/businesses/${encodeURIComponent(businessId)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive }),
    });
  },

  getInventorySummary(businessId: string): Promise<InventorySummaryData> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/inventory/summary`);
  },

  getCategories(businessId: string): Promise<{ categories: ProductCategoryRecord[] }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/inventory/categories`);
  },

  createCategory(
    businessId: string,
    payload: { name: string; description?: string }
  ): Promise<{ category: ProductCategoryRecord }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/inventory/categories`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  deleteCategory(businessId: string, categoryId: string): Promise<{ ok: boolean }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/inventory/categories/${encodeURIComponent(categoryId)}`,
      { method: 'DELETE' }
    );
  },

  getSuppliers(businessId: string): Promise<{ suppliers: SupplierRecord[] }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/inventory/suppliers`);
  },

  createSupplier(
    businessId: string,
    payload: {
      name: string;
      contactPerson?: string;
      phone?: string;
      email?: string;
      address?: string;
    }
  ): Promise<{ supplier: SupplierRecord }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/inventory/suppliers`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getProducts(businessId: string): Promise<{ products: ProductRecord[] }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/inventory/products`);
  },

  createProduct(
    businessId: string,
    payload: {
      name: string;
      sku: string;
      barcode?: string;
      brand?: string;
      imageDataUrl?: string;
      categoryId?: string | null;
      supplierId?: string | null;
      unit?: string;
      description?: string;
      costMinor: number;
      sellingPriceMinor: number;
      wholesalePriceMinor?: number;
      taxRateBps?: number;
      taxCategory?: 'standard' | 'zero_rated' | 'exempt' | 'custom';
      reorderLevel?: number;
      openingQuantity?: number;
      openingBranchId?: string | null;
      trackBatches?: boolean;
      batchNumber?: string;
      expiryDate?: string | null;
      variants?: Array<{
        variantName: string;
        sku: string;
        barcode?: string;
        costMinor: number;
        sellingPriceMinor: number;
        wholesalePriceMinor: number;
      }>;
    }
  ): Promise<{ productId: string }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/inventory/products`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateProduct(
    businessId: string,
    productId: string,
    payload: Partial<{
      name: string;
      brand: string;
      imageDataUrl: string;
      barcode: string;
      categoryId: string | null;
      supplierId: string | null;
      unit: string;
      description: string;
      costMinor: number;
      sellingPriceMinor: number;
      wholesalePriceMinor: number;
      taxRateBps: number;
      taxCategory: 'standard' | 'zero_rated' | 'exempt' | 'custom';
      reorderLevel: number;
    }>
  ): Promise<{ ok: boolean }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/inventory/products/${encodeURIComponent(productId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    );
  },

  archiveProduct(businessId: string, productId: string): Promise<{ ok: boolean }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/inventory/products/${encodeURIComponent(productId)}`,
      { method: 'DELETE' }
    );
  },

  importProductsCsv(
    businessId: string,
    payload: {
      branchId?: string | null;
      rows: Array<{
        name: string;
        brand?: string;
        sku: string;
        barcode: string;
        categoryName: string;
        unit: string;
        costMinor: number;
        sellingPriceMinor: number;
        wholesalePriceMinor: number;
        reorderLevel: number;
        openingQuantity: number;
      }>;
    }
  ): Promise<{ importedCount: number; skippedSkus: string[] }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/inventory/products/import`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  adjustStock(
    businessId: string,
    payload: {
      productId: string;
      variantId?: string | null;
      branchId: string;
      movementType:
        | 'opening_stock'
        | 'purchase_receipt'
        | 'adjustment_in'
        | 'adjustment_out'
        | 'damage_loss'
        | 'return_restock';
      quantity: number;
      unitCostMinor?: number;
      supplierId?: string | null;
      batchNumber?: string;
      expiryDate?: string | null;
      referenceCode?: string;
      reason?: string;
    }
  ): Promise<{ movementId: string; balanceAfter: number }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/inventory/stock/adjust`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  transferStock(
    businessId: string,
    payload: {
      productId: string;
      variantId?: string | null;
      fromBranchId: string;
      toBranchId: string;
      quantity: number;
      reason?: string;
    }
  ): Promise<{ transferRef: string; fromBalanceAfter: number; toBalanceAfter: number }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/inventory/stock/transfer`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  getBatches(businessId: string): Promise<{ batches: InventoryBatchRecord[] }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/inventory/batches`);
  },

  getStockMovements(businessId: string): Promise<{ movements: StockMovementRecord[] }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/inventory/movements`);
  },

  getPosOverview(businessId: string): Promise<PosOverviewData> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/pos/overview`);
  },

  getPosShifts(businessId: string, branchId?: string): Promise<{ shifts: PosShiftRecord[] }> {
    const query = branchId ? `?branchId=${encodeURIComponent(branchId)}` : '';
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/pos/shifts${query}`);
  },

  openPosShift(
    businessId: string,
    payload: { branchId: string; openingFloatMinor: number; notes?: string }
  ): Promise<{ shift: PosShiftRecord }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/pos/shifts/open`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  closePosShift(
    businessId: string,
    shiftId: string,
    payload: { countedCashMinor: number; notes?: string }
  ): Promise<{
    ok: boolean;
    countedCashMinor: number;
    expectedCashMinor: number;
    varianceMinor: number;
    closedAt: string;
    report: PosShiftSummary;
  }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/pos/shifts/${encodeURIComponent(shiftId)}/close`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  setPosAdminPin(businessId: string, pin: string): Promise<{ ok: boolean }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/pos/admin-pin`, {
      method: 'PUT',
      body: JSON.stringify({ pin }),
    });
  },

  authorizePosAdminOverride(
    businessId: string,
    payload: { pin: string; action: 'discount' | 'refund' | 'void'; reference: string }
  ): Promise<{ token: string; expiresAt: string }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/pos/admin-overrides/authorize`,
      { method: 'POST', body: JSON.stringify(payload) }
    );
  },

  recordPosCashMovement(
    businessId: string,
    shiftId: string,
    payload: { movementType: 'cash_in' | 'cash_out'; amountMinor: number; reason: string }
  ): Promise<{ movement: { id: string; movementType: 'cash_in' | 'cash_out'; amountMinor: number; reason: string; createdAt: string } }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/pos/shifts/${encodeURIComponent(shiftId)}/cash-movements`,
      { method: 'POST', body: JSON.stringify(payload) }
    );
  },

  getHeldCarts(businessId: string): Promise<{ records: PosHeldCartRecord[] }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/pos/held-carts`);
  },

  saveHeldCart(
    businessId: string,
    payload: {
      branchId: string;
      recordType: 'held_cart' | 'quotation';
      customerName?: string;
      customerPhone?: string;
      pricingTier: PosPricingTier;
      items: Array<{ productId: string; variantId?: string | null; quantity: number; discountMinor?: number }>;
      cartDiscountMinor?: number;
      serviceChargeMinor?: number;
      notes?: string;
      validUntil?: string | null;
    }
  ): Promise<{ record: PosHeldCartRecord }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/pos/held-carts`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  deleteHeldCart(businessId: string, heldId: string): Promise<{ ok: boolean }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/pos/held-carts/${encodeURIComponent(heldId)}`,
      { method: 'DELETE' }
    );
  },

  getSales(
    businessId: string,
    params?: { q?: string; branchId?: string; status?: string }
  ): Promise<{ sales: SaleRecord[] }> {
    const searchParams = new URLSearchParams();
    if (params?.q) searchParams.set('q', params.q);
    if (params?.branchId) searchParams.set('branchId', params.branchId);
    if (params?.status) searchParams.set('status', params.status);
    const qs = searchParams.toString();
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/pos/sales${qs ? `?${qs}` : ''}`
    );
  },

  checkoutSale(
    businessId: string,
    payload: {
      branchId: string;
      shiftId?: string | null;
      idempotencyKey: string;
      pricingTier: PosPricingTier;
      customerId?: string | null;
      customerName?: string;
      customerPhone?: string;
      items: Array<{ productId: string; variantId?: string | null; quantity: number; discountMinor?: number }>;
      cartDiscountMinor?: number;
      serviceChargeMinor?: number;
      payments: Array<{
        method: PosPaymentMethod;
        currencyCode: string;
        amountMinor: number;
        exchangeRate?: number;
        baseEquivalentMinor?: number;
        referenceCode?: string;
      }>;
      heldCartId?: string | null;
      notes?: string;
      adminOverrideToken?: string;
    }
  ): Promise<{ sale: SaleRecord; duplicatePrevented: boolean }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/pos/checkout`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  refundSale(
    businessId: string,
    saleId: string,
    payload: {
      refundType: 'refund' | 'exchange';
      paymentMethod: 'cash' | 'mpesa' | 'card' | 'bank_transfer';
      reason: string;
      restockItems: boolean;
      items: Array<{ saleItemId: string; quantity: number }>;
      adminOverrideToken?: string;
    }
  ): Promise<{ sale: SaleRecord; refundNumber: string }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/pos/sales/${encodeURIComponent(saleId)}/refund`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  voidSale(
    businessId: string,
    saleId: string,
    reason: string,
    adminOverrideToken?: string
  ): Promise<{ sale: SaleRecord }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/pos/sales/${encodeURIComponent(saleId)}/void`,
      {
        method: 'POST',
        body: JSON.stringify({ reason, adminOverrideToken }),
      }
    );
  },

  getCustomers(
    businessId: string,
    params?: { q?: string; category?: string }
  ): Promise<{ customers: CustomerRecord[] }> {
    const sp = new URLSearchParams();
    if (params?.q) sp.set('q', params.q);
    if (params?.category && params.category !== 'all') sp.set('category', params.category);
    const qs = sp.toString();
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/operations/customers${qs ? `?${qs}` : ''}`
    );
  },

  createCustomer(
    businessId: string,
    payload: {
      fullName: string;
      customerCode?: string;
      phone?: string;
      email?: string;
      address?: string;
      category?: CustomerCategory;
      customerGroup?: string;
      creditLimitMinor?: number;
      defaultDiscountBps?: number;
      notes?: string;
    }
  ): Promise<{ customer: CustomerRecord }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/operations/customers`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateCustomer(
    businessId: string,
    customerId: string,
    payload: Partial<{
      fullName: string;
      phone: string;
      email: string;
      address: string;
      category: CustomerCategory;
      customerGroup: string;
      creditLimitMinor: number;
      defaultDiscountBps: number;
      notes: string;
    }>
  ): Promise<{ ok: boolean }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/operations/customers/${encodeURIComponent(customerId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    );
  },

  getCustomerStatement(businessId: string, customerId: string): Promise<CustomerStatementData> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/operations/customers/${encodeURIComponent(customerId)}/statement`
    );
  },

  recordCustomerRepayment(
    businessId: string,
    customerId: string,
    payload: {
      amountMinor: number;
      paymentMethod: 'cash' | 'mpesa' | 'card' | 'bank_transfer';
      referenceCode?: string;
      notes?: string;
    }
  ): Promise<{ transactionId: string; outstandingBalanceMinor: number }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/operations/customers/${encodeURIComponent(customerId)}/repayments`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  getAttendance(businessId: string): Promise<{ records: EmployeeAttendanceRecord[] }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/operations/attendance`);
  },

  clockInEmployee(
    businessId: string,
    payload: { branchId: string; memberId?: string; notes?: string }
  ): Promise<{ attendanceId: string; clockInAt: string }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/operations/attendance/clock-in`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  clockOutEmployee(
    businessId: string,
    attendanceId: string
  ): Promise<{ ok: boolean; clockOutAt: string }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/operations/attendance/${encodeURIComponent(attendanceId)}/clock-out`,
      { method: 'POST' }
    );
  },

  getCashRegisters(businessId: string): Promise<{ registers: CashRegisterRecord[] }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/operations/registers`);
  },

  createCashRegister(
    businessId: string,
    payload: {
      branchId: string;
      registerName: string;
      registerCode?: string;
      assignedUserId?: string | null;
    }
  ): Promise<{ registerId: string; registerCode: string }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/operations/registers`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateCashRegister(
    businessId: string,
    registerId: string,
    payload: { assignedUserId?: string | null; isActive?: boolean }
  ): Promise<{ ok: boolean }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/operations/registers/${encodeURIComponent(registerId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    );
  },

  getBranchesOverview(
    businessId: string
  ): Promise<{ branches: BranchOverviewRecord[]; warehouses: WarehouseRecord[] }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/operations/branches/overview`
    );
  },

  createWarehouse(
    businessId: string,
    payload: {
      warehouseName: string;
      warehouseCode?: string;
      branchId?: string | null;
      address?: string;
    }
  ): Promise<{ warehouseId: string; warehouseCode: string }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/operations/warehouses`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getExpenseCategories(businessId: string): Promise<{ categories: ExpenseCategoryRecord[] }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/operations/expense-categories`
    );
  },

  createExpenseCategory(
    businessId: string,
    payload: { name: string; description?: string }
  ): Promise<{ category: ExpenseCategoryRecord }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/operations/expense-categories`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  getExpenses(
    businessId: string,
    params?: { branchId?: string; status?: string }
  ): Promise<{ expenses: ExpenseRecord[] }> {
    const sp = new URLSearchParams();
    if (params?.branchId) sp.set('branchId', params.branchId);
    if (params?.status && params.status !== 'all') sp.set('status', params.status);
    const qs = sp.toString();
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/operations/expenses${qs ? `?${qs}` : ''}`
    );
  },

  createExpense(
    businessId: string,
    payload: {
      branchId: string;
      categoryId?: string | null;
      title: string;
      description?: string;
      amountMinor: number;
      paymentMethod: 'cash' | 'mpesa' | 'card' | 'bank_transfer';
      expenseDate: string;
      attachmentName?: string;
      autoApprove?: boolean;
    }
  ): Promise<{ expenseId: string; status: 'pending' | 'approved' }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/operations/expenses`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  decideExpense(
    businessId: string,
    expenseId: string,
    decision: 'approved' | 'rejected'
  ): Promise<{ ok: boolean; status: string }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/operations/expenses/${encodeURIComponent(expenseId)}/decision`,
      {
        method: 'POST',
        body: JSON.stringify({ decision }),
      }
    );
  },

  getRestaurantOverview(
    businessId: string,
    branchId?: string
  ): Promise<{
    tables: RestaurantTableRecord[];
    reservations: RestaurantReservationRecord[];
    orders: KitchenOrderRecord[];
  }> {
    const qs = branchId ? `?branchId=${encodeURIComponent(branchId)}` : '';
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/vertical/restaurant/overview${qs}`
    );
  },

  createRestaurantTable(
    businessId: string,
    payload: {
      branchId: string;
      tableNumber: string;
      area?: string;
      capacity?: number;
      assignedWaiterUserId?: string | null;
    }
  ): Promise<{ tableId: string }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/vertical/restaurant/tables`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  updateRestaurantTable(
    businessId: string,
    tableId: string,
    payload: { status?: 'available' | 'occupied' | 'reserved'; assignedWaiterUserId?: string | null }
  ): Promise<{ ok: boolean }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/vertical/restaurant/tables/${encodeURIComponent(tableId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    );
  },

  createRestaurantReservation(
    businessId: string,
    payload: {
      branchId: string;
      tableId?: string | null;
      guestName: string;
      guestPhone?: string;
      partySize: number;
      reservedFor: string;
      notes?: string;
    }
  ): Promise<{ reservationId: string }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/vertical/restaurant/reservations`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  updateRestaurantReservation(
    businessId: string,
    reservationId: string,
    status: 'confirmed' | 'seated' | 'cancelled' | 'completed'
  ): Promise<{ ok: boolean }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/vertical/restaurant/reservations/${encodeURIComponent(reservationId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }
    );
  },

  createKitchenOrder(
    businessId: string,
    payload: {
      branchId: string;
      orderType: 'dine_in' | 'takeaway' | 'delivery';
      tableId?: string | null;
      customerName?: string;
      customerPhone?: string;
      deliveryAddress?: string;
      serviceChargeMinor?: number;
      splitCount?: number;
      notes?: string;
      items: Array<{
        productId?: string | null;
        name?: string;
        unitPriceMinor?: number;
        quantity: number;
        kitchenNote?: string;
      }>;
    }
  ): Promise<{ orderId: string; orderNumber: string; totalMinor: number }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/vertical/restaurant/orders`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  updateKitchenOrder(
    businessId: string,
    orderId: string,
    payload: {
      status?: 'queued' | 'preparing' | 'ready' | 'served' | 'billed' | 'cancelled';
      splitCount?: number;
    }
  ): Promise<{ ok: boolean; status: string; splitCount: number }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/vertical/restaurant/orders/${encodeURIComponent(orderId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    );
  },

  getHotelOverview(businessId: string): Promise<{
    rooms: HotelRoomRecord[];
    reservations: HotelReservationRecord[];
  }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/vertical/hotel/overview`);
  },

  createHotelRoom(
    businessId: string,
    payload: {
      branchId: string;
      roomNumber: string;
      roomType?: string;
      floorLabel?: string;
      nightlyRateMinor: number;
    }
  ): Promise<{ roomId: string }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/vertical/hotel/rooms`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateHotelRoomStatus(
    businessId: string,
    roomId: string,
    status: 'available' | 'reserved' | 'occupied' | 'maintenance'
  ): Promise<{ ok: boolean }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/vertical/hotel/rooms/${encodeURIComponent(roomId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }
    );
  },

  createHotelReservation(
    businessId: string,
    payload: {
      branchId: string;
      roomId: string;
      guestName: string;
      guestPhone?: string;
      guestEmail?: string;
      guestIdNumber?: string;
      checkInDate: string;
      checkOutDate: string;
      notes?: string;
    }
  ): Promise<{ reservationId: string }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/vertical/hotel/reservations`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  checkInHotelReservation(
    businessId: string,
    reservationId: string
  ): Promise<{ ok: boolean; nights: number; roomChargeMinor: number }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/vertical/hotel/reservations/${encodeURIComponent(reservationId)}/check-in`,
      { method: 'POST' }
    );
  },

  addHotelFolioCharge(
    businessId: string,
    reservationId: string,
    payload: {
      description: string;
      chargeType: 'room_night' | 'restaurant' | 'minibar' | 'service' | 'payment';
      amountMinor: number;
    }
  ): Promise<{ chargeId: string }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/vertical/hotel/reservations/${encodeURIComponent(reservationId)}/charges`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  checkOutHotelReservation(
    businessId: string,
    reservationId: string,
    settlePaymentMinor: number
  ): Promise<{ ok: boolean }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/vertical/hotel/reservations/${encodeURIComponent(reservationId)}/check-out`,
      {
        method: 'POST',
        body: JSON.stringify({ settlePaymentMinor }),
      }
    );
  },

  getPharmacyOverview(businessId: string): Promise<{
    medicines: PharmacyMedicineRecord[];
    prescriptions: PharmacyPrescriptionRecord[];
  }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/vertical/pharmacy/overview`
    );
  },

  upsertPharmacyMedicine(
    businessId: string,
    payload: {
      productId: string;
      genericName: string;
      brandName?: string;
      dosageForm?: string;
      strength?: string;
      requiresPrescription?: boolean;
      controlledSchedule?: string;
      storageInstructions?: string;
      clinicalNotes?: string;
    }
  ): Promise<{ medicineId: string; updated: boolean }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/vertical/pharmacy/medicines`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  dispensePharmacyPrescription(
    businessId: string,
    payload: {
      branchId: string;
      rxNumber?: string;
      patientName: string;
      patientPhone?: string;
      prescriberName: string;
      prescriberLicense?: string;
      productId: string;
      batchId?: string | null;
      quantityDispensed: number;
      notes?: string;
    }
  ): Promise<{ prescriptionId: string; rxNumber: string }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/vertical/pharmacy/prescriptions`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  getAccountingOverview(businessId: string): Promise<AccountingOverviewData> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/accounting/overview`
    );
  },

  createAccountingAccount(
    businessId: string,
    payload: {
      accountCode: string;
      accountName: string;
      accountType: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
    }
  ): Promise<{ account: AccountingAccountRecord }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/accounting/accounts`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  postJournalEntry(
    businessId: string,
    payload: {
      branchId?: string | null;
      entryDate?: string;
      description: string;
      referenceCode?: string;
      lines: Array<{
        accountId: string;
        debitMinor: number;
        creditMinor: number;
        memo?: string;
      }>;
    }
  ): Promise<{ journalEntryId: string; entryNumber: string }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/accounting/journals`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  getReportsOverview(
    businessId: string,
    params?: { from?: string; to?: string; branchId?: string }
  ): Promise<ReportsOverviewData> {
    const sp = new URLSearchParams();
    if (params?.from) sp.set('from', params.from);
    if (params?.to) sp.set('to', params.to);
    if (params?.branchId) sp.set('branchId', params.branchId);
    const qs = sp.toString();
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/reports/overview${qs ? `?${qs}` : ''}`
    );
  },

  async downloadReportCsv(
    businessId: string,
    params: {
      type: 'sales' | 'expenses' | 'inventory' | 'trial_balance';
      from?: string;
      to?: string;
      branchId?: string;
    }
  ): Promise<{ filename: string; content: string }> {
    const sp = new URLSearchParams();
    sp.set('type', params.type);
    if (params.from) sp.set('from', params.from);
    if (params.to) sp.set('to', params.to);
    if (params.branchId) sp.set('branchId', params.branchId);
    const headers = new Headers();
    if (inMemoryToken) {
      headers.set('Authorization', `Bearer ${inMemoryToken}`);
    }
    const response = await fetch(
      `/api/businesses/${encodeURIComponent(businessId)}/reports/export.csv?${sp.toString()}`,
      { headers }
    );
    if (!response.ok) {
      const err = (await response.json().catch(() => ({}))) as { error?: string };
      throw new Error(err.error || `Export failed with status ${response.status}`);
    }
    const content = await response.text();
    const disp = response.headers.get('Content-Disposition') ?? '';
    const match = disp.match(/filename="([^"]+)"/);
    return {
      filename: match?.[1] ?? `morbil-${params.type}.csv`,
      content,
    };
  },

  getSyncStatus(businessId: string): Promise<SyncQueueStatusData> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/sync/status`);
  },

  queueOfflineRecord(
    businessId: string,
    payload: {
      branchId?: string | null;
      clientDeviceId?: string;
      entityType: 'sale' | 'expense' | 'customer' | 'attendance' | 'stock_adjustment';
      idempotencyKey: string;
      payload: Record<string, unknown>;
    }
  ): Promise<{ queueId: string; syncStatus: string; duplicateSkipped: boolean }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/sync/queue`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  pushSyncQueue(
    businessId: string
  ): Promise<{ processed: number; synced: number; conflicts: number }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/sync/push`, {
      method: 'POST',
    });
  },

  getBusinessSubscription(businessId: string): Promise<BusinessSubscriptionOverview> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/subscription`);
  },

  getBusinessSupportAccessRequests(businessId: string): Promise<{
    requests: Array<{
      id: string;
      scope: string;
      taskDescription: string;
      status: string;
      expiresAt: string | null;
      createdAt: string;
      approvedAt: string | null;
      requesterName: string;
      requesterEmail: string;
    }>;
  }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/support-access-requests`);
  },

  decideBusinessSupportAccess(
    businessId: string,
    requestId: string,
    decision: 'approve' | 'deny' | 'revoke',
    durationMinutes = 30
  ): Promise<{ ok: boolean; status: string; expiresAt?: string }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/support-access-requests/${encodeURIComponent(requestId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ decision, durationMinutes }),
      }
    );
  },

  getBackupHistory(businessId: string): Promise<{ snapshots: BackupSnapshotRecord[] }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/backups/history`);
  },

  exportBackupArchive(businessId: string): Promise<{
    snapshotId: string;
    checksumSha256: string;
    recordCounts: Record<string, number>;
    archive: Record<string, unknown>;
  }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/backups/export`);
  },

  verifyBackupArchive(
    businessId: string,
    archive: Record<string, unknown>
  ): Promise<{
    valid: boolean;
    expectedChecksum: string;
    computedChecksum: string;
    message: string;
  }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/backups/verify`, {
      method: 'POST',
      body: JSON.stringify({ archive }),
    });
  },

  restoreBackupArchive(
    businessId: string,
    archive: Record<string, unknown>
  ): Promise<{
    ok: boolean;
    checksumSha256: string;
    preRestoreBackupId: string;
    restoredCounts: Record<string, number>;
    message: string;
  }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/backups/restore`, {
      method: 'POST',
      body: JSON.stringify({ archive, confirmRestore: true }),
    });
  },

  updateAdminSubscription(
    businessId: string,
    payload: {
      planCode: string;
      billingCycle: 'monthly' | 'annual';
      status: 'trialing' | 'active' | 'past_due' | 'suspended' | 'cancelled';
      paymentRef?: string;
      notes?: string;
    }
  ): Promise<{ ok: boolean }> {
    return apiRequest(`/api/admin/businesses/${encodeURIComponent(businessId)}/subscription`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  getAdminSecurityAudit(): Promise<AdminSecurityAuditData> {
    return apiRequest('/api/admin/security-audit');
  },

  getAdminSupportAccessRequests(): Promise<{
    requests: Array<{
      id: string;
      businessId: string;
      businessName: string;
      scope: string;
      taskDescription: string;
      status: string;
      expiresAt: string | null;
      approvedAt: string | null;
      createdAt: string;
    }>;
  }> {
    return apiRequest('/api/admin/support-access/requests');
  },

  requestAdminSupportAccess(payload: {
    businessId: string;
    scope: 'connection_diagnostics' | 'terminal_diagnostics' | 'payment_configuration_status';
    taskDescription: string;
  }): Promise<{ requestId: string; status: string; businessName: string }> {
    return apiRequest('/api/admin/support-access/requests', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getAdminSupportDiagnostics(requestId: string): Promise<{
    scope: string;
    taskDescription: string;
    diagnostics: Record<string, string | number | boolean>;
  }> {
    return apiRequest(`/api/admin/support-access/${encodeURIComponent(requestId)}/diagnostics`);
  },

  revokeAdminSupportAccess(requestId: string): Promise<{ ok: boolean; status: string }> {
    return apiRequest(`/api/admin/support-access/${encodeURIComponent(requestId)}/revoke`, {
      method: 'POST',
    });
  },

  testAdminSmtpConnection(): Promise<{ ok: boolean; message: string }> {
    return apiRequest('/api/admin/smtp/test', { method: 'POST' });
  },

  lookupBarcode(
    businessId: string,
    code: string
  ): Promise<{
    found: boolean;
    productId: string | null;
    variantId: string | null;
    matchedBarcode?: string;
    format?: BarcodeFormat;
  }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/inventory/barcodes/lookup?code=${encodeURIComponent(code)}`
    );
  },

  assignProductBarcode(
    businessId: string,
    productId: string,
    payload: {
      barcode: string;
      variantId?: string | null;
      format?: BarcodeFormat;
      label?: string;
    }
  ): Promise<{ barcodeRecord: ProductBarcodeRecord }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/inventory/products/${encodeURIComponent(productId)}/barcodes`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  deleteProductBarcode(
    businessId: string,
    productId: string,
    barcodeId: string
  ): Promise<{ ok: boolean }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/inventory/products/${encodeURIComponent(productId)}/barcodes/${encodeURIComponent(barcodeId)}`,
      {
        method: 'DELETE',
      }
    );
  },

  importBarcodesCsv(
    businessId: string,
    rows: Array<{
      sku: string;
      variantSku?: string;
      barcode: string;
      format?: BarcodeFormat;
      label?: string;
    }>
  ): Promise<{
    importedCount: number;
    skippedDuplicates: string[];
    notFoundSkus: string[];
    invalidRows: string[];
  }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/inventory/barcodes/import`,
      {
        method: 'POST',
        body: JSON.stringify({ rows }),
      }
    );
  },

  getHardwareSettings(
    businessId: string,
    branchId?: string | null
  ): Promise<HardwareSettingsPayload> {
    const query = branchId ? `?branchId=${encodeURIComponent(branchId)}` : '';
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/hardware/settings${query}`
    );
  },

  saveHardwareSettings(
    businessId: string,
    payload: {
      branchId?: string | null;
      scanner: BarcodeScannerSettings;
      printer: ReceiptPrinterSettings;
    }
  ): Promise<HardwareSettingsPayload> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/hardware/settings`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  getServerPrinters(businessId: string): Promise<{
    supported: boolean;
    platform: string;
    printers: InstalledPrinterInfo[];
    reason?: string;
    error?: string;
  }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/hardware/printers`);
  },

  printServerEscpos(
    businessId: string,
    payload: {
      targetType: 'network' | 'windows_raw';
      printerName?: string;
      host?: string;
      port?: number;
      copies?: number;
      payloadBase64: string;
    }
  ): Promise<{ ok: boolean; targetType: string; target: string; bytesSent: number }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/hardware/print-escpos`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getPrintLogs(
    businessId: string,
    limit = 50
  ): Promise<{ logs: ReceiptPrintLogRecord[] }> {
    return apiRequest(
      `/api/businesses/${encodeURIComponent(businessId)}/hardware/print-logs?limit=${limit}`
    );
  },

  recordPrintLog(
    businessId: string,
    payload: {
      branchId?: string | null;
      documentType: ReceiptDocumentType;
      documentId?: string | null;
      documentNumber?: string;
      printerName?: string;
      printMethod: ReceiptPrintMethod;
      paperWidth: ReceiptPaperWidth;
      copies: number;
      status: 'printed' | 'failed';
      errorMessage?: string;
    }
  ): Promise<{ log: ReceiptPrintLogRecord }> {
    return apiRequest(`/api/businesses/${encodeURIComponent(businessId)}/hardware/print-logs`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
};
