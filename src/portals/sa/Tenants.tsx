import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Download, ExternalLink, Eye, LifeBuoy, MoreHorizontal, Sparkles } from 'lucide-react';
import type { Tenant, TenantStatus } from '@/types';
import { daysBetween, fmtDate, todayISO } from '@/lib/time';
import { downloadText, toCsv } from '@/lib/utils';
import { usePlatform } from '@/store/platform';
import { Button, DataTable, FilterBar, IconButton, Menu, PageHeader, Panel, Progress, SearchInput, Select, StatusBadge, Tabs, type Column, type MenuItem } from '@/components/ui';
import { STATUS_ORDER, StartSupportDialog, StatusChangeDialog, TenantCell, TRANSITIONS, openOrgPortal } from '@/features/sa/shared';

export default function TenantsPage() {
  const { tenants, plans, blueprints } = usePlatform();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') ?? 'ALL') as TenantStatus | 'ALL';
  const [q, setQ] = useState('');
  const [plan, setPlan] = useState('');
  const [industry, setIndustry] = useState('');
  const [statusDlg, setStatusDlg] = useState<{ tenant: Tenant; to: TenantStatus } | null>(null);
  const [supportFor, setSupportFor] = useState<string | null>(null);
  const today = todayISO();

  const industries = useMemo(() => [...new Set(tenants.map((t) => t.industry))].sort(), [tenants]);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return tenants.filter(
      (t) =>
        (tab === 'ALL' || t.status === tab) &&
        (!plan || t.planId === plan) &&
        (!industry || t.industry === industry) &&
        (!s || [t.name, t.code, t.legalName, t.orgAdmin.email, t.orgAdmin.name].some((v) => v.toLowerCase().includes(s))),
    );
  }, [tenants, tab, plan, industry, q]);

  const actions = (t: Tenant): MenuItem[] => [
    { label: 'Open details', icon: Eye, onClick: () => navigate(`/sa/tenants/${t.id}`) },
    { label: 'Open org portal', icon: ExternalLink, disabled: t.status === 'ARCHIVED', onClick: () => openOrgPortal(t.id, navigate) },
    { label: 'Start support session', icon: LifeBuoy, onClick: () => setSupportFor(t.id) },
    ...(TRANSITIONS[t.status].length ? [{ divider: true, label: '' } as MenuItem] : []),
    ...TRANSITIONS[t.status].map<MenuItem>((tr) => ({ label: tr.label, icon: tr.icon, danger: tr.danger, onClick: () => setStatusDlg({ tenant: t, to: tr.to }) })),
  ];

  const columns: Column<Tenant>[] = [
    { key: 'name', header: 'Organization', cell: (t) => <TenantCell tenant={t} />, sortValue: (t) => t.name },
    {
      key: 'industry',
      header: 'Industry · blueprint',
      cell: (t) => (
        <div className="min-w-0">
          <div className="truncate">{t.industry}</div>
          <div className="truncate text-xs text-ink-3">{t.blueprintCode ? (blueprints.find((b) => b.code === t.blueprintCode)?.name ?? t.blueprintCode) : 'Blank configuration'}</div>
        </div>
      ),
      sortValue: (t) => t.industry,
      hideBelow: 'md',
    },
    {
      key: 'plan',
      header: 'Plan',
      cell: (t) => (
        <div>
          <div>{plans.find((p) => p.id === t.planId)?.name ?? t.planId}</div>
          <div className="text-xs text-ink-3">{t.billingCycle === 'ANNUAL' ? 'Annual' : 'Monthly'}</div>
        </div>
      ),
      sortValue: (t) => t.planId,
    },
    { key: 'status', header: 'Status', cell: (t) => <StatusBadge status={t.status} />, sortValue: (t) => STATUS_ORDER.indexOf(t.status) },
    {
      key: 'users',
      header: 'Licences',
      cell: (t) => (
        <div className="w-28">
          <div className="text-xs tabular">
            {t.usage.activeUsers} / {t.limits.maxUsers ?? '∞'}
          </div>
          {t.limits.maxUsers ? <Progress value={t.usage.activeUsers} max={t.limits.maxUsers} auto size="sm" className="mt-1" /> : null}
        </div>
      ),
      sortValue: (t) => t.usage.activeUsers,
      hideBelow: 'sm',
    },
    {
      key: 'renewal',
      header: 'Trial / renewal',
      cell: (t) => {
        const d = t.status === 'TRIAL' ? t.trialEndsAt : t.subscriptionEnd;
        const n = d ? daysBetween(today, d) : null;
        return (
          <div>
            <div>{fmtDate(d)}</div>
            <div className={n !== null && n < 0 ? 'text-xs text-red-700' : n !== null && n <= 7 ? 'text-xs text-amber-700' : 'text-xs text-ink-3'}>
              {t.status === 'ARCHIVED' ? 'closed' : n === null ? '' : n < 0 ? `${-n} days ago` : `in ${n} days`}
            </div>
          </div>
        );
      },
      sortValue: (t) => (t.status === 'TRIAL' ? t.trialEndsAt : t.subscriptionEnd) ?? '',
      hideBelow: 'lg',
    },
    { key: 'cfg', header: 'Config', cell: (t) => <span className="font-mono text-xs text-ink-2">v{t.configVersion}</span>, sortValue: (t) => t.configVersion, hideBelow: 'xl' },
    { key: 'created', header: 'Onboarded', cell: (t) => fmtDate(t.createdAt), sortValue: (t) => t.createdAt, hideBelow: 'xl' },
    {
      key: 'actions',
      header: '',
      sortable: false,
      align: 'right',
      cell: (t) => (
        <span onClick={(e) => e.stopPropagation()}>
          <Menu items={actions(t)} trigger={(p) => <IconButton icon={MoreHorizontal} label={`Actions for ${t.name}`} size="sm" {...p} />} />
        </span>
      ),
    },
  ];

  const counts = (s: TenantStatus | 'ALL') => (s === 'ALL' ? tenants.length : tenants.filter((t) => t.status === s).length);

  const exportCsv = () => {
    downloadText(
      `tenants-${today}.csv`,
      toCsv(
        rows.map((t) => ({ code: t.code, name: t.name, legalName: t.legalName, industry: t.industry, plan: t.planId, cycle: t.billingCycle, status: t.status, users: t.usage.activeUsers, maxUsers: t.limits.maxUsers ?? 'unlimited', subscriptionEnd: t.subscriptionEnd, trialEndsAt: t.trialEndsAt ?? '', orgAdmin: t.orgAdmin.email, configVersion: t.configVersion })),
      ),
      'text/csv',
    );
  };

  return (
    <>
      <PageHeader
        title="Organizations"
        description="Every tenant on the platform with its lifecycle status, plan and licence usage."
        actions={
          <>
            <Button icon={Download} onClick={exportCsv}>
              Export CSV
            </Button>
            <Button variant="primary" icon={Sparkles} onClick={() => navigate('/sa/tenants/new')}>
              Onboard tenant
            </Button>
          </>
        }
      />
      <Panel>
        <div className="px-4 pt-1">
          <Tabs
            value={tab}
            onChange={(k) => setParams(k === 'ALL' ? {} : { tab: k })}
            items={(['ALL', ...STATUS_ORDER] as const).map((s) => ({ key: s, label: s === 'ALL' ? 'All' : s.charAt(0) + s.slice(1).toLowerCase(), count: counts(s) }))}
          />
        </div>
        <FilterBar className="px-4 py-3">
          <SearchInput value={q} onChange={setQ} placeholder="Search name, code or admin email" className="w-full sm:w-72" />
          <Select value={plan} onChange={setPlan} placeholder="All plans" options={plans.map((p) => ({ value: p.id, label: p.name }))} className="w-full sm:w-40" />
          <Select value={industry} onChange={setIndustry} placeholder="All industries" options={industries} className="w-full sm:w-56" />
        </FilterBar>
        <DataTable rows={rows} columns={columns} rowKey={(t) => t.id} onRowClick={(t) => navigate(`/sa/tenants/${t.id}`)} initialSort={{ key: 'name', dir: 'asc' }} emptyTitle="No organizations match these filters" />
      </Panel>
      <StatusChangeDialog tenant={statusDlg?.tenant ?? null} to={statusDlg?.to ?? null} onClose={() => setStatusDlg(null)} />
      <StartSupportDialog open={Boolean(supportFor)} tenantId={supportFor ?? undefined} onClose={() => setSupportFor(null)} />
    </>
  );
}
