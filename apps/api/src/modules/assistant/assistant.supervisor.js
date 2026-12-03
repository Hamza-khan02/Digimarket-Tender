/**
 * AssistantSupervisor - runs the DGMarket AI assistant (services/ai-assistant, FastAPI) and,
 * when AI is on, the LiteLLM Gateway it talks to. Both are private child processes of the API.
 *
 * * The assistant listens on 127.0.0.1 only and requires a random bearer token generated at each
 *   start, so only this API can call it. The browser never talks to it directly.
 * * Children get an explicit, allow-listed environment. Provider keys (gateway/.env) go to the
 *   gateway process only - the assistant just gets the gateway URL and its master key.
 * * `resolveAssistantMode` is the single place that decides rules vs AI: AI needs AI_PROVIDER=litellm
 *   AND the admin setting `ai.enabled`. AI_MODE is always passed explicitly, so nothing in a
 *   `.env` file can switch AI on behind PRISM's back.
 * * Crashes restart with back-off; both children exit by themselves when this API process is gone
 *   (prism_watchdog.py waits on its pid), and `stop()` kills both process trees.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Readable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { env } from '../../core/config/env.js';
import { problems } from '../../core/http/problem.js';
import { logger } from '../../core/logging/logger.js';

const SYSTEM_ENV = ['PATH', 'Path', 'SYSTEMROOT', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'USERPROFILE', 'LOCALAPPDATA',
  'APPDATA', 'HOMEDRIVE', 'HOMEPATH', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'HOME', 'LANG', 'PATHEXT', 'ComSpec'];
/** Only these are read from gateway/.env, and only the gateway process receives them. */
export const GATEWAY_SECRET_KEYS = ['LITELLM_MASTER_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'OPENROUTER_API_KEY',
  'ANTHROPIC_API_KEY', 'OLLAMA_API_BASE'];
const PROVIDER_KEYS = { GEMINI_API_KEY: 'Gemini', GOOGLE_API_KEY: 'Gemini', OPENROUTER_API_KEY: 'OpenRouter', ANTHROPIC_API_KEY: 'Anthropic' };
const RESTART_SECONDS = [5, 10, 30];

/** Minimal dotenv reader (KEY=VALUE, # comments, optional quotes). Missing file -> {}. */
export function readEnvFile(file) {
  if (!fs.existsSync(file)) return {};
  const out = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && !line.trim().startsWith('#')) out[m[1]] = m[2].replace(/^(["'])(.*)\1$/, '$2');
  }
  return out;
}

const pick = (source, keys) => Object.fromEntries(keys.filter((k) => source[k] !== undefined).map((k) => [k, source[k]]));

/**
 * Rules or AI, and the exact environment the assistant gets for it.
 * @returns {{ mode: 'litellm'|'rules', reason: string, vars: Record<string,string> }}
 */
export function resolveAssistantMode({ provider, aiEnabled, gateway, model, fallbackModels }) {
  if (provider !== 'litellm') {
    return { mode: 'rules', reason: 'AI_PROVIDER is "none" in apps/api/.env, so the assistant runs rules-only.', vars: { AI_MODE: 'rules' } };
  }
  if (!aiEnabled) {
    return { mode: 'rules', reason: 'An administrator switched AI off (Settings > System > ai.enabled).', vars: { AI_MODE: 'rules' } };
  }
  if (!gateway?.url || !gateway?.key) {
    return { mode: 'rules', reason: 'The LiteLLM Gateway has no master key - run "npm run assistant:setup".', vars: { AI_MODE: 'rules' } };
  }
  if (gateway.usable === false) {
    // every AI call would fail after retries (minutes per tender) and end as "llm_unavailable" anyway
    return { mode: 'rules', reason: gateway.unusableReason ?? 'The LiteLLM Gateway has no working provider.', vars: { AI_MODE: 'rules' } };
  }
  return {
    mode: 'litellm',
    reason: `AI through the LiteLLM Gateway (${gateway.managed ? 'managed by PRISM' : 'external'}).`,
    vars: {
      AI_MODE: 'auto',
      LLM_PROVIDER: 'litellm',
      LITELLM_MODEL: model,
      LITELLM_FALLBACK_MODELS: fallbackModels,
      LITELLM_PROXY_API_BASE: gateway.url,
      LITELLM_PROXY_API_KEY: gateway.key,
      // the gateway already retries upstream; one more try here keeps a failing model from stalling a tender
      LITELLM_NUM_RETRIES: '1',
    },
  };
}

/** True when an Ollama server answers at `base` (a local model needs no provider key). */
export async function ollamaReachable(base) {
  if (!base) return false;
  try {
    const res = await loopbackRequest(`${base.replace(/\/+$/, '')}/api/tags`, { timeoutMs: 1500 });
    res.resume();
    return res.statusCode === 200;
  } catch {
    return false;
  }
}

/** Environment of the assistant process: system basics + its settings + the mode variables. No provider keys. */
export function buildAssistantEnv({ config, token, modeVars, parentEnv = process.env }) {
  return {
    ...pick(parentEnv, SYSTEM_ENV),
    DG_ENGINE_PATH: config.ENGINE_HOME,
    DG_VAR_DIR: config.assistant.dataDir,
    APP_ACCESS_TOKEN: token,
    CORS_ORIGINS: '',
    ASSISTANT_PORT: String(config.ASSISTANT_PORT),
    MAX_UPLOAD_MB: String(config.ASSISTANT_MAX_UPLOAD_MB),
    DG_OFFLINE: config.ASSISTANT_OFFLINE ? '1' : '0',
    LITELLM_LOCAL_MODEL_COST_MAP: 'True',
    PYTHONUTF8: '1',
    PYTHONIOENCODING: 'utf-8',
    PYTHONDONTWRITEBYTECODE: '1',
    PRISM_PARENT_PID: String(process.pid), // prism_watchdog.py exits when this process is gone
    ...modeVars,
  };
}

/** Environment of the gateway process: system basics + the gateway secrets (provider keys, master key). */
export function buildGatewayEnv({ secrets, parentEnv = process.env }) {
  return {
    ...pick(parentEnv, SYSTEM_ENV), ...pick(secrets, GATEWAY_SECRET_KEYS),
    PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', LITELLM_LOCAL_MODEL_COST_MAP: 'True', LITELLM_LOG: 'ERROR',
    PRISM_PARENT_PID: String(process.pid),
  };
}

function killTree(child) {
  if (!child?.pid || child.exitCode !== null) return;
  if (process.platform === 'win32') spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  else child.kill('SIGKILL');
}

/** One HTTP call to a loopback service. No fetch: undici's 5-minute header timeout would cut long extractions. */
export function loopbackRequest(url, { method = 'GET', headers = {}, body, timeoutMs = 30_000 } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers }, (res) => {
      clearTimeout(timer);
      resolve(res);
    });
    const timer = timeoutMs ? setTimeout(() => req.destroy(new Error(`no answer within ${Math.round(timeoutMs / 1000)} s`)), timeoutMs) : null;
    req.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    if (body instanceof Readable) body.pipe(req);
    else req.end(body);
  });
}

