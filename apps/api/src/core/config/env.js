/**
 * Environment configuration, validated with zod at start-up (fail fast).
 *
 * Secrets must be long and must not be the documented placeholders; in `test` mode
 * random secrets are generated so the suite runs without a .env file.
 */
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const API_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const isTest = process.env.NODE_ENV === 'test' || process.env.VITEST === 'true';
const testSecret = () => randomBytes(48).toString('base64url');

const bool = (fallback) =>
  z
    .enum(['true', 'false', '1', '0', 'yes', 'no'])
    .default(fallback ? 'true' : 'false')
    .transform((v) => ['true', '1', 'yes'].includes(v));
const int = (fallback, min = 0, max = Number.MAX_SAFE_INTEGER) => z.coerce.number().int().min(min).max(max).default(fallback);

const DURATION = /^(\d+)\s*(s|m|h|d)$/;
const duration = (fallback) =>
  z
    .string()
    .default(fallback)
    .refine((v) => DURATION.test(v), 'use a duration such as 15m, 8h or 7d')
    .transform((v) => {
      const [, n, unit] = v.match(DURATION);
      return Number(n) * { s: 1, m: 60, h: 3600, d: 86400 }[unit];
    });

const secret = (name) =>
  z
    .string({ error: `${name} is required` })
    .min(32, `${name} must be at least 32 characters`)
    .refine((v) => !/change[-_ ]?me|placeholder|example/i.test(v), `${name} still holds a placeholder value`);

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('127.0.0.1'),
  PORT: int(4000, 1, 65535),
  TRUST_PROXY: bool(false),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  CORS_ORIGIN: z
    .string()
    .default('http://localhost:5173')
    .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean)),
  SERVE_CONSOLE: bool(false),

  DB_SERVER: z.string().default('localhost'),
  DB_INSTANCE: z.string().optional(),
  DB_PORT: int(1433, 1, 65535),
  DB_NAME: z.string().default('Prism'),
  DB_USER: z.string().default('prism_app'),
  DB_PASSWORD: z.string().default(''),
  DB_MIGRATOR_USER: z.string().optional(),
  DB_MIGRATOR_PASSWORD: z.string().optional(),
  DB_ENCRYPT: bool(true),
  DB_TRUST_CERT: bool(true),
  DB_POOL_MAX: int(10, 1, 100),

  JWT_ACCESS_SECRET: secret('JWT_ACCESS_SECRET'),
  JWT_REFRESH_SECRET: secret('JWT_REFRESH_SECRET'),
  CSRF_SECRET: secret('CSRF_SECRET'),
  DATA_ENCRYPTION_KEY: z
    .string({ error: 'DATA_ENCRYPTION_KEY is required (32 bytes, base64 or hex)' })
    .transform((v) => (/^[0-9a-f]{64}$/i.test(v) ? Buffer.from(v, 'hex') : Buffer.from(v, 'base64')))
    .refine((b) => b.length === 32, 'DATA_ENCRYPTION_KEY must decode to exactly 32 bytes'),
  ACCESS_TOKEN_TTL: duration('15m'),
  REFRESH_TOKEN_TTL: duration('7d'),
  SESSION_IDLE_MINUTES: int(30, 5, 24 * 60),
  LOGIN_MAX_ATTEMPTS: int(5, 3, 20),
  LOCKOUT_MINUTES: int(15, 1, 24 * 60),
  REQUIRE_MFA_FOR_ADMIN: bool(true),

  STORAGE_DIR: z.string().default('C:\\PrismData'),
  ENGINE_HOME: z.string({ error: 'ENGINE_HOME must point at the DGMarket engine folder' }).min(1),
  RUNTIME_DIR: z.string().default('../../services/extraction-runtime'),
  PYTHON_BIN: z.string().default('../../services/extraction-runtime/.venv/Scripts/python.exe'),
  MAX_CONCURRENT_RUNS: int(1, 1, 8),
  WORKER_THREADS: int(4, 1, 16),
  RUN_INACTIVITY_TIMEOUT_MIN: int(10, 1, 240),
  RESULT_RETENTION_PER_TENDER: int(5, 1, 100),
  OCR_ENABLED: bool(false),
  AI_PROVIDER: z.enum(['none', 'litellm']).default('none'),
  RUNTIME_HTTPS_PROXY: z.string().optional(),
  EGRESS_ALLOW_PRIVATE: bool(false),

  ASSISTANT_ENABLED: bool(true),
  ASSISTANT_HOME: z.string().default('../../services/ai-assistant'),
  ASSISTANT_PYTHON: z.string().optional(),
  ASSISTANT_PORT: int(8100, 1, 65535),
  ASSISTANT_OFFLINE: bool(false),
  ASSISTANT_MAX_UPLOAD_MB: int(25, 1, 200),
  ASSISTANT_GATEWAY_PORT: int(4400, 1, 65535),
  ASSISTANT_GATEWAY_URL: z.string().url().optional().or(z.literal('').transform(() => undefined)),
  ASSISTANT_GATEWAY_KEY: z.string().optional(),
  ASSISTANT_MODEL: z.string().default('litellm_proxy/dgmarket-default'),
  ASSISTANT_FALLBACK_MODELS: z.string().default('litellm_proxy/dgmarket-backup,litellm_proxy/dgmarket-local'),

  UPLOAD_MAX_MB_JSON: int(100, 1, 1024),
  UPLOAD_MAX_MB_FILE: int(60, 1, 1024),
});

function load() {
  const raw = { ...process.env };
  if (isTest) {
    raw.NODE_ENV = 'test';
    raw.JWT_ACCESS_SECRET ??= testSecret();
    raw.JWT_REFRESH_SECRET ??= testSecret();
    raw.CSRF_SECRET ??= testSecret();
    raw.DATA_ENCRYPTION_KEY ??= randomBytes(32).toString('base64');
    raw.ENGINE_HOME ??= 'C:\\Users\\hamza\\OneDrive\\Desktop\\DG Market Extraction';
    raw.LOG_LEVEL ??= 'silent';
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`);
    throw new Error(`Invalid PRISM API configuration:\n${lines.join('\n')}\nSee apps/api/.env.example.`);
  }
  const env = parsed.data;
  const fromApi = (p) => (path.isAbsolute(p) ? p : path.resolve(API_ROOT, p));
  // absolute, because these paths are handed to the Python runtime, whose working directory differs
  const storageRoot = fromApi(env.STORAGE_DIR);
  const assistantHome = fromApi(env.ASSISTANT_HOME);
  return Object.freeze({
    ...env,
    isProduction: env.NODE_ENV === 'production',
    isTest: env.NODE_ENV === 'test',
    apiRoot: API_ROOT,
    runtimeDir: fromApi(env.RUNTIME_DIR),
    pythonBin: fromApi(env.PYTHON_BIN),
    assistant: {
      home: assistantHome,
      python: env.ASSISTANT_PYTHON ? fromApi(env.ASSISTANT_PYTHON) : path.join(assistantHome, '.venv', 'Scripts', 'python.exe'),
      gatewayPackage: path.join(assistantHome, '.venv', 'Lib', 'site-packages', 'litellm', 'proxy', 'proxy_cli.py'),
      dataDir: path.join(storageRoot, 'assistant'),
    },
    storage: {
      root: storageRoot,
      uploads: path.join(storageRoot, 'uploads'),
      runs: path.join(storageRoot, 'runs'),
      logs: path.join(storageRoot, 'logs'),
      cache: path.join(storageRoot, 'attachment-cache'),
    },
  });
}

export const env = load();
