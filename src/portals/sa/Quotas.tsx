import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { RotateCcw, Save, ShieldCheck } from 'lucide-react';
import type { HierarchyQuota, TenantLimits, TreeKey } from '@/types';
import { activeLevels, levelUsage } from '@/lib/hierarchy';
import { fmtNumber } from '@/lib/format';
import { mutatePlatform, usePlatform } from '@/store/platform';
import { useWorkspace } from '@/store/workspaces';
import { toast } from '@/store/toast';
import { Button, Callout, Card, CardHeader, Field, NumberInput, PageHeader, Panel, QuotaMeter, Select, StatusBadge } from '@/components/ui';
import { QuotaEditor, TREE_TITLE, normalizeQuotas, quotaViolations } from '@/features/sa/QuotaEditor';
import { TenantLogo } from '@/features/sa/shared';

export default function QuotasPage() {
  const tenants = usePlatform((s) => s.tenants);
  const [params, setParams] = useSearchParams();
  const selectable = tenants.filter((t) => t.status !== 'ARCHIVED');
  const tenantId = params.get('tenant') ?? selectable[0]?.id ?? '';
  const tenant = tenants.find((t) => t.id === tenantId);

  return (
    <>
      <PageHeader
        title="Hierarchy & user quotas"
        description="Set how deep each tenant's hierarchy may go and how many users and child nodes each level may hold. Tenant admins build their hierarchy freely inside these limits."
        actions={
          <Select
            value={tenantId}
            onChange={(v) => setParams({ tenant: v })}
            options={selectable.map((t) => ({ value: t.id, label: `${t.name} (${t.code})` }))}
            className="w-72 max-w-full"
          />
        }
      />
      {tenant ? <QuotaForm key={tenant.id} tenantId={tenant.id} /> : <Callout tone="info">Select a tenant.</Callout>}
    </>
  );
}

