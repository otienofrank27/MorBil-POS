import { createSqliteDatabase } from '../database/sqlite.ts';
import { ensureBusinessSubscription } from '../services/accountingService.ts';
import { hashPassword, newId, validatePasswordStrength } from '../services/security.ts';

if (process.env.NODE_ENV === 'production' || process.env.ALLOW_DEMO_SEED !== '1') {
  throw new Error('Demo seeding is disabled. Set ALLOW_DEMO_SEED=1 outside production to continue.');
}

const password = process.env.DEMO_SEED_PASSWORD ?? '';
const adminPin = process.env.DEMO_SEED_ADMIN_PIN ?? '';
const cashierPin1 = process.env.DEMO_SEED_CASHIER_PIN_1 ?? '';
const cashierPin2 = process.env.DEMO_SEED_CASHIER_PIN_2 ?? '';
const passwordError = validatePasswordStrength(password);
if (passwordError || !/^\d{4}$/.test(adminPin) || !/^\d{4}$/.test(cashierPin1) ||
  !/^\d{4}$/.test(cashierPin2) || new Set([adminPin, cashierPin1, cashierPin2]).size !== 3) {
  throw new Error('Provide a strong DEMO_SEED_PASSWORD and three distinct four-digit demo PINs.');
}

const db = createSqliteDatabase(process.env.DEMO_SEED_DB_PATH);
const now = new Date().toISOString();
const tenants = [
  { slug: 'north', name: 'Demo North Market', category: 'retail', branch: 'North Main' },
  { slug: 'coast', name: 'Demo Coast Pharmacy', category: 'pharmacy', branch: 'Coast Main' },
];

try {
  db.exec('BEGIN IMMEDIATE;');
  for (const tenant of tenants) {
    const ownerEmail = `demo.${tenant.slug}.owner@morbil.invalid`;
    const existing = db.prepare('SELECT id FROM users WHERE lower(email) = ?').get(ownerEmail);
    if (existing) {
      throw new Error(`Demo tenant ${tenant.slug} already exists; refusing to overwrite data.`);
    }

    const businessId = newId('biz');
    const branchId = newId('brn');
    const ownerId = newId('usr');
    const ownerMemberId = newId('mbr');
    const ownerPassword = hashPassword(password);
    const ownerPin = hashPassword(adminPin);
    db.prepare(`
      INSERT INTO users (
        id, email, username, full_name, password_hash, password_salt,
        pin_hash, pin_salt, is_super_admin, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?)
    `).run(
      ownerId, ownerEmail, ownerEmail, `${tenant.name} Owner`,
      ownerPassword.hash, ownerPassword.salt, ownerPin.hash, ownerPin.salt, now, now
    );
    db.prepare(`
      INSERT INTO businesses (
        id, owner_user_id, business_name, category, custom_category_label, country,
        base_currency_code, accepted_currency_codes, enabled_modules, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, '', 'Kenya', 'KES', '["KES"]', '["retail_pos"]', 1, ?, ?)
    `).run(businessId, ownerId, tenant.name, tenant.category, now, now);
    db.prepare(`
      INSERT INTO branches (id, business_id, branch_name, is_primary, is_active, created_at)
      VALUES (?, ?, ?, 1, 1, ?)
    `).run(branchId, businessId, tenant.branch, now);
    db.prepare(`
      INSERT INTO business_members (
        id, business_id, user_id, role_id, branch_id, status, created_at, updated_at
      ) VALUES (?, ?, ?, 'role_business_owner', ?, 'active', ?, ?)
    `).run(ownerMemberId, businessId, ownerId, branchId, now, now);
    ensureBusinessSubscription(db, businessId);

    for (const [index, pin] of [cashierPin1, cashierPin2].entries()) {
      const cashierId = newId('usr');
      const memberId = newId('mbr');
      const cashierEmail = `demo.${tenant.slug}.cashier${index + 1}@morbil.invalid`;
      const cashierPassword = hashPassword(password);
      const cashierPinHash = hashPassword(pin);
      db.prepare(`
        INSERT INTO users (
          id, email, username, full_name, password_hash, password_salt,
          pin_hash, pin_salt, is_super_admin, is_active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?)
      `).run(
        cashierId, cashierEmail, cashierEmail, `Cashier ${index + 1}`,
        cashierPassword.hash, cashierPassword.salt, cashierPinHash.hash, cashierPinHash.salt, now, now
      );
      db.prepare(`
        INSERT INTO business_members (
          id, business_id, user_id, role_id, branch_id, status, created_at, updated_at
        ) VALUES (?, ?, ?, 'role_cashier', ?, 'active', ?, ?)
      `).run(memberId, businessId, cashierId, branchId, now, now);
    }

    const products = [
      { name: 'Demo Maize Flour 2kg', sku: 'DEMO-MF-2KG', cost: 8500, price: 10500, quantity: 36 },
      { name: 'Demo Counter Item', sku: 'DEMO-ITEM-01', cost: 4200, price: 6000, quantity: 24 },
    ];
    for (const product of products) {
      const productId = newId('prd');
      db.prepare(`
        INSERT INTO products (
          id, business_id, name, sku, barcode, unit, description, cost_minor,
          selling_price_minor, wholesale_price_minor, tax_rate_bps, reorder_level,
          track_batches, has_variations, is_active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'pcs', '', ?, ?, ?, 1600, 5, 0, 0, 1, ?, ?)
      `).run(
        productId, businessId, product.name, product.sku, product.sku,
        product.cost, product.price, product.price, now, now
      );
      db.prepare(`
        INSERT INTO branch_inventory (
          id, business_id, branch_id, product_id, variant_key, quantity, updated_at
        ) VALUES (?, ?, ?, ?, '', ?, ?)
      `).run(newId('inv'), businessId, branchId, productId, product.quantity, now);
      db.prepare(`
        INSERT INTO stock_movements (
          id, business_id, branch_id, product_id, movement_type, quantity_delta,
          balance_after, unit_cost_minor, reference_code, reason, actor_user_id, created_at
        ) VALUES (?, ?, ?, ?, 'opening_stock', ?, ?, ?, ?, 'Demo opening stock', ?, ?)
      `).run(
        newId('stm'), businessId, branchId, productId, product.quantity,
        product.quantity, product.cost, `DEMO-${tenant.slug}-${product.sku}`, ownerId, now
      );
    }
  }
  db.exec('COMMIT;');
  console.log('Created two isolated demo tenants with one Admin, two Cashiers, and sample inventory each.');
} catch (error) {
  db.exec('ROLLBACK;');
  throw error;
} finally {
  db.close();
}
