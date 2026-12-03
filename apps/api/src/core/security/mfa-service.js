/** MfaService - TOTP (RFC 6238) enrolment/verification and one-time recovery codes. */
import { authenticator } from 'otplib';
import QRCode from 'qrcode';
import { randomBytes } from 'node:crypto';
import { hmacHex } from './crypto.js';
import { env } from '../config/env.js';

authenticator.options = { window: 1, step: 30, digits: 6 };

export function generateSecret() {
  return authenticator.generateSecret(20);
}

export async function enrolmentPayload(email, secret) {
  const otpauthUrl = authenticator.keyuri(email, 'PRISM', secret);
  const qrDataUrl = await QRCode.toDataURL(otpauthUrl, { margin: 1, width: 220 });
  return { otpauthUrl, qrDataUrl, secret };
}

export function verifyTotp(code, secret) {
  if (!/^\d{6}$/.test(String(code ?? ''))) return false;
  try {
    return authenticator.verify({ token: String(code), secret });
  } catch {
    return false;
  }
}

/** Ten codes like `4F7Q-K2MX-9TRA`; only HMACs are stored. */
export function generateRecoveryCodes(count = 10) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length: count }, () => {
    const bytes = randomBytes(12);
    const chars = [...bytes].map((b) => alphabet[b % alphabet.length]).join('');
    return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
  });
}

export const hashRecoveryCode = (code) =>
  hmacHex(env.JWT_REFRESH_SECRET, String(code).toUpperCase().replace(/[^A-Z0-9]/g, ''));
