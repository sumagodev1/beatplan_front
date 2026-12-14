/** Shared building blocks of the sign-in, forgot-password and reset pages. */
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ArrowLeft, Eye, EyeOff } from 'lucide-react';
import { Badge, Callout, Field, Input } from '@/components/ui';
import { fmtSeconds, t, type MessageKey } from '@/i18n';
import { authErrorView, isMockMode, type AuthErrorView, type SignOutReason } from '@/auth';
import { useCountdown } from '@/auth/hooks';

export function AuthLayout({ title, subtitle, children, footer, logo = 'SB', brand }: { title: string; subtitle?: string; children: ReactNode; footer?: ReactNode; logo?: string; brand?: string }) {
  useEffect(() => {
    document.title = `${title} · ${t('auth.brand')}`;
  }, [title]);
  return (
    <div className="flex min-h-full items-center justify-center bg-canvas p-4">
      <main className="w-full max-w-[420px]">
        <div className="mb-5 flex items-center justify-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-600 text-sm font-bold text-brand-contrast" aria-hidden>
            {logo}
          </span>
          <div className="text-[15px] leading-5 font-semibold">{brand ?? t('auth.brand')}</div>
        </div>
        <div className="rounded-xl border border-line bg-surface p-5 shadow-card">
          <div className="mb-4 flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h1 className="text-[17px] leading-6 font-semibold">{title}</h1>
              {subtitle && <p className="mt-0.5 text-[13px] text-ink-3">{subtitle}</p>}
            </div>
            {isMockMode && (
              <span title={t('auth.mockBadgeTitle')}>
                <Badge tone="amber">{t('auth.mockBadge')}</Badge>
              </span>
            )}
          </div>
          {children}
        </div>
        {footer && <div className="mt-4 space-y-1.5 text-center text-xs text-ink-3">{footer}</div>}
      </main>
    </div>
  );
}

export function FooterLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <p>
      {/* min-h-6: at least a 24 px target (WCAG 2.5.8). */}
      <Link to={to} className="inline-flex min-h-6 items-center px-1 text-ink-2 hover:text-ink hover:underline">
        {children}
      </Link>
    </p>
  );
}

/** Error callout with a live countdown for ACCOUNT_LOCKED / RATE_LIMITED. */
export function AuthErrorCallout({ error, realm = 'tenant', onCountdown, notFound }: { error: unknown; realm?: 'platform' | 'tenant'; onCountdown?: (active: boolean) => void; notFound?: MessageKey }) {
  const view: AuthErrorView | null = useMemo(() => (error ? authErrorView(error, realm, notFound) : null), [error, realm, notFound]);
  const cd = useCountdown();
  const { start } = cd;
  useEffect(() => {
    start(view?.retryAfterSeconds ?? 0);
  }, [view, start]);
  useEffect(() => {
    onCountdown?.(cd.active);
  }, [cd.active, onCountdown]);
  if (!view) return null;
  const counting = view.retryAfterSeconds !== undefined;
  const text = counting ? (cd.active ? view.message.replace('{time}', fmtSeconds(cd.remaining)) : (view.doneMessage ?? view.message)) : view.message;
  return (
    <Callout tone={counting && !cd.active ? 'info' : view.tone} title={view.title}>
      <span data-testid="auth-error" data-code={view.code}>
        {text}
      </span>
      {view.rules && view.rules.length > 0 && (
        <ul className="mt-1 list-disc pl-4">
          {view.rules.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
    </Callout>
  );
}

export function SignedOutNotice({ reason }: { reason: SignOutReason | null }) {
  if (!reason) return null;
  const key = (reason === 'signedOut' ? 'auth.out.signedOut' : `auth.out.${reason}`) as MessageKey;
  return (
    <Callout tone={reason === 'signedOut' ? 'info' : 'warning'} className="mb-3">
      <span data-testid="signed-out-reason">{t(key)}</span>
    </Callout>
  );
}

/** Labelled input wired for accessibility and inline validation. */
export function TextField({
  label,
  value,
  onChange,
  error,
  hint,
  type = 'text',
  autoComplete,
  inputMode,
  placeholder,
  autoFocus,
  className,
  maxLength,
  name,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: MessageKey | string | null;
  hint?: ReactNode;
  type?: 'text' | 'email' | 'password' | 'tel';
  autoComplete?: string;
  inputMode?: 'text' | 'numeric' | 'email' | 'tel';
  placeholder?: string;
  autoFocus?: boolean;
  className?: string;
  maxLength?: number;
  name?: string;
}) {
  const id = useId();
  const [show, setShow] = useState(false);
  const isPw = type === 'password';
  const msg = error ? (error.startsWith('auth.') ? t(error as MessageKey) : error) : null;
  return (
    <Field label={label} htmlFor={id} error={msg} hint={hint}>
      <div className="relative">
        <Input
          id={id}
          name={name}
          type={isPw && show ? 'text' : type}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          invalid={Boolean(msg)}
          aria-invalid={Boolean(msg) || undefined}
          autoComplete={autoComplete}
          inputMode={inputMode}
          placeholder={placeholder}
          autoFocus={autoFocus}
          maxLength={maxLength}
          className={isPw ? `pr-9 ${className ?? ''}` : className}
        />
        {isPw && (
          <button
            type="button"
            onClick={() => setShow((s) => !s)}
            className="absolute top-1/2 right-1 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded text-ink-3 hover:text-ink focus-visible:outline-2 focus-visible:outline-brand-500"
            aria-label={show ? t('auth.hidePassword') : t('auth.showPassword')}
            aria-pressed={show}
          >
            {show ? <EyeOff size={15} aria-hidden /> : <Eye size={15} aria-hidden />}
          </button>
        )}
      </div>
    </Field>
  );
}

/** Development credentials box (mock mode only). */
export function DevCredentials({ items }: { items: [string, string][] }) {
  if (!isMockMode) return null;
  return (
    <details className="mt-4 rounded-lg border border-dashed border-line-strong px-3 py-2 text-xs text-ink-3">
      <summary className="cursor-pointer font-medium text-ink-2">{t('auth.devCredentials')}</summary>
      <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
        {items.map(([k, v]) => (
          <div key={k} className="contents">
            <dt>{k}</dt>
            <dd className="font-mono text-ink-2">{v}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

export function BackTo({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex min-h-6 items-center gap-1.5 text-xs text-ink-3 hover:text-ink">
      <ArrowLeft size={13} aria-hidden /> {label}
    </button>
  );
}
