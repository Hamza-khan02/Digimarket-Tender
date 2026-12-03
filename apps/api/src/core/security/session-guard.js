/**
 * Authentication, authorisation and CSRF middleware.
 *
 * authenticate  - verifies the access JWT (cookie), rejects revoked `jti`s, checks the user
 *                 is still active and that `TokenVersion` matches (password/role change or
 *                 deactivation ends every session immediately). Restricted sessions
 *                 (2FA enrolment pending, password change required) may only reach the
 *                 endpoints needed to resolve the restriction.
 * authorize     - deny-by-default role check.
 * csrfProtect   - double-submit token bound to the session (`HMAC(sid, random)`), required on
 *                 every state-changing request in addition to SameSite=Strict cookies.
 */
import { env } from '../config/env.js';
import { db } from '../db/database.js';
import { problems } from '../http/problem.js';
import { hmacHex, randomToken, safeEqual } from './crypto.js';
import { ROLE_NAMES } from './roles.js';
import { COOKIES, verifyAccessToken } from './token-service.js';

/* ---- revoked access tokens (memory + DB so it survives restarts) ----------------- */
const revoked = new Map(); // jti -> expiry epoch ms

export async function loadRevokedTokens() {
  const rows = await db.many('SELECT Jti, ExpiresAt FROM iam.RevokedAccessTokens WHERE ExpiresAt > SYSUTCDATETIME()');
  for (const row of rows) revoked.set(row.Jti, new Date(row.ExpiresAt).getTime());
}

export async function revokeAccessToken(jti, expiresAtSeconds) {
  if (!jti) return;
  const expires = new Date((expiresAtSeconds ?? Date.now() / 1000 + env.ACCESS_TOKEN_TTL) * 1000);
  revoked.set(jti, expires.getTime());
  await db.query(
    `IF NOT EXISTS (SELECT 1 FROM iam.RevokedAccessTokens WHERE Jti = @jti)
       INSERT INTO iam.RevokedAccessTokens (Jti, ExpiresAt) VALUES (@jti, @expires)`,
    { jti, expires },
  );
}

export function purgeExpiredRevocations() {
  const now = Date.now();
  for (const [jti, exp] of revoked) if (exp < now) revoked.delete(jti);
  return db.query('DELETE FROM iam.RevokedAccessTokens WHERE ExpiresAt < SYSUTCDATETIME()');
}

/* ---- short-lived user state cache ------------------------------------------------- */
const userCache = new Map(); // id -> { value, at }
const USER_TTL_MS = 30_000;

export function invalidateUser(userId) {
  userCache.delete(Number(userId));
}

async function loadUserState(id) {
  const cached = userCache.get(id);
  if (cached && Date.now() - cached.at < USER_TTL_MS) return cached.value;
  const row = await db.one(
    `SELECT Id, Email, FullName, RoleId, IsActive, TokenVersion, MfaEnabled, MustChangePassword
       FROM iam.Users WHERE Id = @id`,
    { id },
  );
  userCache.set(id, { value: row, at: Date.now() });
  return row;
}

/* Endpoints a restricted session may still call. */
const RESTRICTED_ALLOW = [/^\/api\/v1\/auth\/(me|logout|csrf|refresh|password|mfa\/(setup|verify))$/];

export async function authenticate(req, _res, next) {
  const token = req.cookies?.[COOKIES.access];
  if (!token) throw problems.unauthorized();
  let claims;
  try {
    claims = verifyAccessToken(token);
  } catch (err) {
    throw problems.unauthorized(
      err.name === 'TokenExpiredError' ? 'Your session expired.' : 'Invalid session.',
      err.name === 'TokenExpiredError' ? 'TOKEN_EXPIRED' : 'INVALID_TOKEN',
    );
  }
  const expiry = revoked.get(claims.jti);
  if (expiry && expiry > Date.now()) throw problems.unauthorized('This session was signed out.', 'TOKEN_REVOKED');

  const user = await loadUserState(Number(claims.sub));
  if (!user || !user.IsActive || user.TokenVersion !== claims.tv) {
    throw problems.unauthorized('Your session is no longer valid. Sign in again.', 'SESSION_INVALIDATED');
  }
  req.user = {
    id: user.Id,
    email: user.Email,
    fullName: user.FullName,
    role: ROLE_NAMES[user.RoleId],
    sid: claims.sid,
    jti: claims.jti,
    exp: claims.exp,
    restrictions: { mfaSetupRequired: Boolean(claims.mfaSetup), mustChangePassword: Boolean(claims.pwdChange) },
  };
  const restricted = req.user.restrictions.mfaSetupRequired || req.user.restrictions.mustChangePassword;
  if (restricted && !RESTRICTED_ALLOW.some((re) => re.test(req.baseUrl + req.path))) {
    throw problems.forbidden(
      req.user.restrictions.mustChangePassword
        ? 'Change your password before continuing.'
        : 'Set up two-factor authentication before continuing.',
      req.user.restrictions.mustChangePassword ? 'PASSWORD_CHANGE_REQUIRED' : 'MFA_SETUP_REQUIRED',
    );
  }
  next();
}

export function authorize(...roles) {
  const allowed = new Set(roles.flat());
  return (req, _res, next) => {
    if (!req.user) throw problems.unauthorized();
    if (!allowed.has(req.user.role)) {
      req.auditDenied = true;
      throw problems.forbidden();
    }
    next();
  };
}

/* ---- CSRF ------------------------------------------------------------------------------ */
export function issueCsrfToken(sid) {
  const nonce = randomToken(18);
  return `${nonce}.${hmacHex(env.CSRF_SECRET, `${sid}:${nonce}`)}`;
}

function csrfValid(token, sid) {
  const [nonce, mac] = String(token ?? '').split('.');
  return Boolean(nonce && mac && sid) && safeEqual(mac, hmacHex(env.CSRF_SECRET, `${sid}:${nonce}`));
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function csrfProtect(req, _res, next) {
  if (SAFE_METHODS.has(req.method)) return next();
  const header = req.get('x-csrf-token');
  const cookie = req.cookies?.[COOKIES.csrf];
  if (!header || !cookie || !safeEqual(header, cookie) || !csrfValid(header, req.user?.sid)) {
    throw problems.forbidden('Missing or invalid CSRF token. Reload the page and try again.', 'CSRF_FAILED');
  }
  next();
}
