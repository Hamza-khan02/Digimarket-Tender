/**
 * Authentication service: credential checks with lockout, session issuance, refresh-token
 * rotation with reuse detection, TOTP enrolment and recovery codes.
 */
import { randomUUID } from 'node:crypto';
import { db, sql, withTransaction } from '../../core/db/database.js';
import { env } from '../../core/config/env.js';
import { problems } from '../../core/http/problem.js';
import { decryptSecret, encryptSecret } from '../../core/security/crypto.js';
import {
  enrolmentPayload, generateRecoveryCodes, generateSecret, hashRecoveryCode, verifyTotp,
} from '../../core/security/mfa-service.js';
import { checkPasswordPolicy, hashPassword, verifyPassword } from '../../core/security/password-policy.js';
import { ROLE_NAMES, ROLES } from '../../core/security/roles.js';
import { invalidateUser, issueCsrfToken } from '../../core/security/session-guard.js';
import { hashRefreshToken, newRefreshToken, setSessionCookies, signAccessToken } from '../../core/security/token-service.js';
import { audit } from '../audit/audit.service.js';

const GENERIC_LOGIN_ERROR = 'Invalid e-mail or password, or the account is temporarily locked.';
const ROTATION_GRACE_MS = 30_000;

export async function findUserByEmail(email) {
  return db.one('SELECT * FROM iam.Users WHERE Email = @email', { email: String(email).trim().toLowerCase() });
}

export const findUserById = (id) => db.one('SELECT * FROM iam.Users WHERE Id = @id', { id });

export function restrictionsFor(user) {
  const role = ROLE_NAMES[user.RoleId];
  return {
    mfaSetupRequired: role === ROLES.ADMIN && env.REQUIRE_MFA_FOR_ADMIN && !user.MfaEnabled,
    mustChangePassword: Boolean(user.MustChangePassword),
  };
}

export function publicUser(user, preferences) {
  return {
    id: user.Id,
    email: user.Email,
    fullName: user.FullName,
    role: ROLE_NAMES[user.RoleId],
    mfaEnabled: Boolean(user.MfaEnabled),
    lastLoginAt: user.LastLoginAt,
    ...(preferences ? { preferences } : {}),
  };
}

async function registerFailure(req, user) {
  const row = await db.one(
    `UPDATE iam.Users SET
        FailedLoginCount = CASE WHEN FailedLoginCount + 1 >= @max THEN 0 ELSE FailedLoginCount + 1 END,
        LockedUntil = CASE WHEN FailedLoginCount + 1 >= @max THEN DATEADD(minute, @lockMinutes, SYSUTCDATETIME()) ELSE LockedUntil END,
        UpdatedAt = SYSUTCDATETIME()
     OUTPUT inserted.LockedUntil
     WHERE Id = @id`,
    { id: user.Id, max: env.LOGIN_MAX_ATTEMPTS, lockMinutes: env.LOCKOUT_MINUTES },
  );
  if (row?.LockedUntil && new Date(row.LockedUntil) > new Date()) {
    await audit(req, 'auth.lockout', { userId: user.Id, entityType: 'user', entityId: user.Id, outcome: 'failure',
      details: { lockedUntil: row.LockedUntil } });
  }
}

/** Step 1: password. Returns the user when it is correct (timing-safe for unknown e-mails). */
export async function checkCredentials(req, email, password) {
  const user = await findUserByEmail(email);
  const locked = user?.LockedUntil && new Date(user.LockedUntil) > new Date();
  const ok = await verifyPassword(password, locked ? null : user?.PasswordHash);
  if (!user || !user.IsActive || locked || !ok) {
    if (user?.IsActive && !locked) await registerFailure(req, user);
    await audit(req, 'auth.login', { userId: user?.Id ?? null, outcome: 'failure',
      details: { email: String(email).toLowerCase().slice(0, 254), reason: !user ? 'unknown_user' : locked ? 'locked' : !user.IsActive ? 'inactive' : 'bad_password' } });
    throw problems.unauthorized(GENERIC_LOGIN_ERROR, 'INVALID_CREDENTIALS');
  }
  return user;
}

