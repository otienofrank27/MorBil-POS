ALTER TABLE accounting_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE journal_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE journal_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE business_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscription_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE sync_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE backup_snapshots ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_accounting_accounts_isolation ON accounting_accounts FOR ALL USING (
  current_setting('app.is_super_admin', TRUE) = 'true'
  OR EXISTS (
    SELECT 1 FROM business_members bm
    WHERE bm.business_id = accounting_accounts.business_id
      AND bm.user_id = current_setting('app.current_user_id', TRUE)
      AND bm.status = 'active'
  )
);

CREATE POLICY tenant_journal_entries_isolation ON journal_entries FOR ALL USING (
  current_setting('app.is_super_admin', TRUE) = 'true'
  OR EXISTS (
    SELECT 1 FROM business_members bm
    WHERE bm.business_id = journal_entries.business_id
      AND bm.user_id = current_setting('app.current_user_id', TRUE)
      AND bm.status = 'active'
  )
);

CREATE POLICY tenant_journal_lines_isolation ON journal_lines FOR ALL USING (
  current_setting('app.is_super_admin', TRUE) = 'true'
  OR EXISTS (
    SELECT 1 FROM business_members bm
    WHERE bm.business_id = journal_lines.business_id
      AND bm.user_id = current_setting('app.current_user_id', TRUE)
      AND bm.status = 'active'
  )
);

CREATE POLICY tenant_business_subscriptions_isolation ON business_subscriptions FOR ALL USING (
  current_setting('app.is_super_admin', TRUE) = 'true'
  OR EXISTS (
    SELECT 1 FROM business_members bm
    WHERE bm.business_id = business_subscriptions.business_id
      AND bm.user_id = current_setting('app.current_user_id', TRUE)
      AND bm.status = 'active'
  )
);

CREATE POLICY tenant_subscription_invoices_isolation ON subscription_invoices FOR ALL USING (
  current_setting('app.is_super_admin', TRUE) = 'true'
  OR EXISTS (
    SELECT 1 FROM business_members bm
    WHERE bm.business_id = subscription_invoices.business_id
      AND bm.user_id = current_setting('app.current_user_id', TRUE)
      AND bm.status = 'active'
  )
);

CREATE POLICY tenant_sync_queue_isolation ON sync_queue FOR ALL USING (
  current_setting('app.is_super_admin', TRUE) = 'true'
  OR EXISTS (
    SELECT 1 FROM business_members bm
    WHERE bm.business_id = sync_queue.business_id
      AND bm.user_id = current_setting('app.current_user_id', TRUE)
      AND bm.status = 'active'
  )
);

CREATE POLICY tenant_backup_snapshots_isolation ON backup_snapshots FOR ALL USING (
  current_setting('app.is_super_admin', TRUE) = 'true'
  OR (
    backup_snapshots.business_id IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM business_members bm
      WHERE bm.business_id = backup_snapshots.business_id
        AND bm.user_id = current_setting('app.current_user_id', TRUE)
        AND bm.status = 'active'
    )
  )
);
