ALTER TABLE businesses ENABLE ROW LEVEL SECURITY;
ALTER TABLE branches ENABLE ROW LEVEL SECURITY;
ALTER TABLE roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE business_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_businesses_select ON businesses
  FOR SELECT
  USING (
    current_setting('app.is_super_admin', TRUE) = 'true'
    OR EXISTS (
      SELECT 1 FROM business_members bm
      WHERE bm.business_id = businesses.id
        AND bm.user_id = current_setting('app.current_user_id', TRUE)
        AND bm.status = 'active'
    )
  );

CREATE POLICY tenant_branches_isolation ON branches
  FOR ALL
  USING (
    current_setting('app.is_super_admin', TRUE) = 'true'
    OR EXISTS (
      SELECT 1 FROM business_members bm
      WHERE bm.business_id = branches.business_id
        AND bm.user_id = current_setting('app.current_user_id', TRUE)
        AND bm.status = 'active'
    )
  );

CREATE POLICY tenant_roles_isolation ON roles
  FOR ALL
  USING (
    roles.business_id IS NULL
    OR current_setting('app.is_super_admin', TRUE) = 'true'
    OR EXISTS (
      SELECT 1 FROM business_members bm
      WHERE bm.business_id = roles.business_id
        AND bm.user_id = current_setting('app.current_user_id', TRUE)
        AND bm.status = 'active'
    )
  );

CREATE POLICY tenant_members_isolation ON business_members
  FOR ALL
  USING (
    current_setting('app.is_super_admin', TRUE) = 'true'
    OR EXISTS (
      SELECT 1 FROM business_members bm
      WHERE bm.business_id = business_members.business_id
        AND bm.user_id = current_setting('app.current_user_id', TRUE)
        AND bm.status = 'active'
    )
  );

CREATE POLICY tenant_audit_logs_isolation ON audit_logs
  FOR SELECT
  USING (
    current_setting('app.is_super_admin', TRUE) = 'true'
    OR EXISTS (
      SELECT 1 FROM business_members bm
      WHERE bm.business_id = audit_logs.business_id
        AND bm.user_id = current_setting('app.current_user_id', TRUE)
        AND bm.status = 'active'
    )
  );
