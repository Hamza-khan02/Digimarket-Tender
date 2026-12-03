import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useLocation, useNavigate } from 'react-router-dom';
import { z } from 'zod';
import { Eye, EyeOff, KeyRound, LockKeyhole, Mail, RefreshCw, ServerCrash, ShieldAlert, Smartphone } from 'lucide-react';
import { useAuth } from '../../app/providers/AuthProvider.jsx';
import { OUTAGE_CODES, problemOf } from '../../shared/api/http.js';
import { Button, Field, InlineAlert, Input } from '../../shared/ui/index.js';
import { AuthLayout } from './AuthLayout.jsx';

const credentialsSchema = z.object({
  email: z.string().trim().min(1, 'Enter your e-mail').email('Enter a valid e-mail'),
  password: z.string().min(1, 'Enter your password'),
});

const OUTAGE_TITLES = {
  DATABASE_UNAVAILABLE: 'Database offline',
  DATABASE_NOT_MIGRATED: 'Database not set up yet',
  API_UNREACHABLE: 'PRISM API not running',
  NETWORK: 'PRISM API not running',
  TIMEOUT: 'PRISM is not responding',
};

/** Explains why sign-in is unavailable (API down, SQL Server offline or not migrated). */
function OutageNotice({ outage, onRecheck }) {
  const [checking, setChecking] = useState(false);
  const recheck = async () => {
    setChecking(true);
    try {
      await onRecheck();
    } finally {
      setChecking(false);
    }
  };
  return (
    <InlineAlert tone="warn" icon={ServerCrash} title={OUTAGE_TITLES[outage.code] ?? 'PRISM is unavailable'}>
      <p>{outage.detail}</p>
      <p className="mt-1 text-xs">Sign-in becomes available as soon as it is back; this page checks every 10 seconds.</p>
      <Button className="mt-3" size="sm" variant="secondary" icon={RefreshCw} loading={checking} onClick={recheck}>Check now</Button>
    </InlineAlert>
  );
}

function MfaStep({ challengeToken, onBack, onDone }) {
  const { loginWithMfa } = useAuth();
  const [mode, setMode] = useState('code');
  const [value, setValue] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await loginWithMfa(challengeToken, mode === 'code' ? value.trim() : undefined, mode === 'recovery' ? value.trim() : undefined);
      onDone();
    } catch (err) {
      setError(problemOf(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-5" noValidate>
      {error && <InlineAlert tone="bad" icon={ShieldAlert} title={error.code === 'CHALLENGE_EXPIRED' ? 'Sign-in expired' : 'Not accepted'}>{error.detail}</InlineAlert>}
      <Field label={mode === 'code' ? 'Authentication code' : 'Recovery code'} hint={mode === 'code' ? 'The 6-digit code from your authenticator app.' : 'One of the codes you saved when you set up 2FA.'}>
        {(id) => (
          <Input id={id} icon={mode === 'code' ? Smartphone : KeyRound} autoFocus value={value} onChange={(e) => setValue(e.target.value)}
            inputMode={mode === 'code' ? 'numeric' : 'text'} autoComplete="one-time-code" maxLength={mode === 'code' ? 6 : 20}
            placeholder={mode === 'code' ? '123456' : 'XXXX-XXXX-XXXX'} className="tracking-widest" />
        )}
      </Field>
      <Button type="submit" className="w-full" loading={busy} disabled={mode === 'code' ? !/^\d{6}$/.test(value) : value.trim().length < 8}>Verify and sign in</Button>
      <div className="flex justify-between text-sm">
        <button type="button" className="text-fg-3 hover:text-fg" onClick={onBack}>← Back</button>
        <button type="button" className="font-medium text-accent-text hover:underline" onClick={() => { setMode(mode === 'code' ? 'recovery' : 'code'); setValue(''); }}>
          {mode === 'code' ? 'Use a recovery code' : 'Use the authenticator app'}
        </button>
      </div>
    </form>
  );
}

export function LoginPage() {
  const { login, notice, clearNotice, outage, refresh } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState(null);
  const [challenge, setChallenge] = useState(null);
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm({ resolver: zodResolver(credentialsSchema) });
  const destination = location.state?.from ?? '/';

  const onSubmit = async ({ email, password }) => {
    setError(null);
    clearNotice();
    try {
      const result = await login(email, password);
      if (result.status === 'mfa_required') setChallenge(result.challengeToken);
      else navigate(destination, { replace: true });
    } catch (err) {
      const problem = problemOf(err);
      if (OUTAGE_CODES.has(problem.code)) refresh(); // show the outage notice instead of a sign-in error
      else setError(problem);
    }
  };

  if (challenge) {
    return (
      <AuthLayout title="Two-factor verification" subtitle="Your account is protected with two-factor authentication.">
        <MfaStep challengeToken={challenge} onBack={() => setChallenge(null)} onDone={() => navigate(destination, { replace: true })} />
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="Sign in to PRISM" subtitle="Use the account your administrator created for you.">
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-5" noValidate>
        {outage && <OutageNotice outage={outage} onRecheck={refresh} />}
        {notice && <InlineAlert tone="info">{notice}</InlineAlert>}
        {error && (
          <InlineAlert tone="bad" icon={ShieldAlert} title={error.status === 429 ? 'Too many attempts' : 'Sign-in failed'}>
            {error.detail}
          </InlineAlert>
        )}
        <Field label="E-mail" error={errors.email?.message}>
          {(id) => <Input id={id} icon={Mail} type="email" autoComplete="username" autoFocus aria-invalid={Boolean(errors.email)} {...register('email')} />}
        </Field>
        <Field label="Password" error={errors.password?.message}>
          {(id) => (
            <div className="relative">
              <Input id={id} icon={LockKeyhole} type={showPassword ? 'text' : 'password'} autoComplete="current-password" aria-invalid={Boolean(errors.password)}
                className="pr-10" {...register('password')} />
              <button type="button" onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-fg-3 hover:text-fg">
                {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>
          )}
        </Field>
        <Button type="submit" className="w-full" size="lg" loading={isSubmitting} disabled={Boolean(outage)}>Sign in</Button>
        <p className="text-center text-xs text-fg-3">After 5 failed attempts the account is locked for 15 minutes. Forgot your password? Ask an administrator to reset it.</p>
      </form>
    </AuthLayout>
  );
}
