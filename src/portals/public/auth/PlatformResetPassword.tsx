/**
 * Platform password reset from the e-mailed link (`/sa/reset-password?token=…`).
 * The token is read once and removed from the address bar (replace navigation) so it does not stay in the
 * history, and the page sends no Referer while it is open (`<meta name="referrer" content="no-referrer">`).
 * Rules: platform policy defaults (PLATFORM_PASSWORD_POLICY); the server's PASSWORD_POLICY_FAILED rules are shown.
 * `&invite=1` (close-out E1): the same link is sent to a newly invited platform user — the page then reads
 * "Set your password" and uses the same reset endpoint.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { CheckCircle2, KeyRound } from 'lucide-react';
import { Button, Callout } from '@/components/ui';
import { t } from '@/i18n';
import { fieldErrors, passwordFieldError, passwordPolicyHint, platformAuth, platformResetFormFor, PLATFORM_PASSWORD_POLICY } from '@/auth';
import { useFocusFirstInvalid } from '@/auth/hooks';
import { AuthErrorCallout, AuthLayout, FooterLink, TextField } from './AuthUi';

/** Read the reset token from the URL once, then strip it from the address bar (the history entry is replaced). */
function useOneTimeToken(): string {
  const location = useLocation();
  const navigate = useNavigate();
  const [token] = useState(() => new URLSearchParams(location.search).get('token') ?? '');
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (!params.has('token')) return;
    params.delete('token');
    const rest = params.toString();
    navigate({ pathname: location.pathname, search: rest ? `?${rest}` : '', hash: location.hash }, { replace: true });
  }, [location, navigate]);
  return token;
}

/** No Referer header (with the token-bearing URL) leaves this page while it is open. */
function useNoReferrer() {
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'referrer';
    meta.content = 'no-referrer';
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);
}

export default function PlatformResetPassword() {
  useNoReferrer();
  const token = useOneTimeToken();
  const location = useLocation();
  const [invite] = useState(() => new URLSearchParams(location.search).get('invite') === '1');
  const policy = PLATFORM_PASSWORD_POLICY;
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  useFocusFirstInvalid(errors);
  const [apiError, setApiError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErrors({});
    setApiError(null);
    const parsed = platformResetFormFor(policy).safeParse({ newPassword, confirmPassword });
    if (!parsed.success) return setErrors(fieldErrors(parsed.error));
    setBusy(true);
    try {
      await platformAuth.anon.post('/platform/auth/password/reset', { token, newPassword: parsed.data.newPassword }, { idempotencyKey: false });
      setDone(true);
    } catch (err) {
      setApiError(err);
    }
    setBusy(false);
  };

  return (
    <AuthLayout title={invite ? t('auth.invite.title') : t('auth.reset.title')} footer={<FooterLink to="/sa/login">{t('auth.forgot.backToLogin')}</FooterLink>}>
      {!token ? (
        <Callout tone="danger" action={<Link to="/sa/forgot-password" className="text-xs font-medium underline">{t('auth.reset.requestNew')}</Link>}>
          {invite ? t('auth.invite.missingToken') : t('auth.reset.missingToken')}
        </Callout>
      ) : done ? (
        <Callout tone="success" icon={CheckCircle2}>
          <span data-testid="reset-done">{invite ? t('auth.invite.done') : t('auth.forgot.done')}</span>
        </Callout>
      ) : (
        <form className="space-y-3" onSubmit={submit} noValidate>
          {invite && <p className="text-[13px] text-ink-2">{t('auth.invite.intro')}</p>}
          <TextField label={t('auth.forgot.newPassword')} type="password" autoComplete="new-password" value={newPassword} onChange={setNewPassword} error={passwordFieldError(errors.newPassword, policy)} hint={passwordPolicyHint(policy)} autoFocus />
          <TextField label={t('auth.forgot.confirmPassword')} type="password" autoComplete="new-password" value={confirmPassword} onChange={setConfirmPassword} error={errors.confirmPassword} />
          {/* PASSWORD_POLICY_FAILED lists the server's failed rules (details.rules) under the message. */}
          <AuthErrorCallout error={apiError} realm="platform" />
          <Button type="submit" variant="primary" block icon={KeyRound} loading={busy}>
            {invite ? t('auth.invite.submit') : t('auth.forgot.reset')}
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
