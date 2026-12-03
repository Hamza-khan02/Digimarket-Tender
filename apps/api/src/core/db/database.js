/**
 * SQL Server access layer (mssql / tedious).
 *
 * * One pooled connection per process; `db.query()` for single statements and
 *   `withTransaction(fn)` for multi-step units of work - both expose the same `query()`
 *   interface, so repositories work unchanged inside or outside a transaction.
 * * Parameters only - SQL text is never concatenated with user input. A parameter is
 *   either a plain JS value (type inferred) or `{ type, value }` for an explicit type.
 */
import sql from 'mssql';
import { env } from '../config/env.js';
import { logger } from '../logging/logger.js';

export { sql };

export function connectionConfig({ user = env.DB_USER, password = env.DB_PASSWORD, database = env.DB_NAME } = {}) {
  return {
    server: env.DB_SERVER,
    port: env.DB_INSTANCE ? undefined : env.DB_PORT,
    database,
    user,
    password,
    pool: { max: env.DB_POOL_MAX, min: 0, idleTimeoutMillis: 30_000 },
    options: {
      encrypt: env.DB_ENCRYPT,
      trustServerCertificate: env.DB_TRUST_CERT,
      instanceName: env.DB_INSTANCE || undefined,
      enableArithAbort: true,
      useUTC: true,
    },
    connectionTimeout: 15_000,
    requestTimeout: 120_000,
  };
}

let poolPromise = null;
let connected = false;

export function getPool() {
  if (!poolPromise) {
    const pool = new sql.ConnectionPool(connectionConfig());
    pool.on('error', (err) => logger.error({ err }, 'SQL pool error'));
    poolPromise = pool.connect().then(
      (ready) => {
        connected = true;
        return ready;
      },
      (err) => {
        poolPromise = null;
        throw err;
      },
    );
  }
  return poolPromise;
}

/** True once the pool has connected (the pool reconnects individual connections itself). */
export const isDatabaseConnected = () => connected;

export async function closePool() {
  if (poolPromise) {
    const pool = await poolPromise.catch(() => null);
    poolPromise = null;
    connected = false;
    await pool?.close();
  }
}

function bind(request, params) {
  for (const [name, param] of Object.entries(params ?? {})) {
    if (param && typeof param === 'object' && 'type' in param && 'value' in param) {
      request.input(name, param.type, param.value);
    } else if (typeof param === 'string' && param.length > 4000) {
      request.input(name, sql.NVarChar(sql.MAX), param);
    } else if (typeof param === 'number' && !Number.isInteger(param)) {
      request.input(name, sql.Float, param);
    } else if (typeof param === 'number' && Math.abs(param) > 2_147_483_647) {
      request.input(name, sql.BigInt, param);
    } else {
      request.input(name, param ?? null);
    }
  }
  return request;
}

function executor(createRequest) {
  return {
    async query(text, params) {
      const request = bind(await createRequest(), params);
      return request.query(text);
    },
    /** First row or null. */
    async one(text, params) {
      const result = await this.query(text, params);
      return result.recordset?.[0] ?? null;
    },
    /** All rows of the first result set. */
    async many(text, params) {
      const result = await this.query(text, params);
      return result.recordset ?? [];
    },
    async bulk(table, options = {}) {
      const request = await createRequest();
      return request.bulk(table, { checkConstraints: true, ...options });
    },
  };
}

/** Pool-level executor (each call may use a different connection). */
export const db = executor(async () => (await getPool()).request());

/** Runs `fn(tx)` in one SQL Server transaction; commits on success, rolls back on error. */
export async function withTransaction(fn, { isolationLevel } = {}) {
  const pool = await getPool();
  const transaction = new sql.Transaction(pool);
  await transaction.begin(isolationLevel);
  const tx = executor(async () => new sql.Request(transaction));
  try {
    const result = await fn(tx);
    await transaction.commit();
    return result;
  } catch (err) {
    try {
      await transaction.rollback();
    } catch (rollbackError) {
      logger.warn({ err: rollbackError }, 'transaction rollback failed');
    }
    throw err;
  }
}

/** SQL Server error numbers we translate into HTTP problems. */
export const SQL_ERRORS = { UNIQUE_VIOLATION: [2601, 2627], FK_VIOLATION: [547] };
export const isSqlError = (err, numbers) => numbers.includes(err?.number ?? err?.originalError?.info?.number);

/** The server is unreachable or refused the login (as opposed to a failing statement). */
export const isConnectionError = (err) =>
  err?.name === 'ConnectionError' || ['ESOCKET', 'ECONNCLOSED', 'ENOCONN', 'ELOGIN', 'EINSTLOOKUP'].includes(err?.code);

/** One-line, actionable explanation of why the API cannot use SQL Server. */
export function explainConnectionError(err) {
  const target = env.DB_INSTANCE ? `${env.DB_SERVER}\\${env.DB_INSTANCE}` : `${env.DB_SERVER}:${env.DB_PORT}`;
  if (err?.code === 'ELOGIN') {
    return env.DB_PASSWORD
      ? `SQL Server at ${target} rejected the login for "${env.DB_USER}" - check DB_USER/DB_PASSWORD in apps/api/.env and that database/bootstrap.sql was run.`
      : `DB_PASSWORD is empty in apps/api/.env - run "npm run db:setup" to create the logins and fill it in.`;
  }
  if (err?.code === 'EINSTLOOKUP') {
    return `SQL Server instance "${env.DB_INSTANCE}" was not found on ${env.DB_SERVER} - start the SQL Browser service or use DB_PORT instead of DB_INSTANCE.`;
  }
  return `No SQL Server answering at ${target} - run scripts/install-sqlserver.ps1 as administrator, then "npm run db:setup" (README section 3).`;
}
