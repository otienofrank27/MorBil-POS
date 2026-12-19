import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { ALL_PERMISSIONS } from '../database/sqlite.ts';
import { createAuthMiddleware } from '../middleware/authMiddleware.ts';
import { recordAuditLog } from '../services/auditService.ts';
import { getUserBusinesses } from '../services/businessQueryService.ts';
import { recordSupportAccessAction } from '../services/supportAccessService.ts';
import {
  generateOpaqueToken,
  hashPassword,
  hashToken,
  isValidEmail,
  newId,
  validatePasswordStrength,
  verifyPassword,
} from '../services/security.ts';
import type { PermissionKey } from '../types.ts';

const VALID_PERMISSION_KEYS = new Set<string>(ALL_PERMISSIONS.map((p) => p.key));

export function createBusinessRouter(db: DatabaseSync): Router {
  const router = Router();
  const {
    requireAuth,
    requireBusinessAdmin,
    requireActiveBusinessAdmin,
    requireBusinessPermission,
  } = createAuthMiddleware(db);

  router.use(requireAuth);

  router.get(
    '/:businessId/support-access-requests',
    requireBusinessPermission('change_business_settings'),
    requireBusinessAdmin,
    (req, res) => {
      const { businessId } = req.params;
      const now = new Date().toISOString();
      db.prepare(`
        UPDATE support_access_requests SET status = 'expired'
        WHERE business_id = ? AND status IN ('pending', 'approved') AND expires_at <= ?
      `).run(businessId, now);
      const rows = db.prepare(`
        SELECT r.id, r.requested_scope, r.task_description, r.status, r.expires_at,
               r.created_at, r.approved_at, u.full_name AS requester_name, u.email AS requester_email
        FROM support_access_requests r
        JOIN users u ON u.id = r.requested_by_user_id
        WHERE r.business_id = ?
        ORDER BY r.created_at DESC LIMIT 50
      `).all(businessId) as Array<{
        id: string;
        requested_scope: string;
        task_description: string;
        status: string;
        expires_at: string | null;
        created_at: string;
        approved_at: string | null;
        requester_name: string;
        requester_email: string;
      }>;
      for (const row of rows) {
        recordSupportAccessAction(db, {
          requestId: row.id,
          businessId,
          actorUserId: req.authUser!.id,
          action: 'support_access.owner_viewed_request',
        });
      }
      res.json({
        requests: rows.map((row) => ({
          id: row.id,
          scope: row.requested_scope,
          taskDescription: row.task_description,
          status: row.status,
          expiresAt: row.expires_at,
          createdAt: row.created_at,
          approvedAt: row.approved_at,
          requesterName: row.requester_name,
          requesterEmail: row.requester_email,
        })),
      });
    }
  );

  router.patch(
    '/:businessId/support-access-requests/:requestId',
    requireBusinessPermission('change_business_settings'),
    requireBusinessAdmin,
    (req, res) => {
      const { businessId, requestId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const decision = typeof body?.decision === 'string' ? body.decision : '';
      const durationMinutes = Number(body?.durationMinutes ?? 30);
      if (!['approve', 'deny', 'revoke'].includes(decision)) {
        res.status(400).json({ error: 'Choose approve, deny, or revoke.' });
        return;
      }
      const row = db.prepare(`
        SELECT id, status, expires_at, requested_scope
        FROM support_access_requests WHERE id = ? AND business_id = ?
      `).get(requestId, businessId) as {
        id: string;
        status: string;
        expires_at: string | null;
        requested_scope: string;
      } | undefined;
      if (!row) {
        res.status(404).json({ error: 'Support request not found for this business.' });
        return;
      }
      const now = new Date().toISOString();
      if (decision === 'approve') {
        if (
          row.status !== 'pending' ||
          !row.expires_at ||
          new Date(row.expires_at).getTime() <= Date.now() ||
          !Number.isInteger(durationMinutes) ||
          durationMinutes < 5 ||
          durationMinutes > 60
        ) {
          res.status(409).json({ error: 'Request expired or invalid; access may be approved for 5–60 minutes.' });
          return;
        }
        const accessExpiresAt = new Date(Date.now() + durationMinutes * 60_000).toISOString();
        db.prepare(`
          UPDATE support_access_requests
          SET status = 'approved', expires_at = ?, approved_by_user_id = ?, approved_at = ?
          WHERE id = ? AND business_id = ? AND status = 'pending'
        `).run(accessExpiresAt, req.authUser!.id, now, requestId, businessId);
        recordSupportAccessAction(db, {
          requestId,
          businessId,
          actorUserId: req.authUser!.id,
          action: 'support_access.approved_by_business',
          metadata: { scope: row.requested_scope, durationMinutes },
        });
        recordAuditLog(db, {
          businessId,
          actorUserId: req.authUser!.id,
          action: 'business.support_access_approved',
          entityType: 'support_access_request',
          entityId: requestId,
          metadata: { scope: row.requested_scope, durationMinutes },
        });
        res.json({ ok: true, status: 'approved', expiresAt: accessExpiresAt });
        return;
      }
      if (decision === 'deny' && row.status !== 'pending') {
        res.status(409).json({ error: 'Only pending support requests can be denied.' });
        return;
      }
      if (decision === 'revoke' && row.status !== 'approved') {
        res.status(409).json({ error: 'Only active approved support access can be revoked.' });
        return;
      }
      const nextStatus = decision === 'deny' ? 'denied' : 'revoked';
      db.prepare(`
        UPDATE support_access_requests
        SET status = ?, expires_at = ?, revoked_at = ?,
            approved_by_user_id = CASE WHEN ? = 'denied' THEN ? ELSE approved_by_user_id END,
            approved_at = CASE WHEN ? = 'denied' THEN ? ELSE approved_at END
        WHERE id = ? AND business_id = ?
      `).run(
        nextStatus,
        now,
        decision === 'revoke' ? now : null,
        nextStatus,
        req.authUser!.id,
        nextStatus,
        now,
        requestId,
        businessId
      );
      recordSupportAccessAction(db, {
        requestId,
        businessId,
        actorUserId: req.authUser!.id,
        action: decision === 'deny'
          ? 'support_access.denied_by_business'
          : 'support_access.revoked_by_business',
        metadata: { scope: row.requested_scope },
      });
      recordAuditLog(db, {
        businessId,
        actorUserId: req.authUser!.id,
        action: `business.support_access_${decision === 'deny' ? 'denied' : 'revoked'}`,
        entityType: 'support_access_request',
        entityId: requestId,
      });
      res.json({ ok: true, status: nextStatus });
    }
  );

  router.get('/', (req, res) => {
    const businesses = getUserBusinesses(db, req.authUser!.id);
    res.json({ businesses });
  });

  router.post(
    '/:businessId/branches/:branchId/terminal-pair',
    requireBusinessPermission('change_business_settings'),
    requireBusinessAdmin,
    (req, res) => {
      const { businessId, branchId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const terminalLabel =
        typeof body?.terminalLabel === 'string' ? body.terminalLabel.trim() : '';
      if (terminalLabel.length > 80 || /[\u0000-\u001f]/.test(terminalLabel)) {
        res.status(400).json({ error: 'Terminal label must be at most 80 printable characters.' });
        return;
      }
      const branch = db
        .prepare('SELECT branch_name FROM branches WHERE id = ? AND business_id = ? AND is_active = 1')
        .get(branchId, businessId) as { branch_name: string } | undefined;
      if (!branch) {
        res.status(404).json({ error: 'Active branch not found in this business.' });
        return;
      }

      const token = generateOpaqueToken();
      const now = new Date().toISOString();
      db.exec('BEGIN IMMEDIATE;');
      try {
        db.prepare(`
          UPDATE terminal_pairings
          SET is_active = 0, revoked_at = ?
          WHERE business_id = ? AND branch_id = ? AND is_active = 1
        `).run(now, businessId, branchId);
        db.prepare(`
          UPDATE terminal_registrations
          SET status = 'revoked', revoked_at = ?
          WHERE business_id = ? AND branch_id = ? AND status = 'active'
        `).run(now, businessId, branchId);
        const pairingId = newId('trm');
        db.prepare(`
          INSERT INTO terminal_pairings (
            id, business_id, branch_id, token_hash, is_active, created_by_user_id, created_at
          ) VALUES (?, ?, ?, ?, 1, ?, ?)
        `).run(pairingId, businessId, branchId, hashToken(token), req.authUser!.id, now);
        const registrationId = newId('reg');
        const label = terminalLabel || `Counter - ${branch.branch_name}`;
        db.prepare(`
          INSERT INTO terminal_registrations (
            id, business_id, branch_id, pairing_id, terminal_label, status,
            registered_by_user_id, registered_at
          ) VALUES (?, ?, ?, ?, ?, 'active', ?, ?)
        `).run(registrationId, businessId, branchId, pairingId, label, req.authUser!.id, now);
        recordAuditLog(db, {
          businessId,
          actorUserId: req.authUser!.id,
          action: 'terminal.paired',
          entityType: 'terminal_registration',
          entityId: registrationId,
          metadata: { pairingId, branchId, branchName: branch.branch_name, terminalLabel: label },
        });
        db.exec('COMMIT;');
        res.status(201).json({
          registrationId,
          pairingId,
          pairingToken: token,
          businessId,
          branchId,
          branchName: branch.branch_name,
          terminalLabel: label,
          pairedAt: now,
        });
      } catch (error) {
        db.exec('ROLLBACK;');
        throw error;
      }
    }
  );

  router.get(
    '/:businessId/terminal-registrations',
    requireBusinessPermission('change_business_settings'),
    requireBusinessAdmin,
    (req, res) => {
      const { businessId } = req.params;
      const rows = db.prepare(`
        SELECT tr.id, tr.branch_id, br.branch_name, tr.pairing_id, tr.terminal_label,
               tr.status, tr.registered_at, tr.revoked_at, u.full_name AS registered_by
        FROM terminal_registrations tr
        JOIN branches br ON br.id = tr.branch_id AND br.business_id = tr.business_id
        LEFT JOIN users u ON u.id = tr.registered_by_user_id
        WHERE tr.business_id = ?
        ORDER BY tr.registered_at DESC
      `).all(businessId) as Array<{
        id: string;
        branch_id: string;
        branch_name: string;
        pairing_id: string;
        terminal_label: string;
        status: 'active' | 'revoked';
        registered_at: string;
        revoked_at: string | null;
        registered_by: string | null;
      }>;
      res.json({
        registrations: rows.map((row) => ({
          id: row.id,
          branchId: row.branch_id,
          branchName: row.branch_name,
          pairingId: row.pairing_id,
          terminalLabel: row.terminal_label,
          status: row.status,
          registeredAt: row.registered_at,
          revokedAt: row.revoked_at,
          registeredBy: row.registered_by ?? 'Former staff member',
        })),
      });
    }
  );

  router.delete(
    '/:businessId/branches/:branchId/terminal-pair',
    requireBusinessPermission('change_business_settings'),
    requireBusinessAdmin,
    (req, res) => {
      const { businessId, branchId } = req.params;
      const now = new Date().toISOString();
      db.exec('BEGIN IMMEDIATE;');
      try {
        const activePairing = db.prepare(`
          SELECT id FROM terminal_pairings
          WHERE business_id = ? AND branch_id = ? AND is_active = 1
        `).get(businessId, branchId) as { id: string } | undefined;
        if (!activePairing) {
          db.exec('ROLLBACK;');
          res.status(404).json({ error: 'No active terminal pairing exists for this branch.' });
          return;
        }
        db.prepare(`
          UPDATE terminal_pairings SET is_active = 0, revoked_at = ? WHERE id = ?
        `).run(now, activePairing.id);
        db.prepare(`
          UPDATE terminal_registrations SET status = 'revoked', revoked_at = ?
          WHERE pairing_id = ? AND status = 'active'
        `).run(now, activePairing.id);
        recordAuditLog(db, {
          businessId,
          actorUserId: req.authUser!.id,
          action: 'terminal.unpaired',
          entityType: 'terminal_registration',
          entityId: activePairing.id,
          metadata: { branchId },
        });
        db.exec('COMMIT;');
        res.json({ ok: true });
      } catch (error) {
        db.exec('ROLLBACK;');
        throw error;
      }
    }
  );

  router.post('/', requireActiveBusinessAdmin, (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    const businessName =
      typeof body?.businessName === 'string' ? body.businessName.trim() : '';
    const category = typeof body?.category === 'string' ? body.category.trim() : 'retail';
    const customCategoryLabel =
      typeof body?.customCategoryLabel === 'string' ? body.customCategoryLabel.trim() : '';
    const branchName =
      typeof body?.branchName === 'string' ? body.branchName.trim() : 'Main Branch';
    const country = typeof body?.country === 'string' ? body.country.trim() : '';
    const baseCurrencyCode =
      typeof body?.baseCurrencyCode === 'string'
        ? body.baseCurrencyCode.trim().toUpperCase()
        : 'USD';
    const enabledModules = Array.isArray(body?.enabledModules)
      ? body.enabledModules.filter((m): m is string => typeof m === 'string')
      : ['retail_pos'];

    if (businessName.length < 2 || branchName.length < 2 || country.length < 2) {
      res.status(400).json({ error: 'Business name, primary branch, and country are required.' });
      return;
    }
    if (!/^[A-Z]{3}$/.test(baseCurrencyCode)) {
      res.status(400).json({ error: 'Base currency must be a 3-letter ISO 4217 code.' });
      return;
    }

    const now = new Date().toISOString();
    const businessId = newId('biz');
    const branchId = newId('brn');
    const memberId = newId('mbr');

    db.exec('BEGIN IMMEDIATE;');
    try {
      db.prepare(`
        INSERT INTO businesses (
          id, owner_user_id, business_name, category, custom_category_label, country,
          base_currency_code, accepted_currency_codes, enabled_modules, is_active, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      `).run(
        businessId,
        req.authUser!.id,
        businessName,
        category,
        category === 'other' ? customCategoryLabel : '',
        country,
        baseCurrencyCode,
        JSON.stringify([baseCurrencyCode]),
        JSON.stringify(enabledModules),
        now,
        now
      );

      db.prepare(`
        INSERT INTO branches (id, business_id, branch_name, is_primary, is_active, created_at)
        VALUES (?, ?, ?, 1, 1, ?)
      `).run(branchId, businessId, branchName, now);

      db.prepare(`
        INSERT INTO business_members (id, business_id, user_id, role_id, branch_id, status, created_at, updated_at)
        VALUES (?, ?, ?, 'role_business_owner', ?, 'active', ?, ?)
      `).run(memberId, businessId, req.authUser!.id, branchId, now, now);

      recordAuditLog(db, {
        businessId,
        actorUserId: req.authUser!.id,
        action: 'business.created',
        entityType: 'business',
        entityId: businessId,
        metadata: { businessName, category, baseCurrencyCode },
      });

      db.exec('COMMIT;');
    } catch (error) {
      db.exec('ROLLBACK;');
      throw error;
    }

    const businesses = getUserBusinesses(db, req.authUser!.id);
    const created = businesses.find((b) => b.businessId === businessId);
    res.status(201).json({ business: created, businesses });
  });

  router.patch(
    '/:businessId',
    requireBusinessPermission('change_business_settings'),
    requireBusinessAdmin,
    (req, res) => {
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      if (!body) {
        res.status(400).json({ error: 'Invalid request body.' });
        return;
      }

      const current = db
        .prepare('SELECT * FROM businesses WHERE id = ?')
        .get(businessId) as Record<string, unknown> | undefined;

      if (!current) {
        res.status(404).json({ error: 'Business not found.' });
        return;
      }

      const businessName =
        typeof body.businessName === 'string'
          ? body.businessName.trim()
          : String(current.business_name);
      const category =
        typeof body.category === 'string' ? body.category.trim() : String(current.category);
      const customCategoryLabel =
        typeof body.customCategoryLabel === 'string'
          ? body.customCategoryLabel.trim()
          : String(current.custom_category_label);
      const country =
        typeof body.country === 'string' ? body.country.trim() : String(current.country);
      const address =
        typeof body.address === 'string' ? body.address.trim() : String(current.address);
      const phone = typeof body.phone === 'string' ? body.phone.trim() : String(current.phone);
      const email = typeof body.email === 'string' ? body.email.trim() : String(current.email);
      const taxId = typeof body.taxId === 'string' ? body.taxId.trim() : String(current.tax_id);
      const receiptFooter =
        typeof body.receiptFooter === 'string'
          ? body.receiptFooter.trim()
          : String(current.receipt_footer);
      const baseCurrencyCode =
        typeof body.baseCurrencyCode === 'string'
          ? body.baseCurrencyCode.trim().toUpperCase()
          : String(current.base_currency_code);
      const acceptedCurrencyCodes = Array.isArray(body.acceptedCurrencyCodes)
        ? Array.from(
            new Set([
              baseCurrencyCode,
              ...body.acceptedCurrencyCodes.filter(
                (c): c is string => typeof c === 'string' && /^[A-Z]{3}$/.test(c)
              ),
            ])
          )
        : (JSON.parse(String(current.accepted_currency_codes)) as string[]);
      const enabledModules = Array.isArray(body.enabledModules)
        ? body.enabledModules.filter((m): m is string => typeof m === 'string')
        : (JSON.parse(String(current.enabled_modules)) as string[]);

      if (businessName.length < 2 || country.length < 2) {
        res.status(400).json({ error: 'Business name and country are required.' });
        return;
      }
      if (!/^[A-Z]{3}$/.test(baseCurrencyCode)) {
        res.status(400).json({ error: 'Invalid ISO 4217 currency code.' });
        return;
      }
      if (email && !isValidEmail(email)) {
        res.status(400).json({ error: 'Invalid business email address.' });
        return;
      }

      const now = new Date().toISOString();
      db.prepare(`
        UPDATE businesses
        SET business_name = ?, category = ?, custom_category_label = ?, country = ?,
            address = ?, phone = ?, email = ?, tax_id = ?, receipt_footer = ?,
            base_currency_code = ?, accepted_currency_codes = ?, enabled_modules = ?, updated_at = ?
        WHERE id = ?
      `).run(
        businessName,
        category,
        category === 'other' ? customCategoryLabel : '',
        country,
        address,
        phone,
        email,
        taxId,
        receiptFooter,
        baseCurrencyCode,
        JSON.stringify(acceptedCurrencyCodes),
        JSON.stringify(enabledModules),
        now,
        businessId
      );

      recordAuditLog(db, {
        businessId,
        actorUserId: req.authUser!.id,
        action: 'business.updated_settings',
        entityType: 'business',
        entityId: businessId,
        metadata: { baseCurrencyCode, category },
      });

      const businesses = getUserBusinesses(db, req.authUser!.id);
      const updated = businesses.find((b) => b.businessId === businessId);
      res.json({ business: updated, businesses });
    }
  );

  router.post(
    '/:businessId/branches',
    requireBusinessPermission('change_business_settings'),
    requireBusinessAdmin,
    (req, res) => {
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const branchName =
        typeof body?.branchName === 'string' ? body.branchName.trim() : '';
      const address = typeof body?.address === 'string' ? body.address.trim() : '';
      const phone = typeof body?.phone === 'string' ? body.phone.trim() : '';

      if (branchName.length < 2) {
        res.status(400).json({ error: 'Branch name must be at least 2 characters.' });
        return;
      }

      const branchId = newId('brn');
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO branches (id, business_id, branch_name, address, phone, is_primary, is_active, created_at)
        VALUES (?, ?, ?, ?, ?, 0, 1, ?)
      `).run(branchId, businessId, branchName, address, phone, now);

      recordAuditLog(db, {
        businessId,
        actorUserId: req.authUser!.id,
        action: 'branch.created',
        entityType: 'branch',
        entityId: branchId,
        metadata: { branchName },
      });

      const businesses = getUserBusinesses(db, req.authUser!.id);
      res.status(201).json({ branchId, businesses });
    }
  );

  router.patch(
    '/:businessId/branches/:branchId',
    requireBusinessPermission('change_business_settings'),
    requireBusinessAdmin,
    (req, res) => {
      const { businessId, branchId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;

      const current = db
        .prepare('SELECT * FROM branches WHERE id = ? AND business_id = ?')
        .get(branchId, businessId) as
        | {
            id: string;
            branch_name: string;
            address: string;
            phone: string;
            manager_user_id: string | null;
            is_active: number;
            is_primary: number;
          }
        | undefined;

      if (!current) {
        res.status(404).json({ error: 'Branch not found in this business.' });
        return;
      }

      const branchName =
        typeof body?.branchName === 'string' ? body.branchName.trim() : current.branch_name;
      const address =
        typeof body?.address === 'string' ? body.address.trim() : current.address;
      const phone = typeof body?.phone === 'string' ? body.phone.trim() : current.phone;
      const managerUserId =
        body?.managerUserId === null
          ? null
          : typeof body?.managerUserId === 'string'
            ? body.managerUserId.trim() || null
            : current.manager_user_id;
      const isActive =
        typeof body?.isActive === 'boolean' ? (body.isActive ? 1 : 0) : current.is_active;

      if (branchName.length < 2) {
        res.status(400).json({ error: 'Branch name must be at least 2 characters.' });
        return;
      }
      if (current.is_primary === 1 && isActive === 0) {
        res.status(400).json({ error: 'Primary branch cannot be deactivated.' });
        return;
      }
      if (managerUserId) {
        const mgr = db
          .prepare("SELECT id FROM business_members WHERE business_id = ? AND user_id = ? AND status = 'active'")
          .get(businessId, managerUserId);
        if (!mgr) {
          res.status(400).json({ error: 'Selected branch manager must be an active member of this business.' });
          return;
        }
      }

      db.prepare(`
        UPDATE branches
        SET branch_name = ?, address = ?, phone = ?, manager_user_id = ?, is_active = ?
        WHERE id = ? AND business_id = ?
      `).run(branchName, address, phone, managerUserId, isActive, branchId, businessId);

      recordAuditLog(db, {
        businessId,
        actorUserId: req.authUser!.id,
        action: 'branch.updated',
        entityType: 'branch',
        entityId: branchId,
        metadata: { branchName, managerUserId, isActive: isActive === 1 },
      });

      const businesses = getUserBusinesses(db, req.authUser!.id);
      res.json({ ok: true, businesses });
    }
  );

  router.get('/:businessId/roles', requireBusinessPermission('view_records'), requireBusinessAdmin, (req, res) => {
    const { businessId } = req.params;
    const roleRows = db
      .prepare(`
        SELECT id, business_id, slug, name, description, is_system, created_at
        FROM roles
        WHERE (business_id IS NULL AND slug != 'super_administrator') OR business_id = ?
        ORDER BY is_system DESC, name ASC
      `)
      .all(businessId) as Array<{
      id: string;
      business_id: string | null;
      slug: string;
      name: string;
      description: string;
      is_system: number;
      created_at: string;
    }>;

    const permStmt = db.prepare('SELECT permission_key FROM role_permissions WHERE role_id = ?');
    const roles = roleRows.map((role) => ({
      id: role.id,
      businessId: role.business_id,
      slug: role.slug,
      name: role.name,
      description: role.description,
      isSystem: role.is_system === 1,
      permissions: (permStmt.all(role.id) as Array<{ permission_key: PermissionKey }>).map(
        (p) => p.permission_key
      ),
      createdAt: role.created_at,
    }));

    res.json({
      roles,
      availablePermissions: ALL_PERMISSIONS,
    });
  });

  router.post(
    '/:businessId/roles',
    requireBusinessPermission('manage_employees'),
    requireBusinessAdmin,
    (req, res) => {
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const name = typeof body?.name === 'string' ? body.name.trim() : '';
      const description =
        typeof body?.description === 'string' ? body.description.trim() : '';
      const rawPerms = Array.isArray(body?.permissions) ? body.permissions : [];
      const permissions = Array.from(
        new Set(
          rawPerms.filter(
            (p): p is PermissionKey => typeof p === 'string' && VALID_PERMISSION_KEYS.has(p)
          )
        )
      );

      if (name.length < 2) {
        res.status(400).json({ error: 'Role name must be at least 2 characters.' });
        return;
      }
      if (permissions.length === 0) {
        res.status(400).json({ error: 'Select at least one permission for the custom role.' });
        return;
      }

      const slug = name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '');

      const duplicate = db
        .prepare('SELECT id FROM roles WHERE (business_id = ? OR business_id IS NULL) AND slug = ?')
        .get(businessId, slug);

      if (duplicate) {
        res.status(409).json({ error: 'A role with this name already exists.' });
        return;
      }

      const roleId = newId('rol');
      const now = new Date().toISOString();

      db.exec('BEGIN IMMEDIATE;');
      try {
        db.prepare(`
          INSERT INTO roles (id, business_id, slug, name, description, is_system, created_at)
          VALUES (?, ?, ?, ?, ?, 0, ?)
        `).run(roleId, businessId, slug, name, description, now);

        const insertPerm = db.prepare(
          'INSERT INTO role_permissions (role_id, permission_key) VALUES (?, ?)'
        );
        for (const perm of permissions) {
          insertPerm.run(roleId, perm);
        }

        recordAuditLog(db, {
          businessId,
          actorUserId: req.authUser!.id,
          action: 'role.custom_created',
          entityType: 'role',
          entityId: roleId,
          metadata: { name, permissions },
        });

        db.exec('COMMIT;');
      } catch (error) {
        db.exec('ROLLBACK;');
        throw error;
      }

      res.status(201).json({
        role: {
          id: roleId,
          businessId,
          slug,
          name,
          description,
          isSystem: false,
          permissions,
          createdAt: now,
        },
      });
    }
  );

  router.delete(
    '/:businessId/roles/:roleId',
    requireBusinessPermission('manage_employees'),
    requireBusinessAdmin,
    (req, res) => {
      const { businessId, roleId } = req.params;
      const role = db
        .prepare('SELECT id, business_id, is_system, name FROM roles WHERE id = ?')
        .get(roleId) as
        | { id: string; business_id: string | null; is_system: number; name: string }
        | undefined;

      if (!role || role.business_id !== businessId) {
        res.status(404).json({ error: 'Custom role not found in this business.' });
        return;
      }
      if (role.is_system === 1) {
        res.status(403).json({ error: 'System roles cannot be deleted.' });
        return;
      }

      const assigned = db
        .prepare('SELECT COUNT(*) AS count FROM business_members WHERE role_id = ?')
        .get(roleId) as { count: number };

      if (assigned.count > 0) {
        res.status(409).json({
          error: 'Reassign employees using this role before deleting it.',
        });
        return;
      }

      db.prepare('DELETE FROM roles WHERE id = ? AND business_id = ?').run(roleId, businessId);
      recordAuditLog(db, {
        businessId,
        actorUserId: req.authUser!.id,
        action: 'role.custom_deleted',
        entityType: 'role',
        entityId: roleId,
        metadata: { name: role.name },
      });

      res.json({ ok: true });
    }
  );

  router.get('/:businessId/members', requireBusinessPermission('view_records'), requireBusinessAdmin, (req, res) => {
    const { businessId } = req.params;
    const rows = db
      .prepare(`
        SELECT
          bm.id AS member_id,
          bm.user_id,
          bm.role_id,
          bm.branch_id,
          bm.status,
          bm.created_at,
          u.email,
          u.username,
          u.full_name,
          r.name AS role_name,
          r.slug AS role_slug,
          br.branch_name
        FROM business_members bm
        JOIN users u ON u.id = bm.user_id
        JOIN roles r ON r.id = bm.role_id
        LEFT JOIN branches br ON br.id = bm.branch_id
        WHERE bm.business_id = ?
        ORDER BY bm.created_at ASC
      `)
      .all(businessId) as Array<{
      member_id: string;
      user_id: string;
      role_id: string;
      branch_id: string | null;
      status: 'active' | 'suspended';
      created_at: string;
      email: string;
      username: string | null;
      full_name: string;
      role_name: string;
      role_slug: string;
      branch_name: string | null;
    }>;

    res.json({
      members: rows.map((r) => ({
        memberId: r.member_id,
        userId: r.user_id,
        email: r.email,
        username: r.username ?? r.email,
        fullName: r.full_name,
        roleId: r.role_id,
        roleSlug: r.role_slug,
        roleName: r.role_name,
        branchId: r.branch_id,
        branchName: r.branch_name ?? 'All / Unassigned',
        status: r.status,
        createdAt: r.created_at,
      })),
    });
  });

  router.post(
    '/:businessId/members',
    requireBusinessPermission('manage_employees'),
    requireBusinessAdmin,
    (req, res) => {
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
      const username = typeof body?.username === 'string'
        ? body.username.trim().toLowerCase()
        : email;
      const fullName = typeof body?.fullName === 'string' ? body.fullName.trim() : '';
      const password = typeof body?.password === 'string' ? body.password : '';
      const pin = typeof body?.pin === 'string' ? body.pin : '';
      const roleId = typeof body?.roleId === 'string' ? body.roleId.trim() : '';
      const branchId = typeof body?.branchId === 'string' ? body.branchId.trim() : null;
      const status = body?.status === 'suspended' ? 'suspended' : 'active';

      if (!isValidEmail(email) || fullName.length < 2) {
        res.status(400).json({ error: 'Valid staff email and full name are required.' });
        return;
      }
      if (!/^[a-z0-9][a-z0-9._-]{2,63}$/.test(username) && !isValidEmail(username)) {
        res.status(400).json({ error: 'Username must be 3-64 letters, numbers, dots, underscores, or hyphens.' });
        return;
      }
      if (!/^\d{4}$/.test(pin)) {
        res.status(400).json({ error: 'Staff PIN must contain exactly four digits.' });
        return;
      }
      const pwdErr = validatePasswordStrength(password);
      if (pwdErr) {
        res.status(400).json({ error: pwdErr });
        return;
      }
      if (!isPinUniqueInBusiness(db, businessId, pin)) {
        res.status(409).json({ error: 'This PIN is already assigned to a staff account.' });
        return;
      }

      const role = db
        .prepare('SELECT id, business_id, slug, name FROM roles WHERE id = ?')
        .get(roleId) as
        | { id: string; business_id: string | null; slug: string; name: string }
        | undefined;

      if (
        !role ||
        !['business_administrator', 'cashier'].includes(role.slug) ||
        (role.business_id !== null && role.business_id !== businessId)
      ) {
        res.status(400).json({ error: 'Staff role must be Admin or Cashier.' });
        return;
      }

      if (branchId) {
        const validBranch = db
          .prepare('SELECT id FROM branches WHERE id = ? AND business_id = ?')
          .get(branchId, businessId);
        if (!validBranch) {
          res.status(400).json({ error: 'Selected branch does not belong to this business.' });
          return;
        }
      }

      const existingUser = db
        .prepare('SELECT id FROM users WHERE lower(email) = ? OR lower(username) = ?')
        .get(email, username) as { id: string } | undefined;
      if (existingUser) {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }

      const now = new Date().toISOString();
      const targetUserId = newId('usr');
      const { hash, salt } = hashPassword(password);
      const { hash: pinHash, salt: pinSalt } = hashPassword(pin);

      db.exec('BEGIN IMMEDIATE;');
      try {
        if (!isPinUniqueInBusiness(db, businessId, pin)) {
          db.exec('ROLLBACK;');
          res.status(409).json({ error: 'This PIN is already assigned to a staff account.' });
          return;
        }
        db.prepare(`
          INSERT INTO users (
            id, email, username, full_name, password_hash, password_salt, pin_hash, pin_salt,
            is_super_admin, is_active, created_at, updated_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
        `).run(targetUserId, email, username, fullName, hash, salt, pinHash, pinSalt, status === 'active' ? 1 : 0, now, now);

        const alreadyMember = db
          .prepare('SELECT id FROM business_members WHERE business_id = ? AND user_id = ?')
          .get(businessId, targetUserId);

        if (alreadyMember) {
          db.exec('ROLLBACK;');
          res.status(409).json({ error: 'This user is already a member of this business.' });
          return;
        }

        const memberId = newId('mbr');
        db.prepare(`
          INSERT INTO business_members (id, business_id, user_id, role_id, branch_id, status, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(memberId, businessId, targetUserId, roleId, branchId, status, now, now);

        recordAuditLog(db, {
          businessId,
          actorUserId: req.authUser!.id,
          action: 'member.added',
          entityType: 'business_member',
          entityId: memberId,
          metadata: { email, username, roleName: role.name, status },
        });

        db.exec('COMMIT;');
        res.status(201).json({ memberId, userId: targetUserId });
      } catch (error) {
        db.exec('ROLLBACK;');
        throw error;
      }
    }
  );

  router.patch(
    '/:businessId/members/:memberId',
    requireBusinessPermission('manage_employees'),
    requireBusinessAdmin,
    (req, res) => {
      const { businessId, memberId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;

      const member = db
        .prepare(`
          SELECT
            bm.id,
            bm.user_id,
            bm.role_id,
            bm.branch_id,
            bm.status,
            u.email,
            u.username,
            u.full_name,
            r.slug AS target_role_slug,
            u.is_super_admin AS target_is_super_admin
          FROM business_members bm
          JOIN roles r ON r.id = bm.role_id
          JOIN users u ON u.id = bm.user_id
          WHERE bm.id = ? AND bm.business_id = ?
        `)
        .get(memberId, businessId) as
        | {
            id: string;
            user_id: string;
            role_id: string;
            branch_id: string | null;
            status: string;
            email: string;
            username: string | null;
            full_name: string;
            target_role_slug: string;
            target_is_super_admin: number;
          }
        | undefined;

      if (!member) {
        res.status(404).json({ error: 'Staff member not found in this business.' });
        return;
      }

      const callerIsOwnerOrAdmin =
        req.authUser!.isSuperAdmin || req.businessContext?.roleSlug === 'business_owner';

      if (
        !callerIsOwnerOrAdmin &&
        (member.target_is_super_admin === 1 || member.target_role_slug === 'business_owner')
      ) {
        res.status(403).json({
          error: 'Only a Business Owner or Super Administrator can modify an owner or administrator account.',
        });
        return;
      }

      const nextStatus =
        body?.status === 'active' || body?.status === 'suspended' ? body.status : member.status;
      const nextRoleId =
        typeof body?.roleId === 'string' && body.roleId.trim()
          ? body.roleId.trim()
          : member.role_id;
      const nextBranchId =
        body?.branchId === null
          ? null
          : typeof body?.branchId === 'string'
            ? body.branchId.trim() || null
            : member.branch_id;
      const pin = typeof body?.pin === 'string' ? body.pin : null;
      const nextEmail =
        typeof body?.email === 'string' ? body.email.trim().toLowerCase() : member.email;
      const nextUsername =
        typeof body?.username === 'string'
          ? body.username.trim().toLowerCase() || nextEmail
          : member.username ?? member.email;
      const nextFullName =
        typeof body?.fullName === 'string' ? body.fullName.trim() : member.full_name;

      if (member.user_id === req.authUser!.id && nextStatus === 'suspended') {
        res.status(400).json({ error: 'You cannot suspend your own active membership.' });
        return;
      }
      if (pin !== null && !/^\d{4}$/.test(pin)) {
        res.status(400).json({ error: 'Staff PIN must contain exactly four digits.' });
        return;
      }
      if (pin !== null && !isPinUniqueInBusiness(db, businessId, pin, member.user_id)) {
        res.status(409).json({ error: 'This PIN is already assigned to an active staff account.' });
        return;
      }
      if (!isValidEmail(nextEmail) || nextFullName.length < 2) {
        res.status(400).json({ error: 'A valid account email and full name are required.' });
        return;
      }
      if (!/^[a-z0-9][a-z0-9._-]{2,63}$/.test(nextUsername) && !isValidEmail(nextUsername)) {
        res.status(400).json({ error: 'Username must be 3-64 letters, numbers, dots, underscores, or hyphens.' });
        return;
      }
      const duplicateLogin = db.prepare(`
        SELECT id FROM users
        WHERE id != ? AND (lower(email) = ? OR lower(username) = ? OR lower(email) = ? OR lower(username) = ?)
        LIMIT 1
      `).get(member.user_id, nextEmail, nextEmail, nextUsername, nextUsername);
      if (duplicateLogin) {
        res.status(409).json({ error: 'That email or username is already assigned to another account.' });
        return;
      }

      const role = db
        .prepare('SELECT id, business_id, slug, name FROM roles WHERE id = ?')
        .get(nextRoleId) as
        | { id: string; business_id: string | null; slug: string; name: string }
        | undefined;

      if (
        !role ||
        (!['business_administrator', 'cashier'].includes(role.slug) &&
          nextRoleId !== member.role_id) ||
        (role.business_id !== null && role.business_id !== businessId)
      ) {
        res.status(400).json({ error: 'Staff role must be Admin or Cashier.' });
        return;
      }

      if (nextBranchId) {
        const validBranch = db
          .prepare('SELECT id FROM branches WHERE id = ? AND business_id = ?')
          .get(nextBranchId, businessId);
        if (!validBranch) {
          res.status(400).json({ error: 'Selected branch does not belong to this business.' });
          return;
        }
      }

      const now = new Date().toISOString();
      db.exec('BEGIN IMMEDIATE;');
      try {
        if (pin !== null && !isPinUniqueInBusiness(db, businessId, pin, member.user_id)) {
          db.exec('ROLLBACK;');
          res.status(409).json({ error: 'This PIN is already assigned to an active staff account.' });
          return;
        }
        db.prepare(`
          UPDATE business_members
          SET role_id = ?, branch_id = ?, status = ?, updated_at = ?
          WHERE id = ? AND business_id = ?
        `).run(nextRoleId, nextBranchId, nextStatus, now, memberId, businessId);
        db.prepare(`
          UPDATE users
          SET email = ?, username = ?, full_name = ?, is_active = ?, updated_at = ?
          WHERE id = ?
        `).run(nextEmail, nextUsername, nextFullName, nextStatus === 'active' ? 1 : 0, now, member.user_id);
        if (
          nextStatus === 'suspended' ||
          nextEmail !== member.email ||
          nextUsername !== (member.username ?? member.email)
        ) {
          db.prepare(`
            UPDATE user_sessions SET revoked_at = ?
            WHERE user_id = ? AND revoked_at IS NULL
          `).run(now, member.user_id);
        }
        if (pin !== null) {
          const { hash, salt } = hashPassword(pin);
          db.prepare('UPDATE users SET pin_hash = ?, pin_salt = ? WHERE id = ?')
            .run(hash, salt, member.user_id);
        }
        recordAuditLog(db, {
          businessId,
          actorUserId: req.authUser!.id,
          action: 'member.updated',
          entityType: 'business_member',
          entityId: memberId,
          metadata: {
            status: nextStatus,
            roleName: role.name,
            branchId: nextBranchId,
            email: nextEmail,
            username: nextUsername,
            fullName: nextFullName,
            pinReset: pin !== null,
          },
        });
        db.exec('COMMIT;');
      } catch (error) {
        db.exec('ROLLBACK;');
        throw error;
      }

      res.json({ ok: true });
    }
  );

  router.post(
    '/:businessId/members/:memberId/reset-password',
    requireBusinessPermission('manage_employees'),
    requireBusinessAdmin,
    (req, res) => {
      const { businessId, memberId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const newPassword = typeof body?.newPassword === 'string' ? body.newPassword : '';

      const pwdErr = validatePasswordStrength(newPassword);
      if (pwdErr) {
        res.status(400).json({ error: pwdErr });
        return;
      }

      const member = db
        .prepare(`
          SELECT
            bm.id,
            bm.user_id,
            u.email,
            u.full_name,
            u.is_super_admin AS target_is_super_admin,
            r.slug AS target_role_slug
          FROM business_members bm
          JOIN users u ON u.id = bm.user_id
          JOIN roles r ON r.id = bm.role_id
          WHERE bm.id = ? AND bm.business_id = ?
        `)
        .get(memberId, businessId) as
        | {
            id: string;
            user_id: string;
            email: string;
            full_name: string;
            target_is_super_admin: number;
            target_role_slug: string;
          }
        | undefined;

      if (!member) {
        res.status(404).json({ error: 'Staff member not found in this business.' });
        return;
      }

      const callerIsOwnerOrAdmin =
        req.authUser!.isSuperAdmin || req.businessContext?.roleSlug === 'business_owner';

      if (
        !callerIsOwnerOrAdmin &&
        (member.target_is_super_admin === 1 || member.target_role_slug === 'business_owner')
      ) {
        res.status(403).json({
          error: 'Only a Business Owner or Super Administrator can reset an owner or administrator password.',
        });
        return;
      }

      const now = new Date().toISOString();
      const { hash, salt } = hashPassword(newPassword);

      db.exec('BEGIN IMMEDIATE;');
      try {
        db.prepare(`
          UPDATE users
          SET password_hash = ?, password_salt = ?, updated_at = ?
          WHERE id = ?
        `).run(hash, salt, now, member.user_id);

        db.prepare(`
          UPDATE user_sessions
          SET revoked_at = ?
          WHERE user_id = ? AND revoked_at IS NULL
        `).run(now, member.user_id);

        recordAuditLog(db, {
          businessId,
          actorUserId: req.authUser!.id,
          action: 'member.password_reset',
          entityType: 'business_member',
          entityId: memberId,
          metadata: { email: member.email, fullName: member.full_name },
        });

        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      res.json({ ok: true });
    }
  );

  router.get(
    '/:businessId/audit-logs',
    requireBusinessPermission('view_reports'),
    (req, res) => {
      const { businessId } = req.params;
      const logs = db
        .prepare(`
          SELECT
            a.id,
            a.action,
            a.entity_type,
            a.entity_id,
            a.metadata,
            a.created_at,
            u.email AS actor_email,
            u.full_name AS actor_name
          FROM audit_logs a
          LEFT JOIN users u ON u.id = a.actor_user_id
          WHERE a.business_id = ?
          ORDER BY a.created_at DESC
          LIMIT 50
        `)
        .all(businessId) as Array<{
        id: string;
        action: string;
        entity_type: string;
        entity_id: string | null;
        metadata: string;
        created_at: string;
        actor_email: string | null;
        actor_name: string | null;
      }>;

      res.json({
        logs: logs.map((l) => ({
          id: l.id,
          action: l.action,
          entityType: l.entity_type,
          entityId: l.entity_id,
          metadata: JSON.parse(l.metadata) as Record<string, unknown>,
          actorEmail: l.actor_email ?? 'System',
          actorName: l.actor_name ?? 'System',
          createdAt: l.created_at,
        })),
      });
    }
  );

  return router;
}

function isPinUniqueInBusiness(
  db: DatabaseSync,
  businessId: string,
  pin: string,
  excludedUserId?: string
): boolean {
  const users = db.prepare(`
    SELECT DISTINCT u.id, u.pin_hash, u.pin_salt
    FROM users u
    JOIN business_members bm ON bm.user_id = u.id
    WHERE bm.business_id = ?
      AND u.pin_hash IS NOT NULL AND u.pin_salt IS NOT NULL
      AND (? IS NULL OR u.id != ?)
  `).all(businessId, excludedUserId ?? null, excludedUserId ?? null) as Array<{
    id: string;
    pin_hash: string;
    pin_salt: string;
  }>;
  return users.every((user) => !verifyPassword(pin, user.pin_hash, user.pin_salt));
}
