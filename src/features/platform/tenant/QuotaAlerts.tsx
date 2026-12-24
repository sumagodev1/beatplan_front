/**
 * Open quota threshold alerts (PHASE3_CLOSEOUT_CONTRACT E7, `alerts` on the entitlements response): a limit
 * (users, hierarchy depth, storage) at or above one of the platform's alert thresholds. Shown in the Super Admin
 * organization Quotas tab and in the organization's own Subscription & usage screen. Nothing is shown when the
 * backend does not serve alerts yet (`alerts` absent).
 */
import { AlertTriangle, BellRing } from 'lucide-react';
import { t } from '@/i18n';
import { fmtDate } from '@/lib/time';
import { Callout } from '@/components/ui';
import { featureName } from '../errors';
import type { QuotaAlert } from '../schemas';

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

export function QuotaAlerts({ alerts, audience }: { alerts: QuotaAlert[] | undefined; audience: 'platform' | 'org' }) {
  if (!alerts) return null;
  if (alerts.length === 0)
    return (
      <p className="mb-3 flex items-center gap-1.5 text-xs text-ink-3" data-testid="quota-alerts-none">
        <BellRing size={13} aria-hidden /> {t('quota.alerts.none')}
      </p>
    );
  const atLimit = alerts.some((a) => a.thresholdPct >= 100);
  return (
    <Callout tone={atLimit ? 'danger' : 'warning'} icon={AlertTriangle} className="mb-4" title={t('quota.alerts.title')}>
      <ul className="space-y-1" data-testid="quota-alerts">
        {alerts.map((a) => (
          <li key={`${a.metric}-${a.thresholdPct}`} data-metric={a.metric} data-threshold={a.thresholdPct}>
            {t('quota.alerts.row', {
              metric: featureName(a.metric),
              pct: a.thresholdPct,
              // storage: whole GB rounded up (§11.9.8), said as such
              usage: a.metric === 'storage_gb' ? t('p10.storage.upTo', { n: fmt(a.usage) }) : fmt(a.usage),
              limit: a.metric === 'storage_gb' ? t('p10.storage.gb', { n: fmt(a.limit) }) : fmt(a.limit),
              date: fmtDate(a.createdAt),
            })}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs">{audience === 'org' ? t('quota.alerts.orgHint') : t('quota.alerts.platformHint')}</p>
    </Callout>
  );
}
