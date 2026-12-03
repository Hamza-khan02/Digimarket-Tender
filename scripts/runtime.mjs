#!/usr/bin/env node
/**
 * Extraction-runtime helper (cross-platform):
 *   node scripts/runtime.mjs setup   # create services/extraction-runtime/.venv pinned to the engine
 *   node scripts/runtime.mjs test    # pytest (add --gold for the 630-record equivalence test)
 *   node scripts/runtime.mjs audit   # pip-audit of the runtime's dependencies
 * ENGINE_HOME is read from the environment or from apps/api/.env.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const runtimeDir = path.join(root, 'services', 'extraction-runtime');
const venvPython = path.join(runtimeDir, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');

function engineHome() {
  if (process.env.ENGINE_HOME) return process.env.ENGINE_HOME;
  const envFile = path.join(root, 'apps', 'api', '.env');
  if (fs.existsSync(envFile)) {
    const line = fs.readFileSync(envFile, 'utf8').split(/\r?\n/).find((l) => l.startsWith('ENGINE_HOME='));
    if (line) return line.slice('ENGINE_HOME='.length).trim().replace(/^["']|["']$/g, '');
  }
  console.error('ENGINE_HOME is not set (environment or apps/api/.env).');
  process.exit(1);
}

function run(cmd, args, extraEnv = {}) {
  const result = spawnSync(cmd, args, { cwd: runtimeDir, stdio: 'inherit', env: { ...process.env, ...extraEnv } });
  process.exit(result.status ?? 1);
}

const [command, ...rest] = process.argv.slice(2);
const env = { TX_HOME: engineHome(), PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1' };

if (command === 'setup') {
  const py = process.platform === 'win32' ? 'py' : 'python3.12';
  const args = process.platform === 'win32' ? ['-3.12', '-B', 'scripts/setup_env.py', '--engine-home', env.TX_HOME] : ['-B', 'scripts/setup_env.py', '--engine-home', env.TX_HOME];
  run(py, args);
} else if (command === 'test') {
  const gold = rest.includes('--gold');
  run(venvPython, ['-B', '-m', 'pytest', ...(gold ? [] : ['-m', 'not gold']), ...rest.filter((a) => a !== '--gold')], env);
} else if (command === 'audit') {
  run(venvPython, ['-m', 'pip_audit', '-r', 'requirements.txt', '--progress-spinner', 'off'], env);
} else {
  console.log('usage: node scripts/runtime.mjs <setup|test [--gold]|audit>');
  process.exit(2);
}
