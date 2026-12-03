/**
 * Client-side mirror of the API's PasswordPolicy (apps/api/src/core/security/password-policy.js),
 * so the checklist shows every rule the server enforces before the user presses Save.
 * The server stays authoritative: it also refuses common passwords and re-using the current one.
 */
const RUNS = ['0123456789', 'abcdefghijklmnopqrstuvwxyz', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
const CLASSES = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/];

/** Words a password may not contain: the e-mail name (3+ chars) and each name part (4+ chars). */
export function forbiddenWords({ email = '', fullName = '' } = {}) {
  const words = [];
  const local = email.split('@')[0]?.toLowerCase();
  if (local && local.length >= 3) words.push(local);
  for (const part of fullName.toLowerCase().split(/\s+/)) if (part.length >= 4) words.push(part);
  return [...new Set(words)];
}

function isTrivial(value) {
  if (/^(.)\1+$/.test(value)) return true;
  const lower = value.toLowerCase();
  return RUNS.some((run) => run.includes(lower) || (lower.length >= 8 && run.includes(lower.slice(0, 8))));
}

/** One entry per rule: `{ label, ok }`. */
export function passwordChecks(value, user) {
  const lower = value.toLowerCase();
  const words = forbiddenWords(user);
  return [
    { label: 'At least 12 characters', ok: value.length >= 12 && value.length <= 128 },
    { label: 'Three of: lower-case, upper-case, digit, symbol', ok: CLASSES.filter((re) => re.test(value)).length >= 3 },
    {
      label: words.length ? `Does not contain ${words.map((w) => `“${w}”`).join(', ')} (your name or e-mail)` : 'Does not contain your name or e-mail',
      ok: value.length > 0 && !words.some((w) => lower.includes(w)),
    },
    { label: 'Not a keyboard run or one repeated character', ok: value.length > 0 && !isTrivial(value) },
  ];
}
