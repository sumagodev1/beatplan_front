/**
 * Organization detail → entitlements (PHASE3_CONTRACT §4): effective modules / limits / features with their source
 * (plan → add-ons → overrides), Super Admin overrides (preflight on lowering, force + remediation plan) and history.
 */
import { useEffect, useMemo, useState } from 'react';
import { RotateCcw, Save } from 'lucide-react';
import { useAsync } from '@/auth/hooks';
import { t } from '@/i18n';
import { fmtDate, fmtDateTime } from '@/lib/time';
import { toast } from '@/store/toast';
import { Badge, Button, Callout, Checkbox, DataTable, Field, NumberInput, Panel, Select, Switch, Textarea } from '@/components/ui';
import { platformApi, type OverrideInput } from '../api';
import { codeLabel, featureName, preflightOf, rememberFeatureLabels } from '../errors';
import type { EntitlementItem, OverridePreflight, PlanPreflight, TenantEntitlements } from '../schemas';
import { Async, ErrorState, Pager, PreflightView, ReasonDialog, limitText, usePaged } from '../ui';

interface Draft {
  enabled?: boolean;
  limit?: number | null;
  remove?: boolean;
}

export function EntitlementsTab({ tenantId, onChanged }: { tenantId: string; onChanged: () => void }) {
  const ent = useAsync(() => platformApi.entitlements(tenantId), [tenantId]);
  const features = useAsync(() => platformApi.features(), []);
  useEffect(() => {
    if (features.data) rememberFeatureLabels(features.data);
  }, [features.data]);
  return (
    <Async state={ent}>
      {(e) => (
        <div className="space-y-4">
          <EntitlementEditor
            data={e}
            onSaved={() => {
              ent.reload();
              onChanged();
            }}
          />
          <EntitlementHistory tenantId={tenantId} version={e.entitlementVersion} keys={e.items.map((i) => i.key)} />
        </div>
      )}
    </Async>
  );
}

function EntitlementEditor({ data, onSaved }: { data: TenantEntitlements; onSaved: () => void }) {
  const [draft, setDraft] = useState<Record<string, Draft>>({});
  const [saving, setSaving] = useState(false);
  const [preflight, setPreflight] = useState<PlanPreflight | OverridePreflight | null>(null);
  const [force, setForce] = useState(false);
  const [remediation, setRemediation] = useState('');
  const overridden = new Set(data.overrides.map((o) => o.featureKey));
  const set = (key: string, d: Draft) => setDraft((x) => ({ ...x, [key]: { ...x[key], ...d } }));
  const dirtyKeys = Object.keys(draft);

  const overrides = useMemo<OverrideInput[]>(
    () =>
      dirtyKeys.map((key) => {
        const d = draft[key];
        const item = data.items.find((i) => i.key === key)!;
        if (d.remove) return { featureKey: key, remove: true };
        if (item.kind === 'LIMIT') return d.limit === null ? { featureKey: key, unlimited: true } : { featureKey: key, limitValue: d.limit ?? item.limit ?? 0 };
        return { featureKey: key, enabled: d.enabled ?? item.enabled };
      }),
    [draft, data.items, dirtyKeys],
  );

  const save = async (reason: string) => {
    try {
      const r = await platformApi.updateOverrides(data.tenantId, { overrides, force: preflight ? force : undefined, remediationPlan: preflight && force ? remediation.trim() : undefined, reason });
      toast.success(t('sa.ent.saved', { n: r.changedKeys.length }));
      setDraft({});
      setPreflight(null);
      setForce(false);
      setRemediation('');
      setSaving(false);
      onSaved();
    } catch (e) {
      const pf = preflightOf(e);
      if (pf) setPreflight(pf);
      throw e;
    }
  };

  const groups: { kind: EntitlementItem['kind']; title: string }[] = [
    { kind: 'MODULE', title: t('sa.ent.modules') },
    { kind: 'LIMIT', title: t('sa.ent.limits') },
    { kind: 'FEATURE', title: t('sa.ent.features') },
  ];

  return (
    <>
      <Callout tone={data.subscriptionActive ? 'info' : 'warning'} title={t('sa.ent.summary', { plan: data.planKey ?? '—', status: codeLabel('p.subStatus', data.subscriptionStatus), v: data.entitlementVersion })}>
        {data.subscriptionActive ? t('sa.ent.resolution') : t('sa.ent.inactive')}
      </Callout>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        {groups.map((g) => (
          <Panel key={g.kind} title={g.title} bodyClassName="p-0">
            <ul className="divide-y divide-line">
              {data.items
                .filter((i) => i.kind === g.kind)
                .map((i) => {
                  const d = draft[i.key];
                  const removing = Boolean(d?.remove);
                  const enabled = d?.enabled ?? i.enabled;
                  const limit = d && 'limit' in d ? d.limit : i.limit;
                  const name = featureName(i.key);
                  return (
                    <li key={i.key} className="px-4 py-2.5 text-[13px]" data-testid={`ent-${i.key}`}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="min-w-0">
                          <span className="block font-medium">{name}</span>
                          <span className="flex flex-wrap items-center gap-1 text-xs text-ink-3">
                            <Badge tone={i.source === 'OVERRIDE' ? 'violet' : i.source === 'ADDON' ? 'sky' : 'neutral'}>{codeLabel('p.source', i.source)}</Badge>
                            {i.used !== null && (
                              <span data-testid={`ent-used-${i.key}`}>
                                {t('sa.ent.used', { used: i.used, limit: limitText(i.limit) })}
                              </span>
                            )}
                          </span>
                        </span>
                        {i.kind === 'LIMIT' ? (
                          <span className="flex items-center gap-2">
                            <Checkbox checked={limit === null} onChange={(v) => set(i.key, { limit: v ? null : (i.limit ?? i.used ?? 0) })} label={t('p.unlimited')} />
                            {limit !== null && (
                              <span className="w-28">
                                <NumberInput value={limit ?? 0} min={0} onChange={(v) => set(i.key, { limit: v ?? 0 })} />
                                <span className="sr-only">{name}</span>
                              </span>
                            )}
                          </span>
                        ) : (
                          <Switch checked={enabled} onChange={(v) => set(i.key, { enabled: v })} label={<span className="sr-only">{name}</span>} />
                        )}
                      </div>
                      {overridden.has(i.key) && (
                        <Button size="xs" variant="link" icon={RotateCcw} onClick={() => set(i.key, { remove: !removing })} className="mt-1">
                          {removing ? t('sa.ent.keepOverride') : t('sa.ent.removeOverride')}
                        </Button>
                      )}
                    </li>
                  );
                })}
            </ul>
          </Panel>
        ))}
      </div>
      <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 rounded-xl border border-line bg-surface px-4 py-2.5 shadow-soft">
        <span className="mr-auto text-[13px] text-ink-3">{dirtyKeys.length ? t('sa.ent.pending', { n: dirtyKeys.length }) : t('sa.ent.noChanges')}</span>
        <Button disabled={!dirtyKeys.length} onClick={() => setDraft({})}>
          {t('p.discard')}
        </Button>
        <Button variant="primary" icon={Save} disabled={!dirtyKeys.length} onClick={() => setSaving(true)}>
          {t('sa.ent.save')}
        </Button>
      </div>
      <ReasonDialog
        open={saving}
        title={t('sa.ent.saveTitle')}
        description={t('sa.ent.saveBody', { keys: dirtyKeys.map(featureName).join(', ') })}
        confirmLabel={t('sa.ent.save')}
        tone={preflight ? 'danger' : 'primary'}
        canConfirm={!preflight || (force && remediation.trim().length >= 10)}
        onClose={() => {
          setSaving(false);
          setPreflight(null);
        }}
        onConfirm={save}
      >
        {preflight && (
          <div className="space-y-2">
            <PreflightView preflight={preflight} />
            <Checkbox checked={force} onChange={setForce} label={t('sa.sub.force')} description={t('sa.sub.forceHint')} />
            {force && (
              <Field label={t('sa.sub.remediation')} required hint={t('p.reasonMin', { n: 10 })}>
                <Textarea value={remediation} onChange={(e) => setRemediation(e.target.value)} rows={2} aria-label={t('sa.sub.remediation')} />
              </Field>
            )}
          </div>
        )}
      </ReasonDialog>
    </>
  );
}

