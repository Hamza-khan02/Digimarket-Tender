/**
 * TokenService - short-lived access JWTs and opaque, rotating refresh tokens.
 *
 * * Access token: HS256 JWT (15 min), claims `sub`, `role`, `tv` (token version),
 *   `sid` (session family), optional restriction flags. Algorithm pinned on verify.
 * * Refresh token: 256-bit random value; only its HMAC is stored (iam.RefreshTokens).
 * * Cookies: httpOnly + SameSite=Strict (+ Secure in production). The refresh cookie is
 *   path-scoped to the auth endpoints so it is never sent with ordinary API calls.
 */
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { hmacHex, randomToken } from './crypto.js';

const ISSUER = 'prism-api';
const AUDIENCE = 'prism-console';

export const COOKIES = { access: 'prism_at', refresh: 'prism_rt', csrf: 'prism_csrf' };
const REFRESH_PATH = '/api/v1/auth';

export function signAccessToken(user, sid, flags = {}) {
  const jti = randomUUID();
  const token = jwt.sign(
    { sub: String(user.id), role: user.role, tv: user.tokenVersion, sid, ...flags },
    env.JWT_ACCESS_SECRET,
    { algorithm: 'HS256', expiresIn: env.ACCESS_TOKEN_TTL, issuer: ISSUER, audience: AUDIENCE, jwtid: jti },
  );
  return { token, jti, expiresAt: new Date(Date.now() + env.ACCESS_TOKEN_TTL * 1000) };
}

export function verifyAccessToken(token) {
  return jwt.verify(token, env.JWT_ACCESS_SECRET, { algorithms: ['HS256'], issuer: ISSUER, audience: AUDIENCE });
}

/** Short-lived token proving the password step passed while the TOTP step is pending. */
export function signChallengeToken(userId) {
  return jwt.sign({ sub: String(userId), typ: 'mfa_challenge' }, env.JWT_ACCESS_SECRET, {
    algorithm: 'HS256', expiresIn: 300, issuer: ISSUER, audience: `${AUDIENCE}:mfa`,
  });
}

export function verifyChallengeToken(token) {
  const payload = jwt.verify(token, env.JWT_ACCESS_SECRET, {
    algorithms: ['HS256'], issuer: ISSUER, audience: `${AUDIENCE}:mfa`,
  });
  if (payload.typ !== 'mfa_challenge') throw new Error('wrong token type');
  return payload;
}

export function newRefreshToken() {
  const raw = randomToken(32);
  return { raw, hash: hmacHex(env.JWT_REFRESH_SECRET, raw), expiresAt: new Date(Date.now() + env.REFRESH_TOKEN_TTL * 1000) };
}

export const hashRefreshToken = (raw) => hmacHex(env.JWT_REFRESH_SECRET, raw);

const base = () => ({ httpOnly: true, sameSite: 'strict', secure: env.isProduction });

export function setSessionCookies(res, { access, refresh, csrf }) {
  res.cookie(COOKIES.access, access.token, { ...base(), path: '/api', expires: access.expiresAt });
  if (refresh) res.cookie(COOKIES.refresh, refresh.raw, { ...base(), path: REFRESH_PATH, expires: refresh.expiresAt });
  if (csrf) res.cookie(COOKIES.csrf, csrf, { ...base(), httpOnly: false, path: '/' });
}

export function setCsrfCookie(res, csrf) {
  res.cookie(COOKIES.csrf, csrf, { ...base(), httpOnly: false, path: '/' });
}

export function clearSessionCookies(res) {
  res.clearCookie(COOKIES.access, { ...base(), path: '/api' });
  res.clearCookie(COOKIES.refresh, { ...base(), path: REFRESH_PATH });
  res.clearCookie(COOKIES.csrf, { ...base(), httpOnly: false, path: '/' });
}
