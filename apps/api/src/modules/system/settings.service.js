/** Runtime settings (ops.Settings) with typed validation and a short cache. */
import { z } from 'zod';
import { db } from '../../core/db/database.js';
import { problems } from '../../core/http/problem.js';

export const SETTING_SCHEMAS = {
  'ai.enabled': z.boolean(),
  'ingest.maxUploadMbJson': z.number().int().min(1).max(1024),
  'ingest.maxUploadMbFile': z.number().int().min(1).max(1024),
  'ingest.dailyQuotaPerUser': z.number().int().min(1).max(10_000),
  'pipeline.useAttachments': z.boolean(),
  'pipeline.workerThreads': z.number().int().min(1).max(16),
  'health.intervalMinutes': z.number().int().min(0).max(10_080),
  'retention.resultsPerTender': z.number().int().min(1).max(100),
};

let cache = null;
let cachedAt = 0;

export async function allSettings() {
  if (cache && Date.now() - cachedAt < 15_000) return cache;
  const rows = await db.many('SELECT [Key], ValueJson, Description, UpdatedAt FROM ops.Settings');
  cache = Object.fromEntries(rows.map((r) => [r.Key, { value: JSON.parse(r.ValueJson).value, description: r.Description, updatedAt: r.UpdatedAt }]));
  cachedAt = Date.now();
  return cache;
}

export async function getSetting(key, fallback) {
  const settings = await allSettings().catch(() => ({}));
  return settings[key]?.value ?? fallback;
}

export async function setSetting(key, value, userId) {
  const schema = SETTING_SCHEMAS[key];
  if (!schema) throw problems.notFound('Setting');
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw problems.badRequest(parsed.error.issues[0].message, 'INVALID_SETTING');
  await db.query(
    `UPDATE ops.Settings SET ValueJson = @value, UpdatedBy = @userId, UpdatedAt = SYSUTCDATETIME() WHERE [Key] = @key`,
    { key, value: JSON.stringify({ value: parsed.data }), userId },
  );
  cache = null;
  return parsed.data;
}
