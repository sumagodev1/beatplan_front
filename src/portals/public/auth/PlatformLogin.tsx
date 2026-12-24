/** Super Admin sign-in (PHASE2_CONTRACT §2): e-mail + password, separate platform session. */
import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { ShieldCheck } from 'lucide-react';
import { Button, Spinner } from '@/components/ui';
import { t } from '@/i18n';
import { fieldErrors, isMockMode, MOCK_DEV_HINTS, platformAuth, platformLoginForm, platformLoginResponseSchema, safeNext } from '@/auth';
import { useFocusFirstInvalid } from '@/auth/hooks';
import { AuthErrorCallout, AuthLayout, DevCredentials, FooterLink, SignedOutNotice, TextField } from './AuthUi';

export default function PlatformLogin() {
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const status = platformAuth.use((s) => s.status);
  const reason = platformAuth.use((s) => s.signedOutReason);
  const next = safeNext(search.get('next'), 'platform') ?? '/sa';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  useFocusFirstInvalid(errors);
  const [apiError, setApiError] = useState<unknown>(null);
  const [blocked, setBlocked] = useState(false);
  const [busy, setBusy] = useState(false);

  if (status === 'authenticated') return <Navigate to={next} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErrors({});
    setApiError(null);
    const parsed = platformLoginForm.safeParse({ email, password });
    if (!parsed.success) return setErrors(fieldErrors(parsed.error));
    setBusy(true);
    try {
      const res = await platformAuth.anon.post('/platform/auth/login', parsed.data, { schema: platformLoginResponseSchema, idempotencyKey: false });
      await platformAuth.establish(res.data);
      navigate(next, { replace: true });
    } catch (err) {
      setPassword('');
      setApiError(err);
      setBusy(false);
    }
  };

  return (
    <AuthLayout
      title={t('auth.platform.title')}
      subtitle={t('auth.platform.subtitle')}
      footer={
        <>
          <FooterLink to="/login">{t('auth.platform.orgLink')}</FooterLink>
          {isMockMode && <FooterLink to="/">{t('common.portalHome')}</FooterLink>}
        </>
      }
    >
      <SignedOutNotice reason={reason} />
      {status === 'loading' ? (
        <div className="flex items-center justify-center gap-2 py-6 text-[13px] text-ink-3" role="status">
          <Spinner /> {t('auth.restoring')}
        </div>
      ) : (
        <form className="space-y-3" onSubmit={submit} noValidate>
          <TextField label={t('auth.platform.emailLabel')} type="email" autoComplete="username" value={email} onChange={setEmail} error={errors.email} autoFocus />
          <TextField label={t('auth.platform.passwordLabel')} type="password" autoComplete="current-password" value={password} onChange={setPassword} error={errors.password} />
          <AuthErrorCallout error={apiError} realm="platform" onCountdown={setBlocked} busy="auth.err.SERVER_BUSY.password" />
          <Button type="submit" variant="primary" block icon={ShieldCheck} loading={busy} disabled={blocked}>
            {t('auth.platform.signIn')}
          </Button>
          <p className="text-right text-xs">
            <Link to="/sa/forgot-password" className="font-medium text-brand-700 hover:underline">
              {t('auth.platform.forgot')}
            </Link>
          </p>
        </form>
      )}
      <DevCredentials items={MOCK_DEV_HINTS.platform} />
    </AuthLayout>
  );
}
