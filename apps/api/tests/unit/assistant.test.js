/**
 * AI assistant: mode decision, child environments, SSE observer, and the proxy routes end to end
 * against a fake assistant sidecar (a local HTTP server) with an in-memory ownership table.
 */
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const users = {
  1: { Id: 1, Email: 'admin@example.org', FullName: 'Ada Admin', RoleId: 1, IsActive: 1, TokenVersion: 0, MfaEnabled: 1, MustChangePassword: 0 },
  2: { Id: 2, Email: 'rev@example.org', FullName: 'Rae Reviewer', RoleId: 2, IsActive: 1, TokenVersion: 0, MfaEnabled: 0, MustChangePassword: 0 },
  3: { Id: 3, Email: 'view@example.org', FullName: 'Vic Viewer', RoleId: 3, IsActive: 1, TokenVersion: 0, MfaEnabled: 0, MustChangePassword: 0 },
  5: { Id: 5, Email: 'rev2@example.org', FullName: 'Second Reviewer', RoleId: 2, IsActive: 1, TokenVersion: 0, MfaEnabled: 0, MustChangePassword: 0 },
};
const owned = new Map(); // `${kind}:${id}` -> { userId, chatId }

vi.mock('../../src/core/db/database.js', async (importOriginal) => {
  const real = await importOriginal();
  const fake = {
    query: vi.fn(async (text, p = {}) => {
      if (/INSERT INTO workspace\.AssistantObjects/.test(text) && !owned.has(`${p.kind}:${p.externalId}`)) {
        owned.set(`${p.kind}:${p.externalId}`, { userId: p.userId, chatId: p.chatId });
      }
      if (/DELETE FROM workspace\.AssistantObjects/.test(text)) {
        for (const [key, value] of owned) {
          if (value.userId === p.userId && (key === `chat:${p.chatId}` || value.chatId === p.chatId)) owned.delete(key);
        }
      }
      return { recordset: [], rowsAffected: [1] };
    }),
    one: vi.fn(async (text, p = {}) => {
      if (/FROM iam\.Users WHERE Id = @id/.test(text)) return users[p.id] ?? null;
      if (/FROM workspace\.AssistantObjects/.test(text)) {
        const row = owned.get(`${p.kind}:${p.externalId}`);
        return row && row.userId === p.userId ? { ok: 1 } : null;
      }
      return null;
    }),
    many: vi.fn(async (text, p = {}) => {
      if (/FROM workspace\.AssistantObjects/.test(text)) {
        return [...owned].filter(([k, v]) => k.startsWith('chat:') && v.userId === p.userId).map(([k]) => ({ ExternalId: k.slice(5) }));
      }
      return [];
    }),
  };
  return { ...real, db: fake, withTransaction: async (fn) => fn(fake), getPool: async () => ({}) };
});

const { createApp } = await import('../../src/app.js');
const { env } = await import('../../src/core/config/env.js');
const { signAccessToken } = await import('../../src/core/security/token-service.js');
const { issueCsrfToken } = await import('../../src/core/security/session-guard.js');
const {
  AssistantSupervisor, buildAssistantEnv, buildGatewayEnv, readEnvFile, resolveAssistantMode, GATEWAY_SECRET_KEYS,
} = await import('../../src/modules/assistant/assistant.supervisor.js');
const { createSseObserver, detailOf } = await import('../../src/modules/assistant/assistant.service.js');

function session(userId) {
  const user = users[userId];
  const sid = `00000000-0000-4000-8000-0000000000${String(userId).padStart(2, '0')}`;
  const { token } = signAccessToken({ id: user.Id, role: ['', 'Admin', 'Reviewer', 'Viewer'][user.RoleId], tokenVersion: 0 }, sid, {});
  const csrf = issueCsrfToken(sid);
  return { cookie: [`prism_at=${token}`, `prism_csrf=${csrf}`].join('; '), csrf };
}

