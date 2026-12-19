// @vitest-environment node
import express from 'express';
import http from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRateLimit } from '../server/src/middleware/rateLimit';
import { createAuthRouter } from '../server/src/modules/authRoutes';
import { createSqliteDatabase } from '../server/src/database/sqlite';
import {
  decryptMfaSecret,
  encryptMfaSecret,
  generateTotpCode,
  verifyTotpCode,
} from '../server/src/services/security';

describe('Authentication delivery and request rate limits', () => {
  let server: http.Server;
  let db: ReturnType<typeof createSqliteDatabase>;
  let baseUrl = '';
  let delivery: ReturnType<typeof vi.fn<(email: string, code: string) => Promise<void>>>;

  beforeEach(async () => {
    vi.stubEnv('SMTP_HOST', 'smtp.example.test');
    vi.stubEnv('SMTP_PORT', '587');
    vi.stubEnv('SMTP_SECURE', 'false');
    vi.stubEnv('SMTP_USER', '');
    vi.stubEnv('SMTP_PASSWORD', '');
    vi.stubEnv('SMTP_FROM', 'pos@example.test');
    db = createSqliteDatabase(':memory:');
    delivery = vi.fn(async (_email: string, _code: string): Promise<void> => undefined);
    const app = express();
    app.use(express.json());
    app.use('/api/auth', createAuthRouter(db, delivery));
    app.get('/limited', createRateLimit(2, 60_000), (_req, res) => res.json({ ok: true }));
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    vi.unstubAllEnvs();
  });

  async function api(url: string, options: RequestInit = {}) {
    const response = await fetch(`${baseUrl}${url}`, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...options.headers },
    });
    return { status: response.status, body: await response.json() };
  }

  async function registerUser() {
    return api('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({
        email: 'recovery@example.test',
        fullName: 'Recovery User',
        password: 'StrongPassword123',
        pin: '8642',
        businessName: 'Recovery Shop',
        category: 'retail',
        branchName: 'Main',
        country: 'Kenya',
        baseCurrencyCode: 'KES',
      }),
    });
  }

  it('rejects unauthenticated and non-admin registration, locks local bootstrap after first use, and supports PIN & unified admin login', async () => {
    const setup = await registerUser();
    expect(setup.status).toBe(201);
    const ownerToken = setup.body.token as string;
    const bizId = setup.body.activeBusinessId as string;
    const branchId = setup.body.businesses[0].branches[0].id as string;

    const unauthRegistration = await api('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        email: 'public-owner@morbil.test',
        username: 'public-owner',
        fullName: 'Public Store Owner',
        password: 'StrongPass2026',
        pin: '8642',
        businessName: 'Public Store',
        category: 'retail',
        branchName: 'Main Branch',
        country: 'Kenya',
        baseCurrencyCode: 'KES',
        enabledModules: ['retail_pos'],
      }),
    });
    expect(unauthRegistration.status).toBe(401);

    db.prepare(`
      INSERT INTO users (id, email, username, full_name, password_hash, password_salt, is_super_admin, is_active, created_at, updated_at)
      VALUES ('usr_cashier_sec', 'cashier@example.test', 'cashiersec', 'Cashier Sec', 'h', 's', 0, 1, datetime('now'), datetime('now'))
    `).run();
    db.prepare(`
      INSERT INTO business_members (id, business_id, user_id, role_id, branch_id, status, created_at, updated_at)
      VALUES ('mbr_cashier_sec', ?, 'usr_cashier_sec', 'role_cashier', ?, 'active', datetime('now'), datetime('now'))
    `).run(bizId, branchId);
    db.prepare(`
      INSERT INTO user_sessions (id, user_id, token_hash, active_business_id, expires_at, created_at)
      VALUES ('ses_cashier_sec', 'usr_cashier_sec', ?, ?, ?, datetime('now'))
    `).run(
      (await import('../server/src/services/security')).hashToken('cashier-sec-token'),
      bizId,
      new Date(Date.now() + 60_000).toISOString()
    );

    const cashierRegistration = await api('/api/auth/register', {
      method: 'POST',
      headers: { Authorization: 'Bearer cashier-sec-token' },
      body: JSON.stringify({
        email: 'cashier-created@morbil.test',
        username: 'cashier-created',
        fullName: 'Blocked Store',
        password: 'StrongPass2026',
        pin: '8642',
        businessName: 'Blocked Store',
        category: 'retail',
        branchName: 'Main Branch',
        country: 'Kenya',
        baseCurrencyCode: 'KES',
        enabledModules: ['retail_pos'],
      }),
    });
    expect(cashierRegistration.status).toBe(403);

    const adminRegistration = await api('/api/auth/register', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({
        email: 'new-owner@morbil.test',
        username: 'new-owner',
        fullName: 'New Store Owner',
        password: 'StrongPass2026',
        pin: '8642',
        businessName: 'New Store',
        category: 'retail',
        branchName: 'Main Branch',
        country: 'Kenya',
        baseCurrencyCode: 'KES',
        enabledModules: ['retail_pos'],
      }),
    });
    expect(adminRegistration.status).toBe(201);
    expect(adminRegistration.body.ok).toBe(true);
    expect(adminRegistration.body.user.isSuperAdmin).toBe(false);
    expect(adminRegistration.body.token).toBeUndefined();

    const secondSetup = await api('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({
        email: 'another@example.test',
        fullName: 'Another Admin',
        password: 'StrongPassword123',
        pin: '1234',
        businessName: 'Another Shop',
        category: 'retail',
        branchName: 'Main',
        country: 'Kenya',
        baseCurrencyCode: 'KES',
      }),
    });
    expect(secondSetup.status).toBe(409);

    const pinLogin = await api('/api/auth/pin-login', {
      method: 'POST',
      body: JSON.stringify({ username: 'recovery@example.test', pin: '8642' }),
    });
    expect(pinLogin.status).toBe(200);
    expect(pinLogin.body.user.email).toBe('recovery@example.test');
  });

  it('sends recovery codes only through the configured mail delivery callback', async () => {
    expect((await registerUser()).status).toBe(201);
    const recovery = await api('/api/auth/password-recovery/request', {
      method: 'POST',
      body: JSON.stringify({ email: 'recovery@example.test' }),
    });

    expect(recovery.status).toBe(200);
    expect(recovery.body.deliveryMode).toBe('email');
    expect(recovery.body.localRecoveryCode).toBeUndefined();
    expect(delivery).toHaveBeenCalledOnce();
    expect(delivery.mock.calls[0][0]).toBe('recovery@example.test');
    expect(db.prepare('SELECT COUNT(*) AS count FROM password_reset_tokens').get()).toEqual({ count: 1 });
  });

  it('invalidates recovery tokens and reports failure when email delivery fails', async () => {
    delivery.mockRejectedValueOnce(new Error('SMTP credentials must not be returned'));
    expect((await registerUser()).status).toBe(201);
    const recovery = await api('/api/auth/password-recovery/request', {
      method: 'POST',
      body: JSON.stringify({ email: 'recovery@example.test' }),
    });

    expect(recovery.status).toBe(503);
    expect(recovery.body.error).not.toContain('SMTP credentials');
    expect(db.prepare('SELECT COUNT(*) AS count FROM password_reset_tokens').get()).toEqual({ count: 0 });
  });

  it('rate-limits by socket address and ignores spoofed forwarded IP headers', async () => {
    expect((await api('/limited', { headers: { 'X-Forwarded-For': '192.0.2.1' } })).status).toBe(200);
    expect((await api('/limited', { headers: { 'X-Forwarded-For': '192.0.2.2' } })).status).toBe(200);
    const blocked = await api('/limited', { headers: { 'X-Forwarded-For': '192.0.2.3' } });

    expect(blocked.status).toBe(429);
  });

  it('defaults new payment records to pending until a cashier/provider verifies them', () => {
    const statusColumn = (
      db.prepare('PRAGMA table_info(sale_payments)').all() as Array<{
        name: string;
        dflt_value: string | null;
      }>
    ).find((column) => column.name === 'status');

    expect(statusColumn?.dflt_value).toBe("'pending'");
  });

  it('encrypts MFA secrets and validates TOTP codes with replay protection', () => {
    vi.stubEnv('MORBIL_ENCRYPTION_KEY', 'a'.repeat(64));
    const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
    const ciphertext = encryptMfaSecret(secret);
    expect(ciphertext).not.toContain(secret);
    expect(decryptMfaSecret(ciphertext)).toBe(secret);
    const code = generateTotpCode(secret, 59_000);
    expect(code).toBe('287082');
    expect(verifyTotpCode(secret, code, 59_000)).toBe(1);
    expect(verifyTotpCode(secret, code, 59_000, 1)).toBeNull();
  });

  it('requires a valid second factor after password login and accepts a one-use recovery code', async () => {
    vi.stubEnv('MORBIL_ENCRYPTION_KEY', 'b'.repeat(64));
    const registration = await registerUser();
    const access = (token: string) => ({ Authorization: `Bearer ${token}` });
    const started = await api('/api/auth/mfa/enroll/start', {
      method: 'POST',
      headers: access(registration.body.token),
    });
    expect(started.status).toBe(200);
    const enrollmentCode = generateTotpCode(started.body.secret);
    const enabled = await api('/api/auth/mfa/enroll/confirm', {
      method: 'POST',
      headers: access(registration.body.token),
      body: JSON.stringify({ code: enrollmentCode }),
    });
    expect(enabled.status).toBe(200);
    expect(enabled.body.recoveryCodes).toHaveLength(10);

    const login = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'recovery@example.test', password: 'StrongPassword123' }),
    });
    expect(login.status).toBe(200);
    expect(login.body.mfaRequired).toBe(true);
    expect(login.body.token).toBeUndefined();

    const challenge = await api('/api/auth/mfa/challenge', {
      method: 'POST',
      body: JSON.stringify({
        challengeToken: login.body.challengeToken,
        recoveryCode: enabled.body.recoveryCodes[0],
      }),
    });
    expect(challenge.status).toBe(200);
    expect(challenge.body.user.email).toBe('recovery@example.test');
    const replay = await api('/api/auth/mfa/challenge', {
      method: 'POST',
      body: JSON.stringify({
        challengeToken: login.body.challengeToken,
        recoveryCode: enabled.body.recoveryCodes[0],
      }),
    });
    expect(replay.status).toBe(401);
  });
});
