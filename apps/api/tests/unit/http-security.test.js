/**
 * HTTP-level security without a database: the data layer is mocked so authentication,
 * CSRF, RBAC, headers, validation and Problem Details are exercised through real requests.
 */
import request from 'supertest';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const users = {
  1: { Id: 1, Email: 'admin@example.org', FullName: 'Ada Admin', RoleId: 1, IsActive: 1, TokenVersion: 0, MfaEnabled: 1, MustChangePassword: 0 },
  2: { Id: 2, Email: 'rev@example.org', FullName: 'Rae Reviewer', RoleId: 2, IsActive: 1, TokenVersion: 0, MfaEnabled: 0, MustChangePassword: 0 },
  3: { Id: 3, Email: 'view@example.org', FullName: 'Vic Viewer', RoleId: 3, IsActive: 1, TokenVersion: 0, MfaEnabled: 0, MustChangePassword: 0 },
  4: { Id: 4, Email: 'old@example.org', FullName: 'Old Token', RoleId: 2, IsActive: 1, TokenVersion: 5, MfaEnabled: 0, MustChangePassword: 0 },
};

vi.mock('../../src/core/db/database.js', async (importOriginal) => {
  const real = await importOriginal();
  const fake = {
    query: vi.fn(async () => ({ recordset: [], rowsAffected: [0] })),
    one: vi.fn(async (text, params) => {
      if (/FROM iam\.Users WHERE Id = @id/.test(text)) return users[params.id] ?? null;
      if (/COUNT\(\*\) AS n/.test(text)) return { n: 0 };
      return null;
    }),
    many: vi.fn(async () => []),
  };
  return { ...real, db: fake, withTransaction: async (fn) => fn(fake), getPool: async () => ({}) };
});

const { createApp } = await import('../../src/app.js');
const { signAccessToken } = await import('../../src/core/security/token-service.js');
const { issueCsrfToken } = await import('../../src/core/security/session-guard.js');

const bridge = { runOnce: vi.fn(async () => ({})), startExtraction: vi.fn() };
const orchestrator = { status: () => ({ activeRuns: [] }), wake: vi.fn(), cancel: vi.fn() };
let app;

function session(userId, flags = {}) {
  const user = users[userId];
  const sid = `00000000-0000-4000-8000-00000000000${userId}`;
  const { token } = signAccessToken({ id: user.Id, role: ['', 'Admin', 'Reviewer', 'Viewer'][user.RoleId], tokenVersion: userId === 4 ? 4 : 0 }, sid, flags);
  const csrf = issueCsrfToken(sid);
  return { cookie: [`prism_at=${token}`, `prism_csrf=${csrf}`].join('; '), csrf };
}

beforeAll(() => {
  app = createApp({ bridge, orchestrator });
});

describe('authentication', () => {
  it('rejects anonymous API calls with RFC 9457 problem details', async () => {
    const res = await request(app).get('/api/v1/tenders');
    expect(res.status).toBe(401);
    expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(res.body).toMatchObject({ status: 401, code: 'UNAUTHENTICATED', instance: '/api/v1/tenders' });
    expect(res.body.requestId).toBeTruthy();
    expect(res.headers['x-request-id']).toBe(res.body.requestId);
  });

  it('rejects a forged token', async () => {
    const res = await request(app).get('/api/v1/tenders').set('Cookie', 'prism_at=eyJhbGciOiJub25lIn0.eyJzdWIiOiIxIn0.');
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('INVALID_TOKEN');
  });

  it('invalidates sessions after a token-version bump (password/role change)', async () => {
    const res = await request(app).get('/api/v1/tenders').set('Cookie', session(4).cookie);
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('SESSION_INVALIDATED');
  });

  it('confines restricted sessions to the endpoints that resolve the restriction', async () => {
    const restricted = session(1, { mfaSetup: 1 });
    const blocked = await request(app).get('/api/v1/tenders').set('Cookie', restricted.cookie);
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe('MFA_SETUP_REQUIRED');
  });
});

