/**
 * Break-glass password reset from the terminal - for when nobody who can sign in is able to
 * use Identity & Access (for example the only administrator forgot their password).
 *
 *   npm run user:reset-password                         list the accounts
 *   npm run user:reset-password -- <email>              new one-time password, unlock, end sessions
 *   npm run user:reset-password -- <email> --reset-mfa  ...and remove 2FA (lost authenticator)
 *
 * It does exactly what the "Reset password" button does: the user must choose a new password
 * at the next sign-in. Passwords are bcrypt hashes, so they cannot be read back from the
 * database or set by hand in SSMS - this script is the supported way.
 */
import { closePool, db } from '../src/core/db/database.js';
import { hashPassword } from '../src/core/security/password-policy.js';
import { ROLE_NAMES } from '../src/core/security/roles.js';
import { temporaryPassword } from '../src/modules/users/users.routes.js';

const args = process.argv.slice(2);
const resetMfa = args.includes('--reset-mfa');
const email = args.find((a) => !a.startsWith('--'))?.trim().toLowerCase();

async function listUsers() {
  const users = await db.many('SELECT Email, RoleId, IsActive, MfaEnabled, LockedUntil FROM iam.Users ORDER BY RoleId, Email');
  console.log('Accounts:');
  for (const u of users) {
    const flags = [
      !u.IsActive && 'deactivated',
      u.MfaEnabled && '2FA',
      u.LockedUntil && new Date(u.LockedUntil) > new Date() && 'locked',
    ].filter(Boolean);
    console.log(`  ${ROLE_NAMES[u.RoleId].padEnd(9)} ${u.Email}${flags.length ? `  (${flags.join(', ')})` : ''}`);
  }
  console.log('\nReset one with:  npm run user:reset-password -- <email>   (add --reset-mfa if the authenticator is lost)');
}

async function reset() {
  const user = await db.one('SELECT Id, Email, RoleId, IsActive FROM iam.Users WHERE Email = @email', { email });
  if (!user) throw new Error(`No account with e-mail ${email}. Run "npm run user:reset-password" to list them.`);
  const temp = temporaryPassword();
  await db.query(
    `UPDATE iam.Users SET PasswordHash = @hash, MustChangePassword = 1, TokenVersion = TokenVersion + 1,
        FailedLoginCount = 0, LockedUntil = NULL, UpdatedAt = SYSUTCDATETIME() WHERE Id = @id;
     ${resetMfa ? `UPDATE iam.Users SET MfaEnabled = 0, MfaSecretEnc = NULL, MfaPendingSecretEnc = NULL WHERE Id = @id;
     DELETE FROM iam.MfaRecoveryCodes WHERE UserId = @id;` : ''}
     UPDATE iam.RefreshTokens SET RevokedAt = SYSUTCDATETIME(), RevokedReason = 'password_reset'
      WHERE UserId = @id AND RevokedAt IS NULL;
     INSERT INTO ops.AuditLog (UserId, Action, EntityType, EntityId, Outcome, DetailsJson)
     VALUES (NULL, 'user.password_reset', 'user', CAST(@id AS NVARCHAR(50)), 'success', @details);`,
    { hash: await hashPassword(temp), id: user.Id, details: JSON.stringify({ via: 'cli', resetMfa }) },
  );
  console.log(`Password reset for ${user.Email} (${ROLE_NAMES[user.RoleId]}).`);
  console.log(`  One-time password: ${temp}`);
  console.log('  Sign in with it, then choose a new password.');
  if (resetMfa) console.log('  Two-factor authentication was removed; set it up again after signing in.');
  if (!user.IsActive) console.log('  Note: this account is deactivated. An administrator must reactivate it in Identity & Access.');
}

(email ? reset() : listUsers()).catch((err) => {
  console.error(`reset failed: ${err.message}`);
  process.exitCode = 1;
}).finally(() => closePool());
