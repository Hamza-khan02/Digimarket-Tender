/**
 * DGMarket AI assistant - PRISM's authenticated front door to the assistant sidecar.
 *
 * Everything the browser sends goes through PRISM's session, role (Admin/Reviewer), CSRF and
 * rate-limit checks; every chat, result and batch is scoped to the user who created it. Only the
 * endpoints the console needs are exposed (no coverage / manual-queue / source-health calls).
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import express, { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { env } from '../../core/config/env.js';
import { problems } from '../../core/http/problem.js';
import { routeTable } from '../../core/http/route-builder.js';
import { logger } from '../../core/logging/logger.js';
import { rateLimits } from '../../core/security/http-hardening.js';
import { CAN } from '../../core/security/roles.js';
import { authenticate, authorize, csrfProtect } from '../../core/security/session-guard.js';
import { audit } from '../audit/audit.service.js';
import {
  assertOwned, createSseObserver, forgetChat, jsonOrProblem, OBJECT_ID, ownedChatIds, recordChatObjects,
  recordObject, upstreamProblem,
} from './assistant.service.js';

/** File types the assistant reads (see services/ai-assistant/app/storage.py). '' = no extension (field files). */
export const ASSISTANT_EXTENSIONS = new Set(['', '.html', '.htm', '.xhtml', '.txt', '.xml', '.csv', '.md', '.json', '.jsonl',
  '.pdf', '.docx', '.xlsx', '.png', '.jpg', '.jpeg', '.tif', '.tiff', '.zip']);

const idParam = z.object({ id: z.string().regex(OBJECT_ID, 'invalid id') }).strict();
const SSE_HEADERS = {
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-cache, no-transform',
  Connection: 'keep-alive',
  'X-Accel-Buffering': 'no',
};
const EXTRACT_TIMEOUT_MS = 15 * 60_000;

const extractBody = z.object({
  notice_text: z.string().trim().min(1, 'notice_text is required').max(30_000_000),
  notice_url: z.string().trim().max(4000).default(''),
  attachments: z.array(z.record(z.string(), z.unknown())).max(200).default([]),
  script_name: z.string().trim().min(3).max(80),
  crawled_at: z.string().trim().max(64).nullable().optional(),
}).strict();

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      const dir = path.join(env.storage.uploads, '_assistant');
      fs.mkdir(dir, { recursive: true }, (err) => cb(err, dir));
    },
    filename: (_req, _file, cb) => cb(null, `${randomUUID()}.upload`),
  }),
  limits: { fileSize: env.ASSISTANT_MAX_UPLOAD_MB * 1024 * 1024, files: 1, fields: 4, fieldSize: 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ASSISTANT_EXTENSIONS.has(ext)) return cb(null, true);
    return cb(problems.unsupported(`${ext} files are not read by the assistant.`));
  },
}).single('file');

/** Streams an assistant file download (JSON record or batch zip) to the browser. */
async function pipeDownload(supervisor, res, pathname, entity) {
  const upstream = await supervisor.request(pathname, { timeoutMs: 120_000 });
  if (upstream.statusCode >= 400) throw await upstreamProblem(upstream, entity);
  res.status(200);
  res.set('Content-Type', upstream.headers['content-type'] ?? 'application/octet-stream');
  if (upstream.headers['content-disposition']) res.set('Content-Disposition', upstream.headers['content-disposition']);
  if (upstream.headers['content-length']) res.set('Content-Length', upstream.headers['content-length']);
  res.set('Cache-Control', 'no-store');
  upstream.pipe(res);
}

