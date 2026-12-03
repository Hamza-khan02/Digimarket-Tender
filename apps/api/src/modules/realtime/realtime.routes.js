import { Router } from 'express';
import { z } from 'zod';
import { routeTable } from '../../core/http/route-builder.js';
import { authenticate, csrfProtect } from '../../core/security/session-guard.js';
import { hub, presence } from './event-hub.js';

export function createRealtimeRouter() {
  const router = Router();
  router.use(authenticate);
  const r = routeTable(router, '/api/v1', 'Realtime');

  r.get('/events', { summary: 'Server-Sent Events stream (alerts, run progress, presence)' }, (req, res) => {
    hub.connect(req, res);
    res.write(`event: presence\ndata: ${JSON.stringify({ entries: presence.list() })}\n\n`);
  });

  r.get('/presence', { summary: 'Who is online and on which page' }, (_req, res) => res.json({ data: presence.list() }));

  router.use(csrfProtect);

  r.post('/presence', {
    summary: 'Report the page this browser tab shows (heartbeat)',
    body: z.object({
      tabId: z.string().regex(/^[\w-]{6,64}$/),
      connectionId: z.uuid().optional(),
      path: z.string().max(300),
      title: z.string().max(200),
      entityType: z.enum(['tender', 'run', 'document', 'source', 'user']).optional(),
      entityId: z.union([z.string().max(40), z.number()]).optional(),
      editing: z.boolean().optional(),
      leaving: z.boolean().optional(),
    }).strict(),
  }, (req, res) => {
    const body = req.valid.body;
    if (body.leaving) presence.remove(req.user, body.tabId);
    else presence.update(req.user, body);
    const viewers = body.entityType && body.entityId !== undefined
      ? presence.viewersOf(body.entityType, body.entityId).filter((e) => e.tabId !== body.tabId)
      : [];
    res.json({ viewers });
  });

  return router;
}
