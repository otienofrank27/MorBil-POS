CREATE TABLE IF NOT EXISTS pos_shifts (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  cashier_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  cashier_name TEXT NOT NULL,
  opening_float_minor BIGINT NOT NULL DEFAULT 0 CHECK (opening_float_minor >= 0),
  expected_cash_minor BIGINT NOT NULL DEFAULT 0,
  counted_cash_minor BIGINT,
  variance_minor BIGINT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  notes TEXT NOT NULL DEFAULT '',
  opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ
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
  items_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  cart_discount_minor BIGINT NOT NULL DEFAULT 0 CHECK (cart_discount_minor >= 0),
  service_charge_minor BIGINT NOT NULL DEFAULT 0 CHECK (service_charge_minor >= 0),
  total_minor BIGINT NOT NULL DEFAULT 0 CHECK (total_minor >= 0),
  notes TEXT NOT NULL DEFAULT '',
  valid_until TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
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
  subtotal_minor BIGINT NOT NULL DEFAULT 0 CHECK (subtotal_minor >= 0),
  item_discount_total_minor BIGINT NOT NULL DEFAULT 0 CHECK (item_discount_total_minor >= 0),
  cart_discount_minor BIGINT NOT NULL DEFAULT 0 CHECK (cart_discount_minor >= 0),
  service_charge_minor BIGINT NOT NULL DEFAULT 0 CHECK (service_charge_minor >= 0),
  tax_total_minor BIGINT NOT NULL DEFAULT 0 CHECK (tax_total_minor >= 0),
  total_minor BIGINT NOT NULL DEFAULT 0 CHECK (total_minor >= 0),
  paid_minor BIGINT NOT NULL DEFAULT 0 CHECK (paid_minor >= 0),
  credit_due_minor BIGINT NOT NULL DEFAULT 0 CHECK (credit_due_minor >= 0),
  change_minor BIGINT NOT NULL DEFAULT 0 CHECK (change_minor >= 0),
  cost_total_minor BIGINT NOT NULL DEFAULT 0 CHECK (cost_total_minor >= 0),
  refunded_total_minor BIGINT NOT NULL DEFAULT 0 CHECK (refunded_total_minor >= 0),
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'partially_refunded', 'refunded', 'voided')),
  notes TEXT NOT NULL DEFAULT '',
  void_reason TEXT NOT NULL DEFAULT '',
  voided_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  voided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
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
  unit_price_minor BIGINT NOT NULL DEFAULT 0 CHECK (unit_price_minor >= 0),
  unit_cost_minor BIGINT NOT NULL DEFAULT 0 CHECK (unit_cost_minor >= 0),
  discount_minor BIGINT NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
  tax_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (tax_rate_bps >= 0 AND tax_rate_bps <= 10000),
  tax_minor BIGINT NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  line_total_minor BIGINT NOT NULL DEFAULT 0 CHECK (line_total_minor >= 0)
);

CREATE INDEX IF NOT EXISTS idx_sale_items_sale ON sale_items (sale_id);
CREATE INDEX IF NOT EXISTS idx_sale_items_business_product ON sale_items (business_id, product_id);

CREATE TABLE IF NOT EXISTS sale_payments (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  method TEXT NOT NULL CHECK (method IN ('cash', 'mpesa', 'card', 'bank_transfer', 'customer_credit')),
  currency_code TEXT NOT NULL,
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  exchange_rate NUMERIC(18, 6) NOT NULL DEFAULT 1,
  base_equivalent_minor BIGINT NOT NULL CHECK (base_equivalent_minor >= 0),
  reference_code TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'verified' CHECK (status IN ('verified', 'pending', 'failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sale_payments_sale ON sale_payments (sale_id);

CREATE TABLE IF NOT EXISTS sale_refunds (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  sale_id TEXT NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  refund_number TEXT NOT NULL,
  refund_type TEXT NOT NULL DEFAULT 'refund' CHECK (refund_type IN ('refund', 'exchange')),
  refund_amount_minor BIGINT NOT NULL DEFAULT 0 CHECK (refund_amount_minor >= 0),
  payment_method TEXT NOT NULL DEFAULT 'cash',
  reason TEXT NOT NULL DEFAULT '',
  restock_items BOOLEAN NOT NULL DEFAULT TRUE,
  processed_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  processed_by_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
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
  refund_minor BIGINT NOT NULL DEFAULT 0 CHECK (refund_minor >= 0),
  restocked BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE INDEX IF NOT EXISTS idx_sale_refund_items_refund ON sale_refund_items (refund_id);