function QuotaForm({ tenantId }: { tenantId: string }) {
  const tenant = usePlatform((s) => s.tenants.find((t) => t.id === tenantId))!;
  const plan = usePlatform((s) => s.plans.find((p) => p.id === tenant.planId));
  const ws = useWorkspace(tenantId);
  const [maxLevels, setMaxLevels] = useState(tenant.maxHierarchyLevels);
  const [quotas, setQuotas] = useState<HierarchyQuota[]>(() => normalizeQuotas(tenant.quotas, tenant.maxHierarchyLevels));
  const [limits, setLimits] = useState<TenantLimits>(tenant.limits);

  const reset = () => {
    setMaxLevels(tenant.maxHierarchyLevels);
    setQuotas(normalizeQuotas(tenant.quotas, tenant.maxHierarchyLevels));
    setLimits(tenant.limits);
  };
  useEffect(reset, [tenant.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const usage = useMemo(() => ({ ORG_REPORTING: levelUsage(ws, { ...tenant, quotas }, 'ORG_REPORTING'), TERRITORY: levelUsage(ws, { ...tenant, quotas }, 'TERRITORY') }), [ws, tenant, quotas]);
  const counts = useMemo(
    () => ({
      employees: ws.employees.filter((e) => e.status !== 'INACTIVE').length,
      entities: ws.entities.filter((e) => !e.isSystem && e.isActive).length,
      workflows: ws.workflows.filter((w) => !w.isCore).length,
      orgLevels: activeLevels(ws, 'ORG_REPORTING').length,
      terrLevels: activeLevels(ws, 'TERRITORY').length,
    }),
    [ws],
  );

  const violations = useMemo(() => {
    const v = quotaViolations(normalizeQuotas(quotas, maxLevels), usage, maxLevels);
    if (limits.maxUsers !== null && limits.maxUsers < counts.employees) v.push(`Max users ${limits.maxUsers} is below the ${counts.employees} users already provisioned.`);
    if (limits.maxEntities !== null && limits.maxEntities < counts.entities) v.push(`Max entities ${limits.maxEntities} is below the ${counts.entities} custom entities in use.`);
    if (limits.maxWorkflows !== null && limits.maxWorkflows < counts.workflows) v.push(`Max workflows ${limits.maxWorkflows} is below the ${counts.workflows} custom workflows in use.`);
    if (limits.storageGb < tenant.usage.storageGb) v.push(`Storage ${limits.storageGb} GB is below the ${tenant.usage.storageGb} GB already used.`);
    return v;
  }, [quotas, maxLevels, usage, limits, counts, tenant.usage.storageGb]);

  const dirty = maxLevels !== tenant.maxHierarchyLevels || JSON.stringify(normalizeQuotas(quotas, maxLevels)) !== JSON.stringify(normalizeQuotas(tenant.quotas, tenant.maxHierarchyLevels)) || JSON.stringify(limits) !== JSON.stringify(tenant.limits);

  const save = () => {
    if (violations.length) return;
    const next = normalizeQuotas(quotas, maxLevels);
    const changed = next.filter((q) => {
      const o = tenant.quotas.find((x) => x.treeKey === q.treeKey && x.levelNo === q.levelNo);
      return !o || o.maxUsersInLevel !== q.maxUsersInLevel || o.maxUsersPerNode !== q.maxUsersPerNode || o.maxChildNodes !== q.maxChildNodes;
    });
    const ok = mutatePlatform(
      (d) => {
        const t = d.tenants.find((x) => x.id === tenantId)!;
        t.maxHierarchyLevels = maxLevels;
        t.quotas = next;
        t.limits = limits;
        t.updatedAt = new Date().toISOString();
      },
      {
        module: 'Quotas',
        action: 'quota.updated',
        target: tenant.name,
        tenantId,
        before: { maxHierarchyLevels: tenant.maxHierarchyLevels, limits: tenant.limits, levels: changed.map((q) => tenant.quotas.find((x) => x.treeKey === q.treeKey && x.levelNo === q.levelNo) ?? null) },
        after: { maxHierarchyLevels: maxLevels, limits, levels: changed },
      },
    );
    if (ok) toast.success('Quotas saved', `${tenant.name}'s hierarchy engine now enforces the new limits.`);
  };

  const setLimit = (k: keyof TenantLimits, v: number | null) => setLimits((l) => ({ ...l, [k]: k === 'storageGb' || k === 'apiCallsPerMonth' ? (v ?? 0) : v }));

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-center gap-3">
          <TenantLogo tenant={tenant} size="lg" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[15px] font-semibold">{tenant.name}</span>
              <StatusBadge status={tenant.status} />
            </div>
            <div className="text-xs text-ink-3">
              {plan?.name} plan default: {plan?.defaults.maxHierarchyLevels} levels · {plan?.defaults.maxUsers ?? 'unlimited'} users · Active levels now: {counts.orgLevels} reporting, {counts.terrLevels} territory
            </div>
          </div>
          <div className="flex gap-2">
            <Button icon={RotateCcw} disabled={!dirty} onClick={reset}>
              Discard
            </Button>
            <Button variant="primary" icon={Save} disabled={!dirty || violations.length > 0} onClick={save}>
              Save limits
            </Button>
          </div>
        </div>
      </Card>

      {violations.length > 0 && (
        <Callout tone="danger" title="Limits below current usage can't be saved">
          <ul className="list-disc pl-4">
            {violations.map((v) => (
              <li key={v}>{v}</li>
            ))}
          </ul>
        </Callout>
      )}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-1">
          <CardHeader title="Hierarchy depth" icon={ShieldCheck} description="Maximum number of levels in each tree (reporting and territory)." />
          <Field label="Max hierarchy levels" hint="Tenant admins can add or insert levels until this limit; collapse/remove never needs approval.">
            <NumberInput
              value={maxLevels}
              min={1}
              max={15}
              onChange={(v) => {
                const n = Math.max(1, Math.min(15, v ?? 1));
                setMaxLevels(n);
                setQuotas((q) => normalizeQuotas(q, n));
              }}
            />
          </Field>
          <div className="mt-3 space-y-2">
            <QuotaMeter used={counts.orgLevels} limit={maxLevels} label="Reporting tree levels" />
            <QuotaMeter used={counts.terrLevels} limit={maxLevels} label="Territory tree levels" />
          </div>
        </Card>
        <Card className="xl:col-span-2">
          <CardHeader title="Subscription & feature limits" description="Empty means unlimited. Usage comes from the tenant workspace." />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <LimitField label="Max users" value={limits.maxUsers} used={counts.employees} onChange={(v) => setLimit('maxUsers', v)} nullable />
            <LimitField label="Storage (GB)" value={limits.storageGb} used={Math.ceil(tenant.usage.storageGb)} onChange={(v) => setLimit('storageGb', v)} />
            <LimitField label="API calls / month" value={limits.apiCallsPerMonth} used={tenant.usage.apiCalls} onChange={(v) => setLimit('apiCallsPerMonth', v)} />
            <LimitField label="Max custom entities" value={limits.maxEntities} used={counts.entities} onChange={(v) => setLimit('maxEntities', v)} nullable />
            <LimitField label="Max custom workflows" value={limits.maxWorkflows} used={counts.workflows} onChange={(v) => setLimit('maxWorkflows', v)} nullable />
          </div>
        </Card>
      </div>

      {(['ORG_REPORTING', 'TERRITORY'] as TreeKey[]).map((tree) => (
        <Panel key={tree} title={TREE_TITLE[tree]} description={tree === 'ORG_REPORTING' ? 'Users are assigned to reporting nodes; per-node limits cap span of control.' : 'Territory nodes hold customers and geography; user limits usually stay unlimited.'}>
          <QuotaEditor tree={tree} quotas={quotas} maxLevels={maxLevels} onChange={setQuotas} usage={usage[tree]} />
        </Panel>
      ))}
    </div>
  );
}

function LimitField({ label, value, used, onChange, nullable }: { label: string; value: number | null; used: number; onChange: (v: number | null) => void; nullable?: boolean }) {
  return (
    <Field label={label} hint={nullable ? 'Empty = unlimited' : undefined}>
      <NumberInput value={value} onChange={(v) => onChange(nullable ? v : (v ?? 0))} min={0} />
      <QuotaMeter used={used} limit={value} label={`In use: ${fmtNumber(used)}`} className="mt-1.5" />
    </Field>
  );
}