/* ---- pure pieces ------------------------------------------------------------------------ */
describe('resolveAssistantMode (the two AI switches)', () => {
  const gateway = { managed: true, url: 'http://127.0.0.1:4400', key: 'sk-master' };
  const base = { gateway, model: 'litellm_proxy/dgmarket-default', fallbackModels: 'litellm_proxy/dgmarket-backup' };

  it('stays rules-only while AI_PROVIDER is none, even with the setting on', () => {
    expect(resolveAssistantMode({ ...base, provider: 'none', aiEnabled: true })).toMatchObject({ mode: 'rules', vars: { AI_MODE: 'rules' } });
  });
  it('stays rules-only while an admin has AI switched off', () => {
    const d = resolveAssistantMode({ ...base, provider: 'litellm', aiEnabled: false });
    expect(d.mode).toBe('rules');
    expect(d.vars).toEqual({ AI_MODE: 'rules' });
  });
  it('stays rules-only without a gateway master key', () => {
    expect(resolveAssistantMode({ ...base, gateway: { ...gateway, key: '' }, provider: 'litellm', aiEnabled: true }).mode).toBe('rules');
  });
  it('uses the LiteLLM Gateway when both switches are on', () => {
    const d = resolveAssistantMode({ ...base, provider: 'litellm', aiEnabled: true });
    expect(d.mode).toBe('litellm');
    expect(d.vars).toEqual({
      AI_MODE: 'auto', LLM_PROVIDER: 'litellm', LITELLM_MODEL: 'litellm_proxy/dgmarket-default',
      LITELLM_FALLBACK_MODELS: 'litellm_proxy/dgmarket-backup', LITELLM_PROXY_API_BASE: 'http://127.0.0.1:4400', LITELLM_PROXY_API_KEY: 'sk-master',
      LITELLM_NUM_RETRIES: '1',
    });
  });
  it('stays rules-only while the managed gateway has no working provider (no key, no Ollama)', () => {
    const d = resolveAssistantMode({ ...base, gateway: { ...gateway, usable: false, unusableReason: 'no provider key yet' }, provider: 'litellm', aiEnabled: true });
    expect(d).toMatchObject({ mode: 'rules', reason: 'no provider key yet', vars: { AI_MODE: 'rules' } });
  });
});

describe('child process environments', () => {
  const parentEnv = { PATH: 'C:\\bin', ANTHROPIC_API_KEY: 'sk-ant-leak', GEMINI_API_KEY: 'g-leak', DB_PASSWORD: 'db-leak', JWT_ACCESS_SECRET: 'jwt-leak' };

  it('never hands provider keys, database or JWT secrets to the assistant', () => {
    const out = buildAssistantEnv({ config: env, token: 'tok', modeVars: { AI_MODE: 'rules' }, parentEnv });
    for (const key of [...GATEWAY_SECRET_KEYS, 'DB_PASSWORD', 'JWT_ACCESS_SECRET']) expect(out).not.toHaveProperty(key);
    expect(out).toMatchObject({ PATH: 'C:\\bin', AI_MODE: 'rules', APP_ACCESS_TOKEN: 'tok', DG_ENGINE_PATH: env.ENGINE_HOME, CORS_ORIGINS: '' });
  });

  it('gives the gateway only its own secrets', () => {
    const out = buildGatewayEnv({ secrets: { GEMINI_API_KEY: 'g', LITELLM_MASTER_KEY: 'm', DB_PASSWORD: 'x' }, parentEnv });
    expect(out).toMatchObject({ GEMINI_API_KEY: 'g', LITELLM_MASTER_KEY: 'm', PATH: 'C:\\bin' });
    expect(out).not.toHaveProperty('DB_PASSWORD');
    expect(out).not.toHaveProperty('ANTHROPIC_API_KEY'); // not in the gateway file -> not inherited from the API
  });

  it('reads the gateway key file (comments, quotes, blanks)', () => {
    const file = path.join(os.tmpdir(), `prism-gw-${process.pid}.env`);
    fs.writeFileSync(file, '# note\nLITELLM_MASTER_KEY="sk-1"\nGEMINI_API_KEY=\n  OPENROUTER_API_KEY = or-2 \n');
    expect(readEnvFile(file)).toEqual({ LITELLM_MASTER_KEY: 'sk-1', GEMINI_API_KEY: '', OPENROUTER_API_KEY: 'or-2' });
    fs.rmSync(file);
    expect(readEnvFile(file)).toEqual({});
  });
});

