/**
 * Ownership of assistant objects and translation of the assistant's answers.
 *
 * The assistant has no user accounts, so PRISM records who created every chat, result and batch
 * (workspace.AssistantObjects) and answers 404 for anything that belongs to someone else.
 */
import { db, isSqlError, SQL_ERRORS } from '../../core/db/database.js';
import { AppError, problems } from '../../core/http/problem.js';
import { readBody } from './assistant.supervisor.js';

export const OBJECT_ID = /^[A-Za-z0-9_-]{8,64}$/;

export async function recordObject(kind, externalId, userId, chatId = null) {
  if (!externalId || !OBJECT_ID.test(externalId)) return;
  try {
    await db.query(
      `IF NOT EXISTS (SELECT 1 FROM workspace.AssistantObjects WHERE Kind = @kind AND ExternalId = @externalId)
         INSERT INTO workspace.AssistantObjects (Kind, ExternalId, UserId, ChatId) VALUES (@kind, @externalId, @userId, @chatId)`,
      { kind, externalId, userId, chatId },
    );
  } catch (err) {
    if (!isSqlError(err, SQL_ERRORS.UNIQUE_VIOLATION)) throw err; // a concurrent insert of the same object
  }
}

export async function isOwned(kind, externalId, userId) {
  if (!OBJECT_ID.test(String(externalId))) return false;
  const row = await db.one(
    'SELECT 1 AS ok FROM workspace.AssistantObjects WHERE Kind = @kind AND ExternalId = @externalId AND UserId = @userId',
    { kind, externalId, userId },
  );
  return Boolean(row);
}

const LABEL = { chat: 'Assistant chat', result: 'Assistant result', batch: 'Assistant batch' };

export async function assertOwned(kind, externalId, userId) {
  if (!(await isOwned(kind, externalId, userId))) throw problems.notFound(LABEL[kind]);
}

export async function ownedChatIds(userId) {
  const rows = await db.many("SELECT ExternalId FROM workspace.AssistantObjects WHERE Kind = N'chat' AND UserId = @userId", { userId });
  return new Set(rows.map((r) => r.ExternalId));
}

export async function forgetChat(chatId, userId) {
  await db.query(
    `DELETE FROM workspace.AssistantObjects
      WHERE UserId = @userId AND ((Kind = N'chat' AND ExternalId = @chatId) OR ChatId = @chatId)`,
    { chatId, userId },
  );
}

/** Records the results and batches listed in a chat's messages (e.g. after the stream was cut off). */
export async function recordChatObjects(chat, userId) {
  for (const message of chat?.messages ?? []) {
    for (const result of message.results ?? []) await recordObject('result', result.result_id, userId, chat.id);
    for (const batch of message.batches ?? []) await recordObject('batch', batch.id, userId, chat.id);
  }
}

/** FastAPI error body -> readable text (`detail` is a string, or a list of {msg}). */
export function detailOf(text) {
  try {
    const body = JSON.parse(text);
    if (typeof body.detail === 'string') return body.detail;
    if (Array.isArray(body.detail)) return body.detail.map((d) => d.msg ?? String(d)).join('; ');
    return body.error ?? null;
  } catch {
    return null;
  }
}

/** An assistant error response -> a PRISM problem. */
export async function upstreamProblem(res, entity = 'Assistant chat') {
  const detail = detailOf(await readBody(res)) ?? `The AI assistant answered HTTP ${res.statusCode}.`;
  switch (res.statusCode) {
    case 404: return problems.notFound(entity);
    case 409: return problems.conflict(detail, 'ASSISTANT_BUSY');
    case 413: return problems.tooLarge(detail);
    case 415: return problems.unsupported(detail);
    case 400:
    case 422: return problems.unprocessable(detail, 'ASSISTANT_INPUT_INVALID');
    case 401: return problems.unavailable('The AI assistant restarted. Try again.', 'ASSISTANT_UNAVAILABLE');
    default: return new AppError(502, 'ASSISTANT_FAILED', detail);
  }
}

/** Reads a JSON answer, or throws the matching problem. */
export async function jsonOrProblem(res, entity) {
  if (res.statusCode >= 400) throw await upstreamProblem(res, entity);
  if (res.statusCode === 204) {
    res.resume();
    return null;
  }
  return JSON.parse(await readBody(res));
}

/**
 * Incremental Server-Sent Events parser for the pass-through stream: `push(text)` returns the
 * complete events seen so far as `{ event, data }` (data JSON-parsed; malformed blocks skipped).
 */
export function createSseObserver() {
  let buffer = '';
  return {
    push(text) {
      buffer += text.replace(/\r\n/g, '\n');
      const events = [];
      let cut = buffer.indexOf('\n\n');
      while (cut !== -1) {
        const block = buffer.slice(0, cut);
        buffer = buffer.slice(cut + 2);
        let event = 'message';
        const data = [];
        for (const line of block.split('\n')) {
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
        }
        if (data.length) {
          try {
            events.push({ event, data: JSON.parse(data.join('\n')) });
          } catch {
            /* not JSON - pass through untouched, nothing to record */
          }
        }
        cut = buffer.indexOf('\n\n');
      }
      return events;
    },
  };
}
