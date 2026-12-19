// @vitest-environment node
import http from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiApp } from '../server/src/app';
import { createSqliteDatabase } from '../server/src/database/sqlite';

describe('owner-approved temporary support access', () => {
  let server: http.Server;
  let db: ReturnType<typeof createSqliteDatabase>;
  let baseUrl = '';
  let ownerToken = '';
  let adminToken = '';
  let businessId = '';

  beforeEach(async () => {
    vi.stubEnv('SUPER_ADMIN_BOOTSTRAP_SECRET', 'local-test-bootstrap-secret');
    db = createSqliteDatabase(':memory:');
    server = http.createServer(createApiApp(db));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${address.port}`;

    const owner = await api('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({
        email: 'owner@support.test',
        fullName: 'Business Owner',
        password: 'StrongPassword123',
        pin: '8642',
        businessName: 'Support Shop',
        category: 'retail',
        branchName: 'Main',
        country: 'Kenya',
        baseCurrencyCode: 'KES',
      }),
    });
    expect(owner.status).toBe(201);
    ownerToken = owner.body.token;
    businessId = owner.body.activeBusinessId;

    const bootstrapped = await api('/api/auth/super-admin/bootstrap', {
      method: 'POST',
      headers: { 'X-Bootstrap-Secret': 'local-test-bootstrap-secret' },
      body: JSON.stringify({
        email: 'platform@support.test',
        password: 'PlatformPassword123',
        fullName: 'Platform Admin',
      }),
    });
    expect(bootstrapped.status).toBe(201);
    const admin = await api('/api/auth/super-admin/login', {
      method: 'POST',
      body: JSON.stringify({
        email: 'platform@support.test',
        password: 'PlatformPassword123',
      }),
    });
    expect(admin.status).toBe(200);
    adminToken = admin.body.token;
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

  it('requires explicit owner approval, limits diagnostics to the approved scope, and audits access', async () => {
    const requested = await api('/api/admin/support-access/requests', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        businessId,
        scope: 'terminal_diagnostics',
        taskDescription: 'Troubleshoot terminal pairing status for the front counter.',
      }),
    });
    expect(requested.status, JSON.stringify(requested.body)).toBe(201);

    const premature = await api(
      `/api/admin/support-access/${requested.body.requestId}/diagnostics`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    );
    expect(premature.status).toBe(403);

    const ownerView = await api(`/api/businesses/${businessId}/support-access-requests`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    expect(ownerView.status).toBe(200);
    expect(ownerView.body.requests[0].status).toBe('pending');
    const approved = await api(
      `/api/businesses/${businessId}/support-access-requests/${requested.body.requestId}`,
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${ownerToken}` },
        body: JSON.stringify({ decision: 'approve', durationMinutes: 30 }),
      }
    );
    expect(approved.status).toBe(200);

    const diagnostics = await api(
      `/api/admin/support-access/${requested.body.requestId}/diagnostics`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    );
    expect(diagnostics.status).toBe(200);
    expect(diagnostics.body.diagnostics).toEqual({ terminalCount: 0, active: 0, revoked: 0 });
    expect(JSON.stringify(diagnostics.body)).not.toMatch(/sale|customer|revenue|receipt/i);

    const platformBusinessAccess = await api(
      `/api/businesses/${businessId}/support-access-requests`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    );
    expect(platformBusinessAccess.status).toBe(403);

    const revoked = await api(
      `/api/businesses/${businessId}/support-access-requests/${requested.body.requestId}`,
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${ownerToken}` },
        body: JSON.stringify({ decision: 'revoke' }),
      }
    );
    expect(revoked.status).toBe(200);
    const afterRevocation = await api(
      `/api/admin/support-access/${requested.body.requestId}/diagnostics`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    );
    expect(afterRevocation.status).toBe(403);

    const auditCount = db.prepare(`
      SELECT COUNT(*) AS count FROM support_access_audit WHERE request_id = ?
    `).get(requested.body.requestId) as { count: number };
    expect(auditCount.count).toBeGreaterThanOrEqual(4);
  });
});
