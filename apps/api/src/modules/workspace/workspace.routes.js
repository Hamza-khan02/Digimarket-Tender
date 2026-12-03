import { Router } from 'express';
import { z } from 'zod';
import { db, sql } from '../../core/db/database.js';
import { problems } from '../../core/http/problem.js';
import { routeTable } from '../../core/http/route-builder.js';
import { idParam, likePattern } from '../../core/http/toolkit.js';
import { authenticate, csrfProtect } from '../../core/security/session-guard.js';
import { ALERT_TYPES, getPreferences, savePreferences, THEMES } from './workspace.service.js';

const PAGES = ['tenders', 'validated', 'review', 'runs', 'documents', 'calendar', 'reports'];

export function createWorkspaceRouter() {
  const router = Router();
  router.use(authenticate, csrfProtect);
  const r = routeTable(router, '/api/v1', 'Workspace');

  /* ---- preferences -------------------------------------------------------------------- */
  r.get('/me/preferences', { summary: 'Appearance and alert preferences' }, async (req, res) => res.json(await getPreferences(req.user.id)));

  r.put('/me/preferences', {
    summary: 'Update preferences',
    body: z.object({
      mode: z.enum(['light', 'dark', 'system']).optional(),
      theme: z.enum(THEMES).optional(),
      density: z.enum(['comfortable', 'compact']).optional(),
      textSize: z.enum(['S', 'M', 'L']).optional(),
      sidebarCollapsed: z.boolean().optional(),
      closingSoonDays: z.number().int().min(1).max(60).optional(),
      alerts: z.partialRecord(z.enum(ALERT_TYPES), z.boolean()).optional(),
    }).strict(),
  }, async (req, res) => res.json(await savePreferences(req.user.id, req.valid.body)));

  /* ---- saved views --------------------------------------------------------------------- */
  const viewBody = z.object({
    page: z.enum(PAGES), name: z.string().trim().min(1).max(80), state: z.record(z.string(), z.unknown()),
    isDefault: z.boolean().default(false), isShared: z.boolean().default(false),
  }).strict();

  r.get('/views', { summary: 'Saved table views (own and shared)', query: z.object({ page: z.enum(PAGES).optional() }).strict() },
    async (req, res) => {
      const rows = await db.many(
        `SELECT v.Id, v.Page, v.Name, v.StateJson, v.IsDefault, v.IsShared, v.UserId, u.FullName AS OwnerName, v.UpdatedAt
           FROM workspace.SavedViews v JOIN iam.Users u ON u.Id = v.UserId
          WHERE (v.UserId = @userId OR v.IsShared = 1) AND (@page IS NULL OR v.Page = @page)
          ORDER BY v.Page, v.Name`,
        { userId: req.user.id, page: req.valid.query.page ?? null },
      );
      res.json({ data: rows.map((v) => ({ id: v.Id, page: v.Page, name: v.Name, state: JSON.parse(v.StateJson), isDefault: Boolean(v.IsDefault),
        isShared: Boolean(v.IsShared), mine: v.UserId === req.user.id, ownerName: v.OwnerName, updatedAt: v.UpdatedAt })) });
    });

  r.post('/views', { summary: 'Save a table view', body: viewBody, status: 201 }, async (req, res) => {
    const { page, name, state, isDefault, isShared } = req.valid.body;
    if (isDefault) await db.query('UPDATE workspace.SavedViews SET IsDefault = 0 WHERE UserId = @userId AND Page = @page', { userId: req.user.id, page });
    const row = await db.one(
      `INSERT INTO workspace.SavedViews (UserId, Page, Name, StateJson, IsDefault, IsShared) OUTPUT inserted.Id
       VALUES (@userId, @page, @name, @state, @isDefault, @isShared)`,
      { userId: req.user.id, page, name, state: JSON.stringify(state), isDefault: isDefault ? 1 : 0, isShared: isShared ? 1 : 0 },
    );
    res.status(201).json({ id: row.Id });
  });

  r.put('/views/:id', { summary: 'Update a saved view', params: idParam, body: viewBody.partial() }, async (req, res) => {
    const view = await db.one('SELECT * FROM workspace.SavedViews WHERE Id = @id AND UserId = @userId', { id: req.valid.params.id, userId: req.user.id });
    if (!view) throw problems.notFound('Saved view');
    const b = req.valid.body;
    if (b.isDefault) await db.query('UPDATE workspace.SavedViews SET IsDefault = 0 WHERE UserId = @userId AND Page = @page', { userId: req.user.id, page: view.Page });
    await db.query(
      `UPDATE workspace.SavedViews SET Name = COALESCE(@name, Name), StateJson = COALESCE(@state, StateJson),
          IsDefault = COALESCE(@isDefault, IsDefault), IsShared = COALESCE(@isShared, IsShared), UpdatedAt = SYSUTCDATETIME()
        WHERE Id = @id`,
      { id: view.Id, name: b.name ?? null, state: b.state ? JSON.stringify(b.state) : null,
        isDefault: b.isDefault === undefined ? null : Number(b.isDefault), isShared: b.isShared === undefined ? null : Number(b.isShared) },
    );
    res.status(204).end();
  });

  r.delete('/views/:id', { summary: 'Delete a saved view', params: idParam }, async (req, res) => {
    const result = await db.query('DELETE FROM workspace.SavedViews WHERE Id = @id AND UserId = @userId', { id: req.valid.params.id, userId: req.user.id });
    if (!result.rowsAffected[0]) throw problems.notFound('Saved view');
    res.status(204).end();
  });

  /* ---- watchlist --------------------------------------------------------------------- */
  r.get('/watchlist', { summary: 'Tenders on my watchlist' }, async (req, res) => {
    const rows = await db.many(
      `SELECT t.Id, COALESCE(t.NoticeTitle, t.LocalTitle) AS Title, t.OrganizationName, t.NoticeNo, t.NoticeDeadline,
              t.IsDeadlineAssumed, t.Status, t.EstAmount, t.Currency, s.DisplayName AS SourceName, w.CreatedAt AS WatchedAt
         FROM workspace.Watchlist w JOIN tender.Tenders t ON t.Id = w.TenderId
         LEFT JOIN registry.Sources s ON s.Id = t.SourceId
        WHERE w.UserId = @userId AND t.DeletedAt IS NULL
        ORDER BY CASE WHEN t.NoticeDeadline IS NULL THEN 1 ELSE 0 END, t.NoticeDeadline`,
      { userId: req.user.id },
    );
    res.json({ data: rows });
  });

  r.post('/watchlist/:id', { summary: 'Watch a tender', params: idParam }, async (req, res) => {
    const id = { type: sql.BigInt, value: req.valid.params.id };
    const exists = await db.one('SELECT 1 AS ok FROM tender.Tenders WHERE Id = @id AND DeletedAt IS NULL', { id });
    if (!exists) throw problems.notFound('Tender');
    await db.query(`IF NOT EXISTS (SELECT 1 FROM workspace.Watchlist WHERE UserId = @userId AND TenderId = @id)
                    INSERT INTO workspace.Watchlist (UserId, TenderId) VALUES (@userId, @id)`, { userId: req.user.id, id });
    res.status(204).end();
  });

  r.delete('/watchlist/:id', { summary: 'Stop watching a tender', params: idParam }, async (req, res) => {
    await db.query('DELETE FROM workspace.Watchlist WHERE UserId = @userId AND TenderId = @id',
      { userId: req.user.id, id: { type: sql.BigInt, value: req.valid.params.id } });
    res.status(204).end();
  });

  /* ---- deadline calendar ---------------------------------------------------------------- */
  r.get('/calendar', {
    summary: 'Tenders closing in a date range',
    query: z.object({ from: z.coerce.date(), to: z.coerce.date(), watchedOnly: z.enum(['true', 'false']).optional(),
      sourceId: z.coerce.number().int().optional() }).strict(),
  }, async (req, res) => {
    const { from, to, watchedOnly, sourceId } = req.valid.query;
    if (to - from > 1000 * 60 * 60 * 24 * 120) throw problems.badRequest('Choose a range of at most 120 days.', 'RANGE_TOO_LARGE');
    const rows = await db.many(
      `SELECT TOP (2000) t.Id, COALESCE(t.NoticeTitle, t.LocalTitle) AS Title, t.OrganizationName, t.NoticeDeadline,
              t.IsDeadlineAssumed, t.Status, s.DisplayName AS SourceName, t.SourceId,
              CASE WHEN w.TenderId IS NULL THEN 0 ELSE 1 END AS Watched
         FROM tender.Tenders t
         LEFT JOIN registry.Sources s ON s.Id = t.SourceId
         LEFT JOIN workspace.Watchlist w ON w.TenderId = t.Id AND w.UserId = @userId
        WHERE t.DeletedAt IS NULL AND t.Status <> N'rejected' AND t.NoticeDeadline >= @from AND t.NoticeDeadline < @to
          AND (@watched = 0 OR w.TenderId IS NOT NULL) AND (@sourceId IS NULL OR t.SourceId = @sourceId)
        ORDER BY t.NoticeDeadline`,
      { userId: req.user.id, from, to, watched: watchedOnly === 'true' ? 1 : 0, sourceId: sourceId ?? null },
    );
    res.json({ data: rows.map((row) => ({ ...row, Watched: Boolean(row.Watched) })) });
  });

  /* ---- command palette search -------------------------------------------------------------- */
  r.get('/search', { summary: 'Global search for the command palette', query: z.object({ q: z.string().trim().min(2).max(100) }).strict() },
    async (req, res) => {
      const q = req.valid.query.q;
      const like = likePattern(q);
      const numeric = q.replace(/^tnd-0*/i, '').match(/^\d+$/) ? Number(q.replace(/^tnd-0*/i, '')) : null;
      const [tenders, runs, sources, documents] = await Promise.all([
        db.many(
          `SELECT TOP (8) t.Id, COALESCE(t.NoticeTitle, t.LocalTitle) AS Title, t.NoticeNo, t.Status, s.DisplayName AS SourceName
             FROM tender.Tenders t LEFT JOIN registry.Sources s ON s.Id = t.SourceId
            WHERE t.DeletedAt IS NULL AND (t.Id = @num OR t.NoticeNo LIKE @like OR t.LocalTitle LIKE @like
                  OR t.OrganizationName LIKE @like OR t.Identifier LIKE @like)
            ORDER BY CASE WHEN t.Id = @num THEN 0 WHEN t.NoticeNo LIKE @like THEN 1 ELSE 2 END, t.UpdatedAt DESC`,
          { like, num: { type: sql.BigInt, value: numeric } },
        ),
        numeric ? db.many('SELECT TOP (3) Id, Status, RunType, CreatedAt FROM pipeline.Runs WHERE Id = @num', { num: numeric }) : [],
        db.many('SELECT TOP (5) Id, DisplayName, Family FROM registry.Sources WHERE DisplayName LIKE @like OR Family LIKE @like', { like }),
        db.many(`SELECT TOP (5) Id, OriginalName, Status, Purpose FROM ingest.Documents
                  WHERE DeletedAt IS NULL AND OriginalName LIKE @like ORDER BY CreatedAt DESC`, { like }),
      ]);
      res.json({ tenders, runs, sources, documents });
    });

  return router;
}
