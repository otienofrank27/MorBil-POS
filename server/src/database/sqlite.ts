import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { PermissionDefinition, PermissionKey } from '../types.ts';

export const ALL_PERMISSIONS: readonly PermissionDefinition[] = [
  { key: 'view_records', label: 'View Records', description: 'Read sales, inventory, and customer records.' },
  { key: 'create_records', label: 'Create Records', description: 'Create sales, customers, and products.' },
  { key: 'edit_records', label: 'Edit Records', description: 'Modify existing catalog and customer entries.' },
  { key: 'delete_records', label: 'Delete Records', description: 'Remove drafts or authorized business records.' },
  { key: 'approve_transactions', label: 'Approve Transactions', description: 'Approve discounts, credit sales, and cancellations.' },
  { key: 'process_refunds', label: 'Process Refunds', description: 'Issue customer refunds and credit notes.' },
  { key: 'manage_stock', label: 'Manage Stock', description: 'Adjust inventory, transfers, and supplier receipts.' },
  { key: 'view_reports', label: 'View Reports', description: 'Access operational, sales, and audit reports.' },
  { key: 'manage_employees', label: 'Manage Employees', description: 'Create staff accounts, assign roles, and suspend access.' },
  { key: 'change_business_settings', label: 'Change Business Settings', description: 'Edit business profile, branches, and currencies.' },
  { key: 'access_financials', label: 'Access Financials', description: 'View profit, expenses, tax, and ledger summaries.' },
] as const;

interface SystemRoleSeed {
  id: string;
  slug: string;
  name: string;
  description: string;
  permissions: PermissionKey[];
}

const ALL_KEYS: PermissionKey[] = ALL_PERMISSIONS.map((p) => p.key);

export const SYSTEM_ROLE_SEEDS: readonly SystemRoleSeed[] = [
  {
    id: 'role_super_administrator',
    slug: 'super_administrator',
    name: 'Super Administrator',
    description: 'Platform-wide governance across businesses, plans, and platform configuration.',
    permissions: ALL_KEYS,
  },
  {
    id: 'role_business_owner',
    slug: 'business_owner',
    name: 'Business Owner',
    description: 'Full ownership over business settings, branches, staff roles, and financials.',
    permissions: ALL_KEYS,
  },
  {
    id: 'role_business_administrator',
    slug: 'business_administrator',
    name: 'Business Administrator',
    description: 'Administrative control over daily operations, employees, and business settings.',
    permissions: ALL_KEYS,
  },
  {
    id: 'role_branch_manager',
    slug: 'branch_manager',
    name: 'Branch Manager',
    description: 'Manages branch operations, staff shifts, approvals, refunds, and local stock.',
    permissions: [
      'view_records',
      'create_records',
      'edit_records',
      'approve_transactions',
      'process_refunds',
      'manage_stock',
      'view_reports',
      'manage_employees',
      'access_financials',
    ],
  },
  {
    id: 'role_supervisor',
    slug: 'supervisor',
    name: 'Supervisor',
    description: 'Floor supervision, transaction overrides, and refund approvals.',
    permissions: [
      'view_records',
      'create_records',
      'edit_records',
      'approve_transactions',
      'process_refunds',
      'view_reports',
    ],
  },
  {
    id: 'role_cashier',
    slug: 'cashier',
    name: 'Cashier',
    description: 'Standard checkout operations, receipts, and walk-in customer entry.',
    permissions: ['view_records', 'create_records'],
  },
  {
    id: 'role_accountant',
    slug: 'accountant',
    name: 'Accountant',
    description: 'Financial ledger, tax summaries, expenses, and audit reporting.',
    permissions: ['view_records', 'view_reports', 'access_financials', 'approve_transactions'],
  },
  {
    id: 'role_inventory_manager',
    slug: 'inventory_manager',
    name: 'Inventory Manager',
    description: 'Product catalog pricing, stock transfers, supplier orders, and stock counts.',
    permissions: ['view_records', 'create_records', 'edit_records', 'manage_stock', 'view_reports'],
  },
  {
    id: 'role_storekeeper',
    slug: 'storekeeper',
    name: 'Storekeeper',
    description: 'Receives warehouse goods and records physical stock movements.',
    permissions: ['view_records', 'manage_stock'],
  },
  {
    id: 'role_waiter',
    slug: 'waiter',
    name: 'Waiter',
    description: 'Hospitality table orders, kitchen routing, and guest bill requests.',
    permissions: ['view_records', 'create_records'],
  },
];

export function createSqliteDatabase(dbPath?: string): DatabaseSync {
  const resolvedPath = dbPath ?? path.resolve(process.cwd(), 'data', 'morbil_pos.sqlite');
  if (resolvedPath !== ':memory:') {
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  }

  const db = new DatabaseSync(resolvedPath);
  db.exec('PRAGMA foreign_keys = ON;');
  if (resolvedPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA synchronous = FULL;');
    db.exec('PRAGMA busy_timeout = 5000;');
  }

  runSqliteMigrations(db);
  return db;
}

function runSqliteMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);

  const applied = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get('001_phase2_auth_and_tenancy') as { version: string } | undefined;

  if (!applied) {
    db.exec(`
      BEGIN IMMEDIATE;

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        full_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        password_salt TEXT NOT NULL,
        is_super_admin INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_users_email ON users (email);

      CREATE TABLE IF NOT EXISTS user_sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        active_business_id TEXT,
        user_agent TEXT,
        ip_address TEXT,
        expires_at TEXT NOT NULL,
        revoked_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_user_sessions_user_id ON user_sessions (user_id);
      CREATE INDEX IF NOT EXISTS idx_user_sessions_token_hash ON user_sessions (token_hash);

      CREATE TABLE IF NOT EXISTS password_reset_tokens (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        expires_at TEXT NOT NULL,
        used_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS login_attempts (
        identifier TEXT PRIMARY KEY,
        attempt_count INTEGER NOT NULL DEFAULT 0,
        first_attempt_at TEXT NOT NULL,
        locked_until TEXT
      );

      CREATE TABLE IF NOT EXISTS businesses (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        business_name TEXT NOT NULL,
        category TEXT NOT NULL,
        custom_category_label TEXT NOT NULL DEFAULT '',
        country TEXT NOT NULL,
        address TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        tax_id TEXT NOT NULL DEFAULT '',
        base_currency_code TEXT NOT NULL DEFAULT 'USD',
        accepted_currency_codes TEXT NOT NULL DEFAULT '["USD"]',
        receipt_footer TEXT NOT NULL DEFAULT 'Thank you for your business.',
        enabled_modules TEXT NOT NULL DEFAULT '["retail_pos"]',
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_businesses_owner ON businesses (owner_user_id);

      CREATE TABLE IF NOT EXISTS branches (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        branch_name TEXT NOT NULL,
        address TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        is_primary INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_branches_business_id ON branches (business_id);

      CREATE TABLE IF NOT EXISTS permissions (
        key TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        description TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS roles (
        id TEXT PRIMARY KEY,
        business_id TEXT REFERENCES businesses(id) ON DELETE CASCADE,
        slug TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        is_system INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        UNIQUE (business_id, slug)
      );

      CREATE INDEX IF NOT EXISTS idx_roles_business_id ON roles (business_id);

      CREATE TABLE IF NOT EXISTS role_permissions (
        role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
        permission_key TEXT NOT NULL REFERENCES permissions(key) ON DELETE CASCADE,
        PRIMARY KEY (role_id, permission_key)
      );

      CREATE TABLE IF NOT EXISTS business_members (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
        branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (business_id, user_id)
      );

      CREATE INDEX IF NOT EXISTS idx_business_members_business ON business_members (business_id);
      CREATE INDEX IF NOT EXISTS idx_business_members_user ON business_members (user_id);

      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        business_id TEXT REFERENCES businesses(id) ON DELETE CASCADE,
        actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        action TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT,
        metadata TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_audit_logs_business_created ON audit_logs (business_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON audit_logs (actor_user_id);

      INSERT INTO schema_migrations (version, applied_at) VALUES ('001_phase2_auth_and_tenancy', datetime('now'));
      COMMIT;
    `);
  }

  const appliedPhase3 = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get('002_phase3_products_and_inventory') as { version: string } | undefined;

  if (!appliedPhase3) {
    db.exec(`
      BEGIN IMMEDIATE;

      CREATE TABLE IF NOT EXISTS product_categories (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        UNIQUE (business_id, name)
      );

      CREATE INDEX IF NOT EXISTS idx_product_categories_business ON product_categories (business_id);

      CREATE TABLE IF NOT EXISTS suppliers (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        contact_person TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        address TEXT NOT NULL DEFAULT '',
        balance_minor INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_suppliers_business ON suppliers (business_id);

      CREATE TABLE IF NOT EXISTS products (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        category_id TEXT REFERENCES product_categories(id) ON DELETE SET NULL,
        supplier_id TEXT REFERENCES suppliers(id) ON DELETE SET NULL,
        name TEXT NOT NULL,
        sku TEXT NOT NULL,
        barcode TEXT NOT NULL DEFAULT '',
        unit TEXT NOT NULL DEFAULT 'pcs',
        description TEXT NOT NULL DEFAULT '',
        cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (cost_minor >= 0),
        selling_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (selling_price_minor >= 0),
        wholesale_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (wholesale_price_minor >= 0),
        tax_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (tax_rate_bps >= 0 AND tax_rate_bps <= 10000),
        reorder_level INTEGER NOT NULL DEFAULT 5 CHECK (reorder_level >= 0),
        track_batches INTEGER NOT NULL DEFAULT 0,
        has_variations INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (business_id, sku)
      );

      CREATE INDEX IF NOT EXISTS idx_products_business ON products (business_id);
      CREATE INDEX IF NOT EXISTS idx_products_barcode ON products (business_id, barcode);
      CREATE INDEX IF NOT EXISTS idx_products_category ON products (category_id);

      CREATE TABLE IF NOT EXISTS product_variants (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        variant_name TEXT NOT NULL,
        sku TEXT NOT NULL,
        barcode TEXT NOT NULL DEFAULT '',
        cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (cost_minor >= 0),
        selling_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (selling_price_minor >= 0),
        wholesale_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (wholesale_price_minor >= 0),
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        UNIQUE (business_id, sku)
      );

      CREATE INDEX IF NOT EXISTS idx_product_variants_product ON product_variants (product_id);
      CREATE INDEX IF NOT EXISTS idx_product_variants_barcode ON product_variants (business_id, barcode);

      CREATE TABLE IF NOT EXISTS branch_inventory (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        variant_id TEXT REFERENCES product_variants(id) ON DELETE CASCADE,
        variant_key TEXT NOT NULL DEFAULT '',
        quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
        updated_at TEXT NOT NULL,
        UNIQUE (branch_id, product_id, variant_key)
      );

      CREATE INDEX IF NOT EXISTS idx_branch_inventory_business ON branch_inventory (business_id, branch_id);
      CREATE INDEX IF NOT EXISTS idx_branch_inventory_product ON branch_inventory (product_id);

      CREATE TABLE IF NOT EXISTS inventory_batches (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        variant_id TEXT REFERENCES product_variants(id) ON DELETE CASCADE,
        supplier_id TEXT REFERENCES suppliers(id) ON DELETE SET NULL,
        batch_number TEXT NOT NULL,
        expiry_date TEXT,
        quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
        unit_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (unit_cost_minor >= 0),
        received_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_inventory_batches_business ON inventory_batches (business_id, expiry_date);

      CREATE TABLE IF NOT EXISTS stock_movements (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        variant_id TEXT REFERENCES product_variants(id) ON DELETE SET NULL,
        batch_id TEXT REFERENCES inventory_batches(id) ON DELETE SET NULL,
        movement_type TEXT NOT NULL CHECK (
          movement_type IN (
            'opening_stock',
            'purchase_receipt',
            'adjustment_in',
            'adjustment_out',
            'transfer_out',
            'transfer_in',
            'damage_loss',
            'sale_deduction',
            'return_restock'
          )
        ),
        quantity_delta INTEGER NOT NULL,
        balance_after INTEGER NOT NULL,
        unit_cost_minor INTEGER NOT NULL DEFAULT 0,
        reference_code TEXT NOT NULL DEFAULT '',
        reason TEXT NOT NULL DEFAULT '',
        actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_stock_movements_business_created ON stock_movements (business_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_stock_movements_product ON stock_movements (product_id);

      INSERT INTO schema_migrations (version, applied_at) VALUES ('002_phase3_products_and_inventory', datetime('now'));
      COMMIT;
    `);
  }

  const appliedPhase4 = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get('003_phase4_pos_and_sales') as { version: string } | undefined;

  if (!appliedPhase4) {
    db.exec(`
      BEGIN IMMEDIATE;

      CREATE TABLE IF NOT EXISTS pos_shifts (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        cashier_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        cashier_name TEXT NOT NULL,
        opening_float_minor INTEGER NOT NULL DEFAULT 0 CHECK (opening_float_minor >= 0),
        expected_cash_minor INTEGER NOT NULL DEFAULT 0,
        counted_cash_minor INTEGER,
        variance_minor INTEGER,
        status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
        notes TEXT NOT NULL DEFAULT '',
        opened_at TEXT NOT NULL,
        closed_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_pos_shifts_business_branch ON pos_shifts (business_id, branch_id, status);

      CREATE TABLE IF NOT EXISTS pos_held_carts (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        record_type TEXT NOT NULL CHECK (record_type IN ('held_cart', 'quotation')),
        reference_number TEXT NOT NULL,
        cashier_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        cashier_name TEXT NOT NULL DEFAULT '',
        customer_name TEXT NOT NULL DEFAULT '',
        customer_phone TEXT NOT NULL DEFAULT '',
        pricing_tier TEXT NOT NULL DEFAULT 'retail' CHECK (pricing_tier IN ('retail', 'wholesale')),
        items_json TEXT NOT NULL DEFAULT '[]',
        cart_discount_minor INTEGER NOT NULL DEFAULT 0 CHECK (cart_discount_minor >= 0),
        service_charge_minor INTEGER NOT NULL DEFAULT 0 CHECK (service_charge_minor >= 0),
        total_minor INTEGER NOT NULL DEFAULT 0 CHECK (total_minor >= 0),
        notes TEXT NOT NULL DEFAULT '',
        valid_until TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (business_id, reference_number)
      );

      CREATE INDEX IF NOT EXISTS idx_pos_held_carts_business ON pos_held_carts (business_id, record_type, created_at DESC);

      CREATE TABLE IF NOT EXISTS sales (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        shift_id TEXT REFERENCES pos_shifts(id) ON DELETE SET NULL,
        receipt_number TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        cashier_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        cashier_name TEXT NOT NULL,
        customer_name TEXT NOT NULL DEFAULT 'Walk-in Customer',
        customer_phone TEXT NOT NULL DEFAULT '',
        pricing_tier TEXT NOT NULL DEFAULT 'retail' CHECK (pricing_tier IN ('retail', 'wholesale')),
        currency_code TEXT NOT NULL,
        subtotal_minor INTEGER NOT NULL DEFAULT 0 CHECK (subtotal_minor >= 0),
        item_discount_total_minor INTEGER NOT NULL DEFAULT 0 CHECK (item_discount_total_minor >= 0),
        cart_discount_minor INTEGER NOT NULL DEFAULT 0 CHECK (cart_discount_minor >= 0),
        service_charge_minor INTEGER NOT NULL DEFAULT 0 CHECK (service_charge_minor >= 0),
        tax_total_minor INTEGER NOT NULL DEFAULT 0 CHECK (tax_total_minor >= 0),
        total_minor INTEGER NOT NULL DEFAULT 0 CHECK (total_minor >= 0),
        paid_minor INTEGER NOT NULL DEFAULT 0 CHECK (paid_minor >= 0),
        credit_due_minor INTEGER NOT NULL DEFAULT 0 CHECK (credit_due_minor >= 0),
        change_minor INTEGER NOT NULL DEFAULT 0 CHECK (change_minor >= 0),
        cost_total_minor INTEGER NOT NULL DEFAULT 0 CHECK (cost_total_minor >= 0),
        refunded_total_minor INTEGER NOT NULL DEFAULT 0 CHECK (refunded_total_minor >= 0),
        status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'partially_refunded', 'refunded', 'voided')),
        notes TEXT NOT NULL DEFAULT '',
        void_reason TEXT NOT NULL DEFAULT '',
        voided_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        voided_at TEXT,
        created_at TEXT NOT NULL,
        UNIQUE (business_id, receipt_number),
        UNIQUE (business_id, idempotency_key)
      );

      CREATE INDEX IF NOT EXISTS idx_sales_business_created ON sales (business_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_sales_branch ON sales (branch_id, status);

      CREATE TABLE IF NOT EXISTS sale_items (
        id TEXT PRIMARY KEY,
        sale_id TEXT NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
        variant_id TEXT REFERENCES product_variants(id) ON DELETE SET NULL,
        product_name TEXT NOT NULL,
        variant_name TEXT NOT NULL DEFAULT '',
        sku TEXT NOT NULL,
        quantity INTEGER NOT NULL CHECK (quantity > 0),
        refunded_quantity INTEGER NOT NULL DEFAULT 0 CHECK (refunded_quantity >= 0),
        unit_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (unit_price_minor >= 0),
        unit_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (unit_cost_minor >= 0),
        discount_minor INTEGER NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
        tax_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (tax_rate_bps >= 0 AND tax_rate_bps <= 10000),
        tax_minor INTEGER NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
        line_total_minor INTEGER NOT NULL DEFAULT 0 CHECK (line_total_minor >= 0)
      );

      CREATE INDEX IF NOT EXISTS idx_sale_items_sale ON sale_items (sale_id);
      CREATE INDEX IF NOT EXISTS idx_sale_items_business_product ON sale_items (business_id, product_id);

      CREATE TABLE IF NOT EXISTS sale_payments (
        id TEXT PRIMARY KEY,
        sale_id TEXT NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        method TEXT NOT NULL CHECK (method IN ('cash', 'mpesa', 'card', 'bank_transfer', 'customer_credit')),
        currency_code TEXT NOT NULL,
        amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
        exchange_rate REAL NOT NULL DEFAULT 1,
        base_equivalent_minor INTEGER NOT NULL CHECK (base_equivalent_minor >= 0),
        reference_code TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('verified', 'pending', 'failed')),
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_sale_payments_sale ON sale_payments (sale_id);

      CREATE TABLE IF NOT EXISTS sale_refunds (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        sale_id TEXT NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        refund_number TEXT NOT NULL,
        refund_type TEXT NOT NULL DEFAULT 'refund' CHECK (refund_type IN ('refund', 'exchange')),
        refund_amount_minor INTEGER NOT NULL DEFAULT 0 CHECK (refund_amount_minor >= 0),
        payment_method TEXT NOT NULL DEFAULT 'cash',
        reason TEXT NOT NULL DEFAULT '',
        restock_items INTEGER NOT NULL DEFAULT 1,
        processed_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        processed_by_name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (business_id, refund_number)
      );

      CREATE INDEX IF NOT EXISTS idx_sale_refunds_sale ON sale_refunds (sale_id);

      CREATE TABLE IF NOT EXISTS sale_refund_items (
        id TEXT PRIMARY KEY,
        refund_id TEXT NOT NULL REFERENCES sale_refunds(id) ON DELETE CASCADE,
        sale_item_id TEXT NOT NULL REFERENCES sale_items(id) ON DELETE CASCADE,
        product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
        variant_id TEXT REFERENCES product_variants(id) ON DELETE SET NULL,
        quantity INTEGER NOT NULL CHECK (quantity > 0),
        refund_minor INTEGER NOT NULL DEFAULT 0 CHECK (refund_minor >= 0),
        restocked INTEGER NOT NULL DEFAULT 1
      );

      CREATE INDEX IF NOT EXISTS idx_sale_refund_items_refund ON sale_refund_items (refund_id);

      INSERT INTO schema_migrations (version, applied_at) VALUES ('003_phase4_pos_and_sales', datetime('now'));
      COMMIT;
    `);
  }

  const appliedPhase5 = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get('004_phase5_business_operations') as { version: string } | undefined;

  if (!appliedPhase5) {
    db.exec(`
      BEGIN IMMEDIATE;

      ALTER TABLE branches ADD COLUMN manager_user_id TEXT REFERENCES users(id) ON DELETE SET NULL;
      ALTER TABLE sales ADD COLUMN customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL;

      CREATE TABLE IF NOT EXISTS customers (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        customer_code TEXT NOT NULL,
        full_name TEXT NOT NULL,
        phone TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        address TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT 'regular' CHECK (category IN ('regular', 'vip', 'wholesale', 'corporate')),
        customer_group TEXT NOT NULL DEFAULT '',
        credit_limit_minor INTEGER NOT NULL DEFAULT 0 CHECK (credit_limit_minor >= 0),
        outstanding_balance_minor INTEGER NOT NULL DEFAULT 0 CHECK (outstanding_balance_minor >= 0),
        loyalty_points INTEGER NOT NULL DEFAULT 0 CHECK (loyalty_points >= 0),
        default_discount_bps INTEGER NOT NULL DEFAULT 0 CHECK (default_discount_bps >= 0 AND default_discount_bps <= 10000),
        notes TEXT NOT NULL DEFAULT '',
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (business_id, customer_code)
      );

      CREATE INDEX IF NOT EXISTS idx_customers_business ON customers (business_id, is_active);

      CREATE TABLE IF NOT EXISTS customer_credit_transactions (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
        sale_id TEXT REFERENCES sales(id) ON DELETE SET NULL,
        tx_type TEXT NOT NULL CHECK (tx_type IN ('credit_charge', 'repayment', 'adjustment', 'loyalty_earn', 'loyalty_redeem')),
        amount_minor INTEGER NOT NULL DEFAULT 0,
        balance_after_minor INTEGER NOT NULL DEFAULT 0 CHECK (balance_after_minor >= 0),
        payment_method TEXT NOT NULL DEFAULT '',
        reference_code TEXT NOT NULL DEFAULT '',
        due_date TEXT,
        notes TEXT NOT NULL DEFAULT '',
        actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_customer_credit_tx_customer ON customer_credit_transactions (customer_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS employee_attendance (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        member_id TEXT NOT NULL REFERENCES business_members(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        clock_in_at TEXT NOT NULL,
        clock_out_at TEXT,
        status TEXT NOT NULL DEFAULT 'clocked_in' CHECK (status IN ('clocked_in', 'clocked_out')),
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_employee_attendance_business ON employee_attendance (business_id, clock_in_at DESC);

      CREATE TABLE IF NOT EXISTS cash_registers (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        register_name TEXT NOT NULL,
        register_code TEXT NOT NULL,
        assigned_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        UNIQUE (business_id, register_code)
      );

      CREATE TABLE IF NOT EXISTS warehouses (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
        warehouse_name TEXT NOT NULL,
        warehouse_code TEXT NOT NULL,
        address TEXT NOT NULL DEFAULT '',
        is_primary INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        UNIQUE (business_id, warehouse_code)
      );

      CREATE TABLE IF NOT EXISTS expense_categories (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        UNIQUE (business_id, name)
      );

      CREATE TABLE IF NOT EXISTS expenses (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        category_id TEXT REFERENCES expense_categories(id) ON DELETE SET NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
        currency_code TEXT NOT NULL,
        payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'mpesa', 'card', 'bank_transfer')),
        expense_date TEXT NOT NULL,
        attachment_name TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
        recorded_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        recorded_by_name TEXT NOT NULL,
        approved_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        approved_by_name TEXT NOT NULL DEFAULT '',
        approved_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_expenses_business_date ON expenses (business_id, expense_date DESC);

      CREATE TABLE IF NOT EXISTS restaurant_tables (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        table_number TEXT NOT NULL,
        area TEXT NOT NULL DEFAULT 'Main Dining',
        capacity INTEGER NOT NULL DEFAULT 4 CHECK (capacity > 0),
        status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'occupied', 'reserved')),
        assigned_waiter_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        assigned_waiter_name TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        UNIQUE (branch_id, table_number)
      );

      CREATE TABLE IF NOT EXISTS restaurant_reservations (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        table_id TEXT REFERENCES restaurant_tables(id) ON DELETE SET NULL,
        guest_name TEXT NOT NULL,
        guest_phone TEXT NOT NULL DEFAULT '',
        party_size INTEGER NOT NULL DEFAULT 2 CHECK (party_size > 0),
        reserved_for TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'seated', 'cancelled', 'completed')),
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS kitchen_orders (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        order_number TEXT NOT NULL,
        order_type TEXT NOT NULL CHECK (order_type IN ('dine_in', 'takeaway', 'delivery')),
        table_id TEXT REFERENCES restaurant_tables(id) ON DELETE SET NULL,
        waiter_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        waiter_name TEXT NOT NULL DEFAULT '',
        customer_name TEXT NOT NULL DEFAULT 'Guest',
        customer_phone TEXT NOT NULL DEFAULT '',
        delivery_address TEXT NOT NULL DEFAULT '',
        items_json TEXT NOT NULL DEFAULT '[]',
        subtotal_minor INTEGER NOT NULL DEFAULT 0 CHECK (subtotal_minor >= 0),
        service_charge_minor INTEGER NOT NULL DEFAULT 0 CHECK (service_charge_minor >= 0),
        total_minor INTEGER NOT NULL DEFAULT 0 CHECK (total_minor >= 0),
        split_count INTEGER NOT NULL DEFAULT 1 CHECK (split_count >= 1),
        status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'preparing', 'ready', 'served', 'billed', 'cancelled')),
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (business_id, order_number)
      );

      CREATE TABLE IF NOT EXISTS hotel_rooms (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        room_number TEXT NOT NULL,
        room_type TEXT NOT NULL DEFAULT 'Standard',
        floor_label TEXT NOT NULL DEFAULT '1st Floor',
        nightly_rate_minor INTEGER NOT NULL DEFAULT 0 CHECK (nightly_rate_minor >= 0),
        status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'reserved', 'occupied', 'maintenance')),
        created_at TEXT NOT NULL,
        UNIQUE (branch_id, room_number)
      );

      CREATE TABLE IF NOT EXISTS hotel_reservations (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        room_id TEXT NOT NULL REFERENCES hotel_rooms(id) ON DELETE CASCADE,
        guest_name TEXT NOT NULL,
        guest_phone TEXT NOT NULL DEFAULT '',
        guest_email TEXT NOT NULL DEFAULT '',
        guest_id_number TEXT NOT NULL DEFAULT '',
        check_in_date TEXT NOT NULL,
        check_out_date TEXT NOT NULL,
        nightly_rate_minor INTEGER NOT NULL DEFAULT 0 CHECK (nightly_rate_minor >= 0),
        status TEXT NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved', 'checked_in', 'checked_out', 'cancelled')),
        notes TEXT NOT NULL DEFAULT '',
        checked_in_at TEXT,
        checked_out_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS hotel_folio_charges (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        reservation_id TEXT NOT NULL REFERENCES hotel_reservations(id) ON DELETE CASCADE,
        description TEXT NOT NULL,
        charge_type TEXT NOT NULL CHECK (charge_type IN ('room_night', 'restaurant', 'minibar', 'service', 'payment')),
        amount_minor INTEGER NOT NULL,
        created_by_name TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS pharmacy_medicines (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        generic_name TEXT NOT NULL,
        brand_name TEXT NOT NULL DEFAULT '',
        dosage_form TEXT NOT NULL DEFAULT 'Tablet',
        strength TEXT NOT NULL DEFAULT '',
        requires_prescription INTEGER NOT NULL DEFAULT 0,
        controlled_schedule TEXT NOT NULL DEFAULT '',
        storage_instructions TEXT NOT NULL DEFAULT '',
        clinical_notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (business_id, product_id)
      );

      CREATE TABLE IF NOT EXISTS pharmacy_prescriptions (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        rx_number TEXT NOT NULL,
        patient_name TEXT NOT NULL,
        patient_phone TEXT NOT NULL DEFAULT '',
        prescriber_name TEXT NOT NULL,
        prescriber_license TEXT NOT NULL DEFAULT '',
        medicine_id TEXT REFERENCES pharmacy_medicines(id) ON DELETE SET NULL,
        product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
        batch_id TEXT REFERENCES inventory_batches(id) ON DELETE SET NULL,
        batch_number TEXT NOT NULL DEFAULT '',
        quantity_dispensed INTEGER NOT NULL CHECK (quantity_dispensed > 0),
        dispensed_by_name TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        dispensed_at TEXT NOT NULL,
        UNIQUE (business_id, rx_number)
      );

      INSERT INTO schema_migrations (version, applied_at) VALUES ('004_phase5_business_operations', datetime('now'));
      COMMIT;
    `);
  }

  const appliedPhase6 = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get('005_phase6_accounting_reports_sync_saas') as { version: string } | undefined;

  if (!appliedPhase6) {
    db.exec(`
      BEGIN IMMEDIATE;

      CREATE TABLE IF NOT EXISTS accounting_accounts (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        account_code TEXT NOT NULL,
        account_name TEXT NOT NULL,
        account_type TEXT NOT NULL CHECK (account_type IN ('asset', 'liability', 'equity', 'revenue', 'expense')),
        normal_balance TEXT NOT NULL CHECK (normal_balance IN ('debit', 'credit')),
        is_system INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        UNIQUE (business_id, account_code)
      );

      CREATE INDEX IF NOT EXISTS idx_accounting_accounts_business ON accounting_accounts (business_id, account_type);

      CREATE TABLE IF NOT EXISTS journal_entries (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
        entry_number TEXT NOT NULL,
        entry_date TEXT NOT NULL,
        source_type TEXT NOT NULL CHECK (source_type IN ('manual', 'pos_sale', 'pos_refund', 'expense', 'customer_repayment', 'adjustment')),
        source_id TEXT,
        description TEXT NOT NULL,
        reference_code TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('posted', 'reversed')),
        created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_by_name TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        UNIQUE (business_id, entry_number)
      );

      CREATE INDEX IF NOT EXISTS idx_journal_entries_business_date ON journal_entries (business_id, entry_date DESC, created_at DESC);

      CREATE TABLE IF NOT EXISTS journal_lines (
        id TEXT PRIMARY KEY,
        journal_entry_id TEXT NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        account_id TEXT NOT NULL REFERENCES accounting_accounts(id) ON DELETE RESTRICT,
        debit_minor INTEGER NOT NULL DEFAULT 0 CHECK (debit_minor >= 0),
        credit_minor INTEGER NOT NULL DEFAULT 0 CHECK (credit_minor >= 0),
        memo TEXT NOT NULL DEFAULT '',
        CHECK (debit_minor > 0 OR credit_minor > 0)
      );

      CREATE INDEX IF NOT EXISTS idx_journal_lines_entry ON journal_lines (journal_entry_id);
      CREATE INDEX IF NOT EXISTS idx_journal_lines_account ON journal_lines (business_id, account_id);

      CREATE TABLE IF NOT EXISTS subscription_plans (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        monthly_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (monthly_price_minor >= 0),
        annual_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (annual_price_minor >= 0),
        currency_code TEXT NOT NULL DEFAULT 'USD',
        max_branches INTEGER NOT NULL DEFAULT 1 CHECK (max_branches > 0),
        max_staff INTEGER NOT NULL DEFAULT 5 CHECK (max_staff > 0),
        max_products INTEGER NOT NULL DEFAULT 500 CHECK (max_products > 0),
        included_modules_json TEXT NOT NULL DEFAULT '["retail_pos"]',
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS business_subscriptions (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL UNIQUE REFERENCES businesses(id) ON DELETE CASCADE,
        plan_id TEXT NOT NULL REFERENCES subscription_plans(id) ON DELETE RESTRICT,
        billing_cycle TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_cycle IN ('monthly', 'annual')),
        status TEXT NOT NULL DEFAULT 'trialing' CHECK (status IN ('trialing', 'active', 'past_due', 'suspended', 'cancelled')),
        current_period_start TEXT NOT NULL,
        current_period_end TEXT NOT NULL,
        amount_minor INTEGER NOT NULL DEFAULT 0 CHECK (amount_minor >= 0),
        currency_code TEXT NOT NULL DEFAULT 'USD',
        last_payment_ref TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        updated_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS subscription_invoices (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        subscription_id TEXT NOT NULL REFERENCES business_subscriptions(id) ON DELETE CASCADE,
        invoice_number TEXT NOT NULL UNIQUE,
        plan_name TEXT NOT NULL,
        amount_minor INTEGER NOT NULL DEFAULT 0 CHECK (amount_minor >= 0),
        currency_code TEXT NOT NULL DEFAULT 'USD',
        status TEXT NOT NULL DEFAULT 'paid' CHECK (status IN ('paid', 'pending', 'void')),
        reference_code TEXT NOT NULL DEFAULT '',
        issued_at TEXT NOT NULL,
        paid_at TEXT
      );

      CREATE TABLE IF NOT EXISTS sync_queue (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
        client_device_id TEXT NOT NULL DEFAULT 'desktop-primary',
        entity_type TEXT NOT NULL CHECK (entity_type IN ('sale', 'expense', 'customer', 'attendance', 'stock_adjustment')),
        idempotency_key TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        sync_status TEXT NOT NULL DEFAULT 'pending' CHECK (sync_status IN ('pending', 'synced', 'conflict', 'failed')),
        server_entity_id TEXT,
        conflict_reason TEXT NOT NULL DEFAULT '',
        attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
        created_at TEXT NOT NULL,
        synced_at TEXT,
        UNIQUE (business_id, idempotency_key)
      );

      CREATE INDEX IF NOT EXISTS idx_sync_queue_business_status ON sync_queue (business_id, sync_status, created_at DESC);

      CREATE TABLE IF NOT EXISTS backup_snapshots (
        id TEXT PRIMARY KEY,
        business_id TEXT REFERENCES businesses(id) ON DELETE CASCADE,
        snapshot_type TEXT NOT NULL DEFAULT 'business_archive' CHECK (snapshot_type IN ('business_archive', 'full_platform')),
        record_counts_json TEXT NOT NULL DEFAULT '{}',
        checksum_sha256 TEXT NOT NULL,
        created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_by_name TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      INSERT INTO schema_migrations (version, applied_at) VALUES ('005_phase6_accounting_reports_sync_saas', datetime('now'));
      COMMIT;
    `);
  }

  const appliedHardware = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get('006_hardware_devices_and_barcodes') as { version: string } | undefined;

  if (!appliedHardware) {
    db.exec(`
      BEGIN IMMEDIATE;

      CREATE TABLE IF NOT EXISTS product_barcodes (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        variant_id TEXT REFERENCES product_variants(id) ON DELETE CASCADE,
        barcode TEXT NOT NULL,
        format TEXT NOT NULL DEFAULT 'CODE128',
        is_primary INTEGER NOT NULL DEFAULT 0,
        label TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        UNIQUE (business_id, barcode)
      );

      CREATE INDEX IF NOT EXISTS idx_product_barcodes_lookup ON product_barcodes (business_id, barcode);
      CREATE INDEX IF NOT EXISTS idx_product_barcodes_product ON product_barcodes (product_id);

      INSERT OR IGNORE INTO product_barcodes (
        id, business_id, product_id, variant_id, barcode, format, is_primary, label, created_at
      )
      SELECT
        'pbc_prod_' || id,
        business_id,
        id,
        NULL,
        TRIM(barcode),
        'AUTO',
        1,
        'Primary product barcode',
        COALESCE(created_at, datetime('now'))
      FROM products
      WHERE TRIM(barcode) != '' AND is_active = 1;

      INSERT OR IGNORE INTO product_barcodes (
        id, business_id, product_id, variant_id, barcode, format, is_primary, label, created_at
      )
      SELECT
        'pbc_var_' || pv.id,
        pv.business_id,
        pv.product_id,
        pv.id,
        TRIM(pv.barcode),
        'AUTO',
        1,
        pv.variant_name,
        COALESCE(pv.created_at, datetime('now'))
      FROM product_variants pv
      WHERE TRIM(pv.barcode) != '' AND pv.is_active = 1;

      CREATE TABLE IF NOT EXISTS hardware_settings (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        branch_id TEXT REFERENCES branches(id) ON DELETE CASCADE,
        scope_key TEXT NOT NULL,
        scanner_settings_json TEXT NOT NULL DEFAULT '{}',
        printer_settings_json TEXT NOT NULL DEFAULT '{}',
        updated_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (business_id, scope_key)
      );

      CREATE INDEX IF NOT EXISTS idx_hardware_settings_business ON hardware_settings (business_id, scope_key);

      CREATE TABLE IF NOT EXISTS receipt_print_logs (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        branch_id TEXT REFERENCES branches(id) ON DELETE SET NULL,
        document_type TEXT NOT NULL CHECK (document_type IN ('sale', 'refund', 'credit', 'quotation', 'invoice', 'test', 'label')),
        document_id TEXT,
        document_number TEXT NOT NULL DEFAULT '',
        printer_name TEXT NOT NULL DEFAULT '',
        print_method TEXT NOT NULL DEFAULT 'windows_driver',
        paper_width TEXT NOT NULL DEFAULT '80mm',
        copies INTEGER NOT NULL DEFAULT 1 CHECK (copies >= 1),
        status TEXT NOT NULL CHECK (status IN ('printed', 'failed')),
        error_message TEXT NOT NULL DEFAULT '',
        printed_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_receipt_print_logs_business ON receipt_print_logs (business_id, created_at DESC);

      INSERT INTO schema_migrations (version, applied_at) VALUES ('006_hardware_devices_and_barcodes', datetime('now'));
      COMMIT;
    `);
  }

  const appliedPaymentStatus = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get('007_unverified_payment_default') as { version: string } | undefined;

  if (!appliedPaymentStatus) {
    db.exec(`
      BEGIN IMMEDIATE;
      ALTER TABLE sale_payments RENAME TO sale_payments_before_007;

      CREATE TABLE sale_payments (
        id TEXT PRIMARY KEY,
        sale_id TEXT NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        method TEXT NOT NULL CHECK (method IN ('cash', 'mpesa', 'card', 'bank_transfer', 'customer_credit')),
        currency_code TEXT NOT NULL,
        amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
        exchange_rate REAL NOT NULL DEFAULT 1,
        base_equivalent_minor INTEGER NOT NULL CHECK (base_equivalent_minor >= 0),
        reference_code TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('verified', 'pending', 'failed')),
        created_at TEXT NOT NULL
      );

      INSERT INTO sale_payments
      SELECT * FROM sale_payments_before_007;
      DROP TABLE sale_payments_before_007;
      CREATE INDEX idx_sale_payments_sale ON sale_payments (sale_id);
      INSERT INTO schema_migrations (version, applied_at)
      VALUES ('007_unverified_payment_default', datetime('now'));
      COMMIT;
    `);
  }

  const appliedPosAccountability = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get('008_pos_accountability_and_tax_readiness') as { version: string } | undefined;

  if (!appliedPosAccountability) {
    db.exec(`
      BEGIN IMMEDIATE;

      CREATE TABLE IF NOT EXISTS pos_shift_cash_movements (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        shift_id TEXT NOT NULL REFERENCES pos_shifts(id) ON DELETE RESTRICT,
        cashier_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        movement_type TEXT NOT NULL CHECK (movement_type IN ('cash_in', 'cash_out')),
        amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
        reason TEXT NOT NULL CHECK (length(trim(reason)) >= 3),
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_pos_shift_cash_movements_shift
        ON pos_shift_cash_movements (business_id, shift_id, created_at);

      CREATE TABLE IF NOT EXISTS pos_admin_pins (
        business_id TEXT PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
        pin_salt TEXT NOT NULL,
        pin_hash TEXT NOT NULL,
        updated_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS pos_admin_overrides (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        action TEXT NOT NULL CHECK (action IN ('discount', 'refund', 'void')),
        reference TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        used_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_pos_admin_overrides_expiry
        ON pos_admin_overrides (business_id, expires_at, used_at);

      ALTER TABLE products ADD COLUMN tax_category TEXT NOT NULL DEFAULT 'exempt'
        CHECK (tax_category IN ('standard', 'zero_rated', 'exempt', 'custom'));
      UPDATE products
      SET tax_category = CASE
        WHEN tax_rate_bps = 0 THEN 'exempt'
        WHEN tax_rate_bps = 1600 THEN 'standard'
        ELSE 'custom'
      END;

      ALTER TABLE sale_items ADD COLUMN tax_category TEXT NOT NULL DEFAULT 'exempt'
        CHECK (tax_category IN ('standard', 'zero_rated', 'exempt', 'custom'));
      UPDATE sale_items
      SET tax_category = CASE
        WHEN tax_rate_bps = 0 THEN 'exempt'
        WHEN tax_rate_bps = 1600 THEN 'standard'
        ELSE 'custom'
      END;

      ALTER TABLE sales ADD COLUMN control_unit_invoice_number TEXT NOT NULL DEFAULT '';
      ALTER TABLE sales ADD COLUMN qr_verification_code TEXT NOT NULL DEFAULT '';

      INSERT INTO schema_migrations (version, applied_at)
      VALUES ('008_pos_accountability_and_tax_readiness', datetime('now'));
      COMMIT;
    `);
  }

  const appliedImmutableLedgers = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get('009_immutable_audit_ledgers') as { version: string } | undefined;

  if (!appliedImmutableLedgers) {
    db.exec(`
      BEGIN IMMEDIATE;
      CREATE TRIGGER IF NOT EXISTS trg_stock_movements_no_update
      BEFORE UPDATE ON stock_movements
      BEGIN
        SELECT RAISE(ABORT, 'Stock movement ledger entries are immutable.');
      END;
      CREATE TRIGGER IF NOT EXISTS trg_stock_movements_no_delete
      BEFORE DELETE ON stock_movements
      WHEN EXISTS (SELECT 1 FROM businesses WHERE id = OLD.business_id)
        AND EXISTS (SELECT 1 FROM branches WHERE id = OLD.branch_id)
        AND EXISTS (SELECT 1 FROM products WHERE id = OLD.product_id)
      BEGIN
        SELECT RAISE(ABORT, 'Stock movement ledger entries are immutable.');
      END;
      CREATE TRIGGER IF NOT EXISTS trg_sale_payments_unique_mpesa_insert
      BEFORE INSERT ON sale_payments
      WHEN NEW.method = 'mpesa'
        AND (trim(NEW.reference_code) = '' OR EXISTS (
          SELECT 1 FROM sale_payments
          WHERE business_id = NEW.business_id AND method = 'mpesa'
            AND upper(trim(reference_code)) = upper(trim(NEW.reference_code))
        ))
      BEGIN
        SELECT RAISE(ABORT, 'M-Pesa transaction references must be present and unique.');
      END;
      CREATE TRIGGER IF NOT EXISTS trg_sale_payments_unique_mpesa_update
      BEFORE UPDATE OF method, reference_code ON sale_payments
      WHEN NEW.method = 'mpesa'
        AND (trim(NEW.reference_code) = '' OR EXISTS (
          SELECT 1 FROM sale_payments
          WHERE business_id = NEW.business_id AND method = 'mpesa'
            AND upper(trim(reference_code)) = upper(trim(NEW.reference_code)) AND id != OLD.id
        ))
      BEGIN
        SELECT RAISE(ABORT, 'M-Pesa transaction references must be present and unique.');
      END;
      INSERT INTO schema_migrations (version, applied_at)
      VALUES ('009_immutable_audit_ledgers', datetime('now'));
      COMMIT;
    `);
  }

  const appliedAccountRbac = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get('010_account_pin_rbac') as { version: string } | undefined;

  if (!appliedAccountRbac) {
    db.exec(`
      BEGIN IMMEDIATE;
      ALTER TABLE users ADD COLUMN username TEXT;
      ALTER TABLE users ADD COLUMN pin_salt TEXT;
      ALTER TABLE users ADD COLUMN pin_hash TEXT;
      UPDATE users SET username = lower(email) WHERE username IS NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_unique
        ON users (lower(username)) WHERE username IS NOT NULL AND trim(username) != '';
      ALTER TABLE pos_admin_overrides ADD COLUMN authorized_by_user_id TEXT
        REFERENCES users(id) ON DELETE SET NULL;
      INSERT INTO schema_migrations (version, applied_at)
      VALUES ('010_account_pin_rbac', datetime('now'));
      COMMIT;
    `);
  }

  const appliedTerminalPairings = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get('011_terminal_pairings') as { version: string } | undefined;

  if (!appliedTerminalPairings) {
    db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS terminal_pairings (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
        created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        revoked_at TEXT
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_terminal_pairings_active_branch
        ON terminal_pairings (business_id, branch_id) WHERE is_active = 1;
      INSERT INTO schema_migrations (version, applied_at)
      VALUES ('011_terminal_pairings', datetime('now'));
      COMMIT;
    `);
  }

  const appliedTerminalRegistrations = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get('012_terminal_registrations') as { version: string } | undefined;

  if (!appliedTerminalRegistrations) {
    db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS terminal_registrations (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        pairing_id TEXT NOT NULL UNIQUE REFERENCES terminal_pairings(id) ON DELETE CASCADE,
        terminal_label TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('active', 'revoked')),
        registered_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        registered_at TEXT NOT NULL,
        revoked_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_terminal_registrations_business_branch
        ON terminal_registrations (business_id, branch_id, registered_at DESC);
      INSERT OR IGNORE INTO terminal_registrations (
        id, business_id, branch_id, pairing_id, terminal_label, status,
        registered_by_user_id, registered_at, revoked_at
      )
      SELECT
        'reg_' || tp.id, tp.business_id, tp.branch_id, tp.id,
        'Counter - ' || COALESCE(br.branch_name, 'Terminal'),
        CASE WHEN tp.is_active = 1 THEN 'active' ELSE 'revoked' END,
        tp.created_by_user_id, tp.created_at, tp.revoked_at
      FROM terminal_pairings tp
      LEFT JOIN branches br ON br.id = tp.branch_id;
      INSERT INTO schema_migrations (version, applied_at)
      VALUES ('012_terminal_registrations', datetime('now'));
      COMMIT;
    `);
  }

  const appliedTerminalSessionBinding = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get('013_terminal_session_binding') as { version: string } | undefined;

  if (!appliedTerminalSessionBinding) {
    db.exec(`
      BEGIN IMMEDIATE;
      ALTER TABLE user_sessions ADD COLUMN terminal_pairing_id TEXT
        REFERENCES terminal_pairings(id) ON DELETE SET NULL;
      CREATE INDEX IF NOT EXISTS idx_user_sessions_terminal_pairing
        ON user_sessions (terminal_pairing_id);
      INSERT INTO schema_migrations (version, applied_at)
      VALUES ('013_terminal_session_binding', datetime('now'));
      COMMIT;
    `);
  }

  const appliedProductRegistration = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get('014_product_registration_fields') as { version: string } | undefined;

  if (!appliedProductRegistration) {
    db.exec(`
      BEGIN IMMEDIATE;
      ALTER TABLE products ADD COLUMN brand TEXT NOT NULL DEFAULT '';
      ALTER TABLE products ADD COLUMN image_data_url TEXT NOT NULL DEFAULT '';
      INSERT INTO schema_migrations (version, applied_at)
      VALUES ('014_product_registration_fields', datetime('now'));
      COMMIT;
    `);
  }

  const appliedSecurityAndPayments = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get('015_security_support_and_provider_payments') as { version: string } | undefined;

  if (!appliedSecurityAndPayments) {
    db.exec(`
      BEGIN IMMEDIATE;
      ALTER TABLE user_sessions ADD COLUMN mfa_verified_at TEXT;

      CREATE TABLE IF NOT EXISTS user_mfa (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        secret_ciphertext TEXT,
        pending_secret_ciphertext TEXT,
        enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
        last_verified_step INTEGER,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS user_mfa_recovery_codes (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        code_hash TEXT NOT NULL,
        used_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_user_mfa_recovery_user
        ON user_mfa_recovery_codes (user_id, used_at);

      CREATE TABLE IF NOT EXISTS auth_mfa_challenges (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        active_business_id TEXT REFERENCES businesses(id) ON DELETE SET NULL,
        terminal_pairing_id TEXT REFERENCES terminal_pairings(id) ON DELETE SET NULL,
        user_agent TEXT,
        ip_address TEXT,
        is_platform_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_platform_admin IN (0, 1)),
        expires_at TEXT NOT NULL,
        consumed_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_auth_mfa_challenges_expiry
        ON auth_mfa_challenges (expires_at, consumed_at);

      CREATE TABLE IF NOT EXISTS support_access_requests (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        requested_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        requested_scope TEXT NOT NULL CHECK (requested_scope IN (
          'connection_diagnostics', 'terminal_diagnostics', 'payment_configuration_status'
        )),
        task_description TEXT NOT NULL CHECK (length(trim(task_description)) BETWEEN 10 AND 500),
        status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'denied', 'expired', 'revoked')),
        expires_at TEXT,
        approved_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        approved_at TEXT,
        revoked_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_support_requests_business_status
        ON support_access_requests (business_id, status, created_at DESC);

      CREATE TABLE IF NOT EXISTS support_access_audit (
        id TEXT PRIMARY KEY,
        request_id TEXT NOT NULL REFERENCES support_access_requests(id) ON DELETE RESTRICT,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE RESTRICT,
        actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        action TEXT NOT NULL,
        metadata TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_support_access_audit_request
        ON support_access_audit (request_id, created_at);
      CREATE TRIGGER IF NOT EXISTS trg_support_access_audit_no_update
        BEFORE UPDATE ON support_access_audit
        BEGIN SELECT RAISE(ABORT, 'Support audit entries are immutable.'); END;
      CREATE TRIGGER IF NOT EXISTS trg_support_access_audit_no_delete
        BEFORE DELETE ON support_access_audit
        BEGIN SELECT RAISE(ABORT, 'Support audit entries are immutable.'); END;

      CREATE TABLE IF NOT EXISTS mpesa_stk_requests (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE RESTRICT,
        sale_id TEXT NOT NULL REFERENCES sales(id) ON DELETE RESTRICT,
        payment_id TEXT NOT NULL UNIQUE REFERENCES sale_payments(id) ON DELETE RESTRICT,
        merchant_request_id TEXT NOT NULL DEFAULT '',
        checkout_request_id TEXT NOT NULL UNIQUE,
        phone_number TEXT NOT NULL,
        amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
        account_reference TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'verified', 'failed', 'reversed')),
        provider_receipt TEXT NOT NULL DEFAULT '',
        provider_result_code TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_mpesa_receipt_unique
        ON mpesa_stk_requests (business_id, provider_receipt)
        WHERE provider_receipt != '';
      CREATE INDEX IF NOT EXISTS idx_mpesa_reconciliation
        ON mpesa_stk_requests (business_id, status, created_at);

      INSERT INTO schema_migrations (version, applied_at)
      VALUES ('015_security_support_and_provider_payments', datetime('now'));
      COMMIT;
    `);
  }

  const appliedSubscriptionRequests = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get('016_subscription_change_requests') as { version: string } | undefined;

  if (!appliedSubscriptionRequests) {
    db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS subscription_change_requests (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        requested_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        plan_id TEXT NOT NULL REFERENCES subscription_plans(id) ON DELETE RESTRICT,
        billing_cycle TEXT NOT NULL CHECK (billing_cycle IN ('monthly', 'annual')),
        action TEXT NOT NULL CHECK (action IN ('plan_change', 'renewal')),
        status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'denied', 'cancelled')),
        notes TEXT NOT NULL DEFAULT '',
        reviewed_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        reviewed_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_subscription_change_requests_business
        ON subscription_change_requests (business_id, status, created_at DESC);
      INSERT INTO schema_migrations (version, applied_at)
      VALUES ('016_subscription_change_requests', datetime('now'));
      COMMIT;
    `);
  }

  seedSystemPermissionsAndRoles(db);
  seedDefaultSubscriptionPlans(db);
}

function seedSystemPermissionsAndRoles(db: DatabaseSync): void {
  const insertPerm = db.prepare(`
    INSERT OR IGNORE INTO permissions (key, label, description)
    VALUES (?, ?, ?)
  `);
  const insertRole = db.prepare(`
    INSERT OR IGNORE INTO roles (id, business_id, slug, name, description, is_system, created_at)
    VALUES (?, NULL, ?, ?, ?, 1, ?)
  `);
  const insertRolePerm = db.prepare(`
    INSERT OR IGNORE INTO role_permissions (role_id, permission_key)
    VALUES (?, ?)
  `);

  const now = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE;');
  try {
    for (const perm of ALL_PERMISSIONS) {
      insertPerm.run(perm.key, perm.label, perm.description);
    }

    for (const role of SYSTEM_ROLE_SEEDS) {
      insertRole.run(role.id, role.slug, role.name, role.description, now);
      for (const permKey of role.permissions) {
        insertRolePerm.run(role.id, permKey);
      }
    }
    db.exec('COMMIT;');
  } catch (error) {
    db.exec('ROLLBACK;');
    throw error;
  }
}

function seedDefaultSubscriptionPlans(db: DatabaseSync): void {
  const now = new Date().toISOString();
  const plans = [
    {
      id: 'plan_trial',
      code: 'trial',
      name: '14-Day Trial',
      description: 'Try core checkout and inventory features for 14 days.',
      monthlyPriceMinor: 0,
      annualPriceMinor: 0,
      currencyCode: 'USD',
      maxBranches: 1,
      maxStaff: 3,
      maxProducts: 500,
      includedModulesJson: JSON.stringify(['retail_pos', 'inventory_batches']),
    },
    {
      id: 'plan_starter',
      code: 'starter',
      name: 'Starter Retail',
      description: 'Single-branch checkout, inventory control, and essential reports.',
      monthlyPriceMinor: 2900,
      annualPriceMinor: 29000,
      currencyCode: 'USD',
      maxBranches: 1,
      maxStaff: 5,
      maxProducts: 1000,
      includedModulesJson: JSON.stringify(['retail_pos', 'inventory_batches']),
    },
    {
      id: 'plan_pro',
      code: 'pro',
      name: 'Pro',
      description: 'Multi-branch POS, advanced inventory, and business reporting.',
      monthlyPriceMinor: 7900,
      annualPriceMinor: 79000,
      currencyCode: 'USD',
      maxBranches: 5,
      maxStaff: 25,
      maxProducts: 10000,
      includedModulesJson: JSON.stringify([
        'retail_pos',
        'inventory_batches',
        'wholesale_pricing',
        'credit_accounts',
        'multi_currency',
        'restaurant_tables',
        'pharmacy_rx',
      ]),
    },
    {
      id: 'plan_growth',
      code: 'growth',
      name: 'Growth Multi-Branch',
      description: 'Multi-branch operations, credit accounts, expenses, and vertical modules.',
      monthlyPriceMinor: 7900,
      annualPriceMinor: 79000,
      currencyCode: 'USD',
      maxBranches: 5,
      maxStaff: 25,
      maxProducts: 10000,
      includedModulesJson: JSON.stringify([
        'retail_pos',
        'inventory_batches',
        'wholesale_pricing',
        'credit_accounts',
        'multi_currency',
        'restaurant_tables',
        'pharmacy_rx',
      ]),
    },
    {
      id: 'plan_enterprise',
      code: 'enterprise',
      name: 'Enterprise Suite',
      description: 'Unlimited branches & hospitality suites, general ledger, and priority sync.',
      monthlyPriceMinor: 19900,
      annualPriceMinor: 199000,
      currencyCode: 'USD',
      maxBranches: 100,
      maxStaff: 500,
      maxProducts: 250000,
      includedModulesJson: JSON.stringify([
        'retail_pos',
        'inventory_batches',
        'restaurant_tables',
        'hotel_rooms',
        'pharmacy_rx',
        'wholesale_pricing',
        'credit_accounts',
        'multi_currency',
      ]),
    },
  ];

  const stmt = db.prepare(`
    INSERT OR IGNORE INTO subscription_plans (
      id, code, name, description, monthly_price_minor, annual_price_minor,
      currency_code, max_branches, max_staff, max_products, included_modules_json,
      is_active, created_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `);

  for (const p of plans) {
    stmt.run(
      p.id,
      p.code,
      p.name,
      p.description,
      p.monthlyPriceMinor,
      p.annualPriceMinor,
      p.currencyCode,
      p.maxBranches,
      p.maxStaff,
      p.maxProducts,
      p.includedModulesJson,
      now
    );
  }
}
