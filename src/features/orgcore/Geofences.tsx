/**
 * OA-08 Geofences (PHASE7_CONTRACT §11.4; navigation `org-geofences`): the organization's geofences, paged and
 * searchable — territory and customer fences, circle or polygon, active or not — with a link to the territory map.
 * Fences linked to a territory node follow the caller's node scope; unlinked ones are organization-wide.
 */
import { useState } from 'react';
import { Link } from 'react-router';
import { CircleDot } from 'lucide-react';
import { t } from '@/i18n';
import { useTerm } from '@/hooks';
import { Badge, Card, DataTable, EmptyState, Input, PageHeader, Select, type Column } from '@/components/ui';
import { ErrorState, LoadingState, Pager } from '@/features/platform/ui';
import { DeniedState } from '@/features/rbac/ui';
import { useStudioCached } from '@/features/studio/hooks';
import { geofencesApi } from './api';
import type { Geofence } from './schemas';
import { useP7 } from './ui';

const PAGE_SIZE = 50;

export default function GeofencesPage() {
  const p = useP7();
  const term = useTerm();
  const [search, setSearch] = useState('');
  const [active, setActive] = useState<'' | 'true' | 'false'>('');
  const [page, setPage] = useState(1);
  const res = useStudioCached(`p7-geofences:${search}|${active}|${page}`, () => geofencesApi.list({ search: search || undefined, active: active || undefined, page, pageSize: PAGE_SIZE }), p.geofenceView);
  if (!p.geofenceView) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'geofence.record.view' } }} />;
  const cols: Column<Geofence>[] = [
    { key: 'code', header: t('p7.code'), cell: (g) => <span className="font-mono text-[13px]">{g.code}</span> },
    { key: 'name', header: t('p7.name'), cell: (g) => <span className="font-medium text-ink-1">{g.name}</span> },
    { key: 'shape', header: t('p7.fence.kind'), cell: (g) => (g.shape === 'CIRCLE' ? t('p7.fence.circleOf', { m: Math.round(g.radiusM ?? 0) }) : t('p7.fence.polygon')) },
    {
      key: 'target',
      header: t('p7.fence.target'),
      cell: (g) =>
        g.customerId ? (
          <Link to={`/org/customers/${g.customerId}`} className="text-brand-700 hover:underline">
            {term.customer}
          </Link>
        ) : g.territoryNodeId ? (
          term.territory
        ) : (
          t('p7.fence.orgWide')
        ),
    },
    { key: 'active', header: t('p7.status'), cell: (g) => (g.active ? <Badge tone="green">{t('p7.active')}</Badge> : <Badge>{t('p7.inactive')}</Badge>) },
    {
      key: 'open',
      header: <span className="sr-only">{t('p7.actions')}</span>,
      sortable: false,
      cell: (g) =>
        g.territoryNodeId ? (
          <Link to={`/org/territories/map?node=${g.territoryNodeId}`} className="text-[13px] font-medium text-brand-700 hover:underline" aria-label={t('p7.fence.openOnMap', { name: g.name })}>
            {t('p7.fence.onMap')}
          </Link>
        ) : null,
    },
  ];
  return (
    <>
      <PageHeader icon={CircleDot} title={t('p7.nav.geofences')} description={t('p7.fence.subtitle')} breadcrumbs={[{ label: term.territories, to: '/org/territories' }, { label: t('p7.nav.geofences') }]} />
      <div className="mb-3 flex flex-wrap gap-2">
        <Input
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          placeholder={t('p7.fence.search')}
          aria-label={t('p7.fence.search')}
          className="max-w-xs"
          data-testid="p7-geofences-search"
        />
        <Select
          value={active}
          onChange={(v) => {
            setActive(v as '' | 'true' | 'false');
            setPage(1);
          }}
          options={[
            { value: '', label: t('p7.fence.allStates') },
            { value: 'true', label: t('p7.active') },
            { value: 'false', label: t('p7.inactive') },
          ]}
          aria-label={t('p7.status')}
          data-testid="p7-geofences-active"
        />
      </div>
      <Card padded={false}>
        {res.error && !res.data ? (
          <ErrorState error={res.error} onRetry={res.reload} />
        ) : !res.data ? (
          <LoadingState />
        ) : res.data.rows.length === 0 ? (
          <EmptyState compact icon={CircleDot} title={t('p7.fence.none')} description={t('p7.fence.noneHint')} />
        ) : (
          <div data-testid="p7-geofences">
            <DataTable rows={res.data.rows} columns={cols} rowKey={(g) => g.id} />
            <Pager page={page} pageSize={res.data.pageSize} total={res.data.total} hasMore={res.data.hasMore} onPage={setPage} />
          </div>
        )}
      </Card>
    </>
  );
}
