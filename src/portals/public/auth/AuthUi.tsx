/** Shared building blocks of the sign-in, forgot-password and reset pages. */
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ArrowLeft, CalendarCheck, Eye, EyeOff, MapPinned, Route, ShieldCheck } from 'lucide-react';
import { Badge, Callout, Field, IconChip, Input } from '@/components/ui';
import { fmtSeconds, t, type MessageKey } from '@/i18n';
import { authErrorView, isMockMode, type AuthErrorView, type SignOutReason } from '@/auth';
import { useCountdown } from '@/auth/hooks';

/** Logo mark: the organization's logo image when it has one (from discover branding), else initials. */
function LogoMark({ logo, logoUrl, brand, className }: { logo: string; logoUrl?: string | null; brand?: string; className: string }) {
  const [broken, setBroken] = useState(false);
  if (logoUrl && !broken) return <img src={logoUrl} alt={t('auth.logoAlt', { name: brand ?? t('auth.brand') })} className={`${className} object-contain bg-white p-1`} referrerPolicy="no-referrer" onError={() => setBroken(true)} data-testid="org-logo" />;
  return (
    <span className={`${className} flex items-center justify-center text-sm font-bold`} aria-hidden>
      {logo}
    </span>
  );
}

export function AuthLayout({ title, subtitle, children, footer, logo = 'SB', brand, logoUrl }: { title: string; subtitle?: string; children: ReactNode; footer?: ReactNode; logo?: string; brand?: string; logoUrl?: string | null }) {
  useEffect(() => {
    document.title = `${title} · ${brand ?? t('auth.brand')}`;
  }, [title, brand]);
  return (
    <div className="flex min-h-full bg-canvas">
      <AuthHero logo={logo} brand={brand} logoUrl={logoUrl} />
      <div className="flex min-w-0 flex-1 items-center justify-center p-4 sm:p-8">
        <main className="w-full max-w-[420px]">
          <div className="mb-6 flex items-center justify-center gap-2.5 lg:hidden">
            <LogoMark logo={logo} logoUrl={logoUrl} brand={brand} className="h-10 w-10 rounded-xl bg-brand-600 text-brand-contrast" />
            <div className="text-[15px] leading-5 font-semibold">{brand ?? t('auth.brand')}</div>
          </div>
          <div className="rounded-3xl border border-line/70 bg-surface p-6 shadow-soft sm:p-7">
            <div className="mb-5 flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h1 className="text-xl leading-7 font-bold tracking-tight">{title}</h1>
                {subtitle && <p className="mt-1 text-[13px] text-ink-3">{subtitle}</p>}
              </div>
              {isMockMode && (
                <span title={t('auth.mockBadgeTitle')}>
                  <Badge tone="amber">{t('auth.mockBadge')}</Badge>
                </span>
              )}
            </div>
            {children}
          </div>
          {footer && <div className="mt-5 space-y-1.5 text-center text-xs text-ink-3">{footer}</div>}
        </main>
      </div>
    </div>
  );
}

/** Brand side panel of the auth pages (desktop): dark brand surface with white text. */
function AuthHero({ logo, brand, logoUrl }: { logo: string; brand?: string; logoUrl?: string | null }) {
  const features = [
    { icon: Route, text: t('auth.hero.f1') },
    { icon: MapPinned, text: t('auth.hero.f2') },
    { icon: CalendarCheck, text: t('auth.hero.f3') },
  ];
  return (
    <aside className="on-dark relative hidden w-[44%] max-w-[600px] shrink-0 flex-col justify-between overflow-hidden bg-hero p-10 text-white lg:flex" aria-label={brand ?? t('auth.brand')}>
      {/* decorative soft rings */}
      <span className="pointer-events-none absolute -top-24 -right-24 h-80 w-80 rounded-full bg-white/[0.06]" aria-hidden />
      <span className="pointer-events-none absolute -bottom-32 -left-20 h-96 w-96 rounded-full bg-white/[0.05]" aria-hidden />
      <div className="relative flex items-center gap-3">
        <LogoMark logo={logo} logoUrl={logoUrl} brand={brand} className="h-11 w-11 rounded-2xl bg-mint-strong text-hero" />
        <span className="text-base font-semibold">{brand ?? t('auth.brand')}</span>
      </div>
      <div className="relative max-w-md">
        <p className="text-[32px] leading-10 font-bold tracking-tight">{t('auth.hero.title')}</p>
        <p className="mt-3 text-[15px] leading-6 text-white/80">{t('auth.hero.body')}</p>
        <ul className="mt-8 space-y-3">
          {features.map((f) => (
            <li key={f.text} className="flex items-center gap-3 rounded-2xl bg-white/[0.07] px-3.5 py-3 text-sm">
              <IconChip icon={f.icon} size="sm" tone="surface" />
              <span>{f.text}</span>
            </li>
          ))}
        </ul>
      </div>
      <p className="relative inline-flex items-center gap-2 text-xs text-white/75">
        <ShieldCheck size={14} aria-hidden /> {t('auth.hero.secure')}
      </p>
    </aside>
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
export function AuthErrorCallout({ error, realm = 'tenant', onCountdown, notFound, rateLimited, busy }: { error: unknown; realm?: 'platform' | 'tenant'; onCountdown?: (active: boolean) => void; notFound?: MessageKey; rateLimited?: MessageKey; busy?: MessageKey }) {
  const view: AuthErrorView | null = useMemo(() => {
    if (!error) return null;
    const v = authErrorView(error, realm, notFound);
    // SERVER_BUSY: a form that clears its secret after a failure says what to type again.
    if (busy && v.code === 'SERVER_BUSY') return { ...v, message: t(busy) };
    // A screen-specific wording for a bare 429 (no countdown), e.g. the organization look-up's per-IP limit.
    return rateLimited && v.code === 'RATE_LIMITED' && v.retryAfterSeconds === undefined ? { ...v, message: t(rateLimited) } : v;
  }, [error, realm, notFound, rateLimited, busy]);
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
    <details className="mt-4 rounded-xl border border-dashed border-line-strong bg-mint/40 px-3 py-2 text-xs text-ink-3">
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
