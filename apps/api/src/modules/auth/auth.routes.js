import { Router } from 'express';
import { z } from 'zod';
import { db, sql } from '../../core/db/database.js';
import { problems } from '../../core/http/problem.js';
import { routeTable } from '../../core/http/route-builder.js';
import { rateLimits } from '../../core/security/http-hardening.js';
import { authenticate, csrfProtect, issueCsrfToken, revokeAccessToken } from '../../core/security/session-guard.js';
import {
  clearSessionCookies, COOKIES, setCsrfCookie, signChallengeToken, verifyChallengeToken,
} from '../../core/security/token-service.js';
import { audit } from '../audit/audit.service.js';
import { getPreferences } from '../workspace/workspace.service.js';
import * as auth from './auth.service.js';

const email = z.string().trim().toLowerCase().email().max(254);
const code = z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code');

export function createAuthRouter() {
  const router = Router();
  const r = routeTable(router, '/api/v1/auth', 'Authentication');

  r.post('/login', {
    summary: 'Sign in with e-mail and password (step 1)', public: true, limit: rateLimits.login,
    body: z.object({ email, password: z.string().min(1).max(256) }).strict(),
  }, async (req, res) => {
    const user = await auth.checkCredentials(req, req.valid.body.email, req.valid.body.password);
    if (user.MfaEnabled) return res.json({ status: 'mfa_required', challengeToken: signChallengeToken(user.Id) });
    return res.json(await auth.completeLogin(req, res, user));
  });

  r.post('/login/mfa', {
    summary: 'Complete sign-in with a TOTP or recovery code (step 2)', public: true, limit: rateLimits.login,
    body: z.object({ challengeToken: z.string().min(10).max(2000), code: code.optional(),
      recoveryCode: z.string().trim().min(8).max(20).optional() }).strict()
      .refine((b) => b.code || b.recoveryCode, 'Provide a code or a recovery code'),
  }, async (req, res) => {
    let claims;
    try {
      claims = verifyChallengeToken(req.valid.body.challengeToken);
    } catch {
      throw problems.unauthorized('The sign-in attempt expired. Start again.', 'CHALLENGE_EXPIRED');
    }
    const user = await auth.findUserById(Number(claims.sub));
    if (!user?.IsActive) throw problems.unauthorized('Invalid session.', 'INVALID_CREDENTIALS');
    await auth.checkSecondFactor(req, user, req.valid.body);
    res.json(await auth.completeLogin(req, res, user));
  });

  r.post('/refresh', { summary: 'Rotate the refresh token and issue a new access token', public: true },
    async (req, res) => {
      try {
        res.json(await auth.rotateRefreshToken(req, res, req.cookies?.[COOKIES.refresh]));
      } catch (err) {
        if (err.code !== 'REFRESH_SUPERSEDED') clearSessionCookies(res);
        throw err;
      }
    });

  router.use(authenticate);

  r.get('/me', { summary: 'Current user, preferences and session restrictions' }, async (req, res) => {
    const user = await auth.findUserById(req.user.id);
    res.json({ user: auth.publicUser(user, await getPreferences(user.Id)), restrictions: req.user.restrictions,
      session: { id: req.user.sid, expiresAt: new Date(req.user.exp * 1000) } });
  });

  r.get('/csrf', { summary: 'Issue a fresh CSRF token bound to this session' }, (req, res) => {
    const csrf = issueCsrfToken(req.user.sid);
    setCsrfCookie(res, csrf);
    res.json({ csrfToken: csrf });
  });

  router.use(csrfProtect);

  r.post('/logout', { summary: 'Sign out this session' }, async (req, res) => {
    await auth.revokeFamily(req.user.sid, 'logout');
    await revokeAccessToken(req.user.jti, req.user.exp);
    clearSessionCookies(res);
    await audit(req, 'auth.logout', { entityType: 'user', entityId: req.user.id });
    res.status(204).end();
  });

  r.put('/password', {
    summary: 'Change the password (ends all other sessions)',
    body: z.object({ currentPassword: z.string().min(1).max(256), newPassword: z.string().min(1).max(256) }).strict(),
  }, async (req, res) => {
    const session = await auth.changePassword(req, res, req.valid.body);
    res.json({ ok: true, restrictions: session.restrictions, csrfToken: session.csrfToken });
  });

  r.post('/mfa/setup', { summary: 'Start TOTP enrolment (returns QR code)' }, async (req, res) => {
    res.json(await auth.startMfaEnrolment(req.user.id));
  });

  r.post('/mfa/verify', { summary: 'Confirm TOTP enrolment; returns one-time recovery codes', body: z.object({ code }).strict() },
    async (req, res) => res.json(await auth.confirmMfaEnrolment(req, res, req.valid.body.code)));

  r.post('/mfa/disable', {
    summary: 'Disable two-factor authentication (not allowed for administrators)',
    body: z.object({ password: z.string().min(1).max(256), code }).strict(),
  }, async (req, res) => {
    await auth.disableMfa(req, req.valid.body);
    res.status(204).end();
  });

  r.post('/mfa/recovery-codes', { summary: 'Regenerate recovery codes', body: z.object({ code }).strict() },
    async (req, res) => res.json({ recoveryCodes: await auth.regenerateRecoveryCodes(req, req.valid.body.code) }));

  r.get('/sessions', { summary: 'Active sessions of the current user' },
    async (req, res) => res.json({ data: await auth.listSessions(req.user.id, req.user.sid) }));

  r.delete('/sessions/:id', {
    summary: 'Revoke one of your sessions', params: z.object({ id: z.uuid() }).strict(),
  }, async (req, res) => {
    const result = await db.query(
      `UPDATE iam.RefreshTokens SET RevokedAt = SYSUTCDATETIME(), RevokedReason = N'revoked_by_user'
        WHERE FamilyId = @familyId AND UserId = @userId AND RevokedAt IS NULL`,
      { familyId: { type: sql.UniqueIdentifier, value: req.valid.params.id }, userId: req.user.id },
    );
    if (!result.rowsAffected[0]) throw problems.notFound('Session');
    if (req.valid.params.id.toLowerCase() === String(req.user.sid).toLowerCase()) {
      await revokeAccessToken(req.user.jti, req.user.exp);
      clearSessionCookies(res);
    }
    await audit(req, 'auth.session_revoked', { entityType: 'session', entityId: req.valid.params.id });
    res.status(204).end();
  });

  return router;
}
