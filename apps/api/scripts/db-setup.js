/**
 * One-step database setup once SQL Server is installed (no administrator rights needed):
 *
 *   npm run db:setup
 *
 * 1. Signs in to SQL Server as 'sa'. The password comes from SQL_SA_PASSWORD, or from the
 *    file scripts/install-sqlserver.ps1 writes (STORAGE_DIR\secrets\sqlserver-sa.txt).
 * 2. Generates passwords for the prism_app / prism_migrator logins when DB_PASSWORD /
 *    DB_MIGRATOR_PASSWORD are empty, and writes them to apps/api/.env.
 * 3. Runs database/bootstrap.sql with those passwords (databases Prism and Prism_Test,
 *    logins, schemas, grants), then sets each login's password to the .env value.
 * 4. Applies the migrations and seed data (scripts/migrate.js).
 * 5. Creates the first accounts (scripts/seed-admin.js). When SEED_ADMIN_EMAIL is empty it
 *    generates Admin, Reviewer and Viewer accounts with one-time passwords and prints them;
 *    each account must choose a new password at first sign-in.
 *
 * Safe to re-run: existing logins are re-synchronised with .env, applied migrations are
 * skipped, and existing users are left unchanged. Nothing in .env changes unless SQL Server
 * accepted the 'sa' sign-in.
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sql from 'mssql';

const apiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envPath = path.join(apiRoot, '.env');
const bootstrapPath = path.resolve(apiRoot, '../../database/bootstrap.sql');

/* ---- .env helpers (this script edits .env, so it reads the file itself) ------------------ */
let envText = fs.readFileSync(envPath, 'utf8');
const eol = envText.includes('\r\n') ? '\r\n' : '\n';
const read = (key) => envText.match(new RegExp(`^${key}=(.*)$`, 'm'))?.[1].trim() ?? '';
function write(key, value) {
  const line = `${key}=${value}`;
  envText = new RegExp(`^${key}=.*$`, 'm').test(envText)
    ? envText.replace(new RegExp(`^${key}=.*$`, 'm'), () => line)
    : `${envText.replace(/\s*$/, '')}${eol}${line}${eol}`;
}
const flag = (key, fallback) => (read(key) || String(fallback)) === 'true';

/** 32+ random characters with all four character classes (meets SQL Server CHECK_POLICY). */
const strongPassword = () => `${randomBytes(18).toString('base64url')}-Aa1`;

function fail(message) {
  console.error(`\ndb:setup stopped: ${message}`);
  process.exit(1);
}

/* ---- 1. sign in as sa ----------------------------------------------------------------------- */
const storageDir = read('STORAGE_DIR') || 'C:\\PrismData';
const saFile = path.join(storageDir, 'secrets', 'sqlserver-sa.txt');
const saPassword = process.env.SQL_SA_PASSWORD || (fs.existsSync(saFile) ? fs.readFileSync(saFile, 'utf8').trim() : '');
if (!saPassword) {
  fail(`no 'sa' password. Install SQL Server with scripts/install-sqlserver.ps1 (it saves one to ${saFile}), `
    + 'or set SQL_SA_PASSWORD for this command: $env:SQL_SA_PASSWORD="..."; npm run db:setup');
}

const server = read('DB_SERVER') || 'localhost';
const instanceName = read('DB_INSTANCE') || undefined;
const port = instanceName ? undefined : Number(read('DB_PORT') || 1433);
const target = instanceName ? `${server}\\${instanceName}` : `${server}:${port}`;
const config = (user, password, database) => ({
  server, port, user, password, database,
  options: { encrypt: flag('DB_ENCRYPT', true), trustServerCertificate: flag('DB_TRUST_CERT', true), instanceName, enableArithAbort: true },
  connectionTimeout: 15_000,
  requestTimeout: 120_000,
});

console.log(`connecting to SQL Server at ${target} as sa ...`);
let pool;
try {
  pool = await new sql.ConnectionPool(config('sa', saPassword, 'master')).connect();
} catch (err) {
  fail(err.code === 'ELOGIN'
    ? `SQL Server refused the 'sa' sign-in (${err.message}). Mixed-mode authentication must be on and the password must match.`
    : `cannot reach SQL Server at ${target} (${err.message}). Is the service running with TCP/IP on port 1433? (scripts/install-sqlserver.ps1 sets this up)`);
}