function EntitlementHistory({ tenantId, version, keys }: { tenantId: string; version: number; keys: string[] }) {
  const [featureKey, setFeatureKey] = useState('');
  const hist = usePaged((page) => platformApi.entitlementHistory(tenantId, { featureKey: featureKey || undefined, page }), [tenantId, featureKey, version]);
  const fmt = (v: unknown) => {
    if (v === null || v === undefined) return '—';
    if (typeof v === 'object') {
      const o = v as { enabled?: boolean; limit?: number | null };
      if ('limit' in o && o.limit !== undefined && o.limit !== null) return String(o.limit);
      if ('limit' in o && o.limit === null && o.enabled !== false) return t('p.unlimited');
      if ('enabled' in o) return o.enabled ? t('p.on') : t('p.off');
    }
    return JSON.stringify(v);
  };
  return (
    <Panel
      title={t('sa.ent.history')}
      bodyClassName="p-0"
      actions={<Select selectSize="sm" aria-label={t('sa.ent.filterFeature')} value={featureKey} onChange={setFeatureKey} placeholder={t('sa.ent.allFeatures')} options={keys.map((k) => ({ value: k, label: featureName(k) }))} className="w-48" />}
      footer={hist.data ? <Pager page={hist.page} pageSize={hist.data.pageSize} total={hist.data.total} hasMore={hist.data.hasMore} onPage={hist.setPage} className="p-0" /> : undefined}
    >
      {hist.error ? (
        <ErrorState error={hist.error} onRetry={hist.reload} />
      ) : (
        <DataTable
          rows={hist.data?.rows ?? []}
          rowKey={(r) => r.id}
          dense
          pageSize={100}
          emptyTitle={hist.loading ? t('common.loading') : t('sa.ent.noHistory')}
          columns={[
            { key: 'at', header: t('p.col.when'), cell: (r) => fmtDateTime(r.createdAt), sortable: false },
            { key: 'feature', header: t('sa.ent.feature'), cell: (r) => featureName(r.featureKey), sortable: false },
            { key: 'change', header: t('sa.ent.change'), cell: (r) => `${fmt(r.previous)} → ${fmt(r.next)}`, sortable: false },
            { key: 'source', header: t('sa.ent.sourceCol'), cell: (r) => codeLabel('p.source', r.source), sortable: false, hideBelow: 'md' },
            { key: 'eff', header: t('sa.sub.effective'), cell: (r) => fmtDate(r.effectiveDate), sortable: false, hideBelow: 'lg' },
            { key: 'reason', header: t('p.col.reason'), cell: (r) => r.reason ?? '—', sortable: false },
          ]}
        />
      )}
    </Panel>
  );
}
