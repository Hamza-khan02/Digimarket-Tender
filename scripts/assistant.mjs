#!/usr/bin/env node
/**
 * DGMarket AI assistant helper (services/ai-assistant):
 *   node scripts/assistant.mjs setup   # .venv with the pinned packages + LiteLLM Gateway, gateway config and key file
 *   node scripts/assistant.mjs test    # the assistant's own pytest suite (no paid model calls)
 *
 * ENGINE_HOME / STORAGE_DIR come from the environment or apps/api/.env.
 * Provider keys live only in services/ai-assistant/gateway/.env (git-ignored). This script never prints them.
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const home = path.join(root, 'services', 'ai-assistant');
const win = process.platform === 'win32';
const venvPython = path.join(home, '.venv', win ? 'Scripts/python.exe' : 'bin/python');
const say = (line) => console.log(`[assistant] ${line}`);

function apiEnv(key, fallback) {
  if (process.env[key]) return process.env[key];
  const envFile = path.join(root, 'apps', 'api', '.env');
  if (fs.existsSync(envFile)) {
    const line = fs.readFileSync(envFile, 'utf8').split(/\r?\n/).find((l) => l.startsWith(`${key}=`));
    const value = line?.slice(key.length + 1).trim().replace(/^["']|["']$/g, '');
    if (value) return value;
  }
  return fallback;
}

function run(cmd, args, { env = {}, allowFail = false } = {}) {
  const result = spawnSync(cmd, args, { cwd: home, stdio: 'inherit', env: { ...process.env, ...env } });
  if (result.status !== 0 && !allowFail) {
    console.error(`[assistant] failed: ${cmd} ${args.join(' ')}`);
    process.exit(result.status ?? 1);
  }
  return result.status === 0;
}

/** Gateway key file: a random master key, empty provider keys. Existing values are never changed. */
function ensureGatewayEnv() {
  const file = path.join(home, 'gateway', '.env');
  const wanted = [
    ['LITELLM_MASTER_KEY', () => `sk-prism-${randomBytes(24).toString('base64url')}`],
    ['GEMINI_API_KEY', () => ''],
    ['OPENROUTER_API_KEY', () => ''],
    ['ANTHROPIC_API_KEY', () => ''],
    ['OLLAMA_API_BASE', () => 'http://localhost:11434'],
  ];
  let text = fs.existsSync(file)
    ? fs.readFileSync(file, 'utf8')
    : '# LiteLLM Gateway secrets for the PRISM AI assistant (git-ignored - never commit).\n'
      + '# Add at least one provider key, then restart "npm run dev". Only the gateway process sees these.\n';
  const added = [];
  for (const [key, make] of wanted) {
    if (!new RegExp(`^${key}=`, 'm').test(text)) {
      text = `${text.replace(/\s*$/, '')}\n${key}=${make()}\n`;
      added.push(key);
    }
  }
  if (added.length) {
    fs.writeFileSync(file, text, { encoding: 'utf8', mode: 0o600 });
    say(`gateway/.env: added ${added.join(', ')}`);
  }
  const hasKey = ['GEMINI_API_KEY', 'OPENROUTER_API_KEY', 'ANTHROPIC_API_KEY']
    .some((k) => new RegExp(`^${k}=\\S+`, 'm').test(text));
  if (!hasKey) say('no provider key yet: add GEMINI_API_KEY (or OPENROUTER_/ANTHROPIC_API_KEY) to services/ai-assistant/gateway/.env for real AI answers');
}

function ensureGatewayConfig() {
  const config = path.join(home, 'gateway', 'config.yaml');
  if (!fs.existsSync(config)) {
    fs.copyFileSync(path.join(home, 'gateway', 'config.example.yaml'), config);
    say('created gateway/config.yaml from config.example.yaml');
  }
}

/** Reuse the OCR models the original AI app already downloaded, so OCR works offline from day one. */
function copyOcrModels() {
  const aiModelHome = process.env.AI_MODEL_HOME ?? path.resolve(root, '..', '..', 'AI model');
  const from = path.join(aiModelHome, 'backend', '.venv', 'Lib', 'site-packages', 'rapidocr', 'models');
  const to = path.join(home, '.venv', 'Lib', 'site-packages', 'rapidocr', 'models');
  if (!win || !fs.existsSync(from) || !fs.existsSync(path.dirname(to))) return;
  let copied = 0;
  for (const name of fs.readdirSync(from)) {
    const target = path.join(to, name);
    if (!fs.existsSync(target) && fs.statSync(path.join(from, name)).isFile()) {
      fs.copyFileSync(path.join(from, name), target);
      copied += 1;
    }
  }
  if (copied) say(`copied ${copied} OCR model file(s) from the original AI app`);
}

const [command, ...rest] = process.argv.slice(2);
const engineHome = apiEnv('ENGINE_HOME');
const storage = path.resolve(root, 'apps', 'api', apiEnv('STORAGE_DIR', 'C:\\PrismData'));
const pyEnv = { DG_ENGINE_PATH: engineHome ?? '', PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1' };

if (command === 'setup') {
  if (!engineHome) {
    console.error('[assistant] ENGINE_HOME is not set (environment or apps/api/.env).');
    process.exit(1);
  }
  if (!fs.existsSync(venvPython)) {
    say('creating .venv (Python 3.12)');
    run(win ? 'py' : 'python3.12', [...(win ? ['-3.12'] : []), '-m', 'venv', '.venv']);
  }
  const litellm = fs.readFileSync(path.join(home, 'requirements.txt'), 'utf8').match(/^litellm==(\S+)/m)?.[1];
  say('installing pinned packages (first run downloads ~300 MB; later runs are quick)');
  run(venvPython, ['-m', 'pip', 'install', '--disable-pip-version-check', '-q', '-r', 'requirements.txt']);
  // the gateway's extras pin a few of their own versions (e.g. websockets); a second step lets pip adjust them
  say('installing the LiteLLM Gateway (litellm[proxy])');
  run(venvPython, ['-m', 'pip', 'install', '--disable-pip-version-check', '-q', litellm ? `litellm[proxy]==${litellm}` : 'litellm[proxy]']);
  run(venvPython, ['-m', 'pip', 'install', '--disable-pip-version-check', '-q', '--no-deps', '-e', '.']);
  copyOcrModels();
  ensureGatewayConfig();
  ensureGatewayEnv();
  say('checking that the assistant imports');
  run(venvPython, ['-B', '-c', 'import app.main, litellm.proxy.proxy_server; print("[assistant] import ok")'], {
    env: { ...pyEnv, AI_MODE: 'rules', DG_VAR_DIR: path.join(storage, 'assistant') },
  });
  say('ready - "npm run dev" now starts the gateway and the assistant with the API');
} else if (command === 'test') {
  run(venvPython, ['-B', '-m', 'pytest', ...rest], { env: pyEnv });
} else {
  console.log('usage: node scripts/assistant.mjs <setup|test>');
  process.exit(2);
}
