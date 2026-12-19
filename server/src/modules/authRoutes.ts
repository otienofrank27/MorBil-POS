import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { createAuthMiddleware } from '../middleware/authMiddleware.ts';
import { createRateLimit } from '../middleware/rateLimit.ts';
import { recordAuditLog } from '../services/auditService.ts';
import { hasSmtpConfiguration, sendPasswordRecoveryEmail } from '../services/emailService.ts';
import { getUserBusinesses } from '../services/businessQueryService.ts';
import {
  generateOpaqueToken,
  generateRecoveryCode,
  generateTotpSecret,
  createTotpEnrollmentUri,
  decryptMfaSecret,
  encryptMfaSecret,
  hashPassword,
  hashToken,
  isValidEmail,
  newId,
  verifyTotpCode,
  validatePasswordStrength,
  verifyPassword,
} from '../services/security.ts';

const MAX_LOGIN_ATTEMPTS = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const RECOVERY_TTL_MS = 15 * 60 * 1000;
const MFA_CHALLENGE_TTL_MS = 5 * 60 * 1000;

export function createAuthRouter(
  db: DatabaseSync,
  deliverRecoveryCode: (email: string, code: string) => Promise<void> = sendPasswordRecoveryEmail
): Router {
  const router = Router();
  const { requireAuth, requireAccountCreatorAdmin } = createAuthMiddleware(db);
  const issueMfaChallenge = (
    req: import('express').Request,
    res: import('express').Response,
    subject: {
      userId: string;
      activeBusinessId: string | null;
      terminalPairingId?: string | null;
      platformAdmin: boolean;
    }
  ) => {
    const challengeToken = generateOpaqueToken();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + MFA_CHALLENGE_TTL_MS).toISOString();
    db.prepare(`
      INSERT INTO auth_mfa_challenges (
        id, user_id, token_hash, active_business_id, terminal_pairing_id,
        user_agent, ip_address, is_platform_admin, expires_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      newId('mfc'),
      subject.userId,
      hashToken(challengeToken),
      subject.activeBusinessId,
      subject.terminalPairingId ?? null,
      req.get('user-agent') ?? null,
      req.ip ?? null,
      subject.platformAdmin ? 1 : 0,
      expiresAt,
      now.toISOString()
    );
    return res.json({ mfaRequired: true, challengeToken, expiresAt });
  };

  router.use('/setup', createRateLimit(5, 60 * 60 * 1000));
  router.use('/register', createRateLimit(5, 60 * 60 * 1000));
  router.use('/login', createRateLimit(20, 15 * 60 * 1000));
  router.use('/super-admin/login', createRateLimit(10, 15 * 60 * 1000));
  router.use('/super-admin/bootstrap', createRateLimit(3, 60 * 60 * 1000));
  router.use('/pin-login', createRateLimit(10, 15 * 60 * 1000));
  router.use('/password-recovery/request', createRateLimit(5, 15 * 60 * 1000));
  router.use('/password-recovery/confirm', createRateLimit(10, 15 * 60 * 1000));
  router.use('/mfa/challenge', createRateLimit(10, 15 * 60 * 1000));
  router.use('/mfa/enroll', createRateLimit(5, 60 * 60 * 1000));

  router.get('/bootstrap-status', (_req, res) => {
    const userCountRow = db.prepare('SELECT COUNT(*) AS count FROM users').get() as {
      count: number;
    };
    const superAdminRow = db
      .prepare('SELECT COUNT(*) AS count FROM users WHERE is_super_admin = 1')
      .get() as { count: number };

    res.json({
      hasUsers: userCountRow.count > 0,
      hasSuperAdmin: superAdminRow.count > 0,
      smtpConfigured: hasSmtpConfiguration(),
    });
  });

  const tenantRegistrationHandler = (localBootstrap: boolean) => (req: import('express').Request, res: import('express').Response) => {
    if (
      localBootstrap && (
      req.headers['x-forwarded-for'] ||
      !isLoopbackAddress(req.socket.remoteAddress)
      )
    ) {
      res.status(403).json({ error: 'Initial setup is only available from the local workstation.' });
      return;
    }

    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Invalid request body.' });
      return;
    }

    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const username = typeof body.username === 'string'
      ? body.username.trim().toLowerCase()
      : email;
    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const pin = typeof body.pin === 'string' ? body.pin : '';

    const businessName =
      typeof body.businessName === 'string' ? body.businessName.trim() : '';
    const category = typeof body.category === 'string' ? body.category.trim() : 'retail';
    const customCategoryLabel =
      typeof body.customCategoryLabel === 'string' ? body.customCategoryLabel.trim() : '';
    const branchName =
      typeof body.branchName === 'string' ? body.branchName.trim() : 'Main Branch';
    const country = typeof body.country === 'string' ? body.country.trim() : '';
    const baseCurrencyCode =
      typeof body.baseCurrencyCode === 'string'
        ? body.baseCurrencyCode.trim().toUpperCase()
        : 'KES';
    const enabledModules = Array.isArray(body.enabledModules)
      ? body.enabledModules.filter((m): m is string => typeof m === 'string')
      : ['retail_pos'];

    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }
    if (!isValidLoginIdentifier(username)) {
      res.status(400).json({ error: 'Username must be 3–64 letters, numbers, dots, underscores, or hyphens.' });
      return;
    }
    if (fullName.length < 2) {
      res.status(400).json({ error: 'Full name must be at least 2 characters.' });
      return;
    }
    const passwordError = validatePasswordStrength(password);
    if (passwordError) {
      res.status(400).json({ error: passwordError });
      return;
    }
    if (!/^\d{4}$/.test(pin)) {
      res.status(400).json({ error: 'Admin PIN must contain exactly four digits.' });
      return;
    }
    if (businessName.length < 2) {
      res.status(400).json({ error: 'Business name must be at least 2 characters.' });
      return;
    }
    if (branchName.length < 2) {
      res.status(400).json({ error: 'Primary branch name must be at least 2 characters.' });
      return;
    }
    if (country.length < 2) {
      res.status(400).json({ error: 'Country or region is required.' });
      return;
    }
    if (!/^[A-Z]{3}$/.test(baseCurrencyCode)) {
      res.status(400).json({ error: 'Base currency must be a 3-letter ISO 4217 code.' });
      return;
    }

    const existing = db.prepare('SELECT id FROM users WHERE lower(email) = ? OR lower(username) = ?')
      .get(email, username);
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const { hash, salt } = hashPassword(password);
    const { hash: pinHash, salt: pinSalt } = hashPassword(pin);
    const now = new Date().toISOString();
    const userId = newId('usr');
    const businessId = newId('biz');
    const branchId = newId('brn');
    const memberId = newId('mbr');
    const sessionId = newId('ses');
    const rawToken = generateOpaqueToken();
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();

    const grantedSuperAdmin = false;

    db.exec('BEGIN IMMEDIATE;');
    try {
      const users = db.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number };
      if (localBootstrap && users.count !== 0) {
        db.exec('ROLLBACK;');
        res.status(409).json({ error: 'Initial setup has already been completed.' });
        return;
      }

      db.prepare(`
        INSERT INTO users (
          id, email, username, full_name, password_hash, password_salt, pin_hash, pin_salt,
          is_super_admin, is_active, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?)
      `).run(userId, email, username, fullName, hash, salt, pinHash, pinSalt, now, now);

      db.prepare(`
        INSERT INTO businesses (
          id, owner_user_id, business_name, category, custom_category_label, country,
          base_currency_code, accepted_currency_codes, enabled_modules, is_active, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      `).run(
        businessId,
        userId,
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
      `).run(memberId, businessId, userId, branchId, now, now);

      if (localBootstrap) {
        db.prepare(`
          INSERT INTO user_sessions (id, user_id, token_hash, active_business_id, user_agent, ip_address, expires_at, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          sessionId,
          userId,
          tokenHash,
          businessId,
          req.get('user-agent') ?? null,
          req.ip ?? null,
          expiresAt,
          now
        );
      }

      const trialPlan = db.prepare(`
        SELECT id, currency_code
        FROM subscription_plans
        WHERE code = 'trial' AND is_active = 1
        LIMIT 1
      `).get() as { id: string; currency_code: string } | undefined;
      if (!trialPlan) {
        throw new Error('The default subscription plan is not configured.');
      }
      const trialEnd = new Date(Date.now() + 14 * 86_400_000).toISOString();
      db.prepare(`
        INSERT INTO business_subscriptions (
          id, business_id, plan_id, billing_cycle, status,
          current_period_start, current_period_end, amount_minor, currency_code,
          created_at, updated_at
        ) VALUES (?, ?, ?, 'monthly', 'trialing', ?, ?, 0, ?, ?, ?)
      `).run(newId('sub'), businessId, trialPlan.id, now, trialEnd, baseCurrencyCode, now, now);

      recordAuditLog(db, {
        businessId,
        actorUserId: localBootstrap ? userId : (req.authUser?.id ?? userId),
        action: localBootstrap ? 'auth.initial_setup_completed' : 'auth.tenant_registered',
        entityType: 'business',
        entityId: businessId,
        metadata: { grantedSuperAdmin, category, baseCurrencyCode, trialEndsAt: trialEnd },
      });

      db.exec('COMMIT;');
    } catch (error) {
      db.exec('ROLLBACK;');
      throw error;
    }

    const businesses = getUserBusinesses(db, userId);
    if (!localBootstrap) {
      res.status(201).json({
        ok: true,
        user: {
          id: userId,
          email,
          fullName,
          isSuperAdmin: grantedSuperAdmin,
        },
        business: businesses[0] ?? null,
        businesses,
        activeBusinessId: businessId,
      });
      return;
    }

    res.status(201).json({
      token: rawToken,
      expiresAt,
      user: {
        id: userId,
        email,
        fullName,
        isSuperAdmin: grantedSuperAdmin,
      },
      businesses,
      activeBusinessId: businessId,
    });
  };

  router.post('/setup', tenantRegistrationHandler(true));
  router.post('/register', requireAuth, requireAccountCreatorAdmin, tenantRegistrationHandler(false));

  router.post('/super-admin/bootstrap', (req, res) => {
    const secret = process.env.SUPER_ADMIN_BOOTSTRAP_SECRET;
    const suppliedSecret = req.get('x-bootstrap-secret');
    if (
      !secret ||
      suppliedSecret !== secret ||
      req.headers['x-forwarded-for'] ||
      !isLoopbackAddress(req.socket.remoteAddress)
    ) {
      res.status(403).json({ error: 'Platform administrator bootstrap is not authorized.' });
      return;
    }

    const body = req.body as Record<string, unknown> | undefined;
    const email = typeof body?.email === 'string'
      ? body.email.trim().toLowerCase()
      : (process.env.SUPER_ADMIN_EMAIL ?? '').trim().toLowerCase();
    const password = typeof body?.password === 'string'
      ? body.password
      : process.env.SUPER_ADMIN_PASSWORD ?? '';
    const fullName = typeof body?.fullName === 'string' ? body.fullName.trim() : 'Platform Administrator';
    const passwordError = validatePasswordStrength(password);
    if (!isValidEmail(email) || passwordError || fullName.length < 2) {
      res.status(400).json({ error: passwordError ?? 'Valid administrator email and name are required.' });
      return;
    }

    const { hash, salt } = hashPassword(password);
    const now = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE;');
    try {
      const existing = db.prepare('SELECT id FROM users WHERE is_super_admin = 1 LIMIT 1').get();
      if (existing) {
        db.exec('ROLLBACK;');
        res.status(409).json({ error: 'A platform administrator has already been bootstrapped.' });
        return;
      }
      const duplicate = db
        .prepare('SELECT id FROM users WHERE lower(email) = ? OR lower(username) = ? LIMIT 1')
        .get(email, email);
      if (duplicate) {
        db.exec('ROLLBACK;');
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }

      db.prepare(`
        INSERT INTO users (
          id, email, username, full_name, password_hash, password_salt,
          is_super_admin, is_active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?, ?)
      `).run(newId('usr'), email, email, fullName, hash, salt, now, now);
      db.exec('COMMIT;');
      res.status(201).json({ ok: true, message: 'Platform administrator created.' });
    } catch (error) {
      db.exec('ROLLBACK;');
      throw error;
    }
  });

  router.post('/super-admin/login', (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body?.password === 'string' ? body.password : '';
    const user = db.prepare(`
      SELECT id, email, full_name, password_hash, password_salt, is_active
      FROM users
      WHERE lower(email) = ? AND is_super_admin = 1
      LIMIT 1
    `).get(email) as {
      id: string;
      email: string;
      full_name: string;
      password_hash: string;
      password_salt: string;
      is_active: number;
    } | undefined;
    if (!user || !verifyPassword(password, user.password_hash, user.password_salt)) {
      res.status(401).json({ error: 'Invalid platform administrator credentials.' });
      return;
    }
    if (user.is_active !== 1) {
      res.status(403).json({ error: 'This platform administrator account is suspended.' });
      return;
    }

    const mfa = db.prepare('SELECT enabled FROM user_mfa WHERE user_id = ?')
      .get(user.id) as { enabled: number } | undefined;
    if (mfa?.enabled === 1) {
      issueMfaChallenge(req, res, {
        userId: user.id,
        activeBusinessId: null,
        platformAdmin: true,
      });
      return;
    }

    const rawToken = generateOpaqueToken();
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
    db.prepare(`
      INSERT INTO user_sessions (
        id, user_id, token_hash, active_business_id, user_agent, ip_address, expires_at, created_at
      ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?)
    `).run(
      newId('ses'),
      user.id,
      hashToken(rawToken),
      req.get('user-agent') ?? null,
      req.ip ?? null,
      expiresAt,
      now
    );
    recordAuditLog(db, {
      businessId: null,
      actorUserId: user.id,
      action: 'auth.super_admin_login',
      entityType: 'platform',
    });
    res.json({
      token: rawToken,
      expiresAt,
      user: { id: user.id, email: user.email, fullName: user.full_name, isSuperAdmin: true },
      businesses: [],
      activeBusinessId: null,
    });
  });

  router.post('/login', (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    const email = typeof body?.email === 'string'
      ? body.email.trim().toLowerCase()
      : typeof body?.username === 'string'
        ? body.username.trim().toLowerCase()
        : '';
    const password = typeof body?.password === 'string' ? body.password : '';

    if (!isValidLoginIdentifier(email) || !password) {
      res.status(400).json({ error: 'Username/email and password are required.' });
      return;
    }

    const attemptKey = `login:${email}`;
    const attemptRow = db
      .prepare('SELECT attempt_count, first_attempt_at, locked_until FROM login_attempts WHERE identifier = ?')
      .get(attemptKey) as
      | { attempt_count: number; first_attempt_at: string; locked_until: string | null }
      | undefined;

    if (attemptRow?.locked_until) {
      const lockMs = new Date(attemptRow.locked_until).getTime();
      if (lockMs > Date.now()) {
        const remainingMinutes = Math.ceil((lockMs - Date.now()) / 60_000);
        res.status(429).json({
          error: `Too many failed login attempts. Try again in ${remainingMinutes} minute(s).`,
        });
        return;
      }
    }

    const userRow = db
      .prepare(`
        SELECT id, email, full_name, password_hash, password_salt, is_super_admin, is_active
        FROM users
        WHERE lower(email) = ? OR lower(username) = ?
      `)
      .get(email, email) as
      | {
          id: string;
          email: string;
          full_name: string;
          password_hash: string;
          password_salt: string;
          is_super_admin: number;
          is_active: number;
        }
      | undefined;

    const validCredentials =
      userRow !== undefined && verifyPassword(password, userRow.password_hash, userRow.password_salt);

    if (!validCredentials) {
      const nowIso = new Date().toISOString();
      const windowExpired =
        attemptRow && Date.now() - new Date(attemptRow.first_attempt_at).getTime() > LOCK_DURATION_MS;
      const nextCount = windowExpired || !attemptRow ? 1 : attemptRow.attempt_count + 1;
      const lockedUntil =
        nextCount >= MAX_LOGIN_ATTEMPTS
          ? new Date(Date.now() + LOCK_DURATION_MS).toISOString()
          : null;

      db.prepare(`
        INSERT INTO login_attempts (identifier, attempt_count, first_attempt_at, locked_until)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(identifier) DO UPDATE SET
          attempt_count = excluded.attempt_count,
          first_attempt_at = CASE
            WHEN ? THEN excluded.first_attempt_at
            ELSE login_attempts.first_attempt_at
          END,
          locked_until = excluded.locked_until
      `).run(attemptKey, nextCount, nowIso, lockedUntil, windowExpired || !attemptRow ? 1 : 0);

      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    if (userRow.is_active !== 1) {
      res.status(403).json({ error: 'This user account has been suspended.' });
      return;
    }

    db.prepare('DELETE FROM login_attempts WHERE identifier = ?').run(attemptKey);

    if (userRow.is_super_admin === 1) {
      const mfa = db.prepare('SELECT enabled FROM user_mfa WHERE user_id = ?')
        .get(userRow.id) as { enabled: number } | undefined;
      if (mfa?.enabled === 1) {
        issueMfaChallenge(req, res, {
          userId: userRow.id,
          activeBusinessId: null,
          platformAdmin: true,
        });
        return;
      }

      const rawToken = generateOpaqueToken();
      const now = new Date().toISOString();
      const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
      db.prepare(`
        INSERT INTO user_sessions (
          id, user_id, token_hash, active_business_id, user_agent, ip_address, expires_at, created_at
        ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?)
      `).run(
        newId('ses'),
        userRow.id,
        hashToken(rawToken),
        req.get('user-agent') ?? null,
        req.ip ?? null,
        expiresAt,
        now
      );
      recordAuditLog(db, {
        businessId: null,
        actorUserId: userRow.id,
        action: 'auth.super_admin_login',
        entityType: 'platform',
      });
      res.json({
        token: rawToken,
        expiresAt,
        user: {
          id: userRow.id,
          email: userRow.email,
          fullName: userRow.full_name,
          isSuperAdmin: true,
        },
        businesses: [],
        activeBusinessId: null,
      });
      return;
    }

    const businesses = getUserBusinesses(db, userRow.id);
    if (businesses.length === 0 && userRow.is_super_admin !== 1) {
      res.status(403).json({
        error: 'Your access to all assigned businesses is suspended. Contact your Business Owner.',
      });
      return;
    }

    const activeBusinessId = businesses[0]?.businessId ?? null;
    const mfa = db.prepare('SELECT enabled FROM user_mfa WHERE user_id = ?')
      .get(userRow.id) as { enabled: number } | undefined;
    if (mfa?.enabled === 1) {
      issueMfaChallenge(req, res, {
        userId: userRow.id,
        activeBusinessId,
        platformAdmin: false,
      });
      return;
    }

    const sessionId = newId('ses');
    const rawToken = generateOpaqueToken();
    const tokenHash = hashToken(rawToken);
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();

    db.prepare(`
      INSERT INTO user_sessions (id, user_id, token_hash, active_business_id, user_agent, ip_address, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      sessionId,
      userRow.id,
      tokenHash,
      activeBusinessId,
      req.get('user-agent') ?? null,
      req.ip ?? null,
      expiresAt,
      now
    );

    recordAuditLog(db, {
      businessId: activeBusinessId,
      actorUserId: userRow.id,
      action: 'auth.login',
      entityType: 'user',
      entityId: userRow.id,
    });

    res.json({
      token: rawToken,
      expiresAt,
      user: {
        id: userRow.id,
        email: userRow.email,
        fullName: userRow.full_name,
        isSuperAdmin: userRow.is_super_admin === 1,
      },
      businesses,
      activeBusinessId,
    });
  });

  router.get('/paired-terminal/staff', (req, res) => {
    const token = req.get('x-terminal-token')?.trim() ?? '';
    if (!token) {
      res.status(401).json({ error: 'Terminal pairing token is required.' });
      return;
    }
    const pairing = db.prepare(`
      SELECT tp.business_id, tp.branch_id, b.business_name, br.branch_name
      FROM terminal_pairings tp
      JOIN businesses b ON b.id = tp.business_id AND b.is_active = 1
      JOIN branches br ON br.id = tp.branch_id AND br.is_active = 1
      JOIN business_subscriptions bs ON bs.business_id = tp.business_id
      WHERE tp.token_hash = ? AND tp.is_active = 1
        AND bs.status IN ('trialing', 'active')
        AND bs.current_period_end > ?
      LIMIT 1
    `).get(hashToken(token), new Date().toISOString()) as {
      business_id: string;
      branch_id: string;
      business_name: string;
      branch_name: string;
    } | undefined;
    if (!pairing) {
      res.status(401).json({ error: 'This terminal pairing is invalid, revoked, or expired.' });
      return;
    }
    const staff = db.prepare(`
      SELECT u.id, u.full_name
      FROM business_members bm
      JOIN users u ON u.id = bm.user_id AND u.is_active = 1
      JOIN roles r ON r.id = bm.role_id AND r.slug = 'cashier'
      WHERE bm.business_id = ? AND bm.branch_id = ? AND bm.status = 'active'
        AND u.pin_hash IS NOT NULL AND u.pin_salt IS NOT NULL
      ORDER BY u.full_name COLLATE NOCASE
    `).all(pairing.business_id, pairing.branch_id) as Array<{ id: string; full_name: string }>;
    res.json({
      storeName: pairing.business_name,
      branchName: pairing.branch_name,
      staff: staff.map((user) => ({
        id: user.id,
        fullName: user.full_name,
        initials: user.full_name
          .trim()
          .split(/\s+/)
          .slice(0, 2)
          .map((part) => part[0]?.toUpperCase() ?? '')
          .join(''),
      })),
    });
  });

  router.post('/pin-login', (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    const userId = typeof body?.userId === 'string' ? body.userId.trim() : '';
    const pairingToken =
      typeof body?.pairingToken === 'string' ? body.pairingToken.trim() : '';
    const email = typeof body?.email === 'string'
      ? body.email.trim().toLowerCase()
      : typeof body?.username === 'string'
        ? body.username.trim().toLowerCase()
        : '';
    const pin = typeof body?.pin === 'string' ? body.pin : '';

    if ((!pairingToken && !isValidLoginIdentifier(email)) || !/^\d{4}$/.test(pin)) {
      res.status(400).json({ error: 'A valid paired cashier and four-digit PIN are required.' });
      return;
    }

    const pairing = pairingToken
      ? db.prepare(`
          SELECT tp.id AS pairing_id, tp.business_id, tp.branch_id
          FROM terminal_pairings tp
          JOIN businesses b ON b.id = tp.business_id AND b.is_active = 1
          JOIN business_subscriptions bs ON bs.business_id = tp.business_id
          WHERE tp.token_hash = ? AND tp.is_active = 1
            AND bs.status IN ('trialing', 'active')
            AND bs.current_period_end > ?
          LIMIT 1
        `).get(hashToken(pairingToken), new Date().toISOString()) as {
          pairing_id: string;
          business_id: string;
          branch_id: string;
        } | undefined
      : undefined;
    if (pairingToken && (!pairing || !userId)) {
      res.status(401).json({ error: 'This terminal pairing is invalid, revoked, or incomplete.' });
      return;
    }

    const user = pairing
      ? db.prepare(`
          SELECT u.id, u.email, u.full_name, u.pin_hash, u.pin_salt, u.is_super_admin
          FROM users u
          JOIN business_members bm
            ON bm.user_id = u.id AND bm.business_id = ? AND bm.branch_id = ? AND bm.status = 'active'
          JOIN roles r ON r.id = bm.role_id AND r.slug = 'cashier'
          WHERE u.id = ? AND u.is_active = 1 AND u.pin_hash IS NOT NULL AND u.pin_salt IS NOT NULL
          LIMIT 1
        `).get(pairing.business_id, pairing.branch_id, userId) as {
          id: string;
          email: string;
          full_name: string;
          pin_hash: string;
          pin_salt: string;
          is_super_admin: number;
        } | undefined
      : db.prepare(`
          SELECT id, email, full_name, pin_hash, pin_salt, is_super_admin
          FROM users
          WHERE (lower(email) = ? OR lower(username) = ?)
            AND is_active = 1 AND pin_hash IS NOT NULL AND pin_salt IS NOT NULL
        `).get(email, email) as {
      id: string;
      email: string;
      full_name: string;
      pin_hash: string;
      pin_salt: string;
      is_super_admin: number;
    } | undefined;

    if (!user || !verifyPassword(pin, user.pin_hash, user.pin_salt)) {
      res.status(401).json({ error: 'Invalid username/email or PIN.' });
      return;
    }

    const allBusinesses = getUserBusinesses(db, user.id);
    const businesses = pairing
      ? allBusinesses.filter((business) => business.businessId === pairing.business_id)
      : allBusinesses;
    if (businesses.length === 0) {
      res.status(403).json({ error: 'This account has no active business access.' });
      return;
    }
    const activeBusinessId = pairing?.business_id ?? businesses[0].businessId;
    const mfa = db.prepare('SELECT enabled FROM user_mfa WHERE user_id = ?')
      .get(user.id) as { enabled: number } | undefined;
    if (mfa?.enabled === 1) {
      issueMfaChallenge(req, res, {
        userId: user.id,
        activeBusinessId,
        terminalPairingId: pairing?.pairing_id ?? null,
        platformAdmin: false,
      });
      return;
    }
    const sessionId = newId('ses');
    const rawToken = generateOpaqueToken();
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
    db.prepare(`
      INSERT INTO user_sessions (
        id, user_id, token_hash, active_business_id, terminal_pairing_id,
        user_agent, ip_address, expires_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      sessionId,
      user.id,
      hashToken(rawToken),
      activeBusinessId,
      pairing?.pairing_id ?? null,
      req.get('user-agent') ?? null,
      req.ip ?? null,
      expiresAt,
      now
    );
    recordAuditLog(db, {
      businessId: activeBusinessId,
      actorUserId: user.id,
      action: 'auth.pin_login',
      entityType: 'user',
      entityId: user.id,
    });
    res.json({
      token: rawToken,
      expiresAt,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.full_name,
        isSuperAdmin: user.is_super_admin === 1,
      },
      businesses,
      activeBusinessId,
    });
  });

  router.post('/logout', requireAuth, (req, res) => {
    const now = new Date().toISOString();
    db.prepare('UPDATE user_sessions SET revoked_at = ? WHERE id = ?').run(
      now,
      req.authUser!.sessionId
    );
    res.json({ ok: true });
  });

  router.get('/mfa/status', requireAuth, (req, res) => {
    const row = db.prepare(`
      SELECT m.enabled, COUNT(rc.id) AS recovery_codes_remaining
      FROM user_mfa m
      LEFT JOIN user_mfa_recovery_codes rc ON rc.user_id = m.user_id AND rc.used_at IS NULL
      WHERE m.user_id = ?
      GROUP BY m.user_id, m.enabled
    `).get(req.authUser!.id) as {
      enabled: number;
      recovery_codes_remaining: number;
    } | undefined;
    res.json({
      enabled: row?.enabled === 1,
      recoveryCodesRemaining: row?.recovery_codes_remaining ?? 0,
    });
  });

  router.post('/mfa/enroll/start', requireAuth, (req, res) => {
    const existing = db.prepare('SELECT enabled FROM user_mfa WHERE user_id = ?')
      .get(req.authUser!.id) as { enabled: number } | undefined;
    if (existing?.enabled === 1) {
      res.status(409).json({ error: 'Two-factor authentication is already enabled.' });
      return;
    }

    const secret = generateTotpSecret();
    const now = new Date().toISOString();
    try {
      const encrypted = encryptMfaSecret(secret);
      db.prepare(`
        INSERT INTO user_mfa (user_id, pending_secret_ciphertext, enabled, updated_at)
        VALUES (?, ?, 0, ?)
        ON CONFLICT(user_id) DO UPDATE SET
          pending_secret_ciphertext = excluded.pending_secret_ciphertext,
          updated_at = excluded.updated_at
      `).run(req.authUser!.id, encrypted, now);
    } catch {
      res.status(503).json({
        error: 'Two-factor enrollment is unavailable until the server encryption key is configured.',
      });
      return;
    }
    res.json({
      secret,
      otpauthUri: createTotpEnrollmentUri(req.authUser!.email, secret),
      issuer: 'MorBil POS',
      digits: 6,
      periodSeconds: 30,
    });
  });

  router.post('/mfa/enroll/confirm', requireAuth, (req, res) => {
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    const row = db.prepare(`
      SELECT pending_secret_ciphertext, enabled FROM user_mfa WHERE user_id = ?
    `).get(req.authUser!.id) as {
      pending_secret_ciphertext: string | null;
      enabled: number;
    } | undefined;
    if (!row?.pending_secret_ciphertext || row.enabled === 1) {
      res.status(409).json({ error: 'Start a new two-factor enrollment before confirming.' });
      return;
    }

    try {
      const secret = decryptMfaSecret(row.pending_secret_ciphertext);
      const acceptedStep = verifyTotpCode(secret, code);
      if (acceptedStep === null) {
        res.status(400).json({ error: 'The authenticator code is invalid or expired.' });
        return;
      }

      const recoveryCodes = Array.from({ length: 10 }, generateRecoveryCode);
      const now = new Date().toISOString();
      db.exec('BEGIN IMMEDIATE;');
      try {
        db.prepare(`
          UPDATE user_mfa
          SET secret_ciphertext = pending_secret_ciphertext,
              pending_secret_ciphertext = NULL, enabled = 1,
              last_verified_step = ?, updated_at = ?
          WHERE user_id = ? AND enabled = 0
        `).run(acceptedStep, now, req.authUser!.id);
        db.prepare('DELETE FROM user_mfa_recovery_codes WHERE user_id = ?')
          .run(req.authUser!.id);
        const insertRecovery = db.prepare(`
          INSERT INTO user_mfa_recovery_codes (id, user_id, code_hash, created_at)
          VALUES (?, ?, ?, ?)
        `);
        for (const recoveryCode of recoveryCodes) {
          insertRecovery.run(newId('mrc'), req.authUser!.id, hashToken(recoveryCode), now);
        }
        db.prepare('UPDATE user_sessions SET mfa_verified_at = ? WHERE id = ?')
          .run(now, req.authUser!.sessionId);
        recordAuditLog(db, {
          businessId: null,
          actorUserId: req.authUser!.id,
          action: 'auth.mfa_enabled',
          entityType: 'user',
          entityId: req.authUser!.id,
        });
        db.exec('COMMIT;');
      } catch (error) {
        db.exec('ROLLBACK;');
        throw error;
      }
      res.json({
        enabled: true,
        recoveryCodes,
        message: 'Save these recovery codes securely. They will only be shown once.',
      });
    } catch (error) {
      if (error instanceof Error && error.message === 'Stored MFA secret is invalid.') {
        res.status(503).json({ error: 'Stored enrollment data is invalid; restart enrollment.' });
        return;
      }
      if (!res.headersSent) {
        res.status(503).json({ error: 'Two-factor enrollment could not be completed.' });
      }
    }
  });

  router.post('/mfa/challenge', (req, res) => {
    const challengeToken =
      typeof req.body?.challengeToken === 'string' ? req.body.challengeToken.trim() : '';
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    const recoveryCode =
      typeof req.body?.recoveryCode === 'string' ? req.body.recoveryCode.trim().toUpperCase() : '';
    if (!challengeToken || Boolean(code) === Boolean(recoveryCode)) {
      res.status(400).json({ error: 'Enter one authenticator code or one recovery code.' });
      return;
    }

    const now = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE;');
    try {
      const challenge = db.prepare(`
        SELECT c.*, u.email, u.full_name, u.is_super_admin, u.is_active,
               m.secret_ciphertext, m.enabled, m.last_verified_step
        FROM auth_mfa_challenges c
        JOIN users u ON u.id = c.user_id
        JOIN user_mfa m ON m.user_id = c.user_id
        WHERE c.token_hash = ? AND c.consumed_at IS NULL AND c.expires_at > ?
        LIMIT 1
      `).get(hashToken(challengeToken), now) as {
        id: string;
        user_id: string;
        active_business_id: string | null;
        terminal_pairing_id: string | null;
        user_agent: string | null;
        ip_address: string | null;
        is_platform_admin: number;
        email: string;
        full_name: string;
        is_super_admin: number;
        is_active: number;
        secret_ciphertext: string | null;
        enabled: number;
        last_verified_step: number | null;
      } | undefined;

      if (
        !challenge ||
        challenge.enabled !== 1 ||
        challenge.is_active !== 1 ||
        challenge.is_platform_admin !== challenge.is_super_admin
      ) {
        db.exec('ROLLBACK;');
        res.status(401).json({ error: 'Two-factor challenge is invalid or expired.' });
        return;
      }

      let acceptedStep: number | null = null;
      let recoveryCodeId: string | null = null;
      if (recoveryCode) {
        const recoveryRow = db.prepare(`
          SELECT id FROM user_mfa_recovery_codes
          WHERE user_id = ? AND code_hash = ? AND used_at IS NULL LIMIT 1
        `).get(challenge.user_id, hashToken(recoveryCode)) as { id: string } | undefined;
        recoveryCodeId = recoveryRow?.id ?? null;
      } else if (challenge.secret_ciphertext) {
        try {
          acceptedStep = verifyTotpCode(
            decryptMfaSecret(challenge.secret_ciphertext),
            code,
            Date.now(),
            challenge.last_verified_step
          );
        } catch {
          acceptedStep = null;
        }
      }

      if (!recoveryCodeId && acceptedStep === null) {
        db.exec('ROLLBACK;');
        res.status(401).json({ error: 'Authenticator or recovery code is invalid.' });
        return;
      }
      if (
        challenge.active_business_id &&
        !getUserBusinesses(db, challenge.user_id).some(
          (business) => business.businessId === challenge.active_business_id
        )
      ) {
        db.exec('ROLLBACK;');
        res.status(403).json({ error: 'Business access changed. Sign in again.' });
        return;
      }
      if (challenge.terminal_pairing_id) {
        const pairing = db.prepare(`
          SELECT id FROM terminal_pairings WHERE id = ? AND is_active = 1
        `).get(challenge.terminal_pairing_id);
        if (!pairing) {
          db.exec('ROLLBACK;');
          res.status(401).json({ error: 'Terminal pairing was revoked. Pair this terminal again.' });
          return;
        }
      }

      const rawToken = generateOpaqueToken();
      const sessionId = newId('ses');
      const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
      db.prepare(`
        INSERT INTO user_sessions (
          id, user_id, token_hash, active_business_id, terminal_pairing_id,
          user_agent, ip_address, expires_at, created_at, mfa_verified_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        sessionId,
        challenge.user_id,
        hashToken(rawToken),
        challenge.active_business_id,
        challenge.terminal_pairing_id,
        challenge.user_agent,
        challenge.ip_address,
        expiresAt,
        now,
        now
      );
      db.prepare('UPDATE auth_mfa_challenges SET consumed_at = ? WHERE id = ?')
        .run(now, challenge.id);
      if (recoveryCodeId) {
        db.prepare('UPDATE user_mfa_recovery_codes SET used_at = ? WHERE id = ? AND used_at IS NULL')
          .run(now, recoveryCodeId);
      } else {
        db.prepare('UPDATE user_mfa SET last_verified_step = ?, updated_at = ? WHERE user_id = ?')
          .run(acceptedStep, now, challenge.user_id);
      }
      recordAuditLog(db, {
        businessId: challenge.active_business_id,
        actorUserId: challenge.user_id,
        action: recoveryCodeId ? 'auth.mfa_recovery_login' : 'auth.mfa_login',
        entityType: 'user',
        entityId: challenge.user_id,
      });

      router.post('/mfa/recovery-codes/rotate', requireAuth, (req, res) => {
        const password = typeof req.body?.password === 'string' ? req.body.password : '';
        const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
        const recoveryCode =
          typeof req.body?.recoveryCode === 'string' ? req.body.recoveryCode.trim().toUpperCase() : '';
        const user = db.prepare(`
          SELECT password_hash, password_salt FROM users WHERE id = ?
        `).get(req.authUser!.id) as { password_hash: string; password_salt: string } | undefined;
        const mfa = db.prepare(`
          SELECT secret_ciphertext, enabled, last_verified_step FROM user_mfa WHERE user_id = ?
        `).get(req.authUser!.id) as {
          secret_ciphertext: string | null;
          enabled: number;
          last_verified_step: number | null;
        } | undefined;
        if (!user || !mfa || mfa.enabled !== 1) {
          res.status(409).json({ error: 'Two-factor authentication is not enabled.' });
          return;
        }
        if (!verifyPassword(password, user.password_hash, user.password_salt)) {
          res.status(401).json({ error: 'Password confirmation failed.' });
          return;
        }

        let acceptedStep: number | null = null;
        let recoveryCodeId: string | null = null;
        if (recoveryCode) {
          const row = db.prepare(`
            SELECT id FROM user_mfa_recovery_codes
            WHERE user_id = ? AND code_hash = ? AND used_at IS NULL LIMIT 1
          `).get(req.authUser!.id, hashToken(recoveryCode)) as { id: string } | undefined;
          recoveryCodeId = row?.id ?? null;
        } else if (code && mfa.secret_ciphertext) {
          try {
            acceptedStep = verifyTotpCode(
              decryptMfaSecret(mfa.secret_ciphertext),
              code,
              Date.now(),
              mfa.last_verified_step
            );
          } catch {
            acceptedStep = null;
          }
        }
        if (!recoveryCodeId && acceptedStep === null) {
          res.status(401).json({ error: 'Authenticator or recovery code is invalid.' });
          return;
        }

        const codes = Array.from({ length: 10 }, generateRecoveryCode);
        const now = new Date().toISOString();
        db.exec('BEGIN IMMEDIATE;');
        try {
          if (recoveryCodeId) {
            db.prepare('UPDATE user_mfa_recovery_codes SET used_at = ? WHERE id = ? AND used_at IS NULL')
              .run(now, recoveryCodeId);
          }
          db.prepare('DELETE FROM user_mfa_recovery_codes WHERE user_id = ?')
            .run(req.authUser!.id);
          const insert = db.prepare(`
            INSERT INTO user_mfa_recovery_codes (id, user_id, code_hash, created_at)
            VALUES (?, ?, ?, ?)
          `);
          for (const nextCode of codes) {
            insert.run(newId('mrc'), req.authUser!.id, hashToken(nextCode), now);
          }
          if (acceptedStep !== null) {
            db.prepare('UPDATE user_mfa SET last_verified_step = ?, updated_at = ? WHERE user_id = ?')
              .run(acceptedStep, now, req.authUser!.id);
          }
          recordAuditLog(db, {
            businessId: null,
            actorUserId: req.authUser!.id,
            action: 'auth.mfa_recovery_codes_rotated',
            entityType: 'user',
            entityId: req.authUser!.id,
          });
          db.exec('COMMIT;');
        } catch (error) {
          db.exec('ROLLBACK;');
          throw error;
        }
        res.json({ recoveryCodes: codes });
      });
      db.exec('COMMIT;');

      const businesses = challenge.is_super_admin === 1
        ? []
        : getUserBusinesses(db, challenge.user_id);
      res.json({
        token: rawToken,
        expiresAt,
        user: {
          id: challenge.user_id,
          email: challenge.email,
          fullName: challenge.full_name,
          isSuperAdmin: challenge.is_super_admin === 1,
        },
        businesses,
        activeBusinessId: challenge.active_business_id,
      });
    } catch (error) {
      db.exec('ROLLBACK;');
      throw error;
    }
  });

  router.post('/mfa/disable', requireAuth, (req, res) => {
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    const recoveryCode =
      typeof req.body?.recoveryCode === 'string' ? req.body.recoveryCode.trim().toUpperCase() : '';
    const user = db.prepare(`
      SELECT password_hash, password_salt FROM users WHERE id = ?
    `).get(req.authUser!.id) as { password_hash: string; password_salt: string } | undefined;
    const mfa = db.prepare(`
      SELECT secret_ciphertext, enabled, last_verified_step FROM user_mfa WHERE user_id = ?
    `).get(req.authUser!.id) as {
      secret_ciphertext: string | null;
      enabled: number;
      last_verified_step: number | null;
    } | undefined;
    if (!user || !mfa || mfa.enabled !== 1) {
      res.status(409).json({ error: 'Two-factor authentication is not enabled.' });
      return;
    }
    if (!verifyPassword(password, user.password_hash, user.password_salt)) {
      res.status(401).json({ error: 'Password confirmation failed.' });
      return;
    }

    let acceptedStep: number | null = null;
    let recoveryCodeId: string | null = null;
    if (recoveryCode) {
      const row = db.prepare(`
        SELECT id FROM user_mfa_recovery_codes
        WHERE user_id = ? AND code_hash = ? AND used_at IS NULL LIMIT 1
      `).get(req.authUser!.id, hashToken(recoveryCode)) as { id: string } | undefined;
      recoveryCodeId = row?.id ?? null;
    } else if (code && mfa.secret_ciphertext) {
      try {
        acceptedStep = verifyTotpCode(
          decryptMfaSecret(mfa.secret_ciphertext),
          code,
          Date.now(),
          mfa.last_verified_step
        );
      } catch {
        acceptedStep = null;
      }
    }
    if (!recoveryCodeId && acceptedStep === null) {
      res.status(401).json({ error: 'Authenticator or recovery code is invalid.' });
      return;
    }
    const now = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE;');
    try {
      if (recoveryCodeId) {
        db.prepare('UPDATE user_mfa_recovery_codes SET used_at = ? WHERE id = ? AND used_at IS NULL')
          .run(now, recoveryCodeId);
      }
      db.prepare(`
        UPDATE user_mfa
        SET secret_ciphertext = NULL, pending_secret_ciphertext = NULL,
            enabled = 0, last_verified_step = NULL, updated_at = ?
        WHERE user_id = ?
      `).run(now, req.authUser!.id);
      db.prepare('DELETE FROM user_mfa_recovery_codes WHERE user_id = ?')
        .run(req.authUser!.id);
      recordAuditLog(db, {
        businessId: null,
        actorUserId: req.authUser!.id,
        action: 'auth.mfa_disabled',
        entityType: 'user',
        entityId: req.authUser!.id,
      });
      db.exec('COMMIT;');
    } catch (error) {
      db.exec('ROLLBACK;');
      throw error;
    }
    res.json({ enabled: false });
  });

  router.get('/me', requireAuth, (req, res) => {
    const businesses = getUserBusinesses(db, req.authUser!.id);
    res.json({
      user: {
        id: req.authUser!.id,
        email: req.authUser!.email,
        fullName: req.authUser!.fullName,
        isSuperAdmin: req.authUser!.isSuperAdmin,
      },
      businesses,
    });
  });

  router.post('/password-recovery/request', async (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }

    const userRow = db
      .prepare('SELECT id, is_active FROM users WHERE email = ?')
      .get(email) as { id: string; is_active: number } | undefined;

    if (!userRow || userRow.is_active !== 1) {
      res.json({
        ok: true,
        deliveryMode: process.env.SMTP_HOST ? 'email' : 'local-workstation',
        message: 'If an active account exists for that email, recovery instructions are ready.',
      });
      return;
    }

    const recoveryCode = generateRecoveryCode();
    const tokenHash = hashToken(recoveryCode);
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + RECOVERY_TTL_MS).toISOString();

    db.prepare(`
      INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(newId('rst'), userRow.id, tokenHash, expiresAt, now);

    recordAuditLog(db, {
      businessId: null,
      actorUserId: userRow.id,
      action: 'auth.password_recovery_requested',
      entityType: 'user',
      entityId: userRow.id,
    });

    const smtpConfigured = hasSmtpConfiguration();
    const smtpRequested = Boolean(process.env.SMTP_HOST?.trim());
    const isProduction = process.env.NODE_ENV === 'production';
    const forwardedHeader = req.headers['x-forwarded-for'];
    const forwardedIp =
      typeof forwardedHeader === 'string'
        ? forwardedHeader.split(',')[0].trim()
        : Array.isArray(forwardedHeader) && forwardedHeader.length > 0
          ? forwardedHeader[0].split(',')[0].trim()
          : '';
    const clientIp = req.socket.remoteAddress || '';
    const isLoopbackClient =
      clientIp === '127.0.0.1' || clientIp === '::1' || clientIp === '::ffff:127.0.0.1';
    const allowLocalRecoveryPreview =
      !smtpRequested && !isProduction && isLoopbackClient && !forwardedIp;

    if (smtpRequested) {
      try {
        await deliverRecoveryCode(email, recoveryCode);
      } catch {
        db.prepare('DELETE FROM password_reset_tokens WHERE token_hash = ?').run(tokenHash);
        res.status(503).json({
          error: 'Password recovery email could not be delivered. Contact your administrator.',
        });
        return;
      }
    } else if (isProduction) {
      db.prepare('DELETE FROM password_reset_tokens WHERE token_hash = ?').run(tokenHash);
      res.status(503).json({
        error: 'Password recovery is not configured on this workstation. Contact your administrator.',
      });
      return;
    }

    res.json({
      ok: true,
      deliveryMode: smtpRequested ? 'email' : 'local-workstation',
      message: smtpConfigured
        ? 'Recovery code dispatched to your registered email.'
        : allowLocalRecoveryPreview
          ? 'SMTP is not configured on this local workstation. Use the single-use recovery code below within 15 minutes.'
          : 'Recovery code generated on the host workstation. Contact your administrator or sign in directly on the host workstation.',
      ...(allowLocalRecoveryPreview ? { localRecoveryCode: recoveryCode } : {}),
    });
  });

  router.post('/password-recovery/confirm', (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    const recoveryCode =
      typeof body?.recoveryCode === 'string' ? body.recoveryCode.trim().toUpperCase() : '';
    const newPassword = typeof body?.newPassword === 'string' ? body.newPassword : '';

    if (!isValidEmail(email) || !recoveryCode) {
      res.status(400).json({ error: 'Email and recovery code are required.' });
      return;
    }
    const passwordError = validatePasswordStrength(newPassword);
    if (passwordError) {
      res.status(400).json({ error: passwordError });
      return;
    }

    const userRow = db
      .prepare('SELECT id FROM users WHERE email = ? AND is_active = 1')
      .get(email) as { id: string } | undefined;

    if (!userRow) {
      res.status(400).json({ error: 'Invalid or expired recovery code.' });
      return;
    }

    const codeHash = hashToken(recoveryCode);
    const tokenRow = db
      .prepare(`
        SELECT id, expires_at, used_at
        FROM password_reset_tokens
        WHERE user_id = ? AND token_hash = ?
      `)
      .get(userRow.id, codeHash) as
      | { id: string; expires_at: string; used_at: string | null }
      | undefined;

    if (!tokenRow || tokenRow.used_at !== null || new Date(tokenRow.expires_at).getTime() <= Date.now()) {
      res.status(400).json({ error: 'Invalid or expired recovery code.' });
      return;
    }

    const { hash, salt } = hashPassword(newPassword);
    const now = new Date().toISOString();

    db.exec('BEGIN IMMEDIATE;');
    try {
      db.prepare('UPDATE users SET password_hash = ?, password_salt = ?, updated_at = ? WHERE id = ?').run(
        hash,
        salt,
        now,
        userRow.id
      );
      db.prepare('UPDATE password_reset_tokens SET used_at = ? WHERE id = ?').run(now, tokenRow.id);
      db.prepare('UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(
        now,
        userRow.id
      );
      db.prepare('DELETE FROM login_attempts WHERE identifier = ?').run(`login:${email}`);

      recordAuditLog(db, {
        businessId: null,
        actorUserId: userRow.id,
        action: 'auth.password_reset_completed',
        entityType: 'user',
        entityId: userRow.id,
      });

      db.exec('COMMIT;');
    } catch (error) {
      db.exec('ROLLBACK;');
      throw error;
    }

    res.json({ ok: true, message: 'Password updated. You can now sign in with your new password.' });
  });

  return router;
}

function isLoopbackAddress(address: string | undefined): boolean {
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

function isValidLoginIdentifier(identifier: string): boolean {
  return isValidEmail(identifier) || /^[a-z0-9][a-z0-9._-]{2,63}$/.test(identifier);
}
