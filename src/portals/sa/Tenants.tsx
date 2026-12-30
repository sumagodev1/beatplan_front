/**
 * Super Admin → Organization directory (J.2 SA-3, GET /platform/tenants): server-side search, filters, sort and
 * pagination. Rows open the organization detail.
 */
import { useNavigate, useSearchParams } from 'react-router';
import { Building2, Plus } from 'lucide-react';
import { useAsync } from '@/auth/hooks';
import { t, tn } from '@/i18n';
import { fmtDate } from '@/lib/time';
import { DataTable, EmptyState, FilterBar, PageHeader, Panel, SearchInput, Select } from '@/components/ui';
import { platformApi, type TenantListQuery } from '@/features/platform/api';
import { codeLabel } from '@/features/platform/errors';
import { ErrorState, ExportButton, PaymentBadge, Pager, TenantStatusBadge, WriteButton, usePaged, useUrlPage, useUrlText } from '@/features/platform/ui';
import { TENANT_STATUSES, type TenantListRow } from '@/features/platform/schemas';

type Sort = NonNullable<TenantListQuery['sort']>;

export default function TenantsPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [search, setSearch, q] = useUrlText('q');
  const status = params.get('status') ?? '';
  const planKey = params.get('plan') ?? '';
  const sort = (params.get('sort') as Sort) || 'createdAt';
  const order = params.get('order') === 'asc' ? 'asc' : 'desc';
  const update = (patch: Record<string, string>) =>
    setParams(
      (prev) => {
        const n = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(patch)) {
          if (v) n.set(k, v);
          else n.delete(k);
        }
        n.delete('page');
        return n;
      },
      { replace: true },
    );
  const setParam = (k: string, v: string) => update({ [k]: v });
  const plans = useAsync(() => platformApi.plans(), []);
  const list = usePaged((page) => platformApi.tenants({ search: q || undefined, status: status || undefined, planKey: planKey || undefined, sort, order, page }), [q, status, planKey, sort, order], useUrlPage());

  return (
    <>
      <PageHeader
        title={t('sa.tenants.title')}
        icon={Building2}
        description={t('sa.tenants.description')}
        actions={
          <>
            <ExportButton testId="tenants-export" fileName="organizations.csv" onExport={() => platformApi.exportTenants({ search: q || undefined, status: status || undefined, planKey: planKey || undefined, sort, order })} />
            <WriteButton variant="primary" icon={Plus} onClick={() => navigate('/sa/tenants/new')} data-testid="tenants-onboard">
              {t('sa.tenants.onboard')}
            </WriteButton>
          </>
        }
      />
      <Panel
        title={list.data ? tn('sa.tenants.count', list.data.total) : t('sa.tenants.title')}
        bodyClassName="p-0"
        actions={
          <FilterBar>
            <SearchInput value={search} onChange={setSearch} placeholder={t('sa.tenants.search')} className="w-full sm:w-56" />
            <Select selectSize="sm" aria-label={t('p.col.status')} value={status} onChange={(v) => setParam('status', v)} placeholder={t('sa.tenants.anyStatus')} options={TENANT_STATUSES.map((s) => ({ value: s, label: codeLabel('p.status', s) }))} className="w-36" />
            <Select selectSize="sm" aria-label={t('p.col.plan')} value={planKey} onChange={(v) => setParam('plan', v)} placeholder={t('sa.tenants.anyPlan')} options={(plans.data ?? []).map((p) => ({ value: p.key, label: p.name }))} className="w-36" />
            <Select
              selectSize="sm"
              aria-label={t('sa.tenants.sort')}
              value={`${sort}:${order}`}
              onChange={(v) => {
                const [s, o] = v.split(':');
                update({ sort: s, order: o });
              }}
              options={[
                { value: 'createdAt:desc', label: t('sa.tenants.sort.newest') },
                { value: 'createdAt:asc', label: t('sa.tenants.sort.oldest') },
                { value: 'name:asc', label: t('sa.tenants.sort.name') },
                { value: 'code:asc', label: t('sa.tenants.sort.code') },
                { value: 'status:asc', label: t('sa.tenants.sort.status') },
              ]}
              className="w-40"
            />
          </FilterBar>
        }
        footer={list.data ? <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} className="px-0 py-0" /> : undefined}
      >
        {list.error ? (
          <ErrorState error={list.error} onRetry={list.reload} />
        ) : (
          <DataTable<TenantListRow>
            rows={list.data?.rows ?? []}
            rowKey={(r) => r.id}
            onRowClick={(r) => navigate(`/sa/tenants/${r.id}`)}
            rowLabel={(r) => t('sa.tenants.open', { name: r.name })}
            pageSize={100}
            empty={list.loading ? <EmptyState title={t('common.loading')} compact /> : <EmptyState icon={Building2} title={q || status || planKey ? t('sa.tenants.noMatch') : t('sa.tenants.empty')} compact />}
            columns={[
              {
                key: 'name',
                header: t('p.col.org'),
                cell: (r) => (
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-brand-700">{r.name}</span>
                    <span className="block font-mono text-xs text-ink-3">{r.code}</span>
                  </span>
                ),
                sortable: false,
              },
              { key: 'status', header: t('p.col.status'), cell: (r) => <TenantStatusBadge status={r.status} />, sortable: false },
              { key: 'plan', header: t('p.col.plan'), cell: (r) => (r.subscription ? `${r.subscription.planName} · ${codeLabel('p.cycle', r.subscription.billingCycle)}` : '—'), sortable: false, hideBelow: 'md' },
              { key: 'end', header: t('p.col.endDate'), cell: (r) => fmtDate(r.subscription?.endDate), sortable: false, hideBelow: 'lg' },
              { key: 'pay', header: t('p.col.payment'), cell: (r) => (r.subscription ? <PaymentBadge status={r.subscription.paymentStatus} /> : '—'), sortable: false, hideBelow: 'lg' },
              { key: 'industry', header: t('p.col.industry'), cell: (r) => r.industry ?? '—', sortable: false, hideBelow: 'xl' },
              { key: 'levels', header: t('p.col.levels'), cell: (r) => r.maxHierarchyLevels, align: 'right', sortable: false, hideBelow: 'xl' },
              { key: 'created', header: t('p.col.created'), cell: (r) => fmtDate(r.createdAt), sortable: false, hideBelow: 'md' },
            ]}
          />
        )}
      </Panel>
    </>
  );
}
