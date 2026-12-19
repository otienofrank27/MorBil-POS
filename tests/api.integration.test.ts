// @vitest-environment node
import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiApp } from '../server/src/app';
import { createSqliteDatabase } from '../server/src/database/sqlite';

describe('Phase 2 Auth, RBAC, Multi-Tenancy, and Super Admin API integration', () => {
  let server: http.Server;
  let baseUrl = '';
  let db: ReturnType<typeof createSqliteDatabase>;

  beforeAll(async () => {
    db = createSqliteDatabase(':memory:');
    const app = createApiApp(db);
    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  });

  async function api(path: string, options: RequestInit & { token?: string } = {}) {
    const headers: Record<string, string> = {
      ...Object.fromEntries(new Headers(options.headers).entries()),
      'Content-Type': 'application/json',
    };
    if (options.token) {
      headers.Authorization = `Bearer ${options.token}`;
    }
    const res = await fetch(`${baseUrl}${path}`, {
      ...options,
      headers,
    });
    const body = await res.json();
    return { status: res.status, body };
  }

  it('enforces first-run registration, Super Admin lock, multi-business isolation, RBAC, recovery, and rate limits', async () => {
    const boot1 = await api('/api/auth/bootstrap-status');
    expect(boot1.status).toBe(200);
    expect(boot1.body).toEqual({
      hasUsers: false,
      hasSuperAdmin: false,
      smtpConfigured: false,
    });

    const regOwner = await api('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({
        email: 'owner@morbil.test',
        fullName: 'Amina Hassan',
        password: 'Password123',
        pin: '8642',
        businessName: 'Savanna Mart',
        category: 'supermarket',
        branchName: 'Nairobi CBD',
        country: 'Kenya',
        baseCurrencyCode: 'KES',
        enabledModules: ['retail_pos'],
      }),
    });
    expect(regOwner.status).toBe(201);
    expect(regOwner.body.user.isSuperAdmin).toBe(false);
    const ownerToken = regOwner.body.token as string;
    const bizAId = regOwner.body.activeBusinessId as string;
    const branchAId = regOwner.body.businesses[0].branches[0].id as string;
    const previousBootstrapSecret = process.env.SUPER_ADMIN_BOOTSTRAP_SECRET;
    process.env.SUPER_ADMIN_BOOTSTRAP_SECRET = 'test-only-platform-bootstrap-secret';
    let platformToken = '';
    try {
      const platformBootstrap = await api('/api/auth/super-admin/bootstrap', {
        method: 'POST',
        headers: { 'x-bootstrap-secret': 'test-only-platform-bootstrap-secret' },
        body: JSON.stringify({
          email: 'platform@morbil.test',
          fullName: 'Platform Owner',
          password: 'PlatformStrong2026',
        }),
      });
      expect(platformBootstrap.status).toBe(201);
      const platformLogin = await api('/api/auth/super-admin/login', {
        method: 'POST',
        body: JSON.stringify({
          email: 'platform@morbil.test',
          password: 'PlatformStrong2026',
        }),
      });
      expect(platformLogin.status).toBe(200);
      expect(platformLogin.body.user.isSuperAdmin).toBe(true);
      expect(platformLogin.body.businesses).toHaveLength(0);
      platformToken = platformLogin.body.token as string;
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO business_members (
          id, business_id, user_id, role_id, branch_id, status, created_at, updated_at
        ) VALUES (?, ?, ?, 'role_business_owner', ?, 'active', ?, ?)
      `).run(
        'test-platform-business-membership',
        bizAId,
        platformLogin.body.user.id,
        branchAId,
        now,
        now
      );
      const platformStoreAccess = await api(`/api/businesses/${bizAId}/members`, {
        token: platformToken,
      });
      expect(platformStoreAccess.status).toBe(403);
    } finally {
      if (previousBootstrapSecret === undefined) {
        delete process.env.SUPER_ADMIN_BOOTSTRAP_SECRET;
      } else {
        process.env.SUPER_ADMIN_BOOTSTRAP_SECRET = previousBootstrapSecret;
      }
    }

    const unauthRegister = await api('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        email: 'public-attacker@morbil.test',
        fullName: 'Public User',
        password: 'Password123',
        pin: '1234',
        businessName: 'Unauthorized Shop',
        category: 'retail',
        branchName: 'Main',
        country: 'Kenya',
        baseCurrencyCode: 'USD',
      }),
    });
    expect(unauthRegister.status).toBe(401);

    const hijackSuper = await api('/api/auth/register', {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        email: 'other@morbil.test',
        fullName: 'Other Owner',
        password: 'Password123',
        claimSuperAdmin: true,
        businessName: 'Other Shop',
        category: 'retail',
        branchName: 'Main',
        country: 'Kenya',
        baseCurrencyCode: 'USD',
      }),
    });
    expect(hijackSuper.status).toBe(400);

    const createBizB = await api('/api/businesses', {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        businessName: 'Coastal Pharmacy',
        category: 'pharmacy',
        branchName: 'Mombasa Branch',
        country: 'Kenya',
        baseCurrencyCode: 'USD',
        enabledModules: ['retail_pos', 'pharmacy_rx'],
      }),
    });
    expect(createBizB.status).toBe(201);
    const bizBId = createBizB.body.business.businessId as string;

    const customRoleRes = await api(`/api/businesses/${bizAId}/roles`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        name: 'Shift Lead',
        description: 'Handles approvals',
        permissions: ['view_records', 'create_records', 'approve_transactions'],
      }),
    });
    expect(customRoleRes.status).toBe(201);

    const addCashierRes = await api(`/api/businesses/${bizAId}/members`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        email: 'cashier@morbil.test',
        fullName: 'David Otieno',
        password: 'CashierPass1',
        pin: '1234',
        roleId: 'role_cashier',
        branchId: branchAId,
      }),
    });
    expect(addCashierRes.status).toBe(201);

    const cashierLogin = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'cashier@morbil.test', password: 'CashierPass1' }),
    });
    expect(cashierLogin.status).toBe(200);
    const cashierToken = cashierLogin.body.token as string;
    expect(cashierLogin.body.businesses.length).toBe(1);
    const cashierMemberId = addCashierRes.body.memberId as string;

    const pairing = await api(`/api/businesses/${bizAId}/branches/${branchAId}/terminal-pair`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({ terminalLabel: 'Front Counter' }),
    });
    expect(pairing.status).toBe(201);
    expect(pairing.body.registrationId).toBeTruthy();
    const terminalStaff = await api('/api/auth/paired-terminal/staff', {
      headers: { 'x-terminal-token': pairing.body.pairingToken as string },
    });
    expect(terminalStaff.status).toBe(200);
    expect(terminalStaff.body.staff.map((staff: { id: string }) => staff.id)).toContain(
      addCashierRes.body.userId
    );
    const pairedLogin = await api('/api/auth/pin-login', {
      method: 'POST',
      body: JSON.stringify({
        userId: addCashierRes.body.userId,
        pairingToken: pairing.body.pairingToken,
        pin: '1234',
      }),
    });
    expect(pairedLogin.status).toBe(200);
    expect(pairedLogin.body.activeBusinessId).toBe(bizAId);

    const terminalHistory = await api(`/api/businesses/${bizAId}/terminal-registrations`, {
      token: ownerToken,
    });
    expect(terminalHistory.status).toBe(200);
    expect(terminalHistory.body.registrations).toEqual([
      expect.objectContaining({
        id: pairing.body.registrationId,
        terminalLabel: 'Front Counter',
        status: 'active',
      }),
    ]);

    const replacementPairing = await api(
      `/api/businesses/${bizAId}/branches/${branchAId}/terminal-pair`,
      {
        method: 'POST',
        token: ownerToken,
        body: JSON.stringify({ terminalLabel: 'Front Counter 2' }),
      }
    );
    expect(replacementPairing.status).toBe(201);
    expect(
      (
        await api('/api/auth/paired-terminal/staff', {
          headers: { 'x-terminal-token': pairing.body.pairingToken as string },
        })
      ).status
    ).toBe(401);
    expect((await api('/api/auth/me', { token: pairedLogin.body.token })).status).toBe(401);

    const replacementLogin = await api('/api/auth/pin-login', {
      method: 'POST',
      body: JSON.stringify({
        userId: addCashierRes.body.userId,
        pairingToken: replacementPairing.body.pairingToken,
        pin: '1234',
      }),
    });
    expect(replacementLogin.status).toBe(200);
    expect((await api('/api/auth/me', { token: replacementLogin.body.token })).status).toBe(200);

    const unpair = await api(
      `/api/businesses/${bizAId}/branches/${branchAId}/terminal-pair`,
      { method: 'DELETE', token: ownerToken }
    );
    expect(unpair.status).toBe(200);
    expect((await api('/api/auth/me', { token: replacementLogin.body.token })).status).toBe(401);
    const revokedHistory = await api(`/api/businesses/${bizAId}/terminal-registrations`, {
      token: ownerToken,
    });
    expect(revokedHistory.body.registrations.map((item: { status: string }) => item.status)).toEqual([
      'revoked',
      'revoked',
    ]);

    const crossTenant = await api(`/api/businesses/${bizBId}/members`, {
      token: cashierToken,
    });
    expect(crossTenant.status).toBe(403);

    const forbiddenTeam = await api(`/api/businesses/${bizAId}/members`, {
      token: cashierToken,
    });
    expect(forbiddenTeam.status).toBe(403);

    const forbiddenPosOverview = await api(`/api/businesses/${bizAId}/pos/overview`, {
      token: cashierToken,
    });
    expect(forbiddenPosOverview.status).toBe(403);

    const forbiddenSettings = await api(`/api/businesses/${bizAId}`, {
      method: 'PATCH',
      token: cashierToken,
      body: JSON.stringify({ businessName: 'Hacked Name' }),
    });
    expect(forbiddenSettings.status).toBe(403);

    const forbiddenAdmin = await api('/api/admin/overview', { token: cashierToken });
    expect(forbiddenAdmin.status).toBe(403);

    const suspendCashier = await api(`/api/businesses/${bizAId}/members/${cashierMemberId}`, {
      method: 'PATCH',
      token: ownerToken,
      body: JSON.stringify({ status: 'suspended' }),
    });
    expect(suspendCashier.status).toBe(200);
    expect((await api('/api/auth/me', { token: cashierToken })).status).toBe(401);
    expect(
      (
        await api('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email: 'cashier@morbil.test', password: 'CashierPass1' }),
        })
      ).status
    ).toBe(403);

    const reactivateCashier = await api(`/api/businesses/${bizAId}/members/${cashierMemberId}`, {
      method: 'PATCH',
      token: ownerToken,
      body: JSON.stringify({ status: 'active' }),
    });
    expect(reactivateCashier.status).toBe(200);
    const reactivatedLogin = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'cashier@morbil.test', password: 'CashierPass1' }),
    });
    expect(reactivatedLogin.status).toBe(200);
    const activeCashierToken = reactivatedLogin.body.token as string;

    expect((await api('/api/admin/overview', { token: ownerToken })).status).toBe(403);
    const adminOverview = await api('/api/admin/overview', { token: platformToken });
    expect(adminOverview.status).toBe(200);
    expect(adminOverview.body.stats.totalBusinesses).toBe(2);
    expect(
      (
        await api('/api/admin/smtp/test', {
          method: 'POST',
          token: ownerToken,
        })
      ).status
    ).toBe(403);

    const recReq = await api('/api/auth/password-recovery/request', {
      method: 'POST',
      body: JSON.stringify({ email: 'cashier@morbil.test' }),
    });
    expect(recReq.status).toBe(200);
    expect(recReq.body.localRecoveryCode).toBeTruthy();

    const recConfirm = await api('/api/auth/password-recovery/confirm', {
      method: 'POST',
      body: JSON.stringify({
        email: 'cashier@morbil.test',
        recoveryCode: recReq.body.localRecoveryCode,
        newPassword: 'NewPassword99',
      }),
    });
    expect(recConfirm.status).toBe(200);

    const staleCheck = await api('/api/auth/me', { token: activeCashierToken });
    expect(staleCheck.status).toBe(401);

    for (let i = 0; i < 5; i++) {
      const bad = await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: 'cashier@morbil.test', password: 'WrongPassword1' }),
      });
      expect(bad.status).toBe(401);
    }
    const locked = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'cashier@morbil.test', password: 'NewPassword99' }),
    });
    expect(locked.status).toBe(429);
  });
});
