/**
 * Live mode: a screen that still reads the browser sample data shows this neutral state instead of sample records,
 * with links to the areas of this portal that already work on the server (and that the person may open).
 */
import { Link, useLocation } from 'react-router';
import { PlugZap } from 'lucide-react';
import { t } from '@/i18n';
import { useTerm, usePerms } from '@/hooks';
import { EmptyState } from '@/components/ui';
import { filterNav, navLabel, PORTAL_NAV } from '@/app/nav';
import { EMPLOYEE_ROUTES, MANAGER_ROUTES, ORG_ROUTES, type ScreenRoute } from '@/app/screens';

const PORTALS: { base: string; nav: keyof typeof PORTAL_NAV; routes: ScreenRoute[] }[] = [
  { base: '/org', nav: 'ORG', routes: ORG_ROUTES },
  { base: '/mgr', nav: 'MANAGER', routes: MANAGER_ROUTES },
  { base: '/me', nav: 'EMPLOYEE', routes: EMPLOYEE_ROUTES },
];

export function LiveNotConnected() {
  const location = useLocation();
  const perms = usePerms();
  const term = useTerm();
  const portal = PORTALS.find((p) => location.pathname === p.base || location.pathname.startsWith(`${p.base}/`)) ?? PORTALS[0];
  const liveTargets = new Set(portal.routes.filter((r) => r.live).map((r) => `${portal.base}${r.path ? `/${r.path}` : ''}`));
  const links = filterNav(PORTAL_NAV[portal.nav], (k) => perms.has(k))
    .flatMap((g) => g.items)
    .filter((i) => liveTargets.has(i.to));
  return (
    <div data-testid="live-not-connected">
      <EmptyState
        heading="h1"
        icon={PlugZap}
        title={t('live.notConnected.title')}
        description={t('live.notConnected.body')}
        action={
          links.length ? (
            <nav aria-label={t('live.notConnected.available')} className="text-center">
              <p className="mb-2 text-[13px] text-ink-3">{t('live.notConnected.available')}</p>
              <ul className="flex flex-wrap justify-center gap-2">
                {links.map((i) => (
                  <li key={i.key}>
                    <Link to={i.to} className="inline-flex h-8 items-center rounded-lg px-3 text-[13px] font-medium text-brand-700 ring-1 ring-line-strong ring-inset hover:bg-mint">
                      {navLabel(i, term)}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ) : undefined
        }
      />
    </div>
  );
}
