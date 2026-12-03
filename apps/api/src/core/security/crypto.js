/** Cryptographic primitives: hashing, HMAC, random tokens and AES-256-GCM at rest. */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { env } from '../config/env.js';

export const sha256Hex = (value) => createHash('sha256').update(value).digest('hex');
export const sha256Buffer = (value) => createHash('sha256').update(value, 'utf8').digest();
export const hmacHex = (key, value) => createHmac('sha256', key).update(value).digest('hex');
export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');

export function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && timingSafeEqual(left, right);
}

/** AES-256-GCM: returns `iv.tag.ciphertext` (base64url). Used for TOTP secrets. */
export function encryptSecret(plaintext, key = env.DATA_ENCRYPTION_KEY) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map((b) => b.toString('base64url')).join('.');
}

export function decryptSecret(blob, key = env.DATA_ENCRYPTION_KEY) {
  const [iv, tag, ciphertext] = String(blob).split('.').map((part) => Buffer.from(part, 'base64url'));
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}