describe('SSE observer and error details', () => {
  it('parses events split across chunks, CRLF and keep-alive comments', () => {
    const o = createSseObserver();
    expect(o.push('event: tok')).toEqual([]);
    expect(o.push('en\r\ndata: {"text":"hi"}\r\n\r\n: keep-alive\n\nevent: result\ndata: {"result":')).toEqual([{ event: 'token', data: { text: 'hi' } }]);
    expect(o.push('{"result_id":"abcdef1234"}}\n\nevent: done\ndata: {}\n\n')).toEqual([
      { event: 'result', data: { result: { result_id: 'abcdef1234' } } }, { event: 'done', data: {} }]);
  });
  it('reads FastAPI error bodies', () => {
    expect(detailOf('{"detail":"chat not found"}')).toBe('chat not found');
    expect(detailOf('{"detail":[{"msg":"field required"},{"msg":"too long"}]}')).toBe('field required; too long');
    expect(detailOf('not json')).toBeNull();
  });
});

/* ---- routes against a fake assistant ------------------------------------------------------ */
const TOKEN = 'test-token';
const SCRIPTS = ['gb_findtenserv_spn', 'in_ireps_spn'];
const chats = new Map();
let seq = 0;
const newId = (p) => `${p}${String(++seq).padStart(12, '0')}`;

const fake = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const send = (status, body, headers = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
    res.end(body === undefined ? undefined : JSON.stringify(body));
  };
  if (url.pathname === '/api/health') return send(200, { status: 'ok', ai_mode: 'rules', script_names: SCRIPTS, max_upload_mb: 25, llm_models: [] });
  if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(401, { detail: 'missing or invalid access token' });
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    const m = url.pathname.match(/^\/api\/chats\/([^/]+)(\/messages)?$/);
    if (url.pathname === '/api/chats' && req.method === 'GET') return send(200, [...chats.values()]);
    if (url.pathname === '/api/chats' && req.method === 'POST') {
      const chat = { id: newId('c'), title: 'New chat' };
      chats.set(chat.id, chat);
      return send(201, chat);
    }
    if (m && !chats.has(m[1])) return send(404, { detail: 'chat not found' });
    if (m && m[2]) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const resultId = newId('r');
      res.write('event: token\ndata: {"text":"Extracted"}\n\nevent: res');
      setTimeout(() => {
        res.write(`ult\ndata: {"result":{"result_id":"${resultId}","status":"valid"}}\n\nevent: batch\ndata: {"batch":{"id":"${newId('b')}","status":"done"}}\n\n`);
        res.end('event: done\ndata: {}\n\n');
      }, 20);
      return undefined;
    }
    if (m && req.method === 'GET') return send(200, { ...chats.get(m[1]), messages: [], busy: false });
    if (m && req.method === 'DELETE') {
      chats.delete(m[1]);
      return send(204);
    }
    if (url.pathname === '/api/extract') {
      const body = JSON.parse(raw);
      return send(200, { result_id: newId('r'), status: 'valid', script_name: body.script_name, record: { notice_url: body.notice_url }, output: { big: true } });
    }
    if (url.pathname === '/api/uploads') {
      const ok = /multipart\/form-data/.test(req.headers['content-type']) && raw.includes('name="chat_id"') && raw.includes('notice body');
      return ok ? send(201, { id: newId('u'), filename: 'n.html', size: 11, kind: 'notice', summary: { records: 1 } }) : send(415, { detail: 'bad upload' });
    }
    const dl = url.pathname.match(/^\/api\/(results|batches)\/([^/]+)\/download$/);
    if (dl) return send(200, { downloaded: dl[2] }, { 'Content-Disposition': `attachment; filename="${dl[2]}.json"` });
    return send(404, { detail: 'not found' });
  });
  return undefined;
});

