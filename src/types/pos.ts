export type ThemeMode = 'light' | 'dark' | 'system';

export type BusinessCategory =
  | 'supermarket'
  | 'retail'
  | 'restaurant'
  | 'hotel'
  | 'pharmacy'
  | 'wholesaler'
  | 'boutique'
  | 'electronics'
  | 'hardware'
  | 'beauty'
  | 'grocery'
  | 'distribution'
  | 'other';

export type BusinessModuleKey =
  | 'retail_pos'
  | 'inventory_batches'
  | 'restaurant_tables'
  | 'hotel_rooms'
  | 'pharmacy_rx'
  | 'wholesale_pricing'
  | 'credit_accounts'
  | 'multi_currency';

export type ReceiptPaperWidth = '58mm' | '80mm' | 'A4';
export type ReceiptAlignment = 'left' | 'center' | 'right';
export type ReceiptFontSize = 'small' | 'normal' | 'large';
export type DuplicateReceiptMarking = 'reprint' | 'duplicate' | 'copy' | 'none';

export type PermissionKey =
  | 'view_records'
  | 'create_records'
  | 'edit_records'
  | 'delete_records'
  | 'approve_transactions'
  | 'process_refunds'
  | 'manage_stock'
  | 'view_reports'
  | 'manage_employees'
  | 'change_business_settings'
  | 'access_financials';

export type NavRouteId =
  | 'dashboard'
  | 'pos'
  | 'products'
  | 'customers'
  | 'expenses'
  | 'branches'
  | 'restaurant'
  | 'hotel'
  | 'pharmacy'
  | 'reports'
  | 'businesses'
  | 'roles'
  | 'employees'
  | 'currencies'
  | 'settings'
  | 'super_admin';

export interface CurrencyDefinition {
  code: string;
  name: string;
  symbol: string;
  decimalPlaces: 0 | 2 | 3;
}

export interface ExchangeRateRecord {
  id: string;
  fromCurrency: string;
  toCurrency: string;
  rate: number;
  source: 'manual' | 'provider';
  updatedAt: string;
  note?: string;
}

export interface BranchRecord {
  id: string;
  branchName: string;
  address: string;
  phone: string;
  isPrimary: boolean;
  isActive: boolean;
}

export interface BusinessProfile {
  id: string;
  businessName: string;
  category: BusinessCategory;
  customCategoryLabel: string;
  branchName: string;
  country: string;
  address: string;
  phone: string;
  email: string;
  taxId: string;
  receiptFooter: string;
  enabledModules: BusinessModuleKey[];
  createdAt: string;
  updatedAt: string;
}

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  isSuperAdmin: boolean;
}