export function createAssistantRouter({ supervisor }) {
  const router = Router();
  // deny early: Viewers and anonymous callers never reach the (large) body parser
  router.use(authenticate, authorize(...CAN.operate), csrfProtect, express.json({ limit: `${env.ASSISTANT_MAX_UPLOAD_MB}mb` }));
  const r = routeTable(router, '/api/v1/assistant', 'AI Assistant');

  r.get('/status', { summary: 'Assistant, gateway and AI mode status', roles: CAN.operate }, async (_req, res) => {
    if (supervisor.state.assistant === 'ready') supervisor.state.health = await supervisor.fetchHealth().catch(() => supervisor.state.health);
    res.json(supervisor.status());
  });

  /* ---- chats ------------------------------------------------------------------------- */
  r.get('/chats', { summary: 'My assistant chats (newest first)', roles: CAN.operate }, async (req, res) => {
    const [owned, chats] = await Promise.all([
      ownedChatIds(req.user.id),
      supervisor.request('/api/chats').then((up) => jsonOrProblem(up)),
    ]);
    res.json({ data: chats.filter((c) => owned.has(c.id)) });
  });

  r.post('/chats', {
    summary: 'Start a new assistant chat', roles: CAN.operate, status: 201,
    body: z.object({ title: z.string().trim().max(200).optional() }).strict(),
  }, async (req, res) => {
    const body = JSON.stringify(req.valid.body.title ? { title: req.valid.body.title } : {});
    const chat = await jsonOrProblem(await supervisor.request('/api/chats', {
      method: 'POST', body, headers: { 'Content-Type': 'application/json' },
    }));
    await recordObject('chat', chat.id, req.user.id);
    res.status(201).json(chat);
  });

  r.get('/chats/:id', { summary: 'One chat with its messages, results and batches', roles: CAN.operate, params: idParam },
    async (req, res) => {
      const { id } = req.valid.params;
      await assertOwned('chat', id, req.user.id);
      const chat = await jsonOrProblem(await supervisor.request(`/api/chats/${id}`));
      await recordChatObjects(chat, req.user.id);
      res.json(chat);
    });

  r.patch('/chats/:id', {
    summary: 'Rename a chat', roles: CAN.operate, params: idParam,
    body: z.object({ title: z.string().trim().min(1).max(200) }).strict(),
  }, async (req, res) => {
    const { id } = req.valid.params;
    await assertOwned('chat', id, req.user.id);
    res.json(await jsonOrProblem(await supervisor.request(`/api/chats/${id}`, {
      method: 'PATCH', body: JSON.stringify(req.valid.body), headers: { 'Content-Type': 'application/json' },
    })));
  });

  r.delete('/chats/:id', { summary: 'Delete a chat', roles: CAN.operate, params: idParam, status: 204 }, async (req, res) => {
    const { id } = req.valid.params;
    await assertOwned('chat', id, req.user.id);
    await jsonOrProblem(await supervisor.request(`/api/chats/${id}`, { method: 'DELETE' }));
    await forgetChat(id, req.user.id);
    await audit(req, 'assistant.chat_deleted', { entityType: 'assistant_chat', entityId: id });
    res.status(204).end();
  });

  /* ---- a chat turn, streamed --------------------------------------------------------- */
  r.post('/chats/:id/messages', {
    summary: 'Send a message; answers with a Server-Sent Events stream (token, stage, result, batch, question, done...)',
    roles: CAN.operate, limit: rateLimits.assistant, params: idParam,
    body: z.object({
      text: z.string().max(30_000_000).default(''),
      uploadIds: z.array(z.string().regex(OBJECT_ID)).max(20).default([]),
    }).strict(),
  }, async (req, res) => {
    const { id } = req.valid.params;
    const { text, uploadIds } = req.valid.body;
    if (!text.trim() && !uploadIds.length) throw problems.badRequest('Type a message or attach a file.', 'EMPTY_MESSAGE');
    await assertOwned('chat', id, req.user.id);
    const upstream = await supervisor.request(`/api/chats/${id}/messages`, {
      method: 'POST', timeoutMs: 0,
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify({ text, upload_ids: uploadIds }),
    });
    if (upstream.statusCode >= 400) throw await upstreamProblem(upstream);

    res.status(200).set(SSE_HEADERS);
    res.flushHeaders();
    let clientGone = false;
    res.on('close', () => {
      clientGone = !res.writableFinished;
    });
    const observer = createSseObserver();
    const decoder = new TextDecoder();
    let results = 0;
    try {
      // keep reading after the browser leaves: the turn finishes anyway, and its results must be recorded
      for await (const chunk of upstream) {
        for (const { event, data } of observer.push(decoder.decode(chunk, { stream: true }))) {
          if (event === 'result' && data?.result?.result_id) {
            results += 1;
            await recordObject('result', data.result.result_id, req.user.id, id);
          } else if (event === 'batch' && data?.batch?.id) {
            await recordObject('batch', data.batch.id, req.user.id, id);
          }
        }
        if (!clientGone) res.write(chunk);
      }
    } catch (err) {
      logger.warn({ err: err.message, chatId: id }, 'assistant stream interrupted');
      if (!clientGone) {
        res.write(`event: error\ndata: ${JSON.stringify({ message: 'The AI assistant stopped answering. Try again.' })}\n\n`);
        res.write('event: done\ndata: {}\n\n');
      }
    }
    if (!clientGone) res.end();
    await audit(req, 'assistant.message', {
      entityType: 'assistant_chat', entityId: id,
      details: { textChars: text.length, uploads: uploadIds.length, results, mode: supervisor.state.mode },
    });
  });

  /* ---- uploads ----------------------------------------------------------------------- */
  r.post('/uploads', {
    summary: 'Attach a notice, scraper JSON, document or ZIP to a chat', roles: CAN.operate,
    limit: rateLimits.upload, upload, status: 201,
    body: z.object({ chatId: z.string().regex(OBJECT_ID, 'invalid chat id') }).strict(),
  }, async (req, res) => {
    const file = req.file;
    try {
      if (!file) throw problems.badRequest('Choose a file.', 'NO_FILES');
      const { chatId } = req.valid.body;
      await assertOwned('chat', chatId, req.user.id);
      const form = new FormData();
      form.append('file', await fs.openAsBlob(file.path), path.basename(file.originalname));
      form.append('chat_id', chatId);
      const encoded = new Response(form);
      const result = await jsonOrProblem(await supervisor.request('/api/uploads', {
        method: 'POST', timeoutMs: 10 * 60_000,
        headers: { 'Content-Type': encoded.headers.get('content-type') },
        body: Readable.fromWeb(encoded.body),
      }), 'Assistant chat');
      await audit(req, 'assistant.upload', {
        entityType: 'assistant_chat', entityId: chatId,
        details: { kind: result.kind, size: result.size, records: result.summary?.records ?? null },
      });
      res.status(201).json(result);
    } finally {
      if (file) await fsp.rm(file.path, { force: true });
    }
  });

  /* ---- the five inputs -> one validated record -------------------------------------- */
  r.post('/extract', {
    summary: 'Extract one tender from the five scraper inputs (notice_text, notice_url, attachments, script_name, crawled_at)',
    roles: CAN.operate, limit: rateLimits.assistant, body: extractBody,
  }, async (req, res) => {
    const input = req.valid.body;
    const known = supervisor.status().scriptNames;
    if (known.length && !known.includes(input.script_name)) {
      throw problems.unprocessable(`script_name must be one of: ${known.join(', ')}.`, 'UNKNOWN_SCRIPT_NAME');
    }
    const result = await jsonOrProblem(await supervisor.request('/api/extract', {
      method: 'POST', timeoutMs: EXTRACT_TIMEOUT_MS,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...input, crawled_at: input.crawled_at || null }),
    }), 'Assistant result');
    await recordObject('result', result.result_id, req.user.id);
    await audit(req, 'assistant.extract', {
      entityType: 'assistant_result', entityId: result.result_id,
      details: { scriptName: input.script_name, textChars: input.notice_text.length, attachments: input.attachments.length,
        status: result.status, mode: result.mode },
    });
    const { output: _output, ...view } = result; // the full record is fetched on demand (Copy / Download)
    res.json(view);
  });

  /* ---- results and batches ----------------------------------------------------------- */
  r.get('/results/:id', { summary: 'One extraction result (view)', roles: CAN.operate, params: idParam }, async (req, res) => {
    await assertOwned('result', req.valid.params.id, req.user.id);
    res.json(await jsonOrProblem(await supervisor.request(`/api/results/${req.valid.params.id}`), 'Assistant result'));
  });

  r.get('/results/:id/download', { summary: 'The full engine output JSON of a result', roles: CAN.operate, params: idParam },
    async (req, res) => {
      await assertOwned('result', req.valid.params.id, req.user.id);
      await pipeDownload(supervisor, res, `/api/results/${req.valid.params.id}/download`, 'Assistant result');
    });

  r.get('/batches/:id/download', { summary: 'A finished batch as a zip (valid/, review/, summary.json)', roles: CAN.operate, params: idParam },
    async (req, res) => {
      await assertOwned('batch', req.valid.params.id, req.user.id);
      await pipeDownload(supervisor, res, `/api/batches/${req.valid.params.id}/download`, 'Assistant batch');
    });

  return router;
}
