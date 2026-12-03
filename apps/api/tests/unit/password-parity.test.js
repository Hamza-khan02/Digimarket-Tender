/**
 * The console shows a live checklist built from apps/console/src/shared/lib/password-rules.js.
 * It must accept exactly what the server's PasswordPolicy accepts (common-password and
 * "same as current" checks are server-only), or users see green ticks and still get refused.
 */
import { describe, expect, it } from 'vitest';
import { passwordChecks } from '../../../console/src/shared/lib/password-rules.js';
import { checkPasswordPolicy } from '../../src/core/security/password-policy.js';

const admin = { email: 'admin@prism.local', fullName: 'PRISM Administrator' };
const SAMPLES = [
  'Tender-Review-2026!', // ok
  'Prism@2026Secure', // contains the name part "prism"
  'Admin@12345678', // contains the e-mail name "admin"
  'MyAdministrator#1', // contains "administrator"
  'short1A!', // too short
  'alllowercaseletters', // one character class
  'qwertyuiop12', // keyboard run at the start
  'aaaaaaaaaaaa', // one repeated character
  'Blue-Harbour-73', // ok
  'river stone 4 lamp', // ok: lower-case, digit, symbol (space)
];

describe('console password checklist matches the server policy', () => {
  for (const password of SAMPLES) {
    it(password, () => {
      const server = checkPasswordPolicy(password, admin).length === 0;
      const client = passwordChecks(password, admin).every((c) => c.ok);
      expect(client).toBe(server);
    });
  }

  it('names the exact words to avoid', () => {
    const rule = passwordChecks('x', admin).find((c) => c.label.startsWith('Does not contain'));
    expect(rule.label).toContain('“admin”');
    expect(rule.label).toContain('“prism”');
    expect(rule.label).toContain('“administrator”');
  });
});
