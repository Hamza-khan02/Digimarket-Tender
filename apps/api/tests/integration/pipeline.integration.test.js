/**
 * End-to-end integration against a real SQL Server (Prism_Test) and the real Python runtime.
 * Enable with PRISM_DB_TESTS=1 (and DB_* / ENGINE_HOME in apps/api/.env):
 *
 *   PRISM_DB_TESTS=1 npm test -w @prism/api
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const enabled = process.env.PRISM_DB_TESTS === '1';
const here = path.dirname(fileURLToPath(import.meta.url));
const apiRoot = path.resolve(here, '../..');

describe.skipIf(!enabled)('PRISM pipeline (SQL Server + runtime)', () => {
  let app;
  let orchestrator;
  let db;
  let closePool;
  const password = 'Integration-Test-Pass-91!';
  const agent = () => request.agent(app);
  let reviewer;
  let reviewerCsrf;

  const csrfFrom = (res) => res.headers['set-cookie']?.find((c) => c.startsWith('prism_csrf='))?.split(';')[0].split('=')[1];

  async function login(email) {
    const a = agent();
    const res = await a.post('/api/v1/auth/login').send({ email, password });
    expect(res.status).toBe(200);
    return { a, csrf: csrfFrom(res), res };
  }

  async function waitForRun(a, runId, timeoutMs = 240_000) {
    const started = Date.now();
    for (;;) {
      const res = await a.get(`/api/v1/extraction/runs/${runId}`);
      if (!['queued', 'running'].includes(res.body.status)) return res.body;
      if (Date.now() - started > timeoutMs) throw new Error(`run ${runId} still ${res.body.status}`);
      await new Promise((r) => setTimeout(r, 1_000));
    }
  }

  beforeAll(async () => {
    process.env.DB_NAME = 'Prism_Test';
    execFileSync(process.execPath, ['--env-file-if-exists=.env', 'scripts/migrate.js', '--database', 'Prism_Test'], { cwd: apiRoot, stdio: 'inherit' });
    ({ db, closePool } = await import('../../src/core/db/database.js'));
    const { hashPassword } = await import('../../src/core/security/password-policy.js');
    await db.query(`
      DELETE FROM workspace.Watchlist; DELETE FROM workspace.SavedViews; DELETE FROM workspace.UserPreferences;
      DELETE FROM tender.Annotations; DELETE FROM tender.CommentMentions; DELETE FROM tender.Comments; DELETE FROM tender.Revisions;
      DELETE FROM tender.ValidationIssues; DELETE FROM tender.TenderCpvs;
      UPDATE ingest.Documents SET TenderId = NULL, AttachmentId = NULL; UPDATE ingest.RawRecords SET TenderId = NULL;
      UPDATE pipeline.ExtractionResults SET TenderId = NULL; UPDATE tender.Tenders SET LatestResultId = NULL, ParentTenderId = NULL;
      DELETE FROM tender.Attachments; DELETE FROM tender.Tenders; DELETE FROM pipeline.ExtractionResults; DELETE FROM pipeline.RunItems;
      DELETE FROM pipeline.RunDocuments; UPDATE pipeline.Runs SET ParentRunId = NULL; DELETE FROM pipeline.Runs;
      DELETE FROM ingest.RawRecords; DELETE FROM ingest.Documents; DELETE FROM ops.Notifications; DELETE FROM ops.AuditLog;
      DELETE FROM iam.MfaRecoveryCodes; UPDATE iam.RefreshTokens SET ReplacedById = NULL; DELETE FROM iam.RefreshTokens;
      DELETE FROM iam.RevokedAccessTokens; DELETE FROM registry.SourceHealthChecks; DELETE FROM iam.Users;`);
    const hash = await hashPassword(password);
    for (const [email, role] of [['reviewer@prism.test', 2], ['viewer@prism.test', 3], ['locked@prism.test', 2]]) {
      await db.query('INSERT INTO iam.Users (Email, FullName, PasswordHash, RoleId) VALUES (@email, @name, @hash, @role)',
        { email, name: email.split('@')[0], hash, role });
    }
    const { createApp } = await import('../../src/app.js');
    const { createWorkerBridge } = await import('../../src/orchestration/worker-bridge.js');
    const { ExtractionOrchestrator } = await import('../../src/orchestration/extraction-orchestrator.js');
    const { ensureStorage } = await import('../../src/core/storage.js');
    await ensureStorage();
    const bridge = createWorkerBridge();
    orchestrator = new ExtractionOrchestrator({ bridge });
    app = createApp({ bridge, orchestrator });
    await orchestrator.start();
    ({ a: reviewer, csrf: reviewerCsrf } = await login('reviewer@prism.test'));
  }, 120_000);

  afterAll(async () => {
    await orchestrator?.stop();
    await closePool?.();
  });

  it('ingests a scraper export, runs the real engine and keeps an exact ledger', async () => {
    const engine = process.env.ENGINE_HOME;
    const gold = path.join(engine, 'data', 'gold', 'input_matchbox_ai');
    const source = fs.readdirSync(gold).find((f) => f.startsWith('gb_findtenserv_spn'));
    const records = JSON.parse(fs.readFileSync(path.join(gold, source), 'utf8')).slice(0, 4)
      .map(({ notice_text, notice_url, attachments, script_name, crawled_at }) => ({ notice_text, notice_url, attachments, script_name, crawled_at }));
    records.push({ ...records[0] }); // a re-crawl
    const file = path.join(os.tmpdir(), 'gb_findtenserv_spn_2026-01-27-test.json');
    fs.writeFileSync(file, JSON.stringify(records));

    const upload = await reviewer.post('/api/v1/documents/upload').set('X-CSRF-Token', reviewerCsrf)
      .field('purpose', 'extraction').field('expectedCount', '6').attach('files', file);
    expect(upload.status).toBe(201);
    const documentId = upload.body.data[0].id;
    expect(upload.body.data[0].records).toBe(5);

    const start = await reviewer.post('/api/v1/extraction/start').set('X-CSRF-Token', reviewerCsrf).send({ documentIds: [documentId] });
    expect(start.status).toBe(202);
    const run = await waitForRun(reviewer, start.body.id);
    expect(run.status).toBe('completed');
    expect(run.counts).toMatchObject({ total: 5, duplicate: 1, failed: 0, pending: 0 });
    expect(run.counts.valid + run.counts.review).toBe(4);
    expect(run.reconciliation).toMatchObject({ invariantOk: true, expected: 6, expectedGap: 1 });

    const again = await reviewer.post('/api/v1/extraction/start').set('X-CSRF-Token', reviewerCsrf).send({ documentIds: [documentId] });
    const second = await waitForRun(reviewer, again.body.id);
    expect(second.counts.unchanged).toBe(4); // incremental processing
  }, 300_000);

  it('edits with optimistic concurrency, approves and exports', async () => {
    const list = await reviewer.get('/api/v1/tenders?pageSize=5');
    expect(list.body.meta.total).toBe(4);
    const id = list.body.data[0].id;
    const detail = await reviewer.get(`/api/v1/tenders/${id}`);
    const etag = detail.headers.etag;
    expect(etag).toMatch(/^"[\w-]+"$/);

    const edit = await reviewer.put(`/api/v1/tenders/${id}`).set('X-CSRF-Token', reviewerCsrf).set('If-Match', etag)
      .send({ fields: { contract_duration: 'Months 24' }, comment: 'From the tender documents' });
    expect(edit.status).toBe(200);
    expect(edit.body.changed).toEqual(['contract_duration']);

    const stale = await reviewer.put(`/api/v1/tenders/${id}`).set('X-CSRF-Token', reviewerCsrf).set('If-Match', etag)
      .send({ fields: { contract_duration: 'Months 12' } });
    expect(stale.status).toBe(412);

    const history = await reviewer.get(`/api/v1/tenders/${id}/history`);
    expect(history.body.data.some((r) => r.action === 'edit' && r.field === 'contract_duration' && r.newValue === 'Months 24')).toBe(true);

    const fresh = await reviewer.get(`/api/v1/tenders/${id}`);
    const approve = await reviewer.post(`/api/v1/validation/${id}/approve`).set('X-CSRF-Token', reviewerCsrf)
      .set('If-Match', fresh.headers.etag).send({ note: 'Checked' });
    expect(approve.status).toBe(204);
    expect((await reviewer.get(`/api/v1/tenders/${id}`)).body.status).toBe('approved');

    const csv = await reviewer.get('/api/v1/tenders/export?format=csv&status=validated');
    expect(csv.status).toBe(200);
    expect(csv.text).toContain(`TND-${String(id).padStart(6, '0')}`);
    const json = await reviewer.get('/api/v1/tenders/export?format=json');
    const exported = JSON.parse(json.text);
    expect(exported[0].notice_text.length).toBeGreaterThan(50);       // notice text spliced back losslessly
    expect(exported[0].notice_text).not.toContain('@@PRISM');
  });

  it('enforces RBAC with real sessions', async () => {
    const { a, csrf } = await login('viewer@prism.test');
    expect((await a.get('/api/v1/tenders')).status).toBe(200);
    expect((await a.post('/api/v1/tenders/bulk').set('X-CSRF-Token', csrf).send({ action: 'approve', ids: [1] })).status).toBe(403);
  });

  it('locks an account after repeated failures', async () => {
    for (let i = 0; i < 5; i += 1) {
      await request(app).post('/api/v1/auth/login').send({ email: 'locked@prism.test', password: 'wrong-password' });
    }
    const res = await request(app).post('/api/v1/auth/login').send({ email: 'locked@prism.test', password });
    expect(res.status).toBe(401);
    const row = await db.one("SELECT LockedUntil FROM iam.Users WHERE Email = 'locked@prism.test'");
    expect(new Date(row.LockedUntil) > new Date()).toBe(true);
  });

  it('rotates refresh tokens and revokes the family on reuse', async () => {
    const { res } = await login('viewer@prism.test');
    const oldRefresh = res.headers['set-cookie'].find((c) => c.startsWith('prism_rt=')).split(';')[0];
    const first = await request(app).post('/api/v1/auth/refresh').set('Cookie', oldRefresh);
    expect(first.status).toBe(200);
    await db.query("UPDATE iam.RefreshTokens SET RevokedAt = DATEADD(minute, -5, RevokedAt) WHERE RevokedReason = N'rotated'");
    const reuse = await request(app).post('/api/v1/auth/refresh').set('Cookie', oldRefresh);
    expect(reuse.status).toBe(401);
    expect(reuse.body.code).toBe('SESSION_REVOKED');
  });
});
