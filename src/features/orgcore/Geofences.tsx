/**
 * OA-08 Geofences (PHASE7_CONTRACT §11.4; navigation `org-geofences`): the organization's geofences, paged and
 * searchable — territory and customer fences, circle or polygon, active or not — with a link to the territory map.
 * Fences linked to a territory node follow the caller's node scope; unlinked ones are organization-wide.
 *
 * UI review fixes: the target column names the customer / territory (looked up for the page's ids), the search is
 * debounced and the search / state / page live in the URL, "Add geofence" leads to the territory map (where circles and
 * areas are drawn), and deleting shows what changes first. The list is server-paged, so columns do not sort locally.
 */
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { CircleDot, Plus, Trash2 } from 'lucide-react';
import { t } from '@/i18n';
import { useTerm } from '@/hooks';
import { Badge, Button, Card, DataTable, EmptyState, Input, PageHeader, Select, type Column } from '@/components/ui';
import { ErrorState, LoadingState, Pager, useDebounced, useUrlPage } from '@/features/platform/ui';
import { DeniedState } from '@/features/rbac/ui';
import { useStudioCached } from '@/features/studio/hooks';
import { hierarchyApi } from '@/features/hierarchy/api';
import { customersApi, geofencesApi } from './api';
import type { Geofence } from './schemas';
import { FenceDeleteDialog } from './TerritoryMap';
import { useOrgFormat, useP7 } from './ui';

const PAGE_SIZE = 50;

/** Names of the customers / territory nodes a page of geofences points at (ids outside the caller's scope stay unnamed). */
function useTargetNames(rows: Geofence[] | undefined, canCustomers: boolean) {
  const cust = [...new Set((rows ?? []).map((g) => g.customerId).filter((x): x is string => Boolean(x)))].sort();
  const nodes = [...new Set((rows ?? []).map((g) => g.territoryNodeId).filter((x): x is string => Boolean(x)))].sort();
  const res = useStudioCached(
    `p7-fence-targets:${cust.join(',')}|${nodes.join(',')}`,
    async () => {
      const named = async (ids: string[], get: (id: string) => Promise<{ name: string }>) =>
        (await Promise.allSettled(ids.map((id) => get(id).then((x) => [id, x.name] as const)))).flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
      const [c, n] = await Promise.all([canCustomers ? named(cust, (id) => customersApi.get(id)) : Promise.resolve([]), named(nodes, (id) => hierarchyApi.node(id))]);
      return new Map<string, string>([...c, ...n]);
    },
    Boolean(rows),
  );
  return res.data ?? new Map<string, string>();
}

export default function GeofencesPage() {
  const p = useP7();
  const term = useTerm();
  const fmt = useOrgFormat();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [page, setPage] = useUrlPage();
  const [search, setSearch] = useState(params.get('q') ?? '');
  const dq = useDebounced(search.trim(), 300);
  const active = (params.get('active') ?? '') as '' | 'true' | 'false';
  const setQuery = (k: string, v: string) =>
    setParams(
      (prev) => {
        const n = new URLSearchParams(prev);
        if (v) n.set(k, v);
        else n.delete(k);
        n.delete('page');
        return n;
      },
      { replace: true },
    );
  const [deleting, setDeleting] = useState<Geofence | null>(null);
  const res = useStudioCached(`p7-geofences:${dq}|${active}|${page}`, () => geofencesApi.list({ search: dq || undefined, active: active || undefined, page, pageSize: PAGE_SIZE }), p.geofenceView);
  const names = useTargetNames(res.data?.rows, p.customerView);
  if (!p.geofenceView) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'geofence.record.view' } }} />;
  const targetName = (g: Geofence) => (g.customerId ? (names.get(g.customerId) ?? null) : g.territoryNodeId ? (names.get(g.territoryNodeId) ?? null) : null);
  const cols: Column<Geofence>[] = [
    { key: 'code', header: t('p7.code'), cell: (g) => <span className="font-mono text-[13px]">{g.code}</span> },
    { key: 'name', header: t('p7.name'), cell: (g) => <span className="font-medium text-ink-1">{g.name}</span> },
    { key: 'shape', header: t('p7.fence.kind'), cell: (g) => (g.shape === 'CIRCLE' ? t('p7map.fence.circleOfText', { r: fmt.distance(g.radiusM ?? 0) }) : t('p7.fence.polygon')) },
    {
      key: 'target',
      header: t('p7.fence.target'),
      cell: (g) =>
        g.customerId ? (
          <Link to={`/org/customers/${g.customerId}`} className="text-brand-700 underline underline-offset-2" data-testid="p7-fence-target">
            {t('p7map.fence.targetCustomer', { name: targetName(g) ?? t('p7map.fence.targetHidden') })}
          </Link>
        ) : g.territoryNodeId ? (
          <span data-testid="p7-fence-target">{t('p7map.fence.targetTerritory', { name: targetName(g) ?? t('p7map.fence.targetHidden') })}</span>
        ) : (
          t('p7.fence.orgWide')
        ),
    },
    { key: 'active', header: t('p7.status'), cell: (g) => (g.active ? <Badge tone="green">{t('p7.active')}</Badge> : <Badge>{t('p7.inactive')}</Badge>) },
    {
      key: 'open',
      header: <span className="sr-only">{t('p7.actions')}</span>,
      cell: (g) => (
        <span className="flex items-center justify-end gap-2">
          {g.territoryNodeId && (
            <Link to={`/org/territories/map?node=${g.territoryNodeId}`} className="text-[13px] font-medium text-brand-700 underline underline-offset-2" aria-label={t('p7.fence.openOnMap', { name: g.name })}>
              {t('p7.fence.onMap')}
            </Link>
          )}
          {p.geofenceManage && <Button size="xs" variant="ghost" icon={Trash2} onClick={() => setDeleting(g)} aria-label={t('p7.fence.deleteOf', { name: g.name })} data-testid={`p7-geofence-delete-${g.code}`} />}
        </span>
      ),
    },
  ];
  return (
    <>
      <PageHeader
        icon={CircleDot}
        title={t('p7.nav.geofences')}
        description={t('p7.fence.subtitle')}
        breadcrumbs={[{ label: term.territories, to: '/org/territories' }, { label: t('p7.nav.geofences') }]}
        actions={
          p.geofenceManage && (
            <Button variant="primary" icon={Plus} onClick={() => navigate('/org/territories/map')} title={t('p7map.fence.addHint')} data-testid="p7-geofences-add">
              {t('p7map.fence.add')}
            </Button>
          )
        }
      />
      {p.geofenceManage && <p className="mb-2 text-xs text-ink-3">{t('p7map.fence.addHint')}</p>}
      <div className="mb-3 flex flex-wrap gap-2">
        <Input
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setQuery('q', e.target.value.trim());
          }}
          placeholder={t('p7.fence.search')}
          aria-label={t('p7.fence.search')}
          className="max-w-xs"
          data-testid="p7-geofences-search"
        />
        <Select
          value={active}
          onChange={(v) => setQuery('active', v)}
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
            <DataTable rows={res.data.rows} columns={cols} rowKey={(g) => g.id} pageSize={PAGE_SIZE} sortMode="none" />
            <Pager page={page} pageSize={res.data.pageSize} total={res.data.total} hasMore={res.data.hasMore} onPage={setPage} />
          </div>
        )}
      </Card>
      <FenceDeleteDialog fence={deleting} open={Boolean(deleting)} targetName={deleting ? targetName(deleting) : null} onClose={() => setDeleting(null)} />
    </>
  );
}
