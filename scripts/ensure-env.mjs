/**
 * Makes sure apps/api/.env exists before the API starts (runs as the API's `predev`).
 *
 *  - Missing file: copied from .env.example with freshly generated random secrets.
 *  - Existing file: only EMPTY or MISSING secrets are filled in; nothing you set is changed
 *    (regenerating DATA_ENCRYPTION_KEY would make stored 2FA secrets unreadable).
 *  - Prints what still needs your input (database passwords, first accounts). Secret
 *    values are never printed. The .env file is git-ignored.
 *
 *    node scripts/ensure-env.mjs
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envPath = path.join(root, 'apps', 'api', '.env');
const examplePath = path.join(root, 'apps', 'api', '.env.example');

const GENERATED = {
  JWT_ACCESS_SECRET: () => randomBytes(48).toString('base64url'),
  JWT_REFRESH_SECRET: () => randomBytes(48).toString('base64url'),
  CSRF_SECRET: () => randomBytes(48).toString('base64url'),
  DATA_ENCRYPTION_KEY: () => randomBytes(32).toString('base64'),
};

const say = (line) => console.log(`[env] ${line}`);
const created = !fs.existsSync(envPath);
let text = fs.readFileSync(created ? examplePath : envPath, 'utf8');
const eol = text.includes('\r\n') ? '\r\n' : '\n';

const valueOf = (key) => text.match(new RegExp(`^${key}=(.*)$`, 'm'))?.[1].trim() ?? null;

const filled = [];
for (const [key, generate] of Object.entries(GENERATED)) {
  const current = valueOf(key);
  if (current === null) {
    text = `${text.replace(/\s*$/, '')}${eol}${key}=${generate()}${eol}`;
    filled.push(key);
  } else if (current === '') {
    text = text.replace(new RegExp(`^${key}=.*$`, 'm'), `${key}=${generate()}`);
    filled.push(key);
  }
}

if (created || filled.length) {
  fs.writeFileSync(envPath, text, { encoding: 'utf8', mode: 0o600 });
  say(created
    ? 'created apps/api/.env with new random secrets (local only - git ignores it)'
    : `generated missing secrets in apps/api/.env: ${filled.join(', ')}`);
}

const todo = [];
const engineHome = valueOf('ENGINE_HOME');
if (!engineHome) todo.push('ENGINE_HOME is empty - set it to the DGMarket engine folder');
else if (!fs.existsSync(path.join(engineHome, 'src', 'tender_extractor'))) {
  todo.push(`ENGINE_HOME does not point at the engine (no src/tender_extractor in "${engineHome}")`);
}
if (!valueOf('DB_PASSWORD')) {
  todo.push('DB_PASSWORD is empty - once SQL Server is installed, "npm run db:setup" fills it in (README section 3)');
}
if (!valueOf('SEED_ADMIN_EMAIL')) {
  todo.push('SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD are empty - "npm run db:setup" creates the first accounts (README section 7)');
}
if (todo.length) {
  say('still to do in apps/api/.env (the API starts anyway and reports what is missing):');
  for (const item of todo) say(`  - ${item}`);
}
