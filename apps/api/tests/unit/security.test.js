import jwt from 'jsonwebtoken';
import { describe, expect, it } from 'vitest';
import { env } from '../../src/core/config/env.js';
import { decryptSecret, encryptSecret } from '../../src/core/security/crypto.js';
import { assertPublicUrl, EgressBlockedError, isForbiddenAddress } from '../../src/core/security/egress-guard.js';
import { generateRecoveryCodes, hashRecoveryCode, verifyTotp } from '../../src/core/security/mfa-service.js';
import { checkPasswordPolicy, hashPassword, verifyPassword } from '../../src/core/security/password-policy.js';
import { issueCsrfToken } from '../../src/core/security/session-guard.js';
import { newRefreshToken, hashRefreshToken, signAccessToken, verifyAccessToken } from '../../src/core/security/token-service.js';

describe('PasswordPolicy', () => {
  it('rejects short, single-class, common and personal passwords', () => {
    expect(checkPasswordPolicy('short1!A')).toContain('Use at least 12 characters.');
    expect(checkPasswordPolicy('alllowercaseletters').join(' ')).toMatch(/three of/);
    expect(checkPasswordPolicy('Password@123').join(' ')).toMatch(/too common/);
    expect(checkPasswordPolicy('Ayesha.Khan#2026!', { email: 'ayesha.khan@example.org' }).join(' ')).toMatch(/e-mail/);
    expect(checkPasswordPolicy('aaaaaaaaaaaaaaaa').length).toBeGreaterThan(0);
  });

  it('accepts a strong passphrase', () => {
    expect(checkPasswordPolicy('Correct-Horse-Battery-42', { email: 'reviewer@example.org', fullName: 'Sam Reviewer' })).toEqual([]);
  });

  it('hashes with bcrypt and compares safely', async () => {
    const hash = await hashPassword('Correct-Horse-Battery-42');
    expect(hash).toMatch(/^\$2[aby]\$/);
    expect(await verifyPassword('Correct-Horse-Battery-42', hash)).toBe(true);
    expect(await verifyPassword('wrong', hash)).toBe(false);
    expect(await verifyPassword('anything', null)).toBe(false);   // unknown user still costs one bcrypt compare
  });
});

describe('TokenService', () => {
  const user = { id: 7, role: 'Reviewer', tokenVersion: 3 };

  it('round-trips an access token with session and version claims', () => {
    const { token, jti } = signAccessToken(user, 'family-1', { mfaSetup: 1 });
    const claims = verifyAccessToken(token);
    expect(claims).toMatchObject({ sub: '7', role: 'Reviewer', tv: 3, sid: 'family-1', mfaSetup: 1, jti });
  });

  it('refuses unsigned (alg=none), foreign-key and tampered tokens', () => {
    const unsigned = jwt.sign({ sub: '1', role: 'Admin' }, null, { algorithm: 'none', issuer: 'prism-api', audience: 'prism-console' });
    expect(() => verifyAccessToken(unsigned)).toThrow();
    const foreign = jwt.sign({ sub: '1' }, 'x'.repeat(64), { algorithm: 'HS256', issuer: 'prism-api', audience: 'prism-console' });
    expect(() => verifyAccessToken(foreign)).toThrow();
    const { token } = signAccessToken(user, 'f');
    const [h, , s] = token.split('.');
    const forgedPayload = Buffer.from(JSON.stringify({ sub: '1', role: 'Admin', tv: 0, sid: 'f', iss: 'prism-api', aud: 'prism-console' })).toString('base64url');
    expect(() => verifyAccessToken(`${h}.${forgedPayload}.${s}`)).toThrow();
  });

  it('stores only an HMAC of refresh tokens', () => {
    const refresh = newRefreshToken();
    expect(refresh.raw).not.toBe(refresh.hash);
    expect(hashRefreshToken(refresh.raw)).toBe(refresh.hash);
    expect(refresh.hash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('AES-256-GCM secrets and TOTP', () => {
  it('encrypts and authenticates secrets at rest', () => {
    const blob = encryptSecret('JBSWY3DPEHPK3PXP');
    expect(blob.split('.')).toHaveLength(3);
    expect(decryptSecret(blob)).toBe('JBSWY3DPEHPK3PXP');
    const [iv, tag, ct] = blob.split('.');
    const tampered = `${iv}.${tag}.${ct.slice(0, -2)}${ct.endsWith('A') ? 'B' : 'A'}A`;
    expect(() => decryptSecret(tampered)).toThrow();
  });

  it('verifies TOTP codes and hashes recovery codes case-insensitively', async () => {
    const { authenticator } = await import('otplib');
    const secret = authenticator.generateSecret();
    expect(verifyTotp(authenticator.generate(secret), secret)).toBe(true);
    expect(verifyTotp('000000x', secret)).toBe(false);
    const [code] = generateRecoveryCodes(1);
    expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(hashRecoveryCode(code.toLowerCase())).toBe(hashRecoveryCode(code));
  });
});

describe('CSRF tokens', () => {
  it('are bound to the session family', () => {
    const token = issueCsrfToken('family-a');
    expect(token.split('.')).toHaveLength(2);
    expect(issueCsrfToken('family-a')).not.toBe(token); // random nonce each time
  });
});

describe('EgressGuard (Node)', () => {
  it.each(['127.0.0.1', '10.2.3.4', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.1.1', '::1', 'fe80::1', '::ffff:127.0.0.1'])(
    'blocks %s', (address) => expect(isForbiddenAddress(address)).toBe(true));

  it.each(['93.184.216.34', '8.8.8.8'])('allows %s', (address) => expect(isForbiddenAddress(address)).toBe(false));

  it('resolves names before allowing a request', async () => {
    const resolver = async () => [{ address: '10.0.0.8' }];
    await expect(assertPublicUrl('https://intranet.example.org/', { resolver, allowPrivate: false })).rejects.toBeInstanceOf(EgressBlockedError);
    await expect(assertPublicUrl('ftp://example.org/', { allowPrivate: false })).rejects.toBeInstanceOf(EgressBlockedError);
    await expect(assertPublicUrl('http://localhost:4000/', { allowPrivate: false })).rejects.toBeInstanceOf(EgressBlockedError);
    await expect(assertPublicUrl('https://ted.europa.eu/', { resolver: async () => [{ address: '93.184.216.34' }], allowPrivate: false }))
      .resolves.toBeInstanceOf(URL);
  });

  it('keeps secrets out of test configuration defaults', () => {
    expect(env.JWT_ACCESS_SECRET.length).toBeGreaterThanOrEqual(32);
    expect(env.DATA_ENCRYPTION_KEY.length).toBe(32);
  });
});
