import type { NextFunction, Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { ensureBusinessSubscription } from '../services/accountingService.ts';
import type { AuthUserContext, PermissionKey } from '../types.ts';
import { hashToken } from '../services/security.ts';

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthUserContext;
      businessContext?: {
        businessId: string;
        roleId: string;
        roleSlug: string;
        roleName: string;
        branchId: string | null;
        permissions: PermissionKey[];
      };
    }
  }
}

export function createAuthMiddleware(db: DatabaseSync) {
  function requireAuth(req: Request, res: Response, next: NextFunction): void {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const rawToken = authHeader.slice('Bearer '.length).trim();
    if (!rawToken) {
      res.status(401).json({ error: 'Authentication token is missing.' });
      return;
    }

    const tokenHash = hashToken(rawToken);
    const row = db
      .prepare(`
        SELECT
          s.id AS session_id,
          s.expires_at,
          s.revoked_at,
          s.mfa_verified_at,
          s.terminal_pairing_id,
          tp.is_active AS terminal_is_active,
          u.id AS user_id,
          u.email,
          u.full_name,
          u.is_super_admin,
          u.is_active
        FROM user_sessions s
        JOIN users u ON u.id = s.user_id
        LEFT JOIN terminal_pairings tp ON tp.id = s.terminal_pairing_id
        WHERE s.token_hash = ?
      `)
      .get(tokenHash) as
      | {
          session_id: string;
          expires_at: string;
          revoked_at: string | null;
          mfa_verified_at: string | null;
          terminal_pairing_id: string | null;
          terminal_is_active: number | null;
          user_id: string;
          email: string;
          full_name: string;
          is_super_admin: number;
          is_active: number;
        }
      | undefined;

    if (!row || row.revoked_at !== null || row.is_active !== 1) {
      res.status(401).json({ error: 'Session is invalid or revoked.' });
      return;
    }

    if (row.terminal_pairing_id && row.terminal_is_active !== 1) {
      db.prepare('UPDATE user_sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
        .run(new Date().toISOString(), row.session_id);
      res.status(401).json({ error: 'This terminal pairing has been revoked.' });
      return;
    }

    if (new Date(row.expires_at).getTime() <= Date.now()) {
      res.status(401).json({ error: 'Session expired. Please sign in again.' });
      return;
    }

    const mfa = db.prepare('SELECT enabled FROM user_mfa WHERE user_id = ?')
      .get(row.user_id) as { enabled: number } | undefined;
    if (
      mfa?.enabled === 1 &&
      (!row.mfa_verified_at || Date.now() - new Date(row.mfa_verified_at).getTime() > 12 * 60 * 60 * 1000)
    ) {
      res.status(401).json({
        error: 'Two-factor verification is required. Sign in again to continue.',
        code: 'MFA_REQUIRED',
      });
      return;
    }

    req.authUser = {
      id: row.user_id,
      email: row.email,
      fullName: row.full_name,
      isSuperAdmin: row.is_super_admin === 1,
      sessionId: row.session_id,
    };
    next();
  }

  function requireSuperAdmin(req: Request, res: Response, next: NextFunction): void {
    if (!req.authUser || !req.authUser.isSuperAdmin) {
      res.status(403).json({ error: 'Super Administrator privileges required.' });
      return;
    }
    next();
  }

  function requireBusinessAdmin(req: Request, res: Response, next: NextFunction): void {
    if (
      !req.authUser ||
      !req.businessContext ||
      req.authUser.isSuperAdmin ||
      !['business_owner', 'business_administrator'].includes(req.businessContext.roleSlug)
    ) {
      res.status(403).json({ error: 'Business Administrator privileges required.' });
      return;
    }
    next();
  }

  function requireActiveBusinessAdmin(req: Request, res: Response, next: NextFunction): void {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (req.authUser.isSuperAdmin) {
      res.status(403).json({ error: 'Platform administrators cannot access business workspaces.' });
      return;
    }
    const membership = db.prepare(`
      SELECT r.slug AS role_slug
      FROM user_sessions s
      JOIN business_members bm
        ON bm.business_id = s.active_business_id AND bm.user_id = s.user_id AND bm.status = 'active'
      JOIN roles r ON r.id = bm.role_id
      WHERE s.id = ? AND s.active_business_id IS NOT NULL
    `).get(req.authUser.sessionId) as { role_slug: string } | undefined;
    if (!membership || !['business_owner', 'business_administrator'].includes(membership.role_slug)) {
      res.status(403).json({ error: 'Business Administrator privileges required.' });
      return;
    }
    next();
  }

  function requireAccountCreatorAdmin(req: Request, res: Response, next: NextFunction): void {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (req.authUser.isSuperAdmin) {
      next();
      return;
    }
    const membership = db.prepare(`
      SELECT r.slug AS role_slug
      FROM user_sessions s
      JOIN business_members bm
        ON bm.business_id = s.active_business_id AND bm.user_id = s.user_id AND bm.status = 'active'
      JOIN roles r ON r.id = bm.role_id
      WHERE s.id = ? AND s.active_business_id IS NOT NULL
    `).get(req.authUser.sessionId) as { role_slug: string } | undefined;
    if (!membership || !['business_owner', 'business_administrator'].includes(membership.role_slug)) {
      res.status(403).json({ error: 'Administrator or Owner privileges required to create store accounts.' });
      return;
    }
    next();
  }

  function requireBusinessPermission(requiredPermission?: PermissionKey) {
    return (req: Request, res: Response, next: NextFunction): void => {
      if (!req.authUser) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      if (req.authUser.isSuperAdmin) {
        res.status(403).json({ error: 'Platform administrators cannot access business workspaces.' });
        return;
      }

      const businessId = req.params.businessId;
      if (!businessId || typeof businessId !== 'string') {
        res.status(400).json({ error: 'Business identifier is required.' });
        return;
      }

      const business = db
        .prepare('SELECT id, is_active FROM businesses WHERE id = ?')
        .get(businessId) as { id: string; is_active: number } | undefined;

      if (!business) {
        res.status(404).json({ error: 'Business not found.' });
        return;
      }

      const membership = db
        .prepare(`
          SELECT
            bm.role_id,
            bm.branch_id,
            bm.status,
            r.slug AS role_slug,
            r.name AS role_name
          FROM business_members bm
          JOIN roles r ON r.id = bm.role_id
          WHERE bm.business_id = ? AND bm.user_id = ?
        `)
        .get(businessId, req.authUser.id) as
        | {
            role_id: string;
            branch_id: string | null;
            status: string;
            role_slug: string;
            role_name: string;
          }
        | undefined;

      if (!membership || membership.status !== 'active') {
        res.status(403).json({ error: 'Access denied for this business workspace.' });
        return;
      }

      if (membership.role_slug === 'cashier') {
        const session = db
          .prepare('SELECT active_business_id FROM user_sessions WHERE id = ?')
          .get(req.authUser.sessionId) as { active_business_id: string | null } | undefined;
        if (session?.active_business_id !== businessId) {
          res.status(403).json({ error: 'Cashier access is restricted to the paired tenant.' });
          return;
        }
      }

      if (business.is_active !== 1 && !req.authUser.isSuperAdmin) {
        res.status(403).json({ error: 'This business workspace is currently suspended.' });
        return;
      }

      const permRows = db
        .prepare('SELECT permission_key FROM role_permissions WHERE role_id = ?')
        .all(membership.role_id) as Array<{ permission_key: PermissionKey }>;

      const permissions = permRows.map((r) => r.permission_key);
      if (membership.role_slug === 'cashier' && !membership.branch_id) {
        res.status(403).json({ error: 'Cashier accounts must be assigned to a branch.' });
        return;
      }
      const hasBusinessWideBranchAccess =
        membership.role_slug === 'business_owner' ||
        membership.role_slug === 'business_administrator' ||
        membership.role_slug === 'super_administrator';

      if (requiredPermission && !permissions.includes(requiredPermission)) {
        res.status(403).json({
          error: `Insufficient permission (${requiredPermission}) for this action.`,
        });
        return;
      }

      req.businessContext = {
        businessId,
        roleId: membership.role_id,
        roleSlug: membership.role_slug,
        roleName: membership.role_name,
        branchId: hasBusinessWideBranchAccess ? null : membership.branch_id,
        permissions,
      };
      const businessPath = req.path.replace(/^\/[^/]+/, '');
      const subscription = ensureBusinessSubscription(db, businessId);
      if (subscription) {
        const expired =
          subscription.status === 'past_due' ||
          subscription.status === 'suspended' ||
          subscription.status === 'cancelled' ||
          new Date(subscription.current_period_end).getTime() <= Date.now();
        if (expired && businessPath.startsWith('/pos/')) {
          res.status(403).json({
            error: 'Subscription expired — contact the Store Owner to renew before using the terminal.',
            code: 'SUBSCRIPTION_EXPIRED',
          });
          return;
        }

        if (
          req.method === 'POST' &&
          ['business_owner', 'business_administrator'].includes(membership.role_slug)
        ) {
          const isBranchCreation = /^\/branches$/.test(businessPath);
          const isStaffCreation = /^\/members$/.test(businessPath);
          if (isBranchCreation || isStaffCreation) {
            const usage = isBranchCreation
              ? (db.prepare('SELECT COUNT(*) AS count FROM branches WHERE business_id = ? AND is_active = 1')
                  .get(businessId) as { count: number }).count
              : (db.prepare(`
                  SELECT COUNT(*) AS count
                  FROM business_members bm
                  JOIN roles r ON r.id = bm.role_id AND r.slug = 'cashier'
                  WHERE bm.business_id = ? AND bm.status = 'active'
                `)
                  .get(businessId) as { count: number }).count;
            const limit = isBranchCreation ? subscription.max_branches : subscription.max_staff;
            if (usage >= limit) {
              res.status(403).json({
                error: `Your subscription limit of ${limit} ${isBranchCreation ? 'branches' : 'cashier accounts'} has been reached.`,
                code: 'PLAN_LIMIT_REACHED',
              });
              return;
            }
          }
        }
      }
      if (membership.role_slug === 'cashier' && !isCashierEndpointAllowed(req.method, req.path)) {
        res.status(403).json({ error: 'Cashier access is restricted to counter operations.' });
        return;
      }
      next();
    };
  }

  function isCashierEndpointAllowed(method: string, path: string): boolean {
    const businessPath = path.replace(/^\/[^/]+/, '');
    if (method === 'GET') {
      return [
        /^\/inventory\/products$/,
        /^\/inventory\/categories$/,
        /^\/inventory\/barcodes\/lookup$/,
        /^\/pos\/shifts$/,
        /^\/pos\/held-carts$/,
        /^\/pos\/sales$/,
        /^\/pos\/sales\/[^/]+$/,
        /^\/operations\/customers$/,
        /^\/hardware\/settings$/,
        /^\/hardware\/printers$/,
      ].some((pattern) => pattern.test(businessPath));
    }
    if (method === 'POST') {
      return [
        /^\/pos\/shifts\/open$/,
        /^\/pos\/shifts\/[^/]+\/cash-movements$/,
        /^\/pos\/shifts\/[^/]+\/close$/,
        /^\/pos\/held-carts$/,
        /^\/pos\/checkout$/,
        /^\/mpesa\/stk-push$/,
        /^\/pos\/admin-overrides\/authorize$/,
        /^\/pos\/sales\/[^/]+\/(?:refund|void)$/,
        /^\/operations\/customers$/,
        /^\/sync\/queue$/,
        /^\/sync\/push$/,
        /^\/hardware\/print-escpos$/,
        /^\/hardware\/print-logs$/,
      ].some((pattern) => pattern.test(businessPath));
    }
    return method === 'DELETE' && /^\/pos\/held-carts\/[^/]+$/.test(businessPath);
  }

  return {
    requireAuth,
    requireSuperAdmin,
    requireBusinessAdmin,
    requireActiveBusinessAdmin,
    requireAccountCreatorAdmin,
    requireBusinessPermission,
  };
}
