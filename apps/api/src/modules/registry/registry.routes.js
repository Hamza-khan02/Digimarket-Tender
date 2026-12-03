/** Source Registry (portals) with health checks, and the translation glossary. */
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../core/db/database.js';
import { problems } from '../../core/http/problem.js';
import { routeTable } from '../../core/http/route-builder.js';
import { idParam, likePattern } from '../../core/http/toolkit.js';
import { EgressBlockedError, guardedFetch } from '../../core/security/egress-guard.js';
import { CAN, ROLES } from '../../core/security/roles.js';
import { authenticate, csrfProtect } from '../../core/security/session-guard.js';
import { audit } from '../audit/audit.service.js';
import { notifyRoles } from '../notifications/notifications.service.js';

/** GET the portal home page from the server (SSRF-guarded) and record latency and status. */
export async function checkSourceHealth(source, userId = null) {
  const started = Date.now();
  let ok = false;
  let httpStatus = null;
  let error = null;
  try {
    const response = await guardedFetch(source.BaseUrl, {
      method: 'GET', headers: { 'User-Agent': 'PRISM-HealthCheck/1.0 (+source registry)' }, timeoutMs: 10_000,
    });
    httpStatus = response.status;
    ok = response.status < 400;
    if (!ok) error = `HTTP ${response.status}`;
    await response.body?.cancel();
  } catch (err) {
    error = err instanceof EgressBlockedError ? `blocked: ${err.message}` : err.name === 'TimeoutError' ? 'timeout after 10 s' : err.message;
  }
  const latency = Date.now() - started;
  const status = ok ? (latency > 4000 ? 'degraded' : 'healthy') : 'down';
  await db.query(
    `INSERT INTO registry.SourceHealthChecks (SourceId, Ok, HttpStatus, LatencyMs, Error, CheckedBy)
     VALUES (@id, @ok, @httpStatus, @latency, @error, @userId);
     UPDATE registry.Sources SET HealthStatus = @status, LastHealthCheckAt = SYSUTCDATETIME(), LastLatencyMs = @latency,
         UpdatedAt = SYSUTCDATETIME() WHERE Id = @id;`,
    { id: source.Id, ok: ok ? 1 : 0, httpStatus, latency, error: error?.slice(0, 500) ?? null, userId, status },
  );
  if (status === 'down' && source.HealthStatus !== 'down') {
    await notifyRoles([ROLES.ADMIN], { type: 'source.down', severity: 'warning', title: `${source.DisplayName} is unreachable`,
      message: error, link: `/sources/${source.Id}` });
  }
  return { ok, status, httpStatus, latencyMs: latency, error };
}

const sourceStatsSql = `
  SELECT s.*,
    (SELECT COUNT(*) FROM tender.Tenders t WHERE t.SourceId = s.Id AND t.DeletedAt IS NULL) AS TenderCount,
    (SELECT COUNT(*) FROM tender.Tenders t WHERE t.SourceId = s.Id AND t.DeletedAt IS NULL AND t.Status IN (N'valid', N'approved')) AS ValidatedCount,
    (SELECT COUNT(*) FROM tender.Tenders t WHERE t.SourceId = s.Id AND t.DeletedAt IS NULL AND t.Status = N'review') AS ReviewCount,
    (SELECT COUNT(*) FROM tender.Attachments a JOIN tender.Tenders t ON t.Id = a.TenderId
      WHERE t.SourceId = s.Id AND a.Processable = 1 AND a.Status IN (N'failed', N'blocked', N'archived', N'scanned', N'unreadable', N'no_boq')) AS AttachmentIssues,
    (SELECT COUNT(*) FROM ingest.RawRecords r WHERE r.SourceId = s.Id) AS RecordsReceived,
    (SELECT MAX(t.CreatedAt) FROM tender.Tenders t WHERE t.SourceId = s.Id) AS LastTenderAt
  FROM registry.Sources s`;

const toSource = (s) => ({
  id: s.Id, family: s.Family, displayName: s.DisplayName, countryCode: s.CountryCode, defaultCurrency: s.DefaultCurrency,
  defaultLanguage: s.DefaultLanguage, baseUrl: s.BaseUrl, accessMethod: s.AccessMethod, attachmentRole: s.AttachmentRole,
  hasExtractor: Boolean(s.HasExtractor), requiresRegion: s.RequiresRegion, rateLimitPerMinute: s.RateLimitPerMinute,
  healthStatus: s.HealthStatus, lastHealthCheckAt: s.LastHealthCheckAt, lastLatencyMs: s.LastLatencyMs, isActive: Boolean(s.IsActive),
  notes: s.Notes,
  stats: s.TenderCount === undefined ? undefined : {
    tenders: s.TenderCount, validated: s.ValidatedCount, review: s.ReviewCount, attachmentIssues: s.AttachmentIssues,
    recordsReceived: s.RecordsReceived, lastTenderAt: s.LastTenderAt,
    validatedRate: s.TenderCount ? Math.round((s.ValidatedCount / s.TenderCount) * 1000) / 10 : null,
  },
});

