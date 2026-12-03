/**
 * Composition root: middleware order is the security posture.
 * request id -> security headers -> CORS -> global rate limit -> body/cookie parsing ->
 * logging -> routers (each authenticates + checks CSRF + authorises) -> 404 -> problem handler.
 */
import fs from 'node:fs';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import express from 'express';
import swaggerUi from 'swagger-ui-express';
import { env } from './core/config/env.js';
import { errorHandler, notFoundHandler, sendProblem } from './core/http/problem.js';
import { buildOpenApi } from './core/http/route-builder.js';
import { requestContext, requestLogger } from './core/http/toolkit.js';
import { corsPolicy, permissionsPolicy, rateLimits, securityHeaders } from './core/security/http-hardening.js';
import { authenticate } from './core/security/session-guard.js';
import { createAnalyticsRouter } from './modules/analytics/analytics.routes.js';
import { createAssistantRouter } from './modules/assistant/assistant.routes.js';
import { AssistantSupervisor } from './modules/assistant/assistant.supervisor.js';
import { auditAsync } from './modules/audit/audit.service.js';
import { createAuthRouter } from './modules/auth/auth.routes.js';
import { createCollaborationRouter } from './modules/collaboration/collaboration.routes.js';
import { createIngestionRouter } from './modules/ingestion/ingestion.routes.js';
import { createNotificationsRouter } from './modules/notifications/notifications.routes.js';
import { createPipelineRouter } from './modules/pipeline/pipeline.routes.js';
import { createRealtimeRouter } from './modules/realtime/realtime.routes.js';
import { createRegistryRouter } from './modules/registry/registry.routes.js';
import { createReviewRouter } from './modules/review/review.routes.js';
import { getSetting } from './modules/system/settings.service.js';
import { createSystemRouter, databaseHealth } from './modules/system/system.routes.js';
import { createTendersRouter } from './modules/tenders/tenders.routes.js';
import { createUsersRouter } from './modules/users/users.routes.js';
import { createWorkspaceRouter } from './modules/workspace/workspace.routes.js';

export const API_VERSION = '1.0.0';

/** Records every 403 so access-control probing is visible in the audit log. */
function auditDenials(req, res, next) {
  res.on('finish', () => {
    if (res.statusCode === 403 && req.user) {
      auditAsync(req, 'access.denied', { outcome: 'denied', details: { method: req.method, path: req.originalUrl.slice(0, 300) } });
    }
  });
  next();
}

/**
 * @param {object} deps
 * @param {() => (import('./core/http/problem.js').AppError | null)} [deps.databaseGate] When given, data
 *   routes answer with the returned 503 problem until it returns null (the API starts before SQL Server
 *   is reachable or migrated, and keeps checking).
 * @param {AssistantSupervisor} [deps.assistant] The AI assistant sidecar (server.js starts it; tests get an idle one).
 */
export function createApp({ bridge, orchestrator, databaseGate, assistant = new AssistantSupervisor({ settingReader: getSetting }) }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', env.TRUST_PROXY ? 1 : false);
  app.set('etag', false); // ETags are domain-driven (RowVer), not body hashes

  app.use(requestContext);
  app.use(securityHeaders(), permissionsPolicy);
  app.use('/api', corsPolicy());
  app.use('/api', rateLimits.global);
  const jsonBody = express.json({ limit: '1mb' });
  // the assistant router parses its own (larger) bodies after authenticating - pasted notice HTML can be MBs
  app.use((req, res, next) => (req.path.startsWith('/api/v1/assistant/') ? next() : jsonBody(req, res, next)));
  app.use(cookieParser());
  app.use(requestLogger);
  app.use(auditDenials);

  /* ---- probes (no auth, no data) ------------------------------------------------------- */
  app.get('/healthz', (_req, res) => res.json({ status: 'ok' }));
  app.get('/readyz', async (_req, res) => {
    if (databaseGate?.()) return res.status(503).json({ status: 'not_ready', database: false });
    const database = await databaseHealth();
    res.status(database.ok ? 200 : 503).json({ status: database.ok ? 'ready' : 'not_ready', database: database.ok });
  });

  /* ---- API v1 -------------------------------------------------------------------------- */
  if (databaseGate) {
    app.use('/api/v1', (req, res, next) => {
      const problem = databaseGate();
      if (!problem) return next();
      res.locals.quietLog = true; // the start-up log already explains the outage; don't repeat it per request
      return sendProblem(res, req, problem);
    });
  }
  const deps = { bridge, orchestrator, assistant, version: API_VERSION };
  app.use('/api/v1/auth', createAuthRouter());
  app.use('/api/v1/users', createUsersRouter());
  app.use('/api/v1/documents', createIngestionRouter(deps));
  app.use('/api/v1/extraction', createPipelineRouter(deps));
  app.use('/api/v1/tenders', createTendersRouter(deps));
  app.use('/api/v1/validation', createReviewRouter(deps));
  app.use('/api/v1/notifications', createNotificationsRouter());
  app.use('/api/v1/assistant', createAssistantRouter({ supervisor: assistant }));
  app.use('/api/v1', createCollaborationRouter());
  app.use('/api/v1', createWorkspaceRouter());
  app.use('/api/v1', createAnalyticsRouter());
  app.use('/api/v1', createRegistryRouter(deps));
  app.use('/api/v1', createSystemRouter(deps));
  app.use('/api/v1', createRealtimeRouter());

  const openapi = buildOpenApi({ version: API_VERSION });
  app.get('/api/v1/openapi.json', authenticate, (_req, res) => res.json(openapi));
  if (!env.isProduction) {
    app.use('/api/docs', (_req, res, next) => {
      // swagger-ui needs inline bootstrap code; this relaxed policy applies to the dev docs page only
      res.set('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:");
      next();
    }, swaggerUi.serve, swaggerUi.setup(openapi, { customSiteTitle: 'PRISM API' }));
  }

  /* ---- optional: serve the built console from the same origin --------------------------- */
  const consoleDist = path.resolve(env.apiRoot, '../console/dist');
  if (env.SERVE_CONSOLE && fs.existsSync(path.join(consoleDist, 'index.html'))) {
    app.use(express.static(consoleDist, { index: false, maxAge: '1h', setHeaders: (res, file) => {
      if (/[\\/]assets[\\/]/.test(file)) res.set('Cache-Control', 'public, max-age=31536000, immutable');
    } }));
    app.get(/^\/(?!api\/|healthz|readyz).*/, (_req, res) => res.sendFile(path.join(consoleDist, 'index.html')));
  }

  app.use('/api', notFoundHandler);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