export interface UserBusinessMembership {
  businessId: string;
  businessName: string;
  category: BusinessCategory;
  customCategoryLabel: string;
  country: string;
  address: string;
  phone: string;
  email: string;
  taxId: string;
  baseCurrencyCode: string;
  acceptedCurrencyCodes: string[];
  receiptFooter: string;
  enabledModules: BusinessModuleKey[];
  isActive: boolean;
  roleId: string;
  roleSlug: string;
  roleName: string;
  branchId: string | null;
  branchName: string;
  permissions: PermissionKey[];
  branches: BranchRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface PermissionDefinition {
  key: PermissionKey;
  label: string;
  description: string;
}

export interface RoleRecord {
  id: string;
  businessId: string | null;
  slug: string;
  name: string;
  description: string;
  isSystem: boolean;
  permissions: PermissionKey[];
  createdAt: string;
}

export interface BusinessMemberRecord {
  memberId: string;
  userId: string;
  email: string;
  username?: string;
  fullName: string;
  roleId: string;
  roleSlug: string;
  roleName: string;
  branchId: string | null;
  branchName: string;
  status: 'active' | 'suspended';
  createdAt: string;
}

export interface AuditLogRecord {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  metadata: Record<string, unknown>;
  actorEmail: string;
  actorName: string;
  createdAt: string;
}

export interface SubscriptionPlanRecord {
  id: string;
  code: string;
  name: string;
  description: string;
  monthlyPriceMinor: number;
  annualPriceMinor: number;
  currencyCode: string;
  maxBranches: number;
  maxStaff: number;
  maxProducts: number;
  includedModules: string[];
}

export interface BusinessSubscriptionSummary {
  planCode: string;
  planName: string;
  billingCycle: 'monthly' | 'annual';
  status: 'trialing' | 'active' | 'past_due' | 'suspended' | 'cancelled';
  amountMinor: number;
  currencyCode: string;
  currentPeriodEnd: string;
}

export interface AdminOverviewData {
  stats: {
    totalBusinesses: number;
    activeBusinesses: number;
    totalUsers: number;
    activeSessions: number;
  };
  plans?: SubscriptionPlanRecord[];
  businesses: Array<{
    id: string;
    businessName: string;
    category: string;
    country: string;
    baseCurrencyCode: string;
    isActive: boolean;
    ownerEmail: string;
    ownerName: string;
    memberCount: number;
    branchCount: number;
    createdAt: string;
    subscription?: BusinessSubscriptionSummary | null;
  }>;
  recentLogs: Array<{
    id: string;
    businessId: string | null;
    action: string;
    entityType: string;
    actorEmail: string;
    createdAt: string;
  }>;
}

export type BarcodeFormat =
  | 'AUTO'
  | 'EAN13'
  | 'EAN8'
  | 'UPCA'
  | 'UPCE'
  | 'CODE128'
  | 'CODE39'
  | 'QR';

export type BarcodeSuffixMode = 'Enter' | 'Tab' | 'EnterOrTab';

export type HardwareConnectionStatus =
  | 'Connected'
  | 'Ready'
  | 'Not configured'
  | 'Unavailable'
  | 'Permission required'
  | 'Printing'
  | 'Printing failed';

export type ReceiptPrintMethod =
  | 'windows_driver'
  | 'windows_raw_escpos'
  | 'network_escpos'
  | 'system_dialog';

export type ReceiptDocumentType =
  | 'sale'
  | 'refund'
  | 'credit'
  | 'quotation'
  | 'invoice'
  | 'test'
  | 'label';

export interface BarcodeScannerSettings {
  hidEnabled: boolean;
  suffixMode: BarcodeSuffixMode;
  maxInterKeyDelayMs: number;
  minBarcodeLength: number;
  duplicateCooldownMs: number;
  cameraEnabled: boolean;
  preferredCameraDeviceId: string;
  continuousCameraScan: boolean;
  beepOnScan: boolean;
}

export interface ReceiptPrinterSettings {
  defaultPrinterName: string;
  printMethod: ReceiptPrintMethod;
  paperWidth: ReceiptPaperWidth;
  autoPrintAfterPayment: boolean;
  copies: number;
  openCashDrawer: boolean;
  networkHost: string;
  networkPort: number;
  businessLogoDataUrl: string;
  showLogo: boolean;
  showContactDetails: boolean;
  showTaxPin: boolean;
  showFiscalInformation: boolean;
  showCashier: boolean;
  showCustomer: boolean;
  showDiscounts: boolean;
  showTaxBreakdown: boolean;
  showPaymentDetails: boolean;
  showAmountReceived: boolean;
  showChange: boolean;
  headerAlignment: ReceiptAlignment;
  fontSize: ReceiptFontSize;
  duplicateMarking: DuplicateReceiptMarking;
  returnPolicyText: string;
}

export interface HardwareSettingsPayload {
  branchId: string | null;
  scopeKey: string;
  scanner: BarcodeScannerSettings;
  printer: ReceiptPrinterSettings;
  updatedAt: string | null;
}

export interface InstalledPrinterInfo {
  name: string;
  driverName: string;
  portName: string;
  status: string;
  isDefault: boolean;
  isOnline: boolean;
  isShared: boolean;
  connectionType: 'usb' | 'bluetooth' | 'network' | 'virtual' | 'unknown';
}

export interface LastScanEvent {
  code: string;
  format: BarcodeFormat;
  source: 'hid' | 'camera' | 'manual';
  timestamp: string;
  matchedProductName?: string;
}

export interface ReceiptPrintLogRecord {
  id: string;
  branchId: string | null;
  documentType: ReceiptDocumentType;
  documentId: string | null;
  documentNumber: string;
  printerName: string;
  printMethod: ReceiptPrintMethod;
  paperWidth: ReceiptPaperWidth;
  copies: number;
  status: 'printed' | 'failed';
  errorMessage: string;
  createdAt: string;
}

export interface CurrencyPreferences {
  baseCurrencyCode: string;
  acceptedCurrencyCodes: string[];
  activeRates: Record<string, number>;
  rateHistory: ExchangeRateRecord[];
}

export interface LocalApplicationSettings {
  theme: ThemeMode;
  paperWidth: ReceiptPaperWidth;
  barcodeWedgeEnabled: boolean;
  soundEffectsEnabled: boolean;
  compactDensity: boolean;
  confirmBeforeExit: boolean;
}

export interface AppWorkspaceState {
  schemaVersion: number;
  onboardingCompleted: boolean;
  businessProfile: BusinessProfile | null;
  currencyPreferences: CurrencyPreferences;
  applicationSettings: LocalApplicationSettings;
}

export interface DesktopRuntimeInfo {
  platform: string;
  arch: string;
  appVersion: string;
  storageMode: string;
}

export interface RecentSaleSummary {
  id: string;
  receiptNumber: string;
  branchName: string;
  cashierName: string;
  customerName: string;
  totalMinor: number;
  netMinor: number;
  status: 'completed' | 'partially_refunded' | 'refunded' | 'voided';
  createdAt: string;
}

export interface TopSellingProductSummary {
  productId: string;
  productName: string;
  sku: string;
  unitsSold: number;
  revenueMinor: number;
}

export interface BranchPerformanceSummary {
  branchId: string;
  branchName: string;
  transactionCount: number;
  revenueMinor: number;
}

export interface SalesTrendPoint {
  date: string;
  transactionCount: number;
  revenueMinor: number;
}

export interface PosOverviewData {
  totalSalesMinor: number;
  todayRevenueMinor: number;
  grossProfitMinor: number;
  netProfitMinor: number | null;
  transactionCount: number;
  pendingCustomerPaymentsMinor: number;
  outstandingSupplierBalancesMinor: number;
  totalExpensesMinor: number;
  hasRecordedTransactions: boolean;
  recentSales: RecentSaleSummary[];
  topSellingProducts: TopSellingProductSummary[];
  branchPerformance: BranchPerformanceSummary[];
  salesTrend: SalesTrendPoint[];
}

export interface DashboardSnapshot {
  totalSalesMinor: number;
  todayRevenueMinor: number;
  grossProfitMinor: number;
  netProfitMinor: number | null;
  transactionCount: number;
  totalProducts: number;
  lowStockProducts: number;
  pendingCustomerPaymentsMinor: number;
  outstandingSupplierBalancesMinor: number;
  totalExpensesMinor: number;
  hasRecordedTransactions: boolean;
  recentSales: RecentSaleSummary[];
  topSellingProducts: TopSellingProductSummary[];
  branchPerformance: BranchPerformanceSummary[];
  salesTrend: SalesTrendPoint[];
}

export interface ProductCategoryRecord {
  id: string;
  name: string;
  description: string;
  createdAt: string;
}

export interface SupplierRecord {
  id: string;
  name: string;
  contactPerson: string;
  phone: string;
  email: string;
  address: string;
  balanceMinor: number;
  createdAt: string;
}

export interface ProductVariantRecord {
  id: string;
  variantName: string;
  sku: string;
  barcode: string;
  costMinor: number;
  sellingPriceMinor: number;
  wholesalePriceMinor: number;
}

export interface BranchStockRecord {
  branchId: string;
  branchName: string;
  variantId: string | null;
  quantity: number;
}

export interface ProductBarcodeRecord {
  id: string;
  productId: string;
  variantId: string | null;
  barcode: string;
  format: BarcodeFormat;
  isPrimary: boolean;
  label: string;
  createdAt: string;
}

export interface ProductRecord {
  id: string;
  categoryId: string | null;
  categoryName: string;
  supplierId: string | null;
  supplierName: string;
  name: string;
  brand?: string;
  imageDataUrl?: string;
  sku: string;
  barcode: string;
  unit: string;
  description: string;
  costMinor: number;
  sellingPriceMinor: number;
  wholesalePriceMinor: number;
  taxRateBps: number;
  taxCategory: 'standard' | 'zero_rated' | 'exempt' | 'custom';
  reorderLevel: number;
  trackBatches: boolean;
  hasVariations: boolean;
  totalStock: number;
  variants: ProductVariantRecord[];
  additionalBarcodes?: ProductBarcodeRecord[];
  branchStocks: BranchStockRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface InventoryBatchRecord {
  id: string;
  branchId: string;
  branchName: string;
  productId: string;
  productName: string;
  productSku: string;
  batchNumber: string;
  expiryDate: string | null;
  quantity: number;
  unitCostMinor: number;
  receivedAt: string;
  supplierName: string;
}

export type StockMovementType =
  | 'opening_stock'
  | 'purchase_receipt'
  | 'adjustment_in'
  | 'adjustment_out'
  | 'transfer_out'
  | 'transfer_in'
  | 'damage_loss'
  | 'sale_deduction'
  | 'return_restock';

export interface StockMovementRecord {
  id: string;
  branchId: string;
  branchName: string;
  productId: string;
  productName: string;
  productSku: string;
  movementType: StockMovementType;
  quantityDelta: number;
  balanceAfter: number;
  unitCostMinor: number;
  referenceCode: string;
  reason: string;
  actorName: string;
  actorEmail: string;
  createdAt: string;
}

export interface InventorySummaryData {
  totalProducts: number;
  lowStockProducts: number;
  outOfStockProducts: number;
  totalStockUnits: number;
  totalStockValuationMinor: number;
  expiredBatches: number;
  expiringSoonBatches: number;
}

export interface PosShiftRecord {
  id: string;
  branchId: string;
  branchName: string;
  cashierUserId: string | null;
  isOwnShift: boolean;
  cashierName: string;
  openingFloatMinor: number;
  expectedCashMinor: number | null;
  countedCashMinor: number | null;
  varianceMinor: number | null;
  status: 'open' | 'closed';
  notes: string;
  openedAt: string;
  closedAt: string | null;
}

export interface PosShiftSummary {
  shiftId: string;
  branchName: string;
  cashierName: string;
  openedAt: string;
  closedAt: string;
  openingFloatMinor: number;
  cashSalesMinor: number;
  cashRefundsMinor: number;
  cashVoidsMinor: number;
  cashInMinor: number;
  cashOutMinor: number;
  transactionCount: number;
  expectedCashMinor: number;
  countedCashMinor: number;
  varianceMinor: number;
  notes: string;
}

export interface HeldCartItemSnapshot {
  productId: string;
  variantId: string | null;
  productName: string;
  variantName: string;
  sku: string;
  quantity: number;
  unitPriceMinor: number;
  unitCostMinor: number;
  discountMinor: number;
  taxRateBps: number;
}

export interface PosHeldCartRecord {
  id: string;
  branchId: string;
  branchName: string;
  recordType: 'held_cart' | 'quotation';
  referenceNumber: string;
  cashierName: string;
  customerName: string;
  customerPhone: string;
  pricingTier: 'retail' | 'wholesale';
  items: HeldCartItemSnapshot[];
  cartDiscountMinor: number;
  serviceChargeMinor: number;
  totalMinor: number;
  notes: string;
  validUntil: string | null;
  createdAt: string;
}

export interface SaleItemRecord {
  id: string;
  productId: string;
  variantId: string | null;
  productName: string;
  variantName: string;
  sku: string;
  quantity: number;
  refundedQuantity: number;
  unitPriceMinor: number;
  unitCostMinor: number;
  discountMinor: number;
  taxRateBps: number;
  taxCategory: 'standard' | 'zero_rated' | 'exempt' | 'custom';
  taxMinor: number;
  lineTotalMinor: number;
}

export interface SalePaymentRecord {
  id: string;
  method: 'cash' | 'mpesa' | 'card' | 'bank_transfer' | 'customer_credit';
  currencyCode: string;
  amountMinor: number;
  exchangeRate: number;
  baseEquivalentMinor: number;
  referenceCode: string;
  status: string;
  createdAt: string;
}

export interface SaleRefundRecord {
  id: string;
  refundNumber: string;
  refundType: 'refund' | 'exchange';
  refundAmountMinor: number;
  paymentMethod: string;
  reason: string;
  restockItems: boolean;
  processedByName: string;
  createdAt: string;
}

export interface SaleRecord {
  id: string;
  branchId: string;
  branchName: string;
  shiftId: string | null;
  receiptNumber: string;
  idempotencyKey: string;
  controlUnitInvoiceNumber: string;
  qrVerificationCode: string;
  cashierUserId: string | null;
  cashierName: string;
  customerName: string;
  customerPhone: string;
  pricingTier: 'retail' | 'wholesale';
  currencyCode: string;
  subtotalMinor: number;
  itemDiscountTotalMinor: number;
  cartDiscountMinor: number;
  serviceChargeMinor: number;
  taxTotalMinor: number;
  totalMinor: number;
  paidMinor: number;
  creditDueMinor: number;
  changeMinor: number;
  costTotalMinor: number;
  refundedTotalMinor: number;
  status: 'completed' | 'partially_refunded' | 'refunded' | 'voided';
  notes: string;
  voidReason: string;
  createdAt: string;
  items: SaleItemRecord[];
  payments: SalePaymentRecord[];
  refunds: SaleRefundRecord[];
}

export type CustomerCategory = 'regular' | 'vip' | 'wholesale' | 'corporate';

export interface CustomerRecord {
  id: string;
  customerCode: string;
  fullName: string;
  phone: string;
  email: string;
  address: string;
  category: CustomerCategory;
  customerGroup: string;
  creditLimitMinor: number;
  outstandingBalanceMinor: number;
  loyaltyPoints: number;
  defaultDiscountBps: number;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerCreditTransactionRecord {
  id: string;
  saleId: string | null;
  txType: 'credit_charge' | 'repayment' | 'adjustment';
  amountMinor: number;
  balanceAfterMinor: number;
  paymentMethod: string;
  referenceCode: string;
  dueDate: string | null;
  notes: string;
  actorName: string;
  createdAt: string;
}

export interface CustomerPurchaseSummary {
  id: string;
  receiptNumber: string;
  branchName: string;
  totalMinor: number;
  paidMinor: number;
  creditDueMinor: number;
  status: string;
  createdAt: string;
}

export interface CustomerStatementData {
  customer: CustomerRecord;
  overdueEntriesCount: number;
  transactions: CustomerCreditTransactionRecord[];
  purchases: CustomerPurchaseSummary[];
}

export interface EmployeeAttendanceRecord {
  id: string;
  branchId: string;
  branchName: string;
  memberId: string;
  userId: string;
  employeeName: string;
  employeeEmail: string;
  clockInAt: string;
  clockOutAt: string | null;
  status: 'clocked_in' | 'clocked_out';
  notes: string;
}

export interface CashRegisterRecord {
  id: string;
  branchId: string;
  branchName: string;
  registerName: string;
  registerCode: string;
  assignedUserId: string | null;
  assignedUserName: string;
  isActive: boolean;
  createdAt: string;
}

export interface BranchOverviewRecord {
  id: string;
  branchName: string;
  address: string;
  phone: string;
  isPrimary: boolean;
  isActive: boolean;
  managerUserId: string | null;
  managerName: string;
  staffCount: number;
  warehouseCount: number;
  stockUnits: number;
  stockValueMinor: number;
  salesCount: number;
  salesRevenueMinor: number;
  approvedExpensesMinor: number;
}

export interface WarehouseRecord {
  id: string;
  branchId: string | null;
  branchName: string;
  warehouseName: string;
  warehouseCode: string;
  address: string;
  isPrimary: boolean;
  isActive: boolean;
  createdAt: string;
}

export interface ExpenseCategoryRecord {
  id: string;
  name: string;
  description: string;
  createdAt: string;
}

export interface ExpenseRecord {
  id: string;
  branchId: string;
  branchName: string;
  categoryId: string | null;
  categoryName: string;
  title: string;
  description: string;
  amountMinor: number;
  currencyCode: string;
  paymentMethod: 'cash' | 'mpesa' | 'card' | 'bank_transfer';
  expenseDate: string;
  attachmentName: string;
  status: 'pending' | 'approved' | 'rejected';
  recordedByName: string;
  approvedByName: string;
  approvedAt: string | null;
  createdAt: string;
}

export interface RestaurantTableRecord {
  id: string;
  branchId: string;
  branchName: string;
  tableNumber: string;
  area: string;
  capacity: number;
  status: 'available' | 'occupied' | 'reserved';
  assignedWaiterUserId: string | null;
  assignedWaiterName: string;
  createdAt: string;
}

export interface RestaurantReservationRecord {
  id: string;
  branchId: string;
  branchName: string;
  tableId: string | null;
  tableNumber: string;
  guestName: string;
  guestPhone: string;
  partySize: number;
  reservedFor: string;
  status: 'confirmed' | 'seated' | 'cancelled' | 'completed';
  notes: string;
  createdAt: string;
}

export interface KitchenOrderItemRecord {
  productId: string | null;
  name: string;
  quantity: number;
  unitPriceMinor: number;
  lineTotalMinor: number;
  kitchenNote: string;
}

export interface KitchenOrderRecord {
  id: string;
  branchId: string;
  branchName: string;
  orderNumber: string;
  orderType: 'dine_in' | 'takeaway' | 'delivery';
  tableId: string | null;
  tableNumber: string | null;
  waiterUserId: string | null;
  waiterName: string;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  items: KitchenOrderItemRecord[];
  subtotalMinor: number;
  serviceChargeMinor: number;
  totalMinor: number;
  splitCount: number;
  status: 'queued' | 'preparing' | 'ready' | 'served' | 'billed' | 'cancelled';
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface HotelRoomRecord {
  id: string;
  branchId: string;
  branchName: string;
  roomNumber: string;
  roomType: string;
  floorLabel: string;
  nightlyRateMinor: number;
  status: 'available' | 'reserved' | 'occupied' | 'maintenance';
  createdAt: string;
}

export interface HotelFolioChargeRecord {
  id: string;
  description: string;
  chargeType: 'room_night' | 'restaurant' | 'minibar' | 'service' | 'payment';
  amountMinor: number;
  createdByName: string;
  createdAt: string;
}

export interface HotelReservationRecord {
  id: string;
  branchId: string;
  branchName: string;
  roomId: string;
  roomNumber: string;
  roomType: string;
  guestName: string;
  guestPhone: string;
  guestEmail: string;
  guestIdNumber: string;
  checkInDate: string;
  checkOutDate: string;
  nightlyRateMinor: number;
  status: 'reserved' | 'checked_in' | 'checked_out' | 'cancelled';
  notes: string;
  checkedInAt: string | null;
  checkedOutAt: string | null;
  createdAt: string;
  charges: HotelFolioChargeRecord[];
  totalChargesMinor: number;
  totalPaymentsMinor: number;
  balanceDueMinor: number;
}

export interface PharmacyMedicineRecord {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  reorderLevel: number;
  sellingPriceMinor: number;
  totalStock: number;
  genericName: string;
  brandName: string;
  dosageForm: string;
  strength: string;
  requiresPrescription: boolean;
  controlledSchedule: string;
  storageInstructions: string;
  clinicalNotes: string;
  createdAt: string;
  updatedAt: string;
}

export interface PharmacyPrescriptionRecord {
  id: string;
  branchId: string;
  branchName: string;
  rxNumber: string;
  patientName: string;
  patientPhone: string;
  prescriberName: string;
  prescriberLicense: string;
  medicineId: string | null;
  productId: string;
  productName: string;
  genericName: string;
  batchId: string | null;
  batchNumber: string;
  quantityDispensed: number;
  dispensedByName: string;
  notes: string;
  dispensedAt: string;
}

export interface AccountingAccountRecord {
  id: string;
  accountCode: string;
  accountName: string;
  accountType: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
  normalBalance: 'debit' | 'credit';
  isSystem: boolean;
  isActive: boolean;
  totalDebitsMinor: number;
  totalCreditsMinor: number;
  balanceMinor: number;
}

export interface JournalLineRecord {
  id: string;
  accountId: string;
  accountCode: string;
  accountName: string;
  debitMinor: number;
  creditMinor: number;
  memo: string;
}

export interface JournalEntryRecord {
  id: string;
  branchId: string | null;
  branchName: string | null;
  entryNumber: string;
  entryDate: string;
  sourceType: 'manual' | 'pos_sale' | 'pos_refund' | 'expense' | 'customer_repayment' | 'adjustment';
  sourceId: string | null;
  description: string;
  referenceCode: string;
  status: 'posted' | 'reversed';
  createdByName: string;
  createdAt: string;
  lines: JournalLineRecord[];
}

export interface AccountingOverviewData {
  accounts: AccountingAccountRecord[];
  entries: JournalEntryRecord[];
  trialBalance: {
    totalDebitsMinor: number;
    totalCreditsMinor: number;
    isBalanced: boolean;
  };
  statements: {
    totalAssetsMinor: number;
    totalLiabilitiesMinor: number;
    totalEquityMinor: number;
    retainedNetIncomeMinor: number;
    totalRevenueMinor: number;
    totalExpensesMinor: number;
    netIncomeMinor: number;
  };
}

export interface ReportsOverviewData {
  filters: {
    fromDate: string;
    toDate: string;
    branchId: string | null;
  };
  summary: {
    transactionCount: number;
    grossSalesMinor: number;
    refundsMinor: number;
    netSalesMinor: number;
    taxCollectedMinor: number;
    cogsMinor: number;
    grossProfitMinor: number;
    approvedExpensesMinor: number;
    expenseCount: number;
    netProfitMinor: number;
    averageTicketMinor: number;
    creditSalesMinor: number;
  };
  paymentBreakdown: Array<{
    method: string;
    paymentCount: number;
    totalMinor: number;
  }>;
  cashierPerformance: Array<{
    cashierName: string;
    salesCount: number;
    netRevenueMinor: number;
    averageTicketMinor: number;
  }>;
  branchComparison: Array<{
    branchId: string;
    branchName: string;
    salesCount: number;
    netRevenueMinor: number;
    approvedExpensesMinor: number;
    netContributionMinor: number;
  }>;
  topProducts: Array<{
    productId: string;
    productName: string;
    sku: string;
    netUnits: number;
    revenueMinor: number;
    costMinor: number;
    profitMinor: number;
  }>;
  inventoryValuation: {
    totalSkus: number;
    totalUnits: number;
    costValuationMinor: number;
    retailValuationMinor: number;
    potentialMarginMinor: number;
    lowStockItems: Array<{
      productId: string;
      name: string;
      sku: string;
      reorderLevel: number;
      onHand: number;
    }>;
  };
}

export interface SyncQueueItemRecord {
  id: string;
  branchId: string | null;
  branchName: string | null;
  clientDeviceId: string;
  entityType: 'sale' | 'expense' | 'customer' | 'attendance' | 'stock_adjustment';
  idempotencyKey: string;
  syncStatus: 'pending' | 'synced' | 'conflict' | 'failed';
  serverEntityId: string | null;
  conflictReason: string;
  attempts: number;
  createdAt: string;
  syncedAt: string | null;
}

export interface SyncQueueStatusData {
  summary: {
    pendingCount: number;
    syncedCount: number;
    conflictCount: number;
    failedCount: number;
    lastSyncedAt: string | null;
  };
  items: SyncQueueItemRecord[];
}

export interface BusinessSubscriptionOverview {
  subscription: {
    id: string;
    planId: string;
    planCode: string;
    planName: string;
    planDescription: string;
    billingCycle: 'monthly' | 'annual';
    status: 'trialing' | 'active' | 'past_due' | 'suspended' | 'cancelled';
    currentPeriodStart: string;
    currentPeriodEnd: string;
    amountMinor: number;
    currencyCode: string;
    lastPaymentRef: string;
    notes: string;
    limits: {
      maxBranches: number;
      maxStaff: number;
      maxProducts: number;
    };
    usage: {
      branchesUsed: number;
      staffUsed: number;
      productsUsed: number;
    };
  };
  invoices: Array<{
    id: string;
    invoiceNumber: string;
    planName: string;
    amountMinor: number;
    currencyCode: string;
    status: string;
    referenceCode: string;
    issuedAt: string;
    paidAt: string | null;
  }>;
}

export interface BackupSnapshotRecord {
  id: string;
  snapshotType: string;
  recordCounts: Record<string, number>;
  checksumSha256: string;
  createdByName: string;
  createdAt: string;
}

export interface AdminSecurityAuditData {
  posture: {
    passwordHashing: string;
    sessionIsolation: string;
    tenantIsolation: string;
    superAdminCount: number;
    activeSessions: number;
    revokedSessions: number;
    lockedAccounts: number;
    backupSnapshotsCount: number;
    syncConflictsCount: number;
    migrationsApplied: number;
  };
  events: Array<{
    id: string;
    businessId: string | null;
    action: string;
    entityType: string;
    actorEmail: string;
    createdAt: string;
  }>;
}