/* ---- 2. login passwords -> .env -------------------------------------------------------------- */
const appUser = read('DB_USER') || 'prism_app';
const migratorUser = read('DB_MIGRATOR_USER') || 'prism_migrator';
if (appUser !== 'prism_app' || migratorUser !== 'prism_migrator') {
  fail('database/bootstrap.sql creates the logins prism_app and prism_migrator; set DB_USER / DB_MIGRATOR_USER back to those names.');
}
const appPassword = read('DB_PASSWORD') || strongPassword();
const migratorPassword = read('DB_MIGRATOR_PASSWORD') || strongPassword();
write('DB_PASSWORD', appPassword);
write('DB_MIGRATOR_USER', migratorUser);
write('DB_MIGRATOR_PASSWORD', migratorPassword);

/* ---- 3. bootstrap: databases, logins, schemas, grants ---------------------------------------- */
let bootstrap = fs.readFileSync(bootstrapPath, 'utf8');
const declarations = [
  [/^DECLARE @MigratorPassword NVARCHAR\(128\) = N'.*';$/m, 'DECLARE @MigratorPassword NVARCHAR(128) = @pMigratorPassword;'],
  [/^DECLARE @AppPassword\s+NVARCHAR\(128\) = N'.*';$/m, 'DECLARE @AppPassword      NVARCHAR(128) = @pAppPassword;'],
];
for (const [pattern, replacement] of declarations) {
  if (!pattern.test(bootstrap)) fail('database/bootstrap.sql no longer has the expected password declarations.');
  bootstrap = bootstrap.replace(pattern, replacement);
}
try {
  const request = pool.request();
  request.on('info', (info) => /^ready:|bootstrap complete/i.test(info.message) && console.log(`  ${info.message}`));
  await request
    .input('pMigratorPassword', sql.NVarChar(128), migratorPassword)
    .input('pAppPassword', sql.NVarChar(128), appPassword)
    .query(bootstrap);
  // logins that already existed keep their old password in bootstrap.sql; align them with .env
  await pool.request()
    .input('pMigratorPassword', sql.NVarChar(128), migratorPassword)
    .input('pAppPassword', sql.NVarChar(128), appPassword)
    .query(`
      DECLARE @sql NVARCHAR(MAX);
      SET @sql = N'ALTER LOGIN prism_migrator WITH PASSWORD = ' + QUOTENAME(@pMigratorPassword, '''') + N' UNLOCK;'; EXEC (@sql);
      SET @sql = N'ALTER LOGIN prism_app WITH PASSWORD = ' + QUOTENAME(@pAppPassword, '''') + N' UNLOCK;'; EXEC (@sql);`);
} catch (err) {
  fail(`bootstrap failed: ${err.message}`);
} finally {
  await pool.close();
}
fs.writeFileSync(envPath, envText, { encoding: 'utf8', mode: 0o600 });
console.log('  logins prism_app / prism_migrator ready; passwords saved in apps/api/.env');

/* ---- 4 + 5. migrations, then first accounts (child processes read the updated .env) ---------- */
function run(script) {
  const result = spawnSync(process.execPath, ['--env-file=.env', script], { cwd: apiRoot, stdio: 'inherit' });
  if (result.status !== 0) fail(`${script} failed (see above).`);
}

console.log('\napplying migrations ...');
run('scripts/migrate.js');

const generated = [];
if (!read('SEED_ADMIN_EMAIL')) {
  for (const [key, local] of [['ADMIN', 'admin'], ['REVIEWER', 'reviewer'], ['VIEWER', 'viewer']]) {
    if (read(`SEED_${key}_EMAIL`)) continue;
    const account = { role: key[0] + key.slice(1).toLowerCase(), email: `${local}@prism.local`, password: strongPassword() };
    write(`SEED_${key}_EMAIL`, account.email);
    write(`SEED_${key}_PASSWORD`, account.password);
    generated.push(account);
  }
  fs.writeFileSync(envPath, envText, { encoding: 'utf8', mode: 0o600 });
}
console.log('\ncreating the first accounts ...');
run('scripts/seed-admin.js');

console.log('\nPRISM database is ready. The running API reconnects by itself (it restarts when .env changes).');
if (generated.length) {
  console.log('\nSign in at http://localhost:5173 with these one-time passwords. Each account chooses a new');
  console.log('password at first sign-in, and the Admin also sets up two-factor authentication:\n');
  for (const a of generated) console.log(`  ${a.role.padEnd(9)} ${a.email.padEnd(22)} ${a.password}`);
  console.log('\nThey are also in apps/api/.env (SEED_*). Delete those lines once you have signed in.');
}
