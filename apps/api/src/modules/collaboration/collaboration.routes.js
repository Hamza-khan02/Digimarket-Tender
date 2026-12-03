/** Comments with @mentions, and drawings/highlights (annotations) on tender documents. */
import { Router } from 'express';
import { z } from 'zod';
import { db, sql, withTransaction } from '../../core/db/database.js';
import { problems } from '../../core/http/problem.js';
import { routeTable } from '../../core/http/route-builder.js';
import { idParam } from '../../core/http/toolkit.js';
import { CAN } from '../../core/security/roles.js';
import { authenticate, csrfProtect } from '../../core/security/session-guard.js';
import { audit, auditAsync } from '../audit/audit.service.js';
import { notifyUser } from '../notifications/notifications.service.js';
import { hub } from '../realtime/event-hub.js';
import { tenderCode } from '../tenders/tenders.service.js';

const big = (value) => ({ type: sql.BigInt, value });
const tenderParam = z.object({ id: z.coerce.number().int().positive() }).strict();

/* Vector shapes in page-relative coordinates (0..1) so drawings stay sharp at any zoom. */
const point = z.tuple([z.number().min(-0.1).max(1.1), z.number().min(-0.1).max(1.1)]);
const shape = z.discriminatedUnion('type', [
  z.object({ type: z.literal('pen'), points: z.array(point).min(2).max(5000), color: z.string().max(16), width: z.number().min(0.0005).max(0.05) }),
  z.object({ type: z.literal('highlighter'), points: z.array(point).min(2).max(5000), color: z.string().max(16), width: z.number().min(0.002).max(0.08) }),
  z.object({ type: z.literal('rect'), from: point, to: point, color: z.string().max(16), width: z.number().min(0.0005).max(0.05) }),
  z.object({ type: z.literal('arrow'), from: point, to: point, color: z.string().max(16), width: z.number().min(0.0005).max(0.05) }),
  z.object({ type: z.literal('text'), at: point, text: z.string().min(1).max(500), color: z.string().max(16), size: z.number().min(0.005).max(0.1) }),
  z.object({ type: z.literal('range'), start: z.number().int().min(0), end: z.number().int().min(0), quote: z.string().max(1000) }),
]);

async function assertTender(id) {
  const tender = await db.one('SELECT Id FROM tender.Tenders WHERE Id = @id AND DeletedAt IS NULL', { id: big(id) });
  if (!tender) throw problems.notFound('Tender');
}

function mentionedHandles(body) {
  return [...new Set([...body.matchAll(/@\[([^\]]{2,120})\]\((\d+)\)/g)].map((m) => Number(m[2])))];
}

