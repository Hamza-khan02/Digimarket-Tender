# ADR-0004 · Cookie-held JWTs with rotating refresh tokens

**Status:** accepted · **Date:** 2026-11-25

## Decision
- **Access token.** A 15-minute HS256 JWT in an httpOnly, `SameSite=Strict` cookie (`Secure` in production).
  - The algorithm, issuer and audience are pinned when the token is verified.
  - Claims: `sub`, `role`, `tv` (token version), `sid` (session family), and restriction flags (2FA enrolment pending, password change required).
- **Refresh token.** 256 random bits; only its HMAC is stored.
  - The cookie is path-scoped to `/api/v1/auth`, so ordinary requests never carry it.
  - The token **rotates on every use**.
  - Presenting an already-rotated token revokes the whole session family (**reuse detection**).
  - A 30-second grace window prevents false positives when two tabs refresh at the same moment.
- **Server-side session controls.**
  - **Revoking every session:** bumping `TokenVersion` (on password change, role change or deactivation) ends all of the user's sessions immediately.
  - **Logout:** adds the access token's `jti` to the revocation list and revokes the refresh family.
  - **Idle timeout:** enforced at refresh time (`SESSION_IDLE_MINUTES`).
- **CSRF.** A double-submit token bound to the session: `nonce.HMAC(sid:nonce)`. It is required on every state-changing request, in addition to SameSite.

## Why not localStorage bearer tokens?
Tokens kept in localStorage can be read by any XSS payload. httpOnly cookies cannot, and the CSRF risk that cookies bring is closed by SameSite=Strict together with the session-bound token.
