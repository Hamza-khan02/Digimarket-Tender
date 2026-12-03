import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../core/db/database.js';
import { routeTable } from '../../core/http/route-builder.js';
import { authenticate, csrfProtect } from '../../core/security/session-guard.js';

export function createNotificationsRouter() {
  const router = Router();
  router.use(authenticate, csrfProtect);
  const r = routeTable(router, '/api/v1/notifications', 'Notifications');

  r.get('/', {
    summary: 'My notifications (newest first)',
    query: z.object({ unread: z.enum(['true', 'false']).optional(), limit: z.coerce.number().int().min(1).max(100).default(30),
      before: z.coerce.number().int().optional() }).strict(),
  }, async (req, res) => {
    const { unread, limit, before } = req.valid.query;
    const [rows, counts] = await Promise.all([
      db.many(
        `SELECT TOP (@limit) Id, Type, Severity, Title, Message, Link, IsRead, CreatedAt FROM ops.Notifications
          WHERE UserId = @userId AND (@unread = 0 OR IsRead = 0) AND (@before IS NULL OR Id < @before)
          ORDER BY Id DESC`,
        { userId: req.user.id, unread: unread === 'true' ? 1 : 0, limit, before: before ?? null },
      ),
      db.one('SELECT COUNT(*) AS unread FROM ops.Notifications WHERE UserId = @userId AND IsRead = 0', { userId: req.user.id }),
    ]);
    res.json({
      data: rows.map((n) => ({ id: n.Id, type: n.Type, severity: n.Severity, title: n.Title, message: n.Message, link: n.Link,
        isRead: Boolean(n.IsRead), createdAt: n.CreatedAt })),
      meta: { unread: counts.unread },
    });
  });

  r.post('/read', {
    summary: 'Mark notifications as read',
    body: z.object({ ids: z.array(z.number().int().positive()).max(200).optional(), all: z.boolean().optional() }).strict(),
  }, async (req, res) => {
    const { ids = [], all } = req.valid.body;
    if (all) {
      await db.query('UPDATE ops.Notifications SET IsRead = 1 WHERE UserId = @userId AND IsRead = 0', { userId: req.user.id });
    } else if (ids.length) {
      await db.query(
        `UPDATE ops.Notifications SET IsRead = 1 WHERE UserId = @userId AND Id IN (${ids.map((_, i) => `@id${i}`).join(', ')})`,
        { userId: req.user.id, ...Object.fromEntries(ids.map((id, i) => [`id${i}`, id])) },
      );
    }
    res.status(204).end();
  });

  return router;
}