export function createRegistryRouter({ bridge }) {
  const router = Router();
  router.use(authenticate, csrfProtect);
  const r = routeTable(router, '/api/v1', 'Source Registry');

  r.get('/sources', { summary: 'Portals with statistics and health' }, async (_req, res) => {
    res.json({ data: (await db.many(`${sourceStatsSql} ORDER BY s.DisplayName`)).map(toSource) });
  });

  r.get('/sources/:id', { summary: 'One portal with review-reason breakdown', params: idParam }, async (req, res) => {
    const source = await db.one(`${sourceStatsSql} WHERE s.Id = @id`, { id: req.valid.params.id });
    if (!source) throw problems.notFound('Source');
    const [reasons, attachmentStatuses] = await Promise.all([
      db.many(
        `SELECT TOP (10) i.Reason, COUNT(*) AS n FROM tender.ValidationIssues i JOIN tender.Tenders t ON t.Id = i.TenderId
          WHERE t.SourceId = @id AND i.IsResolved = 0 AND i.Severity = N'review' AND t.DeletedAt IS NULL
          GROUP BY i.Reason ORDER BY n DESC`, { id: source.Id }),
      db.many(
        `SELECT a.Status, COUNT(*) AS n FROM tender.Attachments a JOIN tender.Tenders t ON t.Id = a.TenderId
          WHERE t.SourceId = @id AND a.Processable = 1 GROUP BY a.Status ORDER BY n DESC`, { id: source.Id }),
    ]);
    res.json({ ...toSource(source), reviewReasons: reasons.map((x) => ({ reason: x.Reason, count: x.n })),
      attachmentStatuses: attachmentStatuses.map((x) => ({ status: x.Status, count: x.n })) });
  });

  r.put('/sources/:id', {
    summary: 'Update portal settings', roles: CAN.administer, params: idParam,
    body: z.object({
      displayName: z.string().trim().min(2).max(120).optional(),
      baseUrl: z.url({ protocol: /^https?$/ }).max(500).nullable().optional(),
      accessMethod: z.enum(['scraper_export', 'official_api', 'rss', 'mirror']).optional(),
      requiresRegion: z.string().trim().max(64).nullable().optional(),
      rateLimitPerMinute: z.number().int().min(1).max(10_000).nullable().optional(),
      isActive: z.boolean().optional(),
      notes: z.string().max(1000).nullable().optional(),
    }).strict(),
  }, async (req, res) => {
    const b = req.valid.body;
    const has = (k) => Object.prototype.hasOwnProperty.call(b, k);
    const row = await db.one(
      `UPDATE registry.Sources SET
          DisplayName = COALESCE(@displayName, DisplayName),
          BaseUrl = CASE WHEN @setBaseUrl = 1 THEN @baseUrl ELSE BaseUrl END,
          AccessMethod = COALESCE(@accessMethod, AccessMethod),
          RequiresRegion = CASE WHEN @setRegion = 1 THEN @requiresRegion ELSE RequiresRegion END,
          RateLimitPerMinute = CASE WHEN @setRate = 1 THEN @rate ELSE RateLimitPerMinute END,
          IsActive = COALESCE(@isActive, IsActive),
          Notes = CASE WHEN @setNotes = 1 THEN @notes ELSE Notes END,
          UpdatedAt = SYSUTCDATETIME()
       OUTPUT inserted.* WHERE Id = @id`,
      { id: req.valid.params.id, displayName: b.displayName ?? null, setBaseUrl: has('baseUrl') ? 1 : 0, baseUrl: b.baseUrl ?? null,
        accessMethod: b.accessMethod ?? null, setRegion: has('requiresRegion') ? 1 : 0, requiresRegion: b.requiresRegion ?? null,
        setRate: has('rateLimitPerMinute') ? 1 : 0, rate: b.rateLimitPerMinute ?? null,
        isActive: b.isActive === undefined ? null : Number(b.isActive), setNotes: has('notes') ? 1 : 0, notes: b.notes ?? null },
    );
    if (!row) throw problems.notFound('Source');
    await audit(req, 'source.updated', { entityType: 'source', entityId: row.Id, details: b });
    res.json(toSource(row));
  });

  r.post('/sources/:id/health-check', { summary: 'Check the portal now', roles: CAN.operate, params: idParam }, async (req, res) => {
    const source = await db.one('SELECT * FROM registry.Sources WHERE Id = @id', { id: req.valid.params.id });
    if (!source) throw problems.notFound('Source');
    if (!source.BaseUrl) throw problems.unprocessable('Set a base URL for this source first.', 'NO_BASE_URL');
    res.json(await checkSourceHealth(source, req.user.id));
  });

  r.get('/sources/:id/health-history', { summary: 'Recent health checks', params: idParam }, async (req, res) => {
    const rows = await db.many(
      `SELECT TOP (100) CheckedAt, Ok, HttpStatus, LatencyMs, Error FROM registry.SourceHealthChecks
        WHERE SourceId = @id ORDER BY CheckedAt DESC`, { id: req.valid.params.id });
    res.json({ data: rows });
  });

  r.post('/sources/sync', { summary: 'Sync the registry from the engine profiles', roles: CAN.administer }, async (req, res) => {
    const { sources } = await bridge.runOnce('profiles', { timeoutMs: 60_000 });
    const existing = new Set((await db.many('SELECT Family FROM registry.Sources')).map((s) => s.Family));
    let created = 0;
    for (const s of sources.filter((x) => x.has_extractor)) {
      if (!existing.has(s.family)) created += 1;
      await db.query(
        `IF NOT EXISTS (SELECT 1 FROM registry.Sources WHERE Family = @family)
           INSERT INTO registry.Sources (Family, DisplayName, CountryCode, DefaultCurrency, DefaultLanguage, BaseUrl, AttachmentRole)
           VALUES (@family, @name, @country, @currency, @language, @url, @role)
         ELSE
           UPDATE registry.Sources SET AttachmentRole = @role, HasExtractor = 1, UpdatedAt = SYSUTCDATETIME() WHERE Family = @family`,
        { family: s.family, name: s.display_name, country: s.country, currency: s.currency, language: s.language, url: s.base_url,
          role: s.attachment_role },
      );
    }
    await audit(req, 'source.synced', { details: { families: sources.map((s) => s.family) } });
    res.json({ synced: sources.length, created });
  });

  /* ---- translation glossary ---------------------------------------------------------- */
  const glossaryBody = z.object({
    languageCode: z.string().trim().toUpperCase().regex(/^[A-Z]{2,3}$/), sourceTerm: z.string().trim().min(1).max(200),
    englishTerm: z.string().trim().max(200).nullable().optional(), doNotTranslate: z.boolean().default(false),
    note: z.string().trim().max(500).nullable().optional(),
  }).strict();

  r.get('/glossary', { summary: 'Translation glossary', query: z.object({ language: z.string().max(3).optional(), q: z.string().max(100).optional() }).strict() },
    async (req, res) => {
      const rows = await db.many(
        `SELECT Id, LanguageCode, SourceTerm, EnglishTerm, DoNotTranslate, Note, UpdatedAt FROM registry.Glossary
          WHERE (@language IS NULL OR LanguageCode = @language) AND (@q IS NULL OR SourceTerm LIKE @q OR EnglishTerm LIKE @q)
          ORDER BY LanguageCode, SourceTerm`,
        { language: req.valid.query.language?.toUpperCase() ?? null, q: req.valid.query.q ? likePattern(req.valid.query.q) : null },
      );
      res.json({ data: rows.map((g) => ({ id: g.Id, languageCode: g.LanguageCode, sourceTerm: g.SourceTerm, englishTerm: g.EnglishTerm,
        doNotTranslate: Boolean(g.DoNotTranslate), note: g.Note, updatedAt: g.UpdatedAt })) });
    });

  r.post('/glossary', { summary: 'Add a glossary term', roles: CAN.operate, body: glossaryBody, status: 201 }, async (req, res) => {
    const b = req.valid.body;
    const row = await db.one(
      `INSERT INTO registry.Glossary (LanguageCode, SourceTerm, EnglishTerm, DoNotTranslate, Note, CreatedBy) OUTPUT inserted.Id
       VALUES (@lang, @term, @en, @dnt, @note, @userId)`,
      { lang: b.languageCode, term: b.sourceTerm, en: b.englishTerm ?? null, dnt: b.doNotTranslate ? 1 : 0, note: b.note ?? null, userId: req.user.id },
    );
    res.status(201).json({ id: row.Id });
  });

  r.put('/glossary/:id', { summary: 'Edit a glossary term', roles: CAN.operate, params: idParam, body: glossaryBody }, async (req, res) => {
    const b = req.valid.body;
    const result = await db.query(
      `UPDATE registry.Glossary SET LanguageCode = @lang, SourceTerm = @term, EnglishTerm = @en, DoNotTranslate = @dnt, Note = @note,
          UpdatedAt = SYSUTCDATETIME() WHERE Id = @id`,
      { id: req.valid.params.id, lang: b.languageCode, term: b.sourceTerm, en: b.englishTerm ?? null, dnt: b.doNotTranslate ? 1 : 0, note: b.note ?? null },
    );
    if (!result.rowsAffected[0]) throw problems.notFound('Glossary term');
    res.status(204).end();
  });

  r.delete('/glossary/:id', { summary: 'Delete a glossary term', roles: CAN.operate, params: idParam }, async (req, res) => {
    const result = await db.query('DELETE FROM registry.Glossary WHERE Id = @id', { id: req.valid.params.id });
    if (!result.rowsAffected[0]) throw problems.notFound('Glossary term');
    res.status(204).end();
  });

  return router;
}
