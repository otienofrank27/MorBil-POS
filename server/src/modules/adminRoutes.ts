import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { createAuthMiddleware } from '../middleware/authMiddleware.ts';
import { ensureBusinessSubscription } from '../services/accountingService.ts';
import { recordAuditLog } from '../services/auditService.ts';
import { verifySmtpConnection } from '../services/emailService.ts';
import { newId } from '../services/security.ts';
import { recordSupportAccessAction } from '../services/supportAccessService.ts';

export function createAdminRouter(db: DatabaseSync): Router {
  const router = Router();
  const { requireAuth, requireSuperAdmin } = createAuthMiddleware(db);

  router.use(requireAuth, requireSuperAdmin);

  router.post('/smtp/test', async (_req, res) => {
    try {
      await verifySmtpConnection();
      res.json({ ok: true, message: 'SMTP connection verified.' });
    } catch {
      res.status(502).json({
        error: 'SMTP connection could not be verified. Check server-side SMTP settings and provider logs.',
      });
    }
  });

      router.post('/support-access/requests', (req, res) => {
        const body = req.body as Record<string, unknown> | undefined;
        const businessId = typeof body?.businessId === 'string' ? body.businessId.trim() : '';
        const scope = typeof body?.scope === 'string' ? body.scope : '';
        const taskDescription =
          typeof body?.taskDescription === 'string' ? body.taskDescription.trim() : '';
        const allowedScopes = new Set([
          'connection_diagnostics',
          'terminal_diagnostics',
          'payment_configuration_status',
        ]);
        if (!businessId || !allowedScopes.has(scope) || taskDescription.length < 10 || taskDescription.length > 500) {
          res.status(400).json({ error: 'Choose a supported diagnostic scope and describe the task in 10–500 characters.' });
          return;
        }
        const business = db.prepare(`
          SELECT id, business_name FROM businesses WHERE id = ? AND is_active = 1
        `).get(businessId) as { id: string; business_name: string } | undefined;
        if (!business) {
          res.status(404).json({ error: 'Active business not found.' });
          return;
        }
        const now = new Date().toISOString();
        const requestId = newId('sup');
        const pendingExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
        db.prepare(`
          INSERT INTO support_access_requests (
            id, business_id, requested_by_user_id, requested_scope, task_description,
            status, expires_at, created_at
          ) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)
        `).run(requestId, businessId, req.authUser!.id, scope, taskDescription, pendingExpiresAt, now);
        recordSupportAccessAction(db, {
          requestId,
          businessId,
          actorUserId: req.authUser!.id,
          action: 'support_access.requested',
          metadata: { scope },
        });
        recordAuditLog(db, {
          businessId,
          actorUserId: req.authUser!.id,
          action: 'admin.support_access_requested',
          entityType: 'support_access_request',
          entityId: requestId,
          metadata: { scope },
        });
        res.status(201).json({ requestId, status: 'pending', businessName: business.business_name });
      });

      router.get('/support-access/requests', (req, res) => {
        const now = new Date().toISOString();
        db.prepare(`
          UPDATE support_access_requests SET status = 'expired'
          WHERE status = 'pending' AND expires_at <= ?
        `).run(now);
        const rows = db.prepare(`
          SELECT r.id, r.business_id, b.business_name, r.requested_scope, r.task_description,
                 r.status, r.expires_at, r.approved_at, r.created_at
          FROM support_access_requests r
          JOIN businesses b ON b.id = r.business_id
          WHERE r.requested_by_user_id = ?
          ORDER BY r.created_at DESC LIMIT 50
        `).all(req.authUser!.id) as Array<{
          id: string;
          business_id: string;
          business_name: string;
          requested_scope: string;
          task_description: string;
          status: string;
          expires_at: string | null;
          approved_at: string | null;
          created_at: string;
        }>;
        res.json({
          requests: rows.map((row) => ({
            id: row.id,
            businessId: row.business_id,
            businessName: row.business_name,
            scope: row.requested_scope,
            taskDescription: row.task_description,
            status: row.status,
            expiresAt: row.expires_at,
            approvedAt: row.approved_at,
            createdAt: row.created_at,
          })),
        });
      });

      router.get('/support-access/:requestId/diagnostics', (req, res) => {
        const requestId = req.params.requestId;
        const now = new Date().toISOString();
        const request = db.prepare(`
          SELECT id, business_id, requested_scope, task_description
          FROM support_access_requests
          WHERE id = ? AND requested_by_user_id = ? AND status = 'approved'
            AND expires_at > ?
        `).get(requestId, req.authUser!.id, now) as {
          id: string;
          business_id: string;
          requested_scope: string;
          task_description: string;
        } | undefined;
        if (!request) {
          res.status(403).json({ error: 'No active, owner-approved support access exists for this task.' });
          return;
        }
        recordSupportAccessAction(db, {
          requestId,
          businessId: request.business_id,
          actorUserId: req.authUser!.id,
          action: 'support_access.diagnostics_read',
          metadata: { scope: request.requested_scope },
        });

        if (request.requested_scope === 'connection_diagnostics') {
          const migrationCount = db.prepare('SELECT COUNT(*) AS count FROM schema_migrations')
            .get() as { count: number };
          res.json({
            scope: request.requested_scope,
            taskDescription: request.task_description,
            diagnostics: { api: 'available', migrationsApplied: migrationCount.count },
          });
          return;
        }
        if (request.requested_scope === 'terminal_diagnostics') {
          const terminals = db.prepare(`
            SELECT
              COUNT(*) AS total,
              SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active,
              SUM(CASE WHEN status = 'revoked' THEN 1 ELSE 0 END) AS revoked
            FROM terminal_registrations WHERE business_id = ?
          `).get(request.business_id) as { total: number; active: number | null; revoked: number | null };
          res.json({
            scope: request.requested_scope,
            taskDescription: request.task_description,
            diagnostics: { terminalCount: terminals.total, active: terminals.active ?? 0, revoked: terminals.revoked ?? 0 },
          });
          return;
        }
        res.json({
          scope: request.requested_scope,
          taskDescription: request.task_description,
          diagnostics: {
            darajaIntegrationEnabled: process.env.MPESA_DARAJA_ENABLED === 'true',
            credentialsConfigured: Boolean(
              process.env.MPESA_CONSUMER_KEY &&
              process.env.MPESA_CONSUMER_SECRET &&
              process.env.MPESA_SHORT_CODE &&
              process.env.MPESA_PASSKEY
            ),
          },
        });
      });

      router.post('/support-access/:requestId/revoke', (req, res) => {
        const requestId = req.params.requestId;
        const row = db.prepare(`
          SELECT id, business_id, status FROM support_access_requests
          WHERE id = ? AND requested_by_user_id = ?
        `).get(requestId, req.authUser!.id) as {
          id: string;
          business_id: string;
          status: string;
        } | undefined;
        if (!row || row.status !== 'approved') {
          res.status(404).json({ error: 'Active support access request not found.' });
          return;
        }
        const now = new Date().toISOString();
        db.prepare(`
          UPDATE support_access_requests SET status = 'revoked', revoked_at = ?, expires_at = ?
          WHERE id = ? AND status = 'approved'
        `).run(now, now, requestId);
        recordSupportAccessAction(db, {
          requestId,
          businessId: row.business_id,
          actorUserId: req.authUser!.id,
          action: 'support_access.revoked_by_requester',
        });
        res.json({ ok: true, status: 'revoked' });
      });

  router.get('/overview', (req, res) => {
    const nowIso = new Date().toISOString();
    const counts = db
      .prepare(`
        SELECT
          (SELECT COUNT(*) FROM businesses) AS total_businesses,
          (SELECT COUNT(*) FROM businesses WHERE is_active = 1) AS active_businesses,
          (SELECT COUNT(*) FROM users) AS total_users,
          (SELECT COUNT(*) FROM user_sessions WHERE revoked_at IS NULL AND expires_at > ?) AS active_sessions
      `)
      .get(nowIso) as {
      total_businesses: number;
      active_businesses: number;
      total_users: number;
      active_sessions: number;
    };

    const businesses = db
      .prepare(`
        SELECT
          b.id,
          b.business_name,
          b.category,
          b.country,
          b.base_currency_code,
          b.is_active,
          b.created_at,
          u.email AS owner_email,
          u.full_name AS owner_name,
          (SELECT COUNT(*) FROM business_members bm WHERE bm.business_id = b.id AND bm.status = 'active') AS member_count,
          (SELECT COUNT(*) FROM branches br WHERE br.business_id = b.id) AS branch_count
        FROM businesses b
        JOIN users u ON u.id = b.owner_user_id
        ORDER BY b.created_at DESC
      `)
      .all() as Array<{
      id: string;
      business_name: string;
      category: string;
      country: string;
      base_currency_code: string;
      is_active: number;
      created_at: string;
      owner_email: string;
      owner_name: string;
      member_count: number;
      branch_count: number;
    }>;

    const plans = db
      .prepare(`
        SELECT id, code, name, description, monthly_price_minor, annual_price_minor,
               currency_code, max_branches, max_staff, max_products, included_modules_json
        FROM subscription_plans
        WHERE is_active = 1 AND code IN ('trial', 'starter', 'pro')
        ORDER BY monthly_price_minor ASC
      `)
      .all() as Array<{
      id: string;
      code: string;
      name: string;
      description: string;
      monthly_price_minor: number;
      annual_price_minor: number;
      currency_code: string;
      max_branches: number;
      max_staff: number;
      max_products: number;
      included_modules_json: string;
    }>;

    const mappedBusinesses = businesses.map((b) => {
      const sub = ensureBusinessSubscription(db, b.id);
      return {
        id: b.id,
        businessName: b.business_name,
        category: b.category,
        country: b.country,
        baseCurrencyCode: b.base_currency_code,
        isActive: b.is_active === 1,
        ownerEmail: b.owner_email,
        ownerName: b.owner_name,
        memberCount: b.member_count,
        branchCount: b.branch_count,
        createdAt: b.created_at,
        subscription: sub
          ? {
              planCode: sub.plan_code,
              planName: sub.plan_name,
              billingCycle: sub.billing_cycle,
              status: sub.status,
              amountMinor: sub.amount_minor,
              currencyCode: sub.currency_code,
              currentPeriodEnd: sub.current_period_end,
            }
          : null,
      };
    });

    const recentLogs = db
      .prepare(`
        SELECT
          a.id,
          a.business_id,
          a.action,
          a.entity_type,
          a.created_at,
          u.email AS actor_email
        FROM audit_logs a
        LEFT JOIN users u ON u.id = a.actor_user_id
        ORDER BY a.created_at DESC
        LIMIT 30
      `)
      .all() as Array<{
      id: string;
      business_id: string | null;
      action: string;
      entity_type: string;
      created_at: string;
      actor_email: string | null;
    }>;

    recordAuditLog(db, {
      businessId: null,
      actorUserId: req.authUser!.id,
      action: 'admin.viewed_platform_overview',
      entityType: 'platform',
    });

    res.json({
      stats: {
        totalBusinesses: counts.total_businesses,
        activeBusinesses: counts.active_businesses,
        totalUsers: counts.total_users,
        activeSessions: counts.active_sessions,
      },
      plans: plans.map((p) => ({
        id: p.id,
        code: p.code,
        name: p.name,
        description: p.description,
        monthlyPriceMinor: p.monthly_price_minor,
        annualPriceMinor: p.annual_price_minor,
        currencyCode: p.currency_code,
        maxBranches: p.max_branches,
        maxStaff: p.max_staff,
        maxProducts: p.max_products,
        includedModules: JSON.parse(p.included_modules_json) as string[],
      })),
      businesses: mappedBusinesses,
      recentLogs: recentLogs.map((l) => ({
        id: l.id,
        businessId: l.business_id,
        action: l.action,
        entityType: l.entity_type,
        actorEmail: l.actor_email ?? 'System',
        createdAt: l.created_at,
      })),
    });
  });

  router.patch('/businesses/:businessId/status', (req, res) => {
    const { businessId } = req.params;
    const isActive = Boolean((req.body as Record<string, unknown> | undefined)?.isActive);

    const existing = db
      .prepare('SELECT id, business_name FROM businesses WHERE id = ?')
      .get(businessId) as { id: string; business_name: string } | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Business not found.' });
      return;
    }

    db.prepare('UPDATE businesses SET is_active = ?, updated_at = ? WHERE id = ?').run(
      isActive ? 1 : 0,
      new Date().toISOString(),
      businessId
    );

    recordAuditLog(db, {
      businessId,
      actorUserId: req.authUser!.id,
      action: isActive ? 'admin.activated_business' : 'admin.suspended_business',
      entityType: 'business',
      entityId: businessId,
      metadata: { businessName: existing.business_name },
    });

    res.json({ ok: true, isActive });
  });

  router.patch('/businesses/:businessId/subscription', (req, res) => {
    const { businessId } = req.params;
    const body = req.body as Record<string, unknown> | undefined;
    const planCode = typeof body?.planCode === 'string' ? body.planCode.trim() : '';
    const billingCycle = body?.billingCycle === 'annual' ? 'annual' : 'monthly';
    const status =
      typeof body?.status === 'string' &&
      ['trialing', 'active', 'past_due', 'suspended', 'cancelled'].includes(body.status)
        ? body.status
        : 'active';
    const paymentRef = typeof body?.paymentRef === 'string' ? body.paymentRef.trim() : '';
    const notes = typeof body?.notes === 'string' ? body.notes.trim() : '';

    const business = db
      .prepare('SELECT id, business_name FROM businesses WHERE id = ?')
      .get(businessId) as { id: string; business_name: string } | undefined;
    if (!business) {
      res.status(404).json({ error: 'Business not found.' });
      return;
    }

    const plan = db
      .prepare(`
        SELECT * FROM subscription_plans
        WHERE code = ? AND is_active = 1 AND code IN ('trial', 'starter', 'pro')
      `)
      .get(planCode) as
      | {
          id: string;
          code: string;
          name: string;
          monthly_price_minor: number;
          annual_price_minor: number;
          currency_code: string;
        }
      | undefined;
    if (!plan) {
      res.status(404).json({ error: 'Subscription plan not found.' });
      return;
    }

    const currentSub = ensureBusinessSubscription(db, businessId);
    const amountMinor =
      billingCycle === 'annual' ? plan.annual_price_minor : plan.monthly_price_minor;
    const now = new Date();
    const nowIso = now.toISOString();
    const days = billingCycle === 'annual' ? 365 : 30;
    const periodEnd = new Date(now.getTime() + days * 86_400_000).toISOString();

    db.exec('BEGIN IMMEDIATE;');
    try {
      db.prepare(`
        UPDATE business_subscriptions
        SET plan_id = ?, billing_cycle = ?, status = ?,
            current_period_start = ?, current_period_end = ?,
            amount_minor = ?, currency_code = ?, last_payment_ref = ?,
            notes = ?, updated_by_user_id = ?, updated_at = ?
        WHERE business_id = ?
      `).run(
        plan.id,
        billingCycle,
        status,
        nowIso,
        periodEnd,
        amountMinor,
        plan.currency_code,
        paymentRef,
        notes,
        req.authUser!.id,
        nowIso,
        businessId
      );

      if (currentSub && status === 'active') {
        const invNum = `INV-${nowIso.slice(2, 10).replace(/-/g, '')}-${Math.random()
          .toString(36)
          .slice(2, 7)
          .toUpperCase()}`;
        db.prepare(`
          INSERT INTO subscription_invoices (
            id, business_id, subscription_id, invoice_number, plan_name,
            amount_minor, currency_code, status, reference_code, issued_at, paid_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, 'paid', ?, ?, ?)
        `).run(
          newId('inv'),
          businessId,
          currentSub.id,
          invNum,
          `${plan.name} (${billingCycle})`,
          amountMinor,
          plan.currency_code,
          paymentRef || invNum,
          nowIso,
          nowIso
        );
      }

      recordAuditLog(db, {
        businessId,
        actorUserId: req.authUser!.id,
        action: 'admin.subscription_updated',
        entityType: 'business_subscription',
        entityId: currentSub?.id ?? businessId,
        metadata: {
          businessName: business.business_name,
          planCode: plan.code,
          billingCycle,
          status,
          amountMinor,
        },
      });

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    res.json({
      ok: true,
      subscription: {
        planCode: plan.code,
        planName: plan.name,
        billingCycle,
        status,
        amountMinor,
        currencyCode: plan.currency_code,
        currentPeriodEnd: periodEnd,
      },
    });
  });

  router.get('/security-audit', (_req, res) => {
    const nowIso = new Date().toISOString();
    const metrics = db
      .prepare(`
        SELECT
          (SELECT COUNT(*) FROM users WHERE is_super_admin = 1 AND is_active = 1) AS super_admin_count,
          (SELECT COUNT(*) FROM user_sessions WHERE revoked_at IS NULL AND expires_at > ?) AS active_sessions,
          (SELECT COUNT(*) FROM user_sessions WHERE revoked_at IS NOT NULL) AS revoked_sessions,
          (SELECT COUNT(*) FROM login_attempts WHERE locked_until IS NOT NULL AND locked_until > ?) AS locked_accounts,
          (SELECT COUNT(*) FROM backup_snapshots) AS backup_snapshots_count,
          (SELECT COUNT(*) FROM sync_queue WHERE sync_status = 'conflict') AS sync_conflicts_count,
          (SELECT COUNT(*) FROM schema_migrations) AS migrations_applied
      `)
      .get(nowIso, nowIso) as {
      super_admin_count: number;
      active_sessions: number;
      revoked_sessions: number;
      locked_accounts: number;
      backup_snapshots_count: number;
      sync_conflicts_count: number;
      migrations_applied: number;
    };

    const securityEvents = db
      .prepare(`
        SELECT a.id, a.business_id, a.action, a.entity_type, a.created_at, u.email AS actor_email
        FROM audit_logs a
        LEFT JOIN users u ON u.id = a.actor_user_id
        WHERE a.action LIKE 'auth.%' OR a.action LIKE 'admin.%' OR a.action LIKE 'backup.%' OR a.action LIKE 'member.%'
        ORDER BY a.created_at DESC
        LIMIT 30
      `)
      .all() as Array<{
      id: string;
      business_id: string | null;
      action: string;
      entity_type: string;
      created_at: string;
      actor_email: string | null;
    }>;

    res.json({
      posture: {
        passwordHashing: 'scrypt + 16-byte per-user salt (timingSafeEqual)',
        sessionIsolation: 'Server-hashed bearer tokens with idle & expiry checks',
        tenantIsolation: 'Strict business_id query scoping + PostgreSQL RLS migrations (001–005)',
        superAdminCount: metrics.super_admin_count,
        activeSessions: metrics.active_sessions,
        revokedSessions: metrics.revoked_sessions,
        lockedAccounts: metrics.locked_accounts,
        backupSnapshotsCount: metrics.backup_snapshots_count,
        syncConflictsCount: metrics.sync_conflicts_count,
        migrationsApplied: metrics.migrations_applied,
      },
      events: securityEvents.map((e) => ({
        id: e.id,
        businessId: e.business_id,
        action: e.action,
        entityType: e.entity_type,
        actorEmail: e.actor_email ?? 'System',
        createdAt: e.created_at,
      })),
    });
  });

  return router;
}
