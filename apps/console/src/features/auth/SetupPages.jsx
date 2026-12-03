/** Steps that lift a restricted session: mandatory password change and 2FA enrolment. */
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, Copy, Download, KeyRound, LockKeyhole, ShieldCheck, Smartphone } from 'lucide-react';
import { useAuth } from '../../app/providers/AuthProvider.jsx';
import { useToast } from '../../app/providers/ToastProvider.jsx';
import { api } from '../../shared/api/api.js';
import { problemOf } from '../../shared/api/http.js';
import { passwordChecks } from '../../shared/lib/password-rules.js';
import { Button, Field, InlineAlert, Input, Skeleton } from '../../shared/ui/index.js';
import { AuthLayout } from './AuthLayout.jsx';

/** Live checklist of every password rule the server enforces (see shared/lib/password-rules.js). */
export function PasswordStrength({ value, user }) {
  const checks = passwordChecks(value, user);
  const score = checks.filter((c) => c.ok).length;
  return (
    <div className="space-y-2">
      <div className="flex gap-1" aria-hidden>{checks.map((c, i) => <span key={c.label} className={`h-1.5 flex-1 rounded-full ${i < score ? (score === checks.length ? 'bg-ok' : 'bg-warn') : 'bg-surface-3'}`} />)}</div>
      <ul className="space-y-1 text-xs" aria-label="Password rules">
        {checks.map((c) => <li key={c.label} className={c.ok ? 'text-ok' : 'text-fg-3'}>{c.ok ? '✓' : '○'} {c.label}</li>)}
        <li className="text-fg-3">Common passwords and your current password are refused when you save.</li>
      </ul>
    </div>
  );
}

export function ChangePasswordForm({ onDone, submitLabel = 'Change password' }) {
  const { user } = useAuth();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    if (next !== confirm) { setError({ detail: 'The new passwords do not match.' }); return; }
    setBusy(true);
    try {
      await api.auth.changePassword({ currentPassword: current, newPassword: next });
      await onDone();
    } catch (err) {
      setError(problemOf(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      {error && (
        <InlineAlert tone="bad" title={error.errors?.length ? 'Choose a different password' : undefined}>
          {error.errors?.length ? <ul className="list-disc pl-4">{error.errors.map((e) => <li key={e.message}>{e.message}</li>)}</ul> : error.detail}
        </InlineAlert>
      )}
      <Field label="Current password" hint="The password you just signed in with.">{(id) => <Input id={id} type="password" icon={LockKeyhole} autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />}</Field>
      <Field label="New password">{(id) => <Input id={id} type="password" icon={KeyRound} autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />}</Field>
      <PasswordStrength value={next} user={user} />
      <Field label="Confirm new password" error={confirm && confirm !== next ? 'The new passwords do not match.' : undefined}>
        {(id) => <Input id={id} type="password" icon={KeyRound} autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />}
      </Field>
      <Button type="submit" className="w-full" loading={busy}
        disabled={!current || !passwordChecks(next, user).every((c) => c.ok) || confirm !== next}>{submitLabel}</Button>
      <p className="text-xs text-fg-3">Changing your password signs you out on every other device.</p>
    </form>
  );
}

export function PasswordSetupPage() {
  const { refresh, logout } = useAuth();
  const navigate = useNavigate();
  return (
    <AuthLayout title="Choose a new password" subtitle="Your administrator issued a temporary password. Choose your own before continuing.">
      <ChangePasswordForm submitLabel="Save and continue" onDone={async () => { await refresh(); navigate('/', { replace: true }); }} />
      <button type="button" className="mt-6 text-sm text-fg-3 hover:text-fg" onClick={() => logout()}>Sign out</button>
    </AuthLayout>
  );
}

export function RecoveryCodes({ codes }) {
  const [copied, setCopied] = useState(false);
  const text = codes.join('\n');
  const download = () => {
    const url = URL.createObjectURL(new Blob([`PRISM recovery codes\n\n${text}\n\nEach code works once.`], { type: 'text/plain' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: 'prism-recovery-codes.txt' });
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div>
      <ul className="grid grid-cols-2 gap-2 rounded-xl border border-border bg-surface-2 p-4 font-mono text-sm">
        {codes.map((c) => <li key={c} className="text-fg">{c}</li>)}
      </ul>
      <div className="mt-3 flex gap-2">
        <Button variant="secondary" size="sm" icon={copied ? Check : Copy} onClick={async () => { await navigator.clipboard.writeText(text); setCopied(true); }}>{copied ? 'Copied' : 'Copy'}</Button>
        <Button variant="secondary" size="sm" icon={Download} onClick={download}>Download</Button>
      </div>
    </div>
  );
}

export function MfaEnrolment({ onDone }) {
  const toast = useToast();
  const [setup, setSetup] = useState(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return; // StrictMode double-invoke: one enrolment, one secret
    started.current = true;
    api.auth.mfaSetup().then(setSetup).catch((e) => setError(problemOf(e)));
  }, []);
  const verify = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await api.auth.mfaVerify(code);
      setCodes(result.recoveryCodes);
      toast.success('Two-factor authentication enabled');
    } catch (err) {
      setError(problemOf(err));
    } finally {
      setBusy(false);
    }
  };
  if (codes) {
    return (
      <div className="space-y-4">
        <InlineAlert tone="ok" icon={ShieldCheck} title="Save your recovery codes">Each code signs you in once if you lose your phone. They are shown only now.</InlineAlert>
        <RecoveryCodes codes={codes} />
        <Button className="w-full" onClick={onDone}>I saved them - continue</Button>
      </div>
    );
  }
  return (
    <form onSubmit={verify} className="space-y-5">
      {error && <InlineAlert tone="bad">{error.detail}</InlineAlert>}
      <ol className="space-y-4 text-sm text-fg-2">
        <li><span className="font-semibold text-fg">1.</span> Install an authenticator app (Microsoft Authenticator, Google Authenticator, 1Password…).</li>
        <li>
          <span className="font-semibold text-fg">2.</span> Scan this QR code:
          <div className="mt-3 flex justify-center rounded-xl border border-border bg-white p-3">
            {setup ? <img src={setup.qrDataUrl} alt="QR code for the authenticator app" className="size-48" /> : <Skeleton className="size-48" />}
          </div>
          {setup && <p className="mt-2 text-center text-xs text-fg-3">Cannot scan? Enter this key: <span className="font-mono break-all text-fg select-all">{setup.secret}</span></p>}
        </li>
        <li><span className="font-semibold text-fg">3.</span> Enter the 6-digit code it shows.</li>
      </ol>
      <Field label="Authentication code">
        {(id) => <Input id={id} icon={Smartphone} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} className="tracking-widest" />}
      </Field>
      <Button type="submit" className="w-full" loading={busy} disabled={code.length !== 6 || !setup}>Enable two-factor authentication</Button>
    </form>
  );
}

export function MfaSetupPage() {
  const { refresh, logout } = useAuth();
  const navigate = useNavigate();
  return (
    <AuthLayout title="Set up two-factor authentication" subtitle="Administrators must protect their account with an authenticator app.">
      <MfaEnrolment onDone={async () => { await refresh(); navigate('/', { replace: true }); }} />
      <button type="button" className="mt-6 text-sm text-fg-3 hover:text-fg" onClick={() => logout()}>Sign out</button>
    </AuthLayout>
  );
}
