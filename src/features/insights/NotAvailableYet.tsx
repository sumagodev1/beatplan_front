/**
 * Phase 11 §9 (v2.1): a menu entry the server already sends whose screen is not built yet. Shown in live and in mock
 * mode — no sample data, no date, no button that does nothing; only the way back to the person's start page. The
 * route keeps its `navKey`, so permission and module are checked (and win) exactly as for the finished screen.
 * `npm run check:release` fails while any route still shows this.
 */
import { Link, useLocation } from 'react-router';
import { Hourglass } from 'lucide-react';
import { t } from '@/i18n';
import { tenantAuth, tenantHome } from '@/auth';
import { EmptyState } from '@/components/ui';

const PORTAL_BASES = ['/org', '/mgr', '/me'] as const;

export default function NotAvailableYet() {
  const location = useLocation();
  const user = tenantAuth.use((s) => s.user);
  const portalBase = PORTAL_BASES.find((b) => location.pathname === b || location.pathname.startsWith(`${b}/`)) ?? '/me';
  const home = user ? tenantHome(user) : portalBase;
  return (
    <div data-testid="not-available-yet">
      <EmptyState
        heading="h1"
        icon={Hourglass}
        title={t('insights.notYet.title')}
        description={t('insights.notYet.body')}
        action={
          <Link to={home} data-testid="not-available-yet-home" className="inline-flex h-8 items-center rounded-lg px-3 text-[13px] font-medium text-brand-700 ring-1 ring-line-strong ring-inset hover:bg-mint">
            {t('insights.notYet.home')}
          </Link>
        }
      />
    </div>
  );
}
