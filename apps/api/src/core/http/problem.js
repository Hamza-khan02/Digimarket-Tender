/**
 * Errors as RFC 9457 Problem Details (`application/problem+json`).
 *
 * Every error the API returns has a stable machine-readable `code`, an HTTP `status`,
 * a human `title`/`detail`, the request `instance`, and the correlation `requestId`.
 * Stack traces never leave the server.
 */
import multer from 'multer';
import { ZodError } from 'zod';
import { isConnectionError, isSqlError, SQL_ERRORS } from '../db/database.js';
import { logger } from '../logging/logger.js';

export class AppError extends Error {
  constructor(status, code, detail, { title, errors, headers } = {}) {
    super(detail);
    this.status = status;
    this.code = code;
    this.title = title;
    this.errors = errors;
    this.headers = headers;
  }
}

const TITLES = {
  400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 409: 'Conflict',
  412: 'Precondition Failed', 413: 'Content Too Large', 415: 'Unsupported Media Type', 422: 'Unprocessable Content',
  423: 'Locked', 428: 'Precondition Required', 429: 'Too Many Requests', 500: 'Internal Server Error',
  502: 'Bad Gateway', 503: 'Service Unavailable',
};

export const problems = {
  badRequest: (detail, code = 'BAD_REQUEST', extra) => new AppError(400, code, detail, extra),
  unauthorized: (detail = 'Authentication is required.', code = 'UNAUTHENTICATED') => new AppError(401, code, detail),
  forbidden: (detail = 'You do not have permission to perform this action.', code = 'FORBIDDEN') =>
    new AppError(403, code, detail),
  notFound: (entity = 'Resource', code) =>
    new AppError(404, code ?? `${entity.toUpperCase().replace(/\s+/g, '_')}_NOT_FOUND`, `${entity} not found.`),
  conflict: (detail, code = 'CONFLICT', extra) => new AppError(409, code, detail, extra),
  preconditionFailed: (detail = 'The resource was changed by someone else. Reload and try again.') =>
    new AppError(412, 'PRECONDITION_FAILED', detail),
  preconditionRequired: () =>
    new AppError(428, 'PRECONDITION_REQUIRED', 'Send the If-Match header with the ETag you last read.'),
  unprocessable: (detail, code = 'UNPROCESSABLE', extra) => new AppError(422, code, detail, extra),
  tooLarge: (detail) => new AppError(413, 'PAYLOAD_TOO_LARGE', detail),
  unsupported: (detail) => new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', detail),
  tooMany: (detail = 'Too many requests. Slow down and try again later.', code = 'RATE_LIMITED') =>
    new AppError(429, code, detail),
  unavailable: (detail, code = 'SERVICE_UNAVAILABLE') => new AppError(503, code, detail),
};

/** 503 for every data route while SQL Server cannot be reached; the client retries after 10 s. */
export const databaseUnavailable = (detail = 'PRISM cannot reach its SQL Server database right now. It retries automatically.') =>
  new AppError(503, 'DATABASE_UNAVAILABLE', detail, { headers: { 'Retry-After': '10' } });

/** 503 while the database exists but has no PRISM tables yet. */
export const databaseNotMigrated = () =>
  new AppError(503, 'DATABASE_NOT_MIGRATED',
    'The PRISM database has no tables yet. Run "npm run db:setup" (or "npm run db:migrate"); the API picks it up automatically.',
    { headers: { 'Retry-After': '10' } });

function fromZod(err) {
  return new AppError(400, 'VALIDATION_FAILED', 'The request is invalid.', {
    errors: err.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message, code: issue.code })),
  });
}

function fromMulter(err) {
  if (err.code === 'LIMIT_FILE_SIZE') return problems.tooLarge('The file exceeds the maximum allowed size.');
  if (err.code === 'LIMIT_FILE_COUNT') return problems.badRequest('Too many files in one upload.', 'TOO_MANY_FILES');
  return problems.badRequest(err.message, 'UPLOAD_REJECTED');
}

function normalise(err) {
  if (err instanceof AppError) return err;
  if (err instanceof ZodError) return fromZod(err);
  if (err instanceof multer.MulterError) return fromMulter(err);
  if (err?.type === 'entity.too.large') return problems.tooLarge('The request body is too large.');
  if (err?.type === 'entity.parse.failed') return problems.badRequest('The request body is not valid JSON.', 'MALFORMED_JSON');
  if (isSqlError(err, SQL_ERRORS.UNIQUE_VIOLATION)) return problems.conflict('A record with the same unique value already exists.', 'DUPLICATE');
  if (isSqlError(err, SQL_ERRORS.FK_VIOLATION)) return problems.conflict('The record is still referenced by other data.', 'IN_USE');
  if (isConnectionError(err)) return databaseUnavailable();
  return null;
}

export function sendProblem(res, req, err) {
  const status = err.status ?? 500;
  if (err.headers) res.set(err.headers);
  res.status(status).type('application/problem+json').json({
    type: `urn:prism:problem:${String(err.code).toLowerCase().replace(/_/g, '-')}`,
    title: err.title ?? TITLES[status] ?? 'Error',
    status,
    detail: err.message,
    code: err.code,
    instance: req.originalUrl,
    requestId: req.id,
    ...(err.errors ? { errors: err.errors } : {}),
  });
}

export function errorHandler(err, req, res, _next) {
  const problem = normalise(err);
  if (problem) {
    if (problem.status >= 500) req.log?.error({ err }, problem.code);
    return sendProblem(res, req, problem);
  }
  (req.log ?? logger).error({ err, requestId: req.id }, 'unhandled error');
  return sendProblem(res, req, new AppError(500, 'INTERNAL_ERROR', 'An unexpected error occurred. Quote the requestId when reporting it.'));
}

export function notFoundHandler(req, res) {
  sendProblem(res, req, new AppError(404, 'ROUTE_NOT_FOUND', `No route for ${req.method} ${req.path}.`));
}