export function createCollaborationRouter() {
  const router = Router();
  router.use(authenticate, csrfProtect);
  const r = routeTable(router, '/api/v1', 'Collaboration');

  /* ---- comments ------------------------------------------------------------------------ */
  r.get('/tenders/:id/comments', { summary: 'Comment thread of a tender', params: tenderParam }, async (req, res) => {
    const rows = await db.many(
      `SELECT c.Id, c.ParentId, c.Body, c.EditedAt, c.DeletedAt, c.CreatedAt, c.AuthorId, u.FullName
         FROM tender.Comments c JOIN iam.Users u ON u.Id = c.AuthorId WHERE c.TenderId = @id ORDER BY c.CreatedAt`,
      { id: big(req.valid.params.id) });
    res.json({ data: rows.map((c) => ({ id: Number(c.Id), parentId: c.ParentId ? Number(c.ParentId) : null,
      body: c.DeletedAt ? null : c.Body, deleted: Boolean(c.DeletedAt), editedAt: c.EditedAt, createdAt: c.CreatedAt,
      author: { id: c.AuthorId, name: c.FullName }, mine: c.AuthorId === req.user.id })) });
  });

  r.post('/tenders/:id/comments', {
    summary: 'Add a comment (mention with @[Name](userId))', params: tenderParam, status: 201,
    body: z.object({ body: z.string().trim().min(1).max(4000), parentId: z.number().int().positive().nullable().optional() }).strict(),
  }, async (req, res) => {
    const id = req.valid.params.id;
    await assertTender(id);
    const { body, parentId } = req.valid.body;
    const mentions = mentionedHandles(body);
    const valid = mentions.length
      ? await db.many(`SELECT Id FROM iam.Users WHERE IsActive = 1 AND Id IN (${mentions.map((_, i) => `@m${i}`).join(', ')})`,
        Object.fromEntries(mentions.map((m, i) => [`m${i}`, m])))
      : [];
    const comment = await withTransaction(async (tx) => {
      const row = await tx.one(
        `INSERT INTO tender.Comments (TenderId, AuthorId, ParentId, Body) OUTPUT inserted.Id, inserted.CreatedAt
         VALUES (@tenderId, @authorId, @parentId, @body)`,
        { tenderId: big(id), authorId: req.user.id, parentId: big(parentId ?? null), body });
      for (const user of valid) {
        await tx.query('INSERT INTO tender.CommentMentions (CommentId, UserId) VALUES (@c, @u)', { c: big(row.Id), u: user.Id });
      }
      return row;
    });
    for (const user of valid.filter((u) => u.Id !== req.user.id)) {
      await notifyUser(user.Id, { type: 'comment.mention', title: `${req.user.fullName} mentioned you on ${tenderCode(id)}`,
        message: body.replace(/@\[([^\]]+)\]\(\d+\)/g, '@$1').slice(0, 200), link: `/tenders/${id}?tab=comments` });
    }
    hub.broadcast('tender.comment', { tenderId: id, commentId: Number(comment.Id) });
    auditAsync(req, 'comment.created', { entityType: 'tender', entityId: id });
    res.status(201).json({ id: Number(comment.Id), createdAt: comment.CreatedAt });
  });

  r.put('/comments/:id', { summary: 'Edit your comment', params: idParam, body: z.object({ body: z.string().trim().min(1).max(4000) }).strict() },
    async (req, res) => {
      const result = await db.query(
        `UPDATE tender.Comments SET Body = @body, EditedAt = SYSUTCDATETIME(), UpdatedAt = SYSUTCDATETIME()
          WHERE Id = @id AND AuthorId = @userId AND DeletedAt IS NULL`,
        { id: big(req.valid.params.id), userId: req.user.id, body: req.valid.body.body });
      if (!result.rowsAffected[0]) throw problems.notFound('Comment');
      res.status(204).end();
    });

  r.delete('/comments/:id', { summary: 'Delete your comment (admins: any)', params: idParam }, async (req, res) => {
    const result = await db.query(
      `UPDATE tender.Comments SET DeletedAt = SYSUTCDATETIME(), UpdatedAt = SYSUTCDATETIME()
        WHERE Id = @id AND DeletedAt IS NULL AND (AuthorId = @userId OR @isAdmin = 1)`,
      { id: big(req.valid.params.id), userId: req.user.id, isAdmin: req.user.role === 'Admin' ? 1 : 0 });
    if (!result.rowsAffected[0]) throw problems.notFound('Comment');
    await audit(req, 'comment.deleted', { entityType: 'comment', entityId: req.valid.params.id });
    res.status(204).end();
  });

  /* ---- annotations (drawings and highlights) ------------------------------------------- */
  const annotationBody = z.object({
    target: z.enum(['pdf', 'notice_text']),
    attachmentId: z.number().int().positive().nullable().optional(),
    pageNumber: z.number().int().min(1).max(10_000).nullable().optional(),
    shapes: z.array(shape).min(1).max(500),
    note: z.string().trim().max(1000).nullable().optional(),
    color: z.string().max(16).nullable().optional(),
  }).strict().refine((b) => b.target !== 'pdf' || (b.attachmentId && b.pageNumber), 'PDF annotations need attachmentId and pageNumber');

  r.get('/tenders/:id/annotations', {
    summary: 'Drawings and highlights on a tender', params: tenderParam,
    query: z.object({ attachmentId: z.coerce.number().int().optional(), target: z.enum(['pdf', 'notice_text']).optional() }).strict(),
  }, async (req, res) => {
    const rows = await db.many(
      `SELECT a.*, u.FullName FROM tender.Annotations a JOIN iam.Users u ON u.Id = a.CreatedBy
        WHERE a.TenderId = @id AND a.DeletedAt IS NULL AND (@att IS NULL OR a.AttachmentId = @att) AND (@target IS NULL OR a.Target = @target)
        ORDER BY a.CreatedAt`,
      { id: big(req.valid.params.id), att: big(req.valid.query.attachmentId ?? null), target: req.valid.query.target ?? null });
    res.json({ data: rows.map((a) => ({ id: Number(a.Id), target: a.Target, attachmentId: a.AttachmentId ? Number(a.AttachmentId) : null,
      pageNumber: a.PageNumber, shapes: JSON.parse(a.ShapesJson), note: a.Note, color: a.Color, author: { id: a.CreatedBy, name: a.FullName },
      mine: a.CreatedBy === req.user.id, createdAt: a.CreatedAt, updatedAt: a.UpdatedAt })) });
  });

  r.post('/tenders/:id/annotations', { summary: 'Save a drawing or highlight', roles: CAN.operate, params: tenderParam, body: annotationBody, status: 201 },
    async (req, res) => {
      const id = req.valid.params.id;
      await assertTender(id);
      const b = req.valid.body;
      if (b.attachmentId) {
        const att = await db.one('SELECT Id FROM tender.Attachments WHERE Id = @a AND TenderId = @t', { a: big(b.attachmentId), t: big(id) });
        if (!att) throw problems.notFound('Attachment');
      }
      const row = await db.one(
        `INSERT INTO tender.Annotations (TenderId, AttachmentId, Target, PageNumber, ShapesJson, Note, Color, CreatedBy)
         OUTPUT inserted.Id VALUES (@t, @a, @target, @page, @shapes, @note, @color, @userId)`,
        { t: big(id), a: big(b.attachmentId ?? null), target: b.target, page: b.pageNumber ?? null,
          shapes: { type: sql.NVarChar(sql.MAX), value: JSON.stringify(b.shapes) }, note: b.note ?? null, color: b.color ?? null, userId: req.user.id });
      hub.broadcast('tender.annotation', { tenderId: id, annotationId: Number(row.Id) });
      auditAsync(req, 'annotation.created', { entityType: 'tender', entityId: id, details: { annotationId: Number(row.Id) } });
      res.status(201).json({ id: Number(row.Id) });
    });

  r.put('/annotations/:id', {
    summary: 'Update your drawing', roles: CAN.operate, params: idParam,
    body: z.object({ shapes: z.array(shape).min(1).max(500), note: z.string().trim().max(1000).nullable().optional() }).strict(),
  }, async (req, res) => {
    const result = await db.query(
      `UPDATE tender.Annotations SET ShapesJson = @shapes, Note = @note, UpdatedAt = SYSUTCDATETIME()
        WHERE Id = @id AND CreatedBy = @userId AND DeletedAt IS NULL`,
      { id: big(req.valid.params.id), userId: req.user.id, shapes: { type: sql.NVarChar(sql.MAX), value: JSON.stringify(req.valid.body.shapes) },
        note: req.valid.body.note ?? null });
    if (!result.rowsAffected[0]) throw problems.notFound('Annotation');
    auditAsync(req, 'annotation.updated', { entityType: 'annotation', entityId: req.valid.params.id });
    res.status(204).end();
  });

  r.delete('/annotations/:id', { summary: 'Delete your drawing (admins: any)', roles: CAN.operate, params: idParam }, async (req, res) => {
    const result = await db.query(
      `UPDATE tender.Annotations SET DeletedAt = SYSUTCDATETIME() WHERE Id = @id AND DeletedAt IS NULL AND (CreatedBy = @userId OR @isAdmin = 1)`,
      { id: big(req.valid.params.id), userId: req.user.id, isAdmin: req.user.role === 'Admin' ? 1 : 0 });
    if (!result.rowsAffected[0]) throw problems.notFound('Annotation');
    auditAsync(req, 'annotation.deleted', { entityType: 'annotation', entityId: req.valid.params.id });
    res.status(204).end();
  });

  return router;
}