/** Step 2 (only when 2FA is on): TOTP code or a one-time recovery code. */
export async function checkSecondFactor(req, user, { code, recoveryCode }) {
  let ok = false;
  if (code && user.MfaSecretEnc) ok = verifyTotp(code, decryptSecret(user.MfaSecretEnc));
  else if (recoveryCode) {
    const hit = await db.one(
      `UPDATE TOP (1) iam.MfaRecoveryCodes SET UsedAt = SYSUTCDATETIME()
       OUTPUT inserted.Id WHERE UserId = @id AND CodeHash = @hash AND UsedAt IS NULL`,
      { id: user.Id, hash: hashRecoveryCode(recoveryCode) },
    );
    ok = Boolean(hit);
    if (ok) await audit(req, 'auth.recovery_code_used', { userId: user.Id, entityType: 'user', entityId: user.Id });
  }
  if (!ok) {
    await registerFailure(req, user);
    await audit(req, 'auth.mfa', { userId: user.Id, outcome: 'failure' });
    throw problems.unauthorized('The verification code is not valid.', 'INVALID_MFA_CODE');
  }
}

/** Creates (or continues) a session family and sets the three cookies. */
export async function issueSession(req, res, user, { familyId = randomUUID() } = {}) {
  const refresh = newRefreshToken();
  await db.query(
    `INSERT INTO iam.RefreshTokens (UserId, TokenHash, FamilyId, ExpiresAt, UserAgent, Ip, LastUsedAt)
     VALUES (@userId, @hash, @familyId, @expiresAt, @ua, @ip, SYSUTCDATETIME())`,
    { userId: user.Id, hash: refresh.hash, familyId: { type: sql.UniqueIdentifier, value: familyId },
      expiresAt: refresh.expiresAt, ua: req.get('user-agent')?.slice(0, 300) ?? null, ip: req.ip?.slice(0, 45) ?? null },
  );
  const restrictions = restrictionsFor(user);
  const flags = {};
  if (restrictions.mfaSetupRequired) flags.mfaSetup = 1;
  if (restrictions.mustChangePassword) flags.pwdChange = 1;
  const access = signAccessToken({ id: user.Id, role: ROLE_NAMES[user.RoleId], tokenVersion: user.TokenVersion }, familyId, flags);
  const csrf = issueCsrfToken(familyId);
  setSessionCookies(res, { access, refresh, csrf });
  return { familyId, restrictions, csrfToken: csrf, accessExpiresAt: access.expiresAt };
}

export async function completeLogin(req, res, user) {
  await db.query(
    `UPDATE iam.Users SET FailedLoginCount = 0, LockedUntil = NULL, LastLoginAt = SYSUTCDATETIME(), LastLoginIp = @ip,
        UpdatedAt = SYSUTCDATETIME() WHERE Id = @id`,
    { id: user.Id, ip: req.ip?.slice(0, 45) ?? null },
  );
  const session = await issueSession(req, res, user);
  await audit(req, 'auth.login', { userId: user.Id, entityType: 'user', entityId: user.Id });
  return { status: 'ok', user: publicUser(user), restrictions: session.restrictions, csrfToken: session.csrfToken };
}

export async function revokeFamily(familyId, reason) {
  await db.query(
    `UPDATE iam.RefreshTokens SET RevokedAt = SYSUTCDATETIME(), RevokedReason = @reason
      WHERE FamilyId = @familyId AND RevokedAt IS NULL`,
    { familyId: { type: sql.UniqueIdentifier, value: familyId }, reason },
  );
}

export async function revokeAllForUser(userId, reason) {
  await db.query(`UPDATE iam.RefreshTokens SET RevokedAt = SYSUTCDATETIME(), RevokedReason = @reason
                   WHERE UserId = @userId AND RevokedAt IS NULL`, { userId, reason });
}

