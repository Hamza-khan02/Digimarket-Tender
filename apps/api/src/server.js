/**
 * Process entry point: storage, HTTP server, then database, runtime bridge, orchestrator.
 *
 * The HTTP server starts first. Until SQL Server is reachable the API runs degraded:
 * /healthz is up, /readyz says not_ready, and data routes answer 503 DATABASE_UNAVAILABLE
 * (the console explains this on its sign-in page). The connection is retried with
 * back-off, and the orchestrator and schedulers start once it succeeds.
 */
import { setTimeout as sleep } from 'node:timers/promises';
import { API_VERSION, createApp } from './app.js';
import { env } from './core/config/env.js';
import { closePool, explainConnectionError, getPool, isDatabaseConnected, isSqlError } from './core/db/database.js';
import { databaseNotMigrated, databaseUnavailable } from './core/http/problem.js';
import { logger } from './core/logging/logger.js';
import { loadRevokedTokens } from './core/security/session-guard.js';
import { ensureStorage } from './core/storage.js';
import { startSchedulers, stopSchedulers } from './jobs/schedulers.js';
import { AssistantSupervisor } from './modules/assistant/assistant.supervisor.js';
import { hub } from './modules/realtime/event-hub.js';
import { getSetting } from './modules/system/settings.service.js';
import { ExtractionOrchestrator } from './orchestration/extraction-orchestrator.js';
import { createWorkerBridge } from './orchestration/worker-bridge.js';

const RETRY_SECONDS = [5, 10, 15, 30];
const REMIND_EVERY_MS = 5 * 60_000;

const INVALID_OBJECT_NAME = [208];

/**
 * Brings the database online: connect, then check the schema is migrated (the first query reads
 * iam.RevokedAccessTokens). Retries with back-off until both succeed or `signal` aborts, and
 * reports the current state through `onState` so the HTTP gate can explain it. Logs sparingly.
 */
async function bringDatabaseOnline(signal, onState) {
  let lastLogged = 0;
  let lastKind = null;
  const report = (kind, message, err) => {
    if (kind !== lastKind || Date.now() - lastLogged >= REMIND_EVERY_MS) {
      lastKind = kind;
      lastLogged = Date.now();
      logger.warn({ reason: err.message }, `${message} The API keeps running (data routes answer 503) and checks again shortly.`);
    }
  };
  for (let attempt = 1; !signal.aborted; attempt += 1) {
    try {
      await getPool();
    } catch (err) {
      const detail = explainConnectionError(err);
      onState(databaseUnavailable(env.isProduction ? undefined : detail));
      report('connect', detail, err);
      await sleep(RETRY_SECONDS[Math.min(attempt - 1, RETRY_SECONDS.length - 1)] * 1000, undefined, { signal }).catch(() => {});
      continue;
    }
    try {
      await loadRevokedTokens();
      if (attempt > 1) logger.info({ attempts: attempt }, 'SQL Server connected and migrated - PRISM API is fully ready');
      return true;
    } catch (err) {
      if (!isSqlError(err, INVALID_OBJECT_NAME)) throw err;
      onState(databaseNotMigrated());
      report('schema', `Connected to SQL Server, but database "${env.DB_NAME}" has no PRISM tables - run "npm run db:migrate".`, err);
      await sleep(RETRY_SECONDS.at(-1) * 1000, undefined, { signal }).catch(() => {});
    }
  }
  return false;
}

async function main() {
  await ensureStorage();

  const bridge = createWorkerBridge();
  const orchestrator = new ExtractionOrchestrator({ bridge });
  const assistant = new AssistantSupervisor({ settingReader: getSetting });
  let gate = databaseUnavailable('PRISM is connecting to its SQL Server database.');
  const app = createApp({ bridge, orchestrator, assistant, databaseGate: () => gate ?? (isDatabaseConnected() ? null : databaseUnavailable()) });
  const server = app.listen(env.PORT, env.HOST, () => {
    logger.info({ url: `http://${env.HOST}:${env.PORT}`, version: API_VERSION, env: env.NODE_ENV }, 'PRISM API listening');
  });
  server.on('error', (err) => {
    logger.fatal({ err: err.message },
      err.code === 'EADDRINUSE' ? `port ${env.PORT} is already in use - another PRISM API is probably running (stop it or change PORT)` : 'HTTP server failed');
    process.exit(1);
  });
  server.requestTimeout = 0; // SSE and large exports are long-lived; per-route timeouts apply instead
  server.headersTimeout = 65_000;

  const startup = new AbortController();
  let stopping = false;
  const shutdown = async (signal) => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, 'shutting down');
    startup.abort();
    stopSchedulers();
    hub.closeAll();
    await orchestrator.stop();
    await assistant.stop();
    server.close();
    await closePool();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('unhandledRejection', (err) => logger.error({ err }, 'unhandled rejection'));

  const online = await bringDatabaseOnline(startup.signal, (problem) => {
    gate = problem;
  });
  if (!online) return;
  gate = null;
  await orchestrator.start();
  startSchedulers();
  // after the database: the AI switch (ai.enabled) is a database setting. Not awaited - it takes a while.
  void assistant.start().catch((err) => logger.error({ err }, 'AI assistant failed to start'));
}

main().catch((err) => {
  logger.fatal({ err }, 'PRISM API failed to start');
  process.exit(1);
});