let app;
let supervisor;
beforeAll(async () => {
  await new Promise((resolve) => fake.listen(0, '127.0.0.1', resolve));
  supervisor = new AssistantSupervisor({ config: { ...env, ASSISTANT_PORT: fake.address().port }, settingReader: async () => false });
  Object.assign(supervisor.state, { assistant: 'ready', health: { script_names: SCRIPTS, ai_mode: 'rules', max_upload_mb: 25 } });
  supervisor.token = TOKEN;
  app = createApp({ bridge: { runOnce: vi.fn() }, orchestrator: { status: () => ({}) }, assistant: supervisor });
});
afterAll(() => new Promise((resolve) => fake.close(resolve)));

const as = (userId, method, url) => {
  const { cookie, csrf } = session(userId);
  return request(app)[method](url).set('Cookie', cookie).set('X-CSRF-Token', csrf);
};

describe('assistant routes', () => {
  it('admits Admin and Reviewer, refuses Viewer and anonymous callers', async () => {
    expect((await as(2, 'get', '/api/v1/assistant/status')).status).toBe(200);
    expect((await as(1, 'get', '/api/v1/assistant/status')).status).toBe(200);
    const viewer = await as(3, 'get', '/api/v1/assistant/status');
    expect(viewer.status).toBe(403);
    expect((await request(app).get('/api/v1/assistant/status')).status).toBe(401);
    for (const [method, url] of [['post', '/api/v1/assistant/extract'], ['post', '/api/v1/assistant/chats'], ['get', '/api/v1/assistant/chats']]) {
      expect((await as(3, method, url).send({})).status).toBe(403);
    }
  });

  it('reports status without any secret', async () => {
    const res = await as(2, 'get', '/api/v1/assistant/status');
    expect(res.body).toMatchObject({ state: 'ready', scriptNames: SCRIPTS });
    expect(JSON.stringify(res.body)).not.toContain(TOKEN);
  });

  it('keeps chats private to the user who created them', async () => {
    const created = await as(2, 'post', '/api/v1/assistant/chats').send({});
    expect(created.status).toBe(201);
    const id = created.body.id;
    await as(5, 'post', '/api/v1/assistant/chats').send({});

    const mine = await as(2, 'get', '/api/v1/assistant/chats');
    expect(mine.body.data.map((c) => c.id)).toEqual([id]);
    expect((await as(5, 'get', `/api/v1/assistant/chats/${id}`)).status).toBe(404);
    expect((await as(5, 'post', `/api/v1/assistant/chats/${id}/messages`).send({ text: 'hi' })).status).toBe(404);
    expect((await as(2, 'get', `/api/v1/assistant/chats/${id}`)).status).toBe(200);
  });

  it('streams a chat turn through and records its result and batch for the owner only', async () => {
    const id = (await as(2, 'post', '/api/v1/assistant/chats').send({})).body.id;
    const res = await as(2, 'post', `/api/v1/assistant/chats/${id}/messages`).send({ text: 'extract this tender' });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/event-stream/);
    const text = res.text;
    expect(text).toContain('event: token');
    expect(text).toContain('event: done');
    const resultId = text.match(/"result_id":"(\w+)"/)[1];
    const batchId = text.match(/"batch":\{"id":"(\w+)"/)[1];

    const download = await as(2, 'get', `/api/v1/assistant/results/${resultId}/download`);
    expect(download.status).toBe(200);
    expect(download.headers['content-disposition']).toContain(resultId);
    expect((await as(2, 'get', `/api/v1/assistant/batches/${batchId}/download`)).status).toBe(200);
    expect((await as(5, 'get', `/api/v1/assistant/results/${resultId}/download`)).status).toBe(404);
    expect((await as(5, 'get', `/api/v1/assistant/batches/${batchId}/download`)).status).toBe(404);
  });

  it('rejects an empty message before calling the assistant', async () => {
    const id = (await as(2, 'post', '/api/v1/assistant/chats').send({})).body.id;
    const res = await as(2, 'post', `/api/v1/assistant/chats/${id}/messages`).send({ text: '  ' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('EMPTY_MESSAGE');
  });

  it('extracts from the five inputs, checks script_name and keeps the full output out of the response', async () => {
    const bad = await as(2, 'post', '/api/v1/assistant/extract').send({ notice_text: '<p>x</p>', script_name: 'xx_unknown_spn' });
    expect(bad.status).toBe(422);
    expect(bad.body.code).toBe('UNKNOWN_SCRIPT_NAME');
    const missing = await as(2, 'post', '/api/v1/assistant/extract').send({ script_name: 'in_ireps_spn' });
    expect(missing.status).toBe(400);

    const ok = await as(2, 'post', '/api/v1/assistant/extract').send({
      notice_text: '<html>notice</html>', notice_url: 'https://www.find-tender.service.gov.uk/Notice/1',
      attachments: [{ external_url: 'https://example.org/a.pdf' }], script_name: 'gb_findtenserv_spn', crawled_at: '2026-01-30T10:30:00Z',
    });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ status: 'valid', script_name: 'gb_findtenserv_spn' });
    expect(ok.body).not.toHaveProperty('output');
    expect((await as(2, 'get', `/api/v1/assistant/results/${ok.body.result_id}/download`)).status).toBe(200);
    expect((await as(1, 'get', `/api/v1/assistant/results/${ok.body.result_id}/download`)).status).toBe(404);
  });

  it('forwards uploads as multipart with the owned chat id, and refuses other chats and file types', async () => {
    const id = (await as(2, 'post', '/api/v1/assistant/chats').send({})).body.id;
    const ok = await as(2, 'post', '/api/v1/assistant/uploads').field('chatId', id).attach('file', Buffer.from('notice body'), 'n.html');
    expect(ok.status).toBe(201);
    expect(ok.body.kind).toBe('notice');
    const other = await as(5, 'post', '/api/v1/assistant/uploads').field('chatId', id).attach('file', Buffer.from('notice body'), 'n.html');
    expect(other.status).toBe(404);
    const exe = await as(2, 'post', '/api/v1/assistant/uploads').field('chatId', id).attach('file', Buffer.from('MZ'), 'tool.exe');
    expect(exe.status).toBe(415);
  });

  it('deletes a chat and forgets its objects', async () => {
    const id = (await as(2, 'post', '/api/v1/assistant/chats').send({})).body.id;
    expect((await as(2, 'delete', `/api/v1/assistant/chats/${id}`)).status).toBe(204);
    expect((await as(2, 'get', `/api/v1/assistant/chats/${id}`)).status).toBe(404);
  });

  it('answers 503 with a clear code while the assistant is not running', async () => {
    const idle = createApp({ bridge: {}, orchestrator: { status: () => ({}) },
      assistant: Object.assign(new AssistantSupervisor({ config: env }), { state: { assistant: 'not_installed', gateway: 'off' } }) });
    const { cookie, csrf } = session(2);
    const res = await request(idle).get('/api/v1/assistant/chats').set('Cookie', cookie).set('X-CSRF-Token', csrf);
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('ASSISTANT_NOT_INSTALLED');
  });

  it('documents the assistant routes in OpenAPI', async () => {
    const res = await as(3, 'get', '/api/v1/openapi.json');
    expect(Object.keys(res.body.paths)).toEqual(expect.arrayContaining([
      '/api/v1/assistant/status', '/api/v1/assistant/extract', '/api/v1/assistant/chats/{id}/messages', '/api/v1/assistant/uploads']));
  });
});