export async function readBody(res) {
  const chunks = [];
  for await (const chunk of res) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

export class AssistantSupervisor {
  constructor({ settingReader, config = env } = {}) {
    this.config = config;
    this.readSetting = settingReader;
    this.token = null;
    this.child = null;
    this.gatewayChild = null;
    this.stopping = false;
    this.restarts = 0;
    this.state = { assistant: 'stopped', gateway: 'off', mode: 'rules', reason: '', error: null, health: null, startedAt: null };
    this.logFile = path.join(config.storage.logs, 'assistant.log');
  }

  get baseUrl() {
    return `http://127.0.0.1:${this.config.ASSISTANT_PORT}`;
  }

  installed() {
    return fs.existsSync(this.config.assistant.python) && fs.existsSync(path.join(this.config.assistant.home, 'prism_host.py'));
  }

  gatewaySecrets() {
    return pick(readEnvFile(path.join(this.config.assistant.home, 'gateway', '.env')), GATEWAY_SECRET_KEYS);
  }

  /** Gateway connection details; `managed` = PRISM starts it. Keys are never part of status(). */
  gatewayTarget() {
    if (this.config.ASSISTANT_GATEWAY_URL) {
      return { managed: false, url: this.config.ASSISTANT_GATEWAY_URL.replace(/\/+$/, ''), key: this.config.ASSISTANT_GATEWAY_KEY ?? '' };
    }
    return { managed: true, url: `http://127.0.0.1:${this.config.ASSISTANT_GATEWAY_PORT}`, key: this.gatewaySecrets().LITELLM_MASTER_KEY ?? '' };
  }

  /** Which providers have a key in gateway/.env (names only). Unknown for an external gateway. */
  providersConfigured() {
    if (this.config.ASSISTANT_GATEWAY_URL) return null;
    const secrets = this.gatewaySecrets();
    return [...new Set(Object.entries(PROVIDER_KEYS).filter(([k]) => secrets[k]).map(([, name]) => name))];
  }

  log() {
    fs.mkdirSync(path.dirname(this.logFile), { recursive: true });
    return fs.createWriteStream(this.logFile, { flags: 'a' });
  }

  async start() {
    this.stopping = false;
    if (!this.config.ASSISTANT_ENABLED) {
      Object.assign(this.state, { assistant: 'disabled', error: 'ASSISTANT_ENABLED=false in apps/api/.env.' });
      return;
    }
    if (!this.installed()) {
      Object.assign(this.state, { assistant: 'not_installed', error: 'Run "npm run assistant:setup" once, then restart "npm run dev".' });
      logger.warn('AI assistant not installed - run "npm run assistant:setup" (the rest of PRISM works without it)');
      return;
    }
    const gateway = this.gatewayTarget();
    if (gateway.managed) {
      const providers = this.providersConfigured();
      if (!providers.length && !(await ollamaReachable(this.gatewaySecrets().OLLAMA_API_BASE))) {
        gateway.usable = false;
        gateway.unusableReason = 'The LiteLLM Gateway has no provider key yet: add GEMINI_API_KEY (or OPENROUTER_API_KEY / ANTHROPIC_API_KEY) '
          + 'to services/ai-assistant/gateway/.env, or start Ollama, then restart. Until then the assistant runs rules-only.';
      }
    }
    const aiEnabled = Boolean(await this.readSetting?.('ai.enabled', false));
    const decision = resolveAssistantMode({
      provider: this.config.AI_PROVIDER, aiEnabled, gateway,
      model: this.config.ASSISTANT_MODEL, fallbackModels: this.config.ASSISTANT_FALLBACK_MODELS,
    });
    Object.assign(this.state, { mode: decision.mode, reason: decision.reason, error: null, health: null });

    if (decision.mode === 'litellm' && gateway.managed) await this.startGateway(gateway);
    else if (decision.mode === 'litellm') this.state.gateway = 'external';
    else this.state.gateway = gateway.usable === false && this.config.AI_PROVIDER === 'litellm' && aiEnabled ? 'no_key' : 'off';

    await this.startAssistant(decision.vars);
  }

  async startGateway(gateway) {
    if (!fs.existsSync(this.config.assistant.gatewayPackage)) {
      this.state.gateway = 'not_installed';
      return;
    }
    const config = path.join(this.config.assistant.home, 'gateway', 'config.yaml');
    const configFile = fs.existsSync(config) ? config : path.join(this.config.assistant.home, 'gateway', 'config.example.yaml');
    const childEnv = buildGatewayEnv({ secrets: this.gatewaySecrets() });
    this.state.gateway = 'starting';
    const out = this.log();
    out.write(`\n--- ${new Date().toISOString()} starting LiteLLM Gateway on ${gateway.url}\n`);
    // prism_gateway.py runs the LiteLLM proxy and exits when this API process is gone (no orphan on restarts)
    const child = spawn(this.config.assistant.python,
      ['-B', 'prism_gateway.py', '--config', configFile, '--host', '127.0.0.1', '--port', String(this.config.ASSISTANT_GATEWAY_PORT)],
      { cwd: this.config.assistant.home, env: childEnv, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    this.gatewayChild = child;
    child.stdout.pipe(out, { end: false });
    child.stderr.pipe(out, { end: false });
    child.on('exit', (code) => {
      out.write(`--- gateway exited (${code})\n`);
      if (this.gatewayChild === child && !this.stopping) {
        this.state.gateway = 'crashed';
        logger.warn({ code }, 'LiteLLM Gateway stopped - assistant AI calls will fail until it is back (see logs/assistant.log)');
      }
    });
    child.on('error', (err) => {
      this.state.gateway = 'crashed';
      logger.warn({ err: err.message }, 'cannot start the LiteLLM Gateway');
    });
    const ready = await this.waitFor(`${gateway.url}/health/liveliness`, 120_000, () => child.exitCode !== null);
    this.state.gateway = ready ? 'ready' : 'crashed';
    if (!ready) logger.warn('LiteLLM Gateway did not come up within 2 minutes (see logs/assistant.log)');
  }

  async startAssistant(modeVars) {
    this.token = randomBytes(32).toString('base64url');
    const childEnv = buildAssistantEnv({ config: this.config, token: this.token, modeVars });
    this.state.assistant = 'starting';
    this.state.startedAt = new Date().toISOString();
    const out = this.log();
    out.write(`\n--- ${new Date().toISOString()} starting assistant (mode ${this.state.mode}) on ${this.baseUrl}\n`);
    // stdin stays closed: on Windows a blocked stdin read deadlocks native libraries (numpy for OCR) as they load
    const child = spawn(this.config.assistant.python, ['-B', 'prism_host.py'],
      { cwd: this.config.assistant.home, env: childEnv, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    this.child = child;
    child.stdout.pipe(out, { end: false });
    child.stderr.pipe(out, { end: false });
    child.on('error', (err) => {
      Object.assign(this.state, { assistant: 'crashed', error: `cannot start the assistant: ${err.message}` });
    });
    child.on('exit', (code) => {
      out.write(`--- assistant exited (${code})\n`);
      if (this.child !== child || this.stopping) return;
      Object.assign(this.state, { assistant: 'crashed', error: `The assistant stopped (exit code ${code}). See ${this.logFile}.` });
      const wait = RESTART_SECONDS[Math.min(this.restarts, RESTART_SECONDS.length - 1)];
      this.restarts += 1;
      logger.warn({ code, retryInSeconds: wait }, 'AI assistant stopped - restarting');
      setTimeout(() => {
        if (!this.stopping && this.child === child) void this.startAssistant(modeVars);
      }, wait * 1000).unref();
    });

    const ready = await this.waitFor(`${this.baseUrl}/api/health`, 180_000, () => child.exitCode !== null);
    if (this.child !== child) return;
    if (ready) {
      this.restarts = 0;
      this.state.assistant = 'ready';
      this.state.health = await this.fetchHealth().catch(() => null);
      logger.info({ url: this.baseUrl, mode: this.state.mode, aiMode: this.state.health?.ai_mode }, 'AI assistant ready');
    } else if (child.exitCode === null) {
      Object.assign(this.state, { assistant: 'crashed', error: `The assistant did not answer within 3 minutes. See ${this.logFile}.` });
      killTree(child);
    }
  }

  async waitFor(url, timeoutMs, gaveUp) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline && !this.stopping && !gaveUp()) {
      try {
        const res = await loopbackRequest(url, { timeoutMs: 3000 });
        res.resume();
        if (res.statusCode < 500) return true;
      } catch {
        /* not up yet */
      }
      await sleep(700);
    }
    return false;
  }

  async fetchHealth() {
    const res = await loopbackRequest(`${this.baseUrl}/api/health`, { timeoutMs: 5000 });
    return JSON.parse(await readBody(res));
  }

  async stop() {
    this.stopping = true;
    const children = [this.child, this.gatewayChild];
    this.child = null;
    this.gatewayChild = null;
    for (const child of children) killTree(child);
    if (this.state.assistant !== 'not_installed' && this.state.assistant !== 'disabled') this.state.assistant = 'stopped';
  }

  /** Re-reads the AI switch (e.g. after `ai.enabled` changed) and starts both processes again. */
  async restart() {
    await this.stop();
    await sleep(500);
    await this.start();
  }

  /** Public view for the console - never includes the token, the master key or provider keys. */
  status() {
    const health = this.state.health;
    const gateway = this.gatewayTarget();
    return {
      state: this.state.assistant,
      error: this.state.error,
      mode: this.state.mode,
      reason: this.state.reason,
      provider: this.config.AI_PROVIDER,
      gateway: { state: this.state.gateway, managed: gateway.managed, url: gateway.managed ? gateway.url : '(external)',
        providersConfigured: this.providersConfigured() },
      aiMode: health?.ai_mode ?? null,
      aiModeReason: health?.ai_mode_reason ?? null,
      model: health?.model ?? null,
      fallbackModels: health?.fallback_models ?? [],
      models: (health?.llm_models ?? []).map((m) => ({ model: m.model, role: m.role, ready: m.ready, reason: m.reason })),
      maxUploadMb: health?.max_upload_mb ?? this.config.ASSISTANT_MAX_UPLOAD_MB,
      schemaFields: health?.schema_fields ?? null,
      scriptNames: health?.script_names ?? [],
      startedAt: this.state.startedAt,
    };
  }

  /** Throws the right 503 problem unless the assistant can take requests. */
  assertReady() {
    const s = this.state.assistant;
    if (s === 'ready') return;
    if (s === 'not_installed') throw problems.unavailable('The AI assistant is not installed yet. Run "npm run assistant:setup", then restart "npm run dev".', 'ASSISTANT_NOT_INSTALLED');
    if (s === 'disabled') throw problems.unavailable('The AI assistant is switched off (ASSISTANT_ENABLED=false).', 'ASSISTANT_DISABLED');
    if (s === 'starting') throw problems.unavailable('The AI assistant is starting. Try again in a few seconds.', 'ASSISTANT_STARTING');
    throw problems.unavailable(this.state.error ?? 'The AI assistant is not running.', 'ASSISTANT_UNAVAILABLE');
  }

  /** Authenticated request to the assistant. Resolves with the raw http.IncomingMessage. */
  async request(pathname, { method = 'GET', headers = {}, body, timeoutMs = 60_000 } = {}) {
    this.assertReady();
    try {
      return await loopbackRequest(`${this.baseUrl}${pathname}`, {
        method, body, timeoutMs, headers: { ...headers, Authorization: `Bearer ${this.token}` },
      });
    } catch (err) {
      throw problems.unavailable(`The AI assistant did not answer: ${err.message}`, 'ASSISTANT_UNAVAILABLE');
    }
  }
}