/** Refresh-token rotation with reuse detection and a server-side idle timeout. */
export async function rotateRefreshToken(req, res, raw) {
  if (!raw) throw problems.unauthorized('No session.', 'NO_SESSION');
  const token = await db.one(
    `SELECT rt.*, u.IsActive FROM iam.RefreshTokens rt JOIN iam.Users u ON u.Id = rt.UserId WHERE rt.TokenHash = @hash`,
    { hash: hashRefreshToken(raw) },
  );
  if (!token) throw problems.unauthorized('Invalid session.', 'REFRESH_INVALID');
  const now = Date.now();
  if (token.RevokedAt) {
    if (token.RevokedReason === 'rotated' && now - new Date(token.RevokedAt).getTime() < ROTATION_GRACE_MS) {
      throw problems.unauthorized('The session was refreshed in another tab.', 'REFRESH_SUPERSEDED');
    }
    await revokeFamily(token.FamilyId, 'reuse_detected');
    await audit(req, 'auth.refresh_reuse', { userId: token.UserId, outcome: 'failure', entityType: 'session', entityId: token.FamilyId });
    throw problems.unauthorized('This session was revoked for your security. Sign in again.', 'SESSION_REVOKED');
  }
  if (new Date(token.ExpiresAt).getTime() < now) throw problems.unauthorized('Your session expired.', 'SESSION_EXPIRED');
  const lastUsed = new Date(token.LastUsedAt ?? token.CreatedAt).getTime();
  if (now - lastUsed > env.SESSION_IDLE_MINUTES * 60_000) {
    await revokeFamily(token.FamilyId, 'idle');
    throw problems.unauthorized('You were signed out after a period of inactivity.', 'SESSION_IDLE');
  }
  if (!token.IsActive) throw problems.unauthorized('The account is disabled.', 'ACCOUNT_DISABLED');

  const user = await findUserById(token.UserId);
  const next = newRefreshToken();
  await withTransaction(async (tx) => {
    const inserted = await tx.one(
      `INSERT INTO iam.RefreshTokens (UserId, TokenHash, FamilyId, ExpiresAt, UserAgent, Ip, LastUsedAt)
       OUTPUT inserted.Id VALUES (@userId, @hash, @familyId, @expiresAt, @ua, @ip, SYSUTCDATETIME())`,
      { userId: user.Id, hash: next.hash, familyId: { type: sql.UniqueIdentifier, value: token.FamilyId },
        expiresAt: token.ExpiresAt, ua: req.get('user-agent')?.slice(0, 300) ?? null, ip: req.ip?.slice(0, 45) ?? null },
    );
    const updated = await tx.query(
      `UPDATE iam.RefreshTokens SET RevokedAt = SYSUTCDATETIME(), RevokedReason = N'rotated', ReplacedById = @newId
        WHERE Id = @id AND RevokedAt IS NULL`,
      { id: token.Id, newId: inserted.Id },
    );
    if (updated.rowsAffected[0] !== 1) throw problems.unauthorized('The session was refreshed in another tab.', 'REFRESH_SUPERSEDED');
  });
  next.expiresAt = new Date(token.ExpiresAt); // absolute lifetime of the family does not extend
  const restrictions = restrictionsFor(user);
  const flags = {};
  if (restrictions.mfaSetupRequired) flags.mfaSetup = 1;
  if (restrictions.mustChangePassword) flags.pwdChange = 1;
  const access = signAccessToken({ id: user.Id, role: ROLE_NAMES[user.RoleId], tokenVersion: user.TokenVersion }, token.FamilyId, flags);
  const csrf = issueCsrfToken(token.FamilyId);
  setSessionCookies(res, { access, refresh: next, csrf });
  return { accessExpiresAt: access.expiresAt, restrictions, csrfToken: csrf };
}

export async function changePassword(req, res, { currentPassword, newPassword }) {
  const user = await findUserById(req.user.id);
  if (!(await verifyPassword(currentPassword, user.PasswordHash))) {
    await audit(req, 'auth.password_change', { outcome: 'failure', details: { reason: 'wrong_current' } });
    throw problems.badRequest('The current password is not correct.', 'WRONG_PASSWORD');
  }
  const issues = checkPasswordPolicy(newPassword, { email: user.Email, fullName: user.FullName });
  if (await verifyPassword(newPassword, user.PasswordHash)) issues.push('Choose a password different from the current one.');
  if (issues.length) throw problems.unprocessable(issues.join(' '), 'WEAK_PASSWORD', { errors: issues.map((m) => ({ path: 'newPassword', message: m })) });
  const hash = await hashPassword(newPassword);
  await db.query(
    `UPDATE iam.Users SET PasswordHash = @hash, PasswordChangedAt = SYSUTCDATETIME(), MustChangePassword = 0,
        TokenVersion = TokenVersion + 1, UpdatedAt = SYSUTCDATETIME() WHERE Id = @id`,
    { hash, id: user.Id },
  );
  await revokeAllForUser(user.Id, 'password_changed');
  invalidateUser(user.Id);
  await audit(req, 'auth.password_change', { entityType: 'user', entityId: user.Id });
  return issueSession(req, res, await findUserById(user.Id));
}

export async function startMfaEnrolment(userId) {
  const user = await findUserById(userId);
  if (user.MfaEnabled) throw problems.conflict('Two-factor authentication is already enabled.', 'MFA_ALREADY_ENABLED');
  const secret = generateSecret();
  await db.query('UPDATE iam.Users SET MfaPendingSecretEnc = @enc, UpdatedAt = SYSUTCDATETIME() WHERE Id = @id',
    { enc: encryptSecret(secret), id: userId });
  return enrolmentPayload(user.Email, secret);
}

