ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_credit_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE employee_attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE cash_registers ENABLE ROW LEVEL SECURITY;
ALTER TABLE warehouses ENABLE ROW LEVEL SECURITY;
ALTER TABLE expense_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE restaurant_tables ENABLE ROW LEVEL SECURITY;
ALTER TABLE restaurant_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE kitchen_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE hotel_rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE hotel_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE hotel_folio_charges ENABLE ROW LEVEL SECURITY;
ALTER TABLE pharmacy_medicines ENABLE ROW LEVEL SECURITY;
ALTER TABLE pharmacy_prescriptions ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_customers_isolation ON customers FOR ALL USING (
  current_setting('app.is_super_admin', TRUE) = 'true'
  OR EXISTS (
    SELECT 1 FROM business_members bm
    WHERE bm.business_id = customers.business_id
      AND bm.user_id = current_setting('app.current_user_id', TRUE)
      AND bm.status = 'active'
  )
);

CREATE POLICY tenant_customer_credit_tx_isolation ON customer_credit_transactions FOR ALL USING (
  current_setting('app.is_super_admin', TRUE) = 'true'
  OR EXISTS (
    SELECT 1 FROM business_members bm
    WHERE bm.business_id = customer_credit_transactions.business_id
      AND bm.user_id = current_setting('app.current_user_id', TRUE)
      AND bm.status = 'active'
  )
);

CREATE POLICY tenant_employee_attendance_isolation ON employee_attendance FOR ALL USING (
  current_setting('app.is_super_admin', TRUE) = 'true'
  OR EXISTS (
    SELECT 1 FROM business_members bm
    WHERE bm.business_id = employee_attendance.business_id
      AND bm.user_id = current_setting('app.current_user_id', TRUE)
      AND bm.status = 'active'
  )
);

CREATE POLICY tenant_cash_registers_isolation ON cash_registers FOR ALL USING (
  current_setting('app.is_super_admin', TRUE) = 'true'
  OR EXISTS (
    SELECT 1 FROM business_members bm
    WHERE bm.business_id = cash_registers.business_id
      AND bm.user_id = current_setting('app.current_user_id', TRUE)
      AND bm.status = 'active'
  )
);

CREATE POLICY tenant_warehouses_isolation ON warehouses FOR ALL USING (
  current_setting('app.is_super_admin', TRUE) = 'true'
  OR EXISTS (
    SELECT 1 FROM business_members bm
    WHERE bm.business_id = warehouses.business_id
      AND bm.user_id = current_setting('app.current_user_id', TRUE)
      AND bm.status = 'active'
  )
);

CREATE POLICY tenant_expense_categories_isolation ON expense_categories FOR ALL USING (
  current_setting('app.is_super_admin', TRUE) = 'true'
  OR EXISTS (
    SELECT 1 FROM business_members bm
    WHERE bm.business_id = expense_categories.business_id
      AND bm.user_id = current_setting('app.current_user_id', TRUE)
      AND bm.status = 'active'
  )
);

CREATE POLICY tenant_expenses_isolation ON expenses FOR ALL USING (
  current_setting('app.is_super_admin', TRUE) = 'true'
  OR EXISTS (
    SELECT 1 FROM business_members bm
    WHERE bm.business_id = expenses.business_id
      AND bm.user_id = current_setting('app.current_user_id', TRUE)
      AND bm.status = 'active'
  )
);

CREATE POLICY tenant_restaurant_tables_isolation ON restaurant_tables FOR ALL USING (
  current_setting('app.is_super_admin', TRUE) = 'true'
  OR EXISTS (
    SELECT 1 FROM business_members bm
    WHERE bm.business_id = restaurant_tables.business_id
      AND bm.user_id = current_setting('app.current_user_id', TRUE)
      AND bm.status = 'active'
  )
);

CREATE POLICY tenant_restaurant_reservations_isolation ON restaurant_reservations FOR ALL USING (
  current_setting('app.is_super_admin', TRUE) = 'true'
  OR EXISTS (
    SELECT 1 FROM business_members bm
    WHERE bm.business_id = restaurant_reservations.business_id
      AND bm.user_id = current_setting('app.current_user_id', TRUE)
      AND bm.status = 'active'
  )
);

CREATE POLICY tenant_kitchen_orders_isolation ON kitchen_orders FOR ALL USING (
  current_setting('app.is_super_admin', TRUE) = 'true'
  OR EXISTS (
    SELECT 1 FROM business_members bm
    WHERE bm.business_id = kitchen_orders.business_id
      AND bm.user_id = current_setting('app.current_user_id', TRUE)
      AND bm.status = 'active'
  )
);

CREATE POLICY tenant_hotel_rooms_isolation ON hotel_rooms FOR ALL USING (
  current_setting('app.is_super_admin', TRUE) = 'true'
  OR EXISTS (
    SELECT 1 FROM business_members bm
    WHERE bm.business_id = hotel_rooms.business_id
      AND bm.user_id = current_setting('app.current_user_id', TRUE)
      AND bm.status = 'active'
  )
);

CREATE POLICY tenant_hotel_reservations_isolation ON hotel_reservations FOR ALL USING (
  current_setting('app.is_super_admin', TRUE) = 'true'
  OR EXISTS (
    SELECT 1 FROM business_members bm
    WHERE bm.business_id = hotel_reservations.business_id
      AND bm.user_id = current_setting('app.current_user_id', TRUE)
      AND bm.status = 'active'
  )
);

CREATE POLICY tenant_hotel_folio_charges_isolation ON hotel_folio_charges FOR ALL USING (
  current_setting('app.is_super_admin', TRUE) = 'true'
  OR EXISTS (
    SELECT 1 FROM business_members bm
    WHERE bm.business_id = hotel_folio_charges.business_id
      AND bm.user_id = current_setting('app.current_user_id', TRUE)
      AND bm.status = 'active'
  )
);

CREATE POLICY tenant_pharmacy_medicines_isolation ON pharmacy_medicines FOR ALL USING (
  current_setting('app.is_super_admin', TRUE) = 'true'
  OR EXISTS (
    SELECT 1 FROM business_members bm
    WHERE bm.business_id = pharmacy_medicines.business_id
      AND bm.user_id = current_setting('app.current_user_id', TRUE)
      AND bm.status = 'active'
  )
);

CREATE POLICY tenant_pharmacy_prescriptions_isolation ON pharmacy_prescriptions FOR ALL USING (
  current_setting('app.is_super_admin', TRUE) = 'true'
  OR EXISTS (
    SELECT 1 FROM business_members bm
    WHERE bm.business_id = pharmacy_prescriptions.business_id
      AND bm.user_id = current_setting('app.current_user_id', TRUE)
      AND bm.status = 'active'
  )
);