describe('CSRF protection', () => {
  it('requires a matching, session-bound token on state-changing requests', async () => {
    const { cookie, csrf } = session(2);
    const missing = await request(app).post('/api/v1/notifications/read').set('Cookie', cookie).send({ all: true });
    expect(missing.status).toBe(403);
    expect(missing.body.code).toBe('CSRF_FAILED');

    const otherSession = issueCsrfToken('00000000-0000-4000-8000-0000000000ff');
    const wrong = await request(app).post('/api/v1/notifications/read')
      .set('Cookie', `${cookie.split(';')[0]}; prism_csrf=${otherSession}`).set('X-CSRF-Token', otherSession).send({ all: true });
    expect(wrong.status).toBe(403);

    const ok = await request(app).post('/api/v1/notifications/read').set('Cookie', cookie).set('X-CSRF-Token', csrf).send({ all: true });
    expect(ok.status).toBe(204);
  });
});

describe('role-based access control (deny by default)', () => {
  const matrix = [
    // method, path, body, allowed roles
    ['post', '/api/v1/tenders/bulk', { action: 'approve', ids: [1] }, ['Admin', 'Reviewer']],
    ['post', '/api/v1/extraction/start', { documentIds: [1] }, ['Admin', 'Reviewer']],
    ['post', '/api/v1/sources/sync', {}, ['Admin']],
    ['get', '/api/v1/users', null, ['Admin']],
    ['get', '/api/v1/audit-log', null, ['Admin']],
    ['get', '/api/v1/settings', null, ['Admin']],
    ['put', '/api/v1/settings/ai.enabled', { value: true }, ['Admin']],
    ['post', '/api/v1/glossary', { languageCode: 'FR', sourceTerm: 'lot' }, ['Admin', 'Reviewer']],
    ['delete', '/api/v1/tenders/1', null, ['Admin']],
  ];
  const roles = { Admin: 1, Reviewer: 2, Viewer: 3 };

  for (const [method, path, body, allowed] of matrix) {
    for (const [role, userId] of Object.entries(roles)) {
      const expectAllowed = allowed.includes(role);
      it(`${role} ${expectAllowed ? 'may' : 'may not'} ${method.toUpperCase()} ${path}`, async () => {
        const { cookie, csrf } = session(userId);
        let req = request(app)[method](path).set('Cookie', cookie).set('X-CSRF-Token', csrf);
        if (body) req = req.send(body);
        const res = await req;
        if (expectAllowed) expect(res.status).not.toBe(403);
        else {
          expect(res.status).toBe(403);
          expect(res.body.code).toBe('FORBIDDEN');
        }
      });
    }
  }
});

describe('input validation and hardening', () => {
  it('rejects unknown fields (strict schemas) with field-level errors', async () => {
    const { cookie, csrf } = session(2);
    const res = await request(app).post('/api/v1/notifications/read').set('Cookie', cookie).set('X-CSRF-Token', csrf)
      .send({ all: true, isAdmin: true });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(res.body.errors.length).toBeGreaterThan(0);
  });

  it('refuses SQL-injection attempts in sort parameters (allow-listed columns only)', async () => {
    const res = await request(app).get("/api/v1/tenders?sort=Id;DROP TABLE tender.Tenders--").set('Cookie', session(3).cookie);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
  });

  it('sends strict security headers and no X-Powered-By', async () => {
    const res = await request(app).get('/healthz');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(res.headers['content-security-policy']).toContain("object-src 'none'");
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['permissions-policy']).toContain('camera=()');
    expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
  });

  it('does not reflect untrusted origins in CORS', async () => {
    const res = await request(app).options('/api/v1/tenders').set('Origin', 'https://evil.example').set('Access-Control-Request-Method', 'GET');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    const ok = await request(app).options('/api/v1/tenders').set('Origin', 'http://localhost:5173').set('Access-Control-Request-Method', 'GET');
    expect(ok.headers['access-control-allow-origin']).toBe('http://localhost:5173');
  });

  it('returns 428 when an edit omits If-Match (optimistic concurrency)', async () => {
    const { cookie, csrf } = session(2);
    const res = await request(app).put('/api/v1/tenders/1').set('Cookie', cookie).set('X-CSRF-Token', csrf).send({ fields: { cpvs: [] } });
    expect(res.status).toBe(428);
    expect(res.body.code).toBe('PRECONDITION_REQUIRED');
  });

  it('documents every route in OpenAPI 3.1', async () => {
    const res = await request(app).get('/api/v1/openapi.json').set('Cookie', session(3).cookie);
    expect(res.status).toBe(200);
    expect(res.body.openapi).toBe('3.1.0');
    expect(Object.keys(res.body.paths)).toEqual(expect.arrayContaining(['/api/v1/tenders', '/api/v1/tenders/{id}', '/api/v1/extraction/start']));
  });
});