async function replaceRecoveryCodes(userId) {
  const codes = generateRecoveryCodes();
  await withTransaction(async (tx) => {
    await tx.query('DELETE FROM iam.MfaRecoveryCodes WHERE UserId = @userId', { userId });
    for (const code of codes) {
      await tx.query('INSERT INTO iam.MfaRecoveryCodes (UserId, CodeHash) VALUES (@userId, @hash)', { userId, hash: hashRecoveryCode(code) });
    }
  });
  return codes;
}

export async function confirmMfaEnrolment(req, res, code) {
  const user = await findUserById(req.user.id);
  if (!user.MfaPendingSecretEnc) throw problems.conflict('Start the enrolment first.', 'MFA_NOT_STARTED');
  if (!verifyTotp(code, decryptSecret(user.MfaPendingSecretEnc))) {
    throw problems.badRequest('The code does not match. Check the time on your phone and try again.', 'INVALID_MFA_CODE');
  }
  await db.query(
    `UPDATE iam.Users SET MfaSecretEnc = MfaPendingSecretEnc, MfaPendingSecretEnc = NULL, MfaEnabled = 1,
        UpdatedAt = SYSUTCDATETIME() WHERE Id = @id`,
    { id: user.Id },
  );
  invalidateUser(user.Id);
  const recoveryCodes = await replaceRecoveryCodes(user.Id);
  await audit(req, 'auth.mfa_enabled', { entityType: 'user', entityId: user.Id });
  const session = await issueSession(req, res, await findUserById(user.Id), { familyId: req.user.sid });
  return { recoveryCodes, restrictions: session.restrictions, csrfToken: session.csrfToken };
}

export async function disableMfa(req, { password, code }) {
  const user = await findUserById(req.user.id);
  if (ROLE_NAMES[user.RoleId] === ROLES.ADMIN && env.REQUIRE_MFA_FOR_ADMIN) {
    throw problems.forbidden('Two-factor authentication is mandatory for administrators.', 'MFA_REQUIRED_FOR_ROLE');
  }
  if (!(await verifyPassword(password, user.PasswordHash)) || !verifyTotp(code, decryptSecret(user.MfaSecretEnc ?? ''))) {
    throw problems.badRequest('Password or code is not correct.', 'INVALID_CONFIRMATION');
  }
  await db.query(
    `UPDATE iam.Users SET MfaEnabled = 0, MfaSecretEnc = NULL, MfaPendingSecretEnc = NULL, UpdatedAt = SYSUTCDATETIME() WHERE Id = @id;
     DELETE FROM iam.MfaRecoveryCodes WHERE UserId = @id;`,
    { id: user.Id },
  );
  invalidateUser(user.Id);
  await audit(req, 'auth.mfa_disabled', { entityType: 'user', entityId: user.Id });
}

export async function regenerateRecoveryCodes(req, code) {
  const user = await findUserById(req.user.id);
  if (!user.MfaEnabled || !verifyTotp(code, decryptSecret(user.MfaSecretEnc))) {
    throw problems.badRequest('The verification code is not valid.', 'INVALID_MFA_CODE');
  }
  const codes = await replaceRecoveryCodes(user.Id);
  await audit(req, 'auth.recovery_codes_regenerated', { entityType: 'user', entityId: user.Id });
  return codes;
}

export async function listSessions(userId, currentFamily) {
  const rows = await db.many(
    `SELECT rt.FamilyId, rt.UserAgent, rt.Ip, rt.LastUsedAt, rt.ExpiresAt,
            (SELECT MIN(CreatedAt) FROM iam.RefreshTokens f WHERE f.FamilyId = rt.FamilyId) AS StartedAt
       FROM iam.RefreshTokens rt
      WHERE rt.UserId = @userId AND rt.RevokedAt IS NULL AND rt.ExpiresAt > SYSUTCDATETIME()
      ORDER BY rt.LastUsedAt DESC`,
    { userId },
  );
  return rows.map((r) => ({
    id: r.FamilyId, userAgent: r.UserAgent, ip: r.Ip, startedAt: r.StartedAt, lastUsedAt: r.LastUsedAt,
    expiresAt: r.ExpiresAt, current: String(r.FamilyId).toLowerCase() === String(currentFamily).toLowerCase(),
  }));
}
