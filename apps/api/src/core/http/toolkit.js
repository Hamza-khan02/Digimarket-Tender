/**
 * HTTP toolkit: request correlation, zod validation, pagination/sorting allow-lists,
 * optimistic concurrency (ETag / If-Match) and request logging.
 */
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { logger } from '../logging/logger.js';
import { problems } from './problem.js';

/** Correlation ID: honours a sane inbound X-Request-Id, otherwise generates one. */
export function requestContext(req, res, next) {
  const inbound = req.get('x-request-id');
  req.id = inbound && /^[\w-]{8,64}$/.test(inbound) ? inbound : randomUUID();
  res.set('X-Request-Id', req.id);
  req.log = logger.child({ requestId: req.id });
  next();
}

export function requestLogger(req, res, next) {
  const started = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    // res.locals.quietLog: expected, already-explained answers (e.g. 503 while SQL Server is offline)
    const level = res.locals.quietLog ? 'debug' : res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info';
    if (req.path === '/healthz' || req.path === '/readyz') return;
    req.log[level]({ method: req.method, url: req.originalUrl, status: res.statusCode, ms: Math.round(ms), userId: req.user?.id },
      'request');
  });
  next();
}

/** Express 5 forwards rejected promises to the error handler; kept for explicitness. */
export const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/**
 * Validates `req.body`, `req.query` and `req.params` with zod schemas (strict objects).
 * Parsed values replace the raw ones (`req.valid.*`), so handlers only see clean input.
 */
export function validate({ body, query, params } = {}) {
  return (req, _res, next) => {
    req.valid = {};
    if (params) req.valid.params = params.parse(req.params);
    if (query) req.valid.query = query.parse(req.query);
    if (body) req.valid.body = body.parse(req.body ?? {});
    next();
  };
}

export const idParam = z.object({ id: z.coerce.number().int().positive() }).strict();

/** Shared paging query fields; `sort` must come from the endpoint's allow-list. */
export function pageQuery(sortable, defaults = {}) {
  const keys = Object.keys(sortable);
  return {
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(defaults.pageSize ?? 25),
    sort: z.enum(keys).default(defaults.sort ?? keys[0]),
    order: z.enum(['asc', 'desc']).default(defaults.order ?? 'desc'),
  };
}

export function orderAndPage({ page, pageSize, sort, order }, sortable, tieBreaker = 'Id') {
  const column = sortable[sort];
  if (!column) throw problems.badRequest(`Cannot sort by ${sort}.`, 'INVALID_SORT');
  const direction = order === 'asc' ? 'ASC' : 'DESC';
  // SQL Server rejects a column listed twice in ORDER BY (error 169), e.g. sorting by Id itself
  const keys = column === tieBreaker ? `${column} ${direction}` : `${column} ${direction}, ${tieBreaker} ${direction}`;
  return {
    clause: `ORDER BY ${keys} OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY`,
    params: { offset: (page - 1) * pageSize, limit: pageSize },
  };
}

export const paged = (rows, total, { page, pageSize }) => ({
  data: rows,
  meta: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
});

/* ---- optimistic concurrency ---------------------------------------------------------- */
export const etagOf = (rowVersion) => (rowVersion ? `"${Buffer.from(rowVersion).toString('base64url')}"` : undefined);

export function requireIfMatch(req) {
  const header = req.get('if-match');
  if (!header) throw problems.preconditionRequired();
  const match = header.match(/^(?:W\/)?"([A-Za-z0-9_-]+)"$/);
  if (!match) throw problems.badRequest('If-Match must be a quoted ETag.', 'INVALID_IF_MATCH');
  return Buffer.from(match[1], 'base64url');
}

/** Builds `WHERE` fragments from optional filters with named parameters. */
export class SqlFilter {
  constructor() {
    this.parts = [];
    this.params = {};
  }
  add(condition, params = {}) {
    this.parts.push(condition);
    Object.assign(this.params, params);
    return this;
  }
  when(value, condition, params) {
    if (value !== undefined && value !== null && value !== '') this.add(condition, params);
    return this;
  }
  get where() {
    return this.parts.length ? `WHERE ${this.parts.join(' AND ')}` : '';
  }
}

export const likePattern = (text) => `%${String(text).replace(/[\\%_[]/g, (c) => `[${c}]`)}%`;
