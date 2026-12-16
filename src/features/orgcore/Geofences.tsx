/**
 * OA-08 Geofences (PHASE7_CONTRACT §3; navigation `org-geofences`): every geofence of the organization in one list —
 * territory and customer fences, circle or polygon, active or not — with a link to edit it on the territory map.
 */
import { Link } from 'react-router';
import { CircleDot } from 'lucide-react';
import { t } from '@/i18n';
import { useTerm } from '@/hooks';
import { Badge, Card, DataTable, EmptyState, PageHeader, type Column } from '@/components/ui';
import { ErrorState, LoadingState } from '@/features/platform/ui';
import { DeniedState } from '@/features/rbac/ui';
import { useStudioCached } from '@/features/studio/hooks';
import { geofencesApi } from './api';
import type { Geofence } from './schemas';
import { useP7 } from './ui';

export default function GeofencesPage() {
  const p = useP7();
  const term = useTerm();
  const res = useStudioCached('p7-geofences-all', () => geofencesApi.list(), p.geofenceView);
  if (!p.geofenceView) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'geofence.record.view' } }} />;
  const cols: Column<Geofence>[] = [
    { key: 'name', header: t('p7.name'), cell: (g) => <span className="font-medium text-ink-1">{g.name}</span> },
    { key: 'kind', header: t('p7.fence.kind'), cell: (g) => (g.kind === 'CIRCLE' ? t('p7.fence.circleOf', { m: Math.round(g.radiusM ?? 0) }) : t('p7.fence.polygon')) },
    { key: 'target', header: t('p7.fence.target'), cell: (g) => (g.customerId ? <Link to={`/org/customers/${g.customerId}`} className="text-brand-700 hover:underline">{g.targetName ?? term.customer}</Link> : (g.targetName ?? '—')) },
    { key: 'active', header: t('p7.status'), cell: (g) => (g.active ? <Badge tone="green">{t('p7.active')}</Badge> : <Badge>{t('p7.inactive')}</Badge>) },
    {
      key: 'open',
      header: <span className="sr-only">{t('p7.actions')}</span>,
      sortable: false,
      cell: (g) => (g.nodeId ? <Link to={`/org/territories/map?node=${g.nodeId}`} className="text-[13px] font-medium text-brand-700 hover:underline" aria-label={t('p7.fence.openOnMap', { name: g.name })}>{t('p7.fence.onMap')}</Link> : null),
    },
  ];
  return (
    <>
      <PageHeader icon={CircleDot} title={t('p7.nav.geofences')} description={t('p7.fence.subtitle')} breadcrumbs={[{ label: term.territories, to: '/org/territories' }, { label: t('p7.nav.geofences') }]} />
      <Card padded={false}>
        {res.error && !res.data ? (
          <ErrorState error={res.error} onRetry={res.reload} />
        ) : !res.data ? (
          <LoadingState />
        ) : res.data.length === 0 ? (
          <EmptyState compact icon={CircleDot} title={t('p7.fence.none')} description={t('p7.fence.noneHint')} />
        ) : (
          <div data-testid="p7-geofences">
            <DataTable rows={res.data} columns={cols} rowKey={(g) => g.id} />
          </div>
        )}
      </Card>
    </>
  );
}
