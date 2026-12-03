import fs from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../core/db/database.js';
import { env } from '../../core/config/env.js';
import { problems } from '../../core/http/problem.js';
import { routeTable } from '../../core/http/route-builder.js';
import { likePattern, orderAndPage, paged, pageQuery, SqlFilter } from '../../core/http/toolkit.js';
import { CAN, ROLE_NAMES } from '../../core/security/roles.js';
import { authenticate, csrfProtect } from '../../core/security/session-guard.js';
import { audit } from '../audit/audit.service.js';
import { hub } from '../realtime/event-hub.js';
import { allSettings, getSetting, SETTING_SCHEMAS, setSetting } from './settings.service.js';

/** What System Settings shows about AI. The extraction pipeline itself is always rules-only. */
function aiStatus(assistant, enabled) {
  const status = assistant?.status();
  const on = env.AI_PROVIDER === 'litellm' && enabled;
  let reason;
  if (env.AI_PROVIDER === 'none') reason = 'AI_PROVIDER=none: the AI assistant runs rules-only. Set AI_PROVIDER=litellm in apps/api/.env to use the LiteLLM Gateway.';
  else if (!enabled) reason = 'The LiteLLM Gateway is configured, but an administrator switched AI off. The assistant runs rules-only.';
  else reason = 'The AI assistant uses the LiteLLM Gateway. Data-ingestion runs stay rules-only.';
  return {
    provider: env.AI_PROVIDER, enabled: on, setting: Boolean(enabled), reason,
    assistant: status ? { state: status.state, mode: status.mode, aiMode: status.aiMode, model: status.model,
      fallbackModels: status.fallbackModels, models: status.models, gateway: status.gateway, error: status.error } : null,
  };
}

let runtimeHealthCache = { at: 0, value: null };

export async function runtimeHealth(bridge, { maxAgeMs = 60_000 } = {}) {
  if (runtimeHealthCache.value && Date.now() - runtimeHealthCache.at < maxAgeMs) return runtimeHealthCache.value;
  try {
    const value = { ok: true, ...(await bridge.runOnce('health', { timeoutMs: 30_000 })) };
    runtimeHealthCache = { at: Date.now(), value };
    return value;
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

export async function databaseHealth() {
  const started = Date.now();
  try {
    const row = await db.one('SELECT @@VERSION AS version, DB_NAME() AS name');
    return { ok: true, latencyMs: Date.now() - started, database: row.name, version: row.version.split('\n')[0] };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function storageHealth() {
  try {
    const probe = path.join(env.storage.root, `.probe-${process.pid}`);
    await fs.writeFile(probe, 'ok');
    await fs.rm(probe);
    return { ok: true, root: env.storage.root };
  } catch (err) {
    return { ok: false, root: env.storage.root, error: err.message };
  }
}

export function createSystemRouter({ bridge, orchestrator, assistant, version }) {
  const router = Router();
  router.use(authenticate, csrfProtect);
  const r = routeTable(router, '/api/v1', 'System');

  r.get('/system/health', { summary: 'Database, runtime, storage and orchestrator health' }, async (_req, res) => {
    const [database, runtime, storage] = await Promise.all([databaseHealth(), runtimeHealth(bridge), storageHealth()]);
    res.json({
      version, uptimeSeconds: Math.round(process.uptime()), node: process.version,
      database, runtime, storage, orchestrator: orchestrator.status(), realtimeConnections: hub.connectionCount,
      security: { mfaRequiredForAdmins: env.REQUIRE_MFA_FOR_ADMIN, sessionIdleMinutes: env.SESSION_IDLE_MINUTES,
        accessTokenTtlSeconds: env.ACCESS_TOKEN_TTL },
      ai: aiStatus(assistant, await getSetting('ai.enabled', false)),
      ocr: { enabled: env.OCR_ENABLED, available: runtime.ocr_available ?? false },
    });
  });

  r.get('/settings', { summary: 'System settings', roles: CAN.administer }, async (_req, res) => {
    const settings = await allSettings();
    res.json({ data: Object.entries(settings).map(([key, s]) => ({ key, ...s, editable: key in SETTING_SCHEMAS })) });
  });

  r.put('/settings/:key', {
    summary: 'Change a system setting', roles: CAN.administer,
    params: z.object({ key: z.enum(Object.keys(SETTING_SCHEMAS)) }).strict(),
    body: z.object({ value: z.union([z.boolean(), z.number(), z.string()]) }).strict(),
  }, async (req, res) => {
    const { key } = req.valid.params;
    if (key === 'ai.enabled' && req.valid.body.value === true && env.AI_PROVIDER === 'none') {
      throw problems.conflict('No approved AI provider is configured (AI_PROVIDER=none). AI stays disabled.', 'AI_PROVIDER_MISSING');
    }
    const before = key === 'ai.enabled' ? await getSetting(key, false) : undefined;
    const value = await setSetting(key, req.valid.body.value, req.user.id);
    await audit(req, 'settings.changed', { entityType: 'setting', entityId: key, details: { value } });
    // the assistant reads the AI switch when it starts, so a change restarts it (in the background)
    if (key === 'ai.enabled' && before !== value && assistant) void assistant.restart().catch(() => {});
    res.json({ key, value });
  });

  const AUDIT_SORT = { created: 'a.CreatedAt', action: 'a.Action' };
  r.get('/audit-log', {
    summary: 'Audit trail (filterable)', roles: CAN.administer,
    query: z.object({ ...pageQuery(AUDIT_SORT, { pageSize: 50 }), userId: z.coerce.number().int().optional(),
      action: z.string().max(64).optional(), outcome: z.enum(['success', 'failure', 'denied']).optional(),
      from: z.coerce.date().optional(), to: z.coerce.date().optional(), q: z.string().max(100).optional() }).strict(),
  }, async (req, res) => {
    const q = req.valid.query;
    const filter = new SqlFilter()
      .when(q.userId, 'a.UserId = @userId', { userId: q.userId })
      .when(q.action, 'a.Action LIKE @action', { action: q.action ? `${q.action.replace(/[%_[]/g, '[$&]')}%` : null })
      .when(q.outcome, 'a.Outcome = @outcome', { outcome: q.outcome })
      .when(q.from, 'a.CreatedAt >= @from', { from: q.from })
      .when(q.to, 'a.CreatedAt < @to', { to: q.to })
      .when(q.q, '(a.EntityId LIKE @q OR a.DetailsJson LIKE @q OR a.Ip LIKE @q)', { q: q.q ? likePattern(q.q) : null });
    const page = orderAndPage(q, AUDIT_SORT, 'a.Id');
    const [rows, total] = await Promise.all([
      db.many(`SELECT a.*, u.FullName, u.Email, u.RoleId FROM ops.AuditLog a LEFT JOIN iam.Users u ON u.Id = a.UserId
                ${filter.where} ${page.clause}`, { ...filter.params, ...page.params }),
      db.one(`SELECT COUNT(*) AS n FROM ops.AuditLog a ${filter.where}`, filter.params),
    ]);
    res.json(paged(rows.map((a) => ({
      id: a.Id, action: a.Action, outcome: a.Outcome, entityType: a.EntityType, entityId: a.EntityId,
      details: a.DetailsJson ? JSON.parse(a.DetailsJson) : null, ip: a.Ip, userAgent: a.UserAgent, requestId: a.RequestId,
      createdAt: a.CreatedAt, user: a.UserId ? { id: a.UserId, fullName: a.FullName, email: a.Email, role: ROLE_NAMES[a.RoleId] } : null,
    })), total.n, q));
  });

  return router;
}
