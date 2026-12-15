import { t } from '@/i18n';
import { useMemo } from 'react';
import { useNavigate } from 'react-router';
import { AlertTriangle, Info, LifeBuoy, Lock, OctagonAlert, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { daysBetween, fmtDateTime, nowISO, relativeTime, todayISO } from '@/lib/time';
import { useSession, type PortalKey } from '@/store/session';
import { mutatePlatform, usePlatform } from '@/store/platform';
import { useTenant } from '@/hooks';
import { isMockMode } from '@/auth';

/**
 * The browser sample store feeds banners only in mock mode or in org portals that still run on sample data.
 * The Super Admin console in live mode never reads it (its maintenance windows come from the API).
 */
export function readsSampleBanners(isSA: boolean, mock: boolean): boolean {
  return mock || !isSA;
}

/** Platform maintenance banners, read-only support session and tenant lifecycle notices. */
export function Banners({ portal }: { portal: Exclude<PortalKey, 'MOBILE'> }) {
  const tenant = useTenant();
  const banners = usePlatform((s) => s.banners);
  const dismissed = useSession((s) => s.dismissedBanners);
  const support = useSession((s) => s.support);
  const navigate = useNavigate();
  const isSA = portal === 'SUPER_ADMIN';
  const now = nowISO();

  const useSample = readsSampleBanners(isSA, isMockMode);
  const active = useMemo(
    () =>
      (useSample ? banners : []).filter(
        (b) => b.active && b.channels.includes('WEB') && b.startsAt <= now && b.endsAt >= now && !dismissed.includes(b.id) && (isSA || b.audience === 'ALL' || b.tenantIds.includes(tenant.id)),
      ),
    [useSample, banners, dismissed, isSA, tenant.id, now],
  );

  const supportActive = !isSA && support && support.tenantId === tenant.id && support.expiresAt > now;
  const trialDays = tenant.status === 'TRIAL' && tenant.trialEndsAt ? daysBetween(todayISO(), tenant.trialEndsAt) : null;

  return (
    <aside className="shrink-0" aria-label={t('shell.banners')}>
      {active.map((b) => {
        const Icon = b.severity === 'CRITICAL' ? OctagonAlert : b.severity === 'WARNING' ? AlertTriangle : Info;
        return (
          <div key={b.id} className={cn('flex items-start gap-2.5 border-b px-4 py-2 text-[13px] sm:px-6', b.severity === 'CRITICAL' ? 'border-red-200 bg-red-50 text-red-900' : b.severity === 'WARNING' ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-sky-200 bg-sky-50 text-sky-900')}>
            <Icon size={16} className="mt-0.5 shrink-0" />
            <div className="min-w-0 flex-1">
              <span className="font-medium">{b.title}</span> <span className="opacity-90">{b.message}</span>
              <span className="ml-1 text-xs">({fmtDateTime(b.startsAt)} – {fmtDateTime(b.endsAt)})</span>
              {isSA && <span className="ml-2 text-xs">· Preview of the banner tenants see</span>}
            </div>
            {b.dismissible && (
              <button type="button" onClick={() => useSession.setState((s) => ({ dismissedBanners: [...s.dismissedBanners, b.id] }))} className="rounded p-0.5 opacity-60 hover:opacity-100" aria-label="Dismiss banner">
                <X size={14} />
              </button>
            )}
          </div>
        );
      })}
      {supportActive && (
        <div className="flex flex-wrap items-center gap-2.5 border-b border-violet-200 bg-violet-50 px-4 py-2 text-[13px] text-violet-900 sm:px-6">
          <LifeBuoy size={16} className="shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="font-medium">Read-only support session</span> — {support!.engineerName} is viewing {tenant.name}. Changes are disabled; every page view is audit-logged. Expires {relativeTime(support!.expiresAt)}.
          </span>
          <button
            type="button"
            onClick={() => {
              mutatePlatform(
                (d) => {
                  const s = d.supportSessions.find((x) => x.id === support!.sessionId);
                  if (s) s.status = 'EXPIRED';
                },
                { module: 'Support access', action: 'support.session_ended', target: tenant.name, tenantId: tenant.id },
              );
              useSession.setState({ support: null });
              navigate('/sa/support');
            }}
            className="rounded-md bg-violet-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-violet-800"
          >
            End session
          </button>
        </div>
      )}
      {!isSA && (tenant.status === 'SUSPENDED' || tenant.status === 'EXPIRED' || tenant.status === 'ARCHIVED') && (
        <div className="flex items-center gap-2.5 border-b border-red-200 bg-red-50 px-4 py-2 text-[13px] text-red-900 sm:px-6">
          <Lock size={16} className="shrink-0" />
          <span>
            <span className="font-medium">{tenant.name} is {tenant.status.toLowerCase()}.</span> The workspace is read-only{tenant.status === 'SUSPENDED' ? ' and mobile sign-in is blocked' : ''}. Contact Sumago to restore access.
          </span>
        </div>
      )}
      {!isSA && trialDays !== null && trialDays <= 14 && (
        <div className="flex items-center gap-2.5 border-b border-sky-200 bg-sky-50 px-4 py-1.5 text-[13px] text-sky-900 sm:px-6">
          <Info size={15} className="shrink-0" />
          <span>Trial · {trialDays >= 0 ? `${trialDays} day${trialDays === 1 ? '' : 's'} left` : 'ended'} on the {tenant.planId.toLowerCase()} plan.</span>
        </div>
      )}
    </aside>
  );
}
