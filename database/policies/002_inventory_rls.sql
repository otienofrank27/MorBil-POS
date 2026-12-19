ALTER TABLE product_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE products ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_variants ENABLE ROW LEVEL SECURITY;
ALTER TABLE branch_inventory ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_movements ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_product_categories_isolation ON product_categories
  FOR ALL
  USING (
    current_setting('app.is_super_admin', TRUE) = 'true'
    OR EXISTS (
      SELECT 1 FROM business_members bm
      WHERE bm.business_id = product_categories.business_id
        AND bm.user_id = current_setting('app.current_user_id', TRUE)
        AND bm.status = 'active'
    )
  );

CREATE POLICY tenant_suppliers_isolation ON suppliers
  FOR ALL
  USING (
    current_setting('app.is_super_admin', TRUE) = 'true'
    OR EXISTS (
      SELECT 1 FROM business_members bm
      WHERE bm.business_id = suppliers.business_id
        AND bm.user_id = current_setting('app.current_user_id', TRUE)
        AND bm.status = 'active'
    )
  );

CREATE POLICY tenant_products_isolation ON products
  FOR ALL
  USING (
    current_setting('app.is_super_admin', TRUE) = 'true'
    OR EXISTS (
      SELECT 1 FROM business_members bm
      WHERE bm.business_id = products.business_id
        AND bm.user_id = current_setting('app.current_user_id', TRUE)
        AND bm.status = 'active'
    )
  );

CREATE POLICY tenant_product_variants_isolation ON product_variants
  FOR ALL
  USING (
    current_setting('app.is_super_admin', TRUE) = 'true'
    OR EXISTS (
      SELECT 1 FROM business_members bm
      WHERE bm.business_id = product_variants.business_id
        AND bm.user_id = current_setting('app.current_user_id', TRUE)
        AND bm.status = 'active'
    )
  );

CREATE POLICY tenant_branch_inventory_isolation ON branch_inventory
  FOR ALL
  USING (
    current_setting('app.is_super_admin', TRUE) = 'true'
    OR EXISTS (
      SELECT 1 FROM business_members bm
      WHERE bm.business_id = branch_inventory.business_id
        AND bm.user_id = current_setting('app.current_user_id', TRUE)
        AND bm.status = 'active'
    )
  );

CREATE POLICY tenant_inventory_batches_isolation ON inventory_batches
  FOR ALL
  USING (
    current_setting('app.is_super_admin', TRUE) = 'true'
    OR EXISTS (
      SELECT 1 FROM business_members bm
      WHERE bm.business_id = inventory_batches.business_id
        AND bm.user_id = current_setting('app.current_user_id', TRUE)
        AND bm.status = 'active'
    )
  );

CREATE POLICY tenant_stock_movements_isolation ON stock_movements
  FOR ALL
  USING (
    current_setting('app.is_super_admin', TRUE) = 'true'
    OR EXISTS (
      SELECT 1 FROM business_members bm
      WHERE bm.business_id = stock_movements.business_id
        AND bm.user_id = current_setting('app.current_user_id', TRUE)
        AND bm.status = 'active'
    )
  );
