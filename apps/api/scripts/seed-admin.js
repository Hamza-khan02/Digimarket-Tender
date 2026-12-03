/**
 * Creates the first accounts from YOUR local .env - no credentials live in the code.
 *
 *   SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD, SEED_ADMIN_NAME          (required)
 *   SEED_REVIEWER_EMAIL / _PASSWORD / _NAME, SEED_VIEWER_*         (optional)
 *   SEED_SKIP_PASSWORD_CHANGE=true   only for local demos / automated E2E tests
 *
 * Seeded accounts must change their password at first sign-in (unless skipped), and the
 * administrator must enrol two-factor authentication before using the console.
 */
import { closePool, db } from '../src/core/db/database.js';
import { checkPasswordPolicy, hashPassword } from '../src/core/security/password-policy.js';
import { ROLE_IDS } from '../src/core/security/roles.js';

const accounts = [
  ['ADMIN', 'Admin'],
  ['REVIEWER', 'Reviewer'],
  ['VIEWER', 'Viewer'],
].map(([key, role]) => ({
  role,
  email: process.env[`SEED_${key}_EMAIL`]?.trim().toLowerCase(),
  password: process.env[`SEED_${key}_PASSWORD`],
  name: process.env[`SEED_${key}_NAME`] || `${role} User`,
})).filter((a) => a.email);

async function main() {
  if (!accounts.some((a) => a.role === 'Admin')) {
    throw new Error('Set SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD in apps/api/.env first.');
  }
  const mustChange = process.env.SEED_SKIP_PASSWORD_CHANGE === 'true' ? 0 : 1;
  for (const account of accounts) {
    if (!account.password) throw new Error(`SEED_${account.role.toUpperCase()}_PASSWORD is missing.`);
    const issues = checkPasswordPolicy(account.password, { email: account.email, fullName: account.name });
    if (issues.length) throw new Error(`${account.role} password rejected by the policy: ${issues.join(' ')}`);
    const existing = await db.one('SELECT Id FROM iam.Users WHERE Email = @email', { email: account.email });
    if (existing) {
      console.log(`exists  ${account.role.padEnd(8)} ${account.email} (unchanged)`);
      continue;
    }
    await db.query(
      `INSERT INTO iam.Users (Email, FullName, PasswordHash, RoleId, MustChangePassword) VALUES (@email, @name, @hash, @role, @mustChange)`,
      { email: account.email, name: account.name, hash: await hashPassword(account.password), role: ROLE_IDS[account.role], mustChange },
    );
    console.log(`created ${account.role.padEnd(8)} ${account.email}`);
  }
  console.log('Done. Sign in at the console; administrators are asked to set up two-factor authentication.');
}

main().catch((err) => {
  console.error(`seed failed: ${err.message}`);
  process.exitCode = 1;
}).finally(() => closePool());
