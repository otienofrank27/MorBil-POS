ALTER TABLE pos_shifts ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_held_carts ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE sale_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE sale_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE sale_refunds ENABLE ROW LEVEL SECURITY;
ALTER TABLE sale_refund_items ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_pos_shifts_isolation ON pos_shifts
  FOR ALL
  USING (
    current_setting('app.is_super_admin', TRUE) = 'true'
    OR EXISTS (
      SELECT 1 FROM business_members bm
      WHERE bm.business_id = pos_shifts.business_id
        AND bm.user_id = current_setting('app.current_user_id', TRUE)
        AND bm.status = 'active'
    )
  );

CREATE POLICY tenant_pos_held_carts_isolation ON pos_held_carts
  FOR ALL
  USING (
    current_setting('app.is_super_admin', TRUE) = 'true'
    OR EXISTS (
      SELECT 1 FROM business_members bm
      WHERE bm.business_id = pos_held_carts.business_id
        AND bm.user_id = current_setting('app.current_user_id', TRUE)
        AND bm.status = 'active'
    )
  );

CREATE POLICY tenant_sales_isolation ON sales
  FOR ALL
  USING (
    current_setting('app.is_super_admin', TRUE) = 'true'
    OR EXISTS (
      SELECT 1 FROM business_members bm
      WHERE bm.business_id = sales.business_id
        AND bm.user_id = current_setting('app.current_user_id', TRUE)
        AND bm.status = 'active'
    )
  );

CREATE POLICY tenant_sale_items_isolation ON sale_items
  FOR ALL
  USING (
    current_setting('app.is_super_admin', TRUE) = 'true'
    OR EXISTS (
      SELECT 1 FROM business_members bm
      WHERE bm.business_id = sale_items.business_id
        AND bm.user_id = current_setting('app.current_user_id', TRUE)
        AND bm.status = 'active'
    )
  );

CREATE POLICY tenant_sale_payments_isolation ON sale_payments
  FOR ALL
  USING (
    current_setting('app.is_super_admin', TRUE) = 'true'
    OR EXISTS (
      SELECT 1 FROM business_members bm
      WHERE bm.business_id = sale_payments.business_id
        AND bm.user_id = current_setting('app.current_user_id', TRUE)
        AND bm.status = 'active'
    )
  );

CREATE POLICY tenant_sale_refunds_isolation ON sale_refunds
  FOR ALL
  USING (
    current_setting('app.is_super_admin', TRUE) = 'true'
    OR EXISTS (
      SELECT 1 FROM business_members bm
      WHERE bm.business_id = sale_refunds.business_id
        AND bm.user_id = current_setting('app.current_user_id', TRUE)
        AND bm.status = 'active'
    )
  );

CREATE POLICY tenant_sale_refund_items_isolation ON sale_refund_items
  FOR ALL
  USING (
    current_setting('app.is_super_admin', TRUE) = 'true'
    OR EXISTS (
      SELECT 1
      FROM sale_refunds sr
      JOIN business_members bm ON bm.business_id = sr.business_id
      WHERE sr.id = sale_refund_items.refund_id
        AND bm.user_id = current_setting('app.current_user_id', TRUE)
        AND bm.status = 'active'
    )
  );
