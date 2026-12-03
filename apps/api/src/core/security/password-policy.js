/**
 * PasswordPolicy + bcrypt hashing.
 *
 * Rules (OWASP ASVS 2.1): at least 12 characters, at most 128, three of four character
 * classes, must not contain the e-mail name or the user's name, must not be a common
 * password or a trivial sequence/repetition.
 */
import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { env } from '../config/env.js';

export const BCRYPT_COST = env.isTest ? 4 : 12;
// A real hash of a random value: comparing against it costs the same as a real login,
// so response time does not reveal whether an e-mail address exists.
const DUMMY_HASH = bcrypt.hashSync(randomBytes(16).toString('hex'), BCRYPT_COST);

const COMMON = new Set([
  'password', 'password1', 'password12', 'password123', 'password1234', 'passw0rd', 'p@ssw0rd', 'p@ssword',
  '123456', '1234567', '12345678', '123456789', '1234567890', '12345678910', '111111', '000000', '123123',
  'qwerty', 'qwerty123', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm', '1q2w3e4r', '1qaz2wsx', 'qazwsx',
  'letmein', 'welcome', 'welcome1', 'welcome123', 'admin', 'admin123', 'administrator', 'root', 'toor',
  'iloveyou', 'monkey', 'dragon', 'master', 'sunshine', 'princess', 'football', 'baseball', 'superman',
  'trustno1', 'whatever', 'freedom', 'shadow', 'michael', 'charlie', 'secret', 'changeme', 'default',
  'login', 'starwars', 'hello123', 'abc123', 'abcdef', 'abcd1234', 'computer', 'internet', 'samsung',
  'india123', 'pakistan', 'pakistan123', 'mumbai123', 'delhi123', 'summer2026', 'winter2026', 'spring2026',
  'autumn2026', 'january2026', 'company123', 'tender123', 'tenders', 'procurement', 'prism', 'prism123',
  'prismadmin', 'dgmarket', 'dgmarket123', 'zaq12wsx', 'q1w2e3r4t5', 'a1b2c3d4', 'aa123456', 'pass@123',
  'admin@123', 'test@123', 'india@123', 'welcome@123', 'password@123', 'qwerty@123', 'abc@123',
]);

const CLASSES = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/];

function isTrivial(password) {
  if (/^(.)\1+$/.test(password)) return true;
  const lower = password.toLowerCase();
  const runs = ['0123456789', 'abcdefghijklmnopqrstuvwxyz', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
  return runs.some((run) => run.includes(lower) || (lower.length >= 8 && run.includes(lower.slice(0, 8))));
}

/** Returns a list of human-readable problems; empty means the password is acceptable. */
export function checkPasswordPolicy(password, { email = '', fullName = '' } = {}) {
  const problems = [];
  if (typeof password !== 'string' || password.length < 12) problems.push('Use at least 12 characters.');
  if (typeof password === 'string' && password.length > 128) problems.push('Use at most 128 characters.');
  if (typeof password !== 'string') return problems;
  if (CLASSES.filter((re) => re.test(password)).length < 3) {
    problems.push('Use at least three of: lower-case, upper-case, digits, symbols.');
  }
  const lower = password.toLowerCase();
  const normalised = lower.replace(/[^a-z0-9@]/g, '');
  if (COMMON.has(lower) || COMMON.has(normalised) || COMMON.has(normalised.replace(/\d+$/, ''))) {
    problems.push('This password is too common.');
  }
  if (isTrivial(password)) problems.push('Avoid repeated characters and keyboard sequences.');
  const localPart = email.split('@')[0]?.toLowerCase();
  if (localPart && localPart.length >= 3 && lower.includes(localPart)) problems.push('Do not include your e-mail name.');
  for (const part of fullName.toLowerCase().split(/\s+/)) {
    if (part.length >= 4 && lower.includes(part)) {
      problems.push('Do not include your name.');
      break;
    }
  }
  return problems;
}

export const hashPassword = (password) => bcrypt.hash(password, BCRYPT_COST);

/** Always runs one bcrypt comparison, even for unknown users (timing-safe). */
export async function verifyPassword(password, hash) {
  const ok = await bcrypt.compare(String(password ?? ''), hash ?? DUMMY_HASH);
  return Boolean(hash) && ok;
}
