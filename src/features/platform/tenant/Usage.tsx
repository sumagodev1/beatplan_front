/** Organization detail → usage (GET /platform/tenants/:id/usage): current usage and metered days (default last 30). */
import { useState } from 'react';
import { useAsync } from '@/auth/hooks';
import { t } from '@/i18n';
import { fmtShortDate } from '@/lib/time';
import { ChartCard, LineChartX, SERIES } from '@/components/charts';
import { EmptyState, Field, Input } from '@/components/ui';
import { platformApi } from '../api';
import { Async, Metric, fmtGb } from '../ui';

export function UsageTab({ tenantId }: { tenantId: string }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const valid = !from || !to || from <= to;
  const usage = useAsync(valid ? () => platformApi.usage(tenantId, { from: from || undefined, to: to || undefined }) : null, [tenantId, from, to, valid]);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label={t('p.from')}>
          <Input filter type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label={t('p.to')} error={valid ? null : t('v.range')}>
          <Input filter type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
      </div>
      <Async state={usage}>
        {(u) => (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              <Metric label={t('sa.usage.activeUsers')} value={u.current.activeUsers} />
              <Metric label={t('sa.usage.totalUsers')} value={u.current.totalUsers} />
              <Metric label={t('sa.usage.depth')} value={u.current.hierarchyDepthUsed} />
              <Metric label={t('sa.usage.devices')} value={u.current.maxDevicesOfOneUser} />
              <Metric label={t('sa.usage.storage')} value={fmtGb(u.current.storageGb)} />
            </div>
            <ChartCard
              title={t('sa.usage.daily')}
              description={t('sa.usage.dailyHint')}
              table={{
                columns: [t('p.col.date'), t('sa.usage.activeDay'), t('sa.usage.billable'), t('sa.usage.sync')],
                rows: u.days.map((d) => [d.date, d.activeUsersDay, d.activeUsersPeriod, d.syncOperations]),
              }}
            >
              {u.days.length === 0 ? (
                <EmptyState title={t('sa.usage.noDays')} description={t('sa.usage.noDaysBody')} compact />
              ) : (
                <LineChartX
                  data={u.days}
                  xKey="date"
                  xFormat={(v) => fmtShortDate(String(v))}
                  series={[
                    { key: 'activeUsersDay', label: t('sa.usage.activeDay'), color: SERIES[0] },
                    { key: 'activeUsersPeriod', label: t('sa.usage.billable'), color: SERIES[2] },
                  ]}
                />
              )}
            </ChartCard>
          </>
        )}
      </Async>
    </div>
  );
}
