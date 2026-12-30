/**
 * Super Admin → plan catalogue (J.2 SA-7, PHASE3_CONTRACT §3): plans (entitlements + price bands), the feature
 * catalogue (modules / limits / features) and add-ons. Every change carries a reason and is audited server-side.
 */
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Layers, Package, Pencil, Plus, Puzzle, Trash2 } from 'lucide-react';
import { useAsync } from '@/auth/hooks';
import { t, tn } from '@/i18n';
import { toast } from '@/store/toast';
import { Badge, Button, Callout, Checkbox, DataTable, EmptyState, Field, IconButton, Input, NumberInput, PageHeader, Panel, Select, Switch, Tabs } from '@/components/ui';
import { platformApi, type AddonCreateRequest, type PlanCreateRequest, type PlanPriceInput } from '@/features/platform/api';
import { codeLabel, featureName, pickLabel, rememberFeatureLabels } from '@/features/platform/errors';
import { BILLING_CYCLES, FEATURE_KINDS, type AddonRow, type BillingCycle, type FeatureKind, type FeatureRow, type PlanRow } from '@/features/platform/schemas';
import { Async, ReasonDialog, WriteButton, WriteIconButton, limitText, money, useCanWritePlatform } from '@/features/platform/ui';

type Tab = 'plans' | 'features' | 'addons';
const KEY = /^[A-Z][A-Z0-9_]{1,39}$/;
const FKEY = /^[a-z][a-z0-9_]{1,59}$/;
const AMOUNT = /^\d+(\.\d{1,2})?$/;

export default function PlansPage() {
  const [params, setParams] = useSearchParams();
  const tab = (['plans', 'features', 'addons'].includes(params.get('tab') ?? '') ? params.get('tab') : 'plans') as Tab;
  const features = useAsync(() => platformApi.features(), []);
  useEffect(() => {
    if (features.data) rememberFeatureLabels(features.data);
  }, [features.data]);
  return (
    <>
      <PageHeader title={t('sa.plans.title')} icon={Layers} description={t('sa.plans.description')} />
      <Tabs
        className="mb-4"
        value={tab}
        onChange={(k) => setParams(k === 'plans' ? {} : { tab: k }, { replace: true })}
        items={[
          { key: 'plans', label: t('sa.plans.tab.plans'), icon: Layers },
          { key: 'features', label: t('sa.plans.tab.features'), icon: Puzzle },
          { key: 'addons', label: t('sa.plans.tab.addons'), icon: Package },
        ]}
      />
      <Async state={features}>
        {(cat) => (
          <>
            {tab === 'plans' && <PlansTab catalogue={cat} />}
            {tab === 'features' && <FeaturesTab catalogue={cat} onChanged={features.reload} />}
            {tab === 'addons' && <AddonsTab catalogue={cat} />}
          </>
        )}
      </Async>
    </>
  );
}

/* ---------------- plans ---------------- */
function PlansTab({ catalogue }: { catalogue: FeatureRow[] }) {
  const plans = useAsync(() => platformApi.plans(), []);
  const [editing, setEditing] = useState<PlanRow | 'new' | null>(null);
  return (
    <>
      <div className="mb-3 flex justify-end">
        <WriteButton variant="primary" icon={Plus} onClick={() => setEditing('new')} data-testid="plan-new">
          {t('sa.plans.new')}
        </WriteButton>
      </div>
      <Async state={plans} isEmpty={(r) => r.length === 0} empty={<EmptyState icon={Layers} title={t('sa.plans.none')} />}>
        {(rows) => (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
            {[...rows]
              .sort((a, b) => a.tierOrder - b.tierOrder)
              .map((p) => (
                <Panel
                  key={p.id}
                  title={p.name}
                  description={`${p.key} · ${t('sa.plans.tier', { n: p.tierOrder })}`}
                  actions={<WriteIconButton icon={Pencil} label={t('sa.plans.editNamed', { name: p.name })} size="sm" onClick={() => setEditing(p)} />}
                >
                  <div className="mb-2 flex flex-wrap gap-1">
                    {!p.isActive && <Badge tone="neutral">{t('p.inactive')}</Badge>}
                    <Badge tone="sky">{tn('sa.plans.subs', p.activeSubscriptions)}</Badge>
                    <Badge tone="neutral">{t('sa.plans.trialDays', { n: p.trialDays })}</Badge>
                  </div>
                  <ul className="space-y-1 text-[13px]">
                    {p.entitlements
                      .filter((e) => e.kind === 'LIMIT' || e.enabled)
                      .map((e) => (
                        <li key={e.featureKey} className="flex justify-between gap-2">
                          <span className="truncate">{featureName(e.featureKey)}</span>
                          <span className="shrink-0 text-ink-3">{e.kind === 'LIMIT' ? limitText(e.limitValue) : t('p.on')}</span>
                        </li>
                      ))}
                  </ul>
                  <h4 className="mt-3 mb-1 text-xs font-semibold text-ink-3 uppercase">{t('sa.plans.prices')}</h4>
                  <ul className="space-y-0.5 text-xs">
                    {p.prices
                      .filter((x) => x.isActive)
                      .map((x) => (
                        <li key={x.id} className="flex justify-between gap-2">
                          <span>
                            {codeLabel('p.cycle', x.billingCycle)} · {t('sa.plans.band', { min: x.minLevels, max: x.maxLevels ?? '∞' })}
                          </span>
                          <span className="tabular">{money(x.amount, x.currency)}</span>
                        </li>
                      ))}
                  </ul>
                </Panel>
              ))}
          </div>
        )}
      </Async>
      {editing && <PlanDialog plan={editing === 'new' ? null : editing} catalogue={catalogue} onClose={() => setEditing(null)} onSaved={plans.reload} />}
    </>
  );
}

interface PlanDraft {
  key: string;
  name: string;
  description: string;
  tierOrder: number | null;
  trialDays: number | null;
  isActive: boolean;
  ent: Record<string, { enabled: boolean; limit: number | null }>;
  prices: (PlanPriceInput & { amount: string })[];
}

function PlanDialog({ plan, catalogue, onClose, onSaved }: { plan: PlanRow | null; catalogue: FeatureRow[]; onClose: () => void; onSaved: () => void }) {
  const [d, setD] = useState<PlanDraft>(() => ({
    key: plan?.key ?? '',
    name: plan?.name ?? '',
    description: plan?.description ?? '',
    tierOrder: plan?.tierOrder ?? 1,
    // New plan: empty = the platform default trial length (Settings → Billing policy).
    trialDays: plan ? plan.trialDays : null,
    isActive: plan?.isActive ?? true,
    ent: Object.fromEntries(catalogue.map((f) => {
      const e = plan?.entitlements.find((x) => x.featureKey === f.key);
      return [f.key, { enabled: e?.enabled ?? false, limit: e ? e.limitValue : f.kind === 'LIMIT' ? 0 : null }];
    })),
    prices: plan?.prices.filter((x) => x.isActive).map((x) => ({ billingCycle: x.billingCycle, minLevels: x.minLevels, maxLevels: x.maxLevels, currency: x.currency, amount: x.amount })) ?? [{ billingCycle: 'ANNUAL', minLevels: 1, maxLevels: null, currency: 'INR', amount: '0' }],
  }));
  const pricesOk = d.prices.every((p) => AMOUNT.test(p.amount) && (p.minLevels ?? 1) >= 1 && (p.maxLevels === null || p.maxLevels === undefined || p.maxLevels >= (p.minLevels ?? 1)));
  const missing = [
    ...(plan || KEY.test(d.key) ? [] : [t('sa.plans.key')]),
    ...(d.name.trim().length >= 2 ? [] : [t('sa.plans.name')]),
    ...((d.tierOrder ?? 0) >= 1 ? [] : [t('sa.plans.tierOrder')]),
    ...(pricesOk ? [] : [t('sa.plans.prices')]),
  ];
  const impact = plan ? planEditImpact(plan, d.isActive, d.ent) : null;
  const setPrice = (i: number, p: Partial<PlanPriceInput>) => setD((x) => ({ ...x, prices: x.prices.map((y, j) => (j === i ? { ...y, ...p } : y)) }));
  const entitlements = catalogue.filter((f) => f.isActive).map((f) => (f.kind === 'LIMIT' ? { featureKey: f.key, enabled: true, limitValue: d.ent[f.key].limit } : { featureKey: f.key, enabled: d.ent[f.key].enabled }));
  const save = async (reason: string) => {
    const body: PlanCreateRequest = { key: d.key, name: d.name.trim(), description: d.description.trim() || undefined, tierOrder: d.tierOrder ?? 1, trialDays: d.trialDays ?? undefined, entitlements, prices: d.prices, reason };
    if (plan) {
      const { key: _k, ...rest } = body;
      await platformApi.updatePlan(plan.id, { ...rest, isActive: d.isActive });
    } else await platformApi.createPlan(body);
    toast.success(t('sa.plans.saved', { name: d.name }));
    onClose();
    onSaved();
  };
  return (
    <ReasonDialog
      open
      title={plan ? t('sa.plans.editNamed', { name: plan.name }) : t('sa.plans.new')}
      confirmLabel={t('p.save')}
      tone={impact?.risky ? 'danger' : 'primary'}
      missing={missing}
      onClose={onClose}
      onConfirm={save}
    >
      <div className="max-h-[60vh] space-y-4 overflow-y-auto pr-1">
        {plan && (
          <Callout tone={impact?.risky ? 'warning' : 'info'} title={tn('sa.plans.appliesTo', plan.activeSubscriptions)}>
            <span data-testid="plan-impact">
              {impact?.deactivated && <span className="block">{t('sa.plans.impactDeactivate')}</span>}
              {impact && impact.lowered.length > 0 && <span className="block">{t('sa.plans.impactLowered', { keys: impact.lowered.map(featureName).join(', ') })}</span>}
              {impact && impact.removed.length > 0 && <span className="block">{t('sa.plans.impactRemoved', { keys: impact.removed.map(featureName).join(', ') })}</span>}
              {!impact?.risky && t('sa.plans.impactNone')}
            </span>
          </Callout>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" data-testid="plan-basics">
          <Field label={t('sa.plans.key')} required hint={t('sa.plans.keyHint')} error={!plan && d.key && !KEY.test(d.key) ? t('v.planKey') : null}>
            <Input value={d.key} disabled={Boolean(plan)} className="font-mono" onChange={(e) => setD((x) => ({ ...x, key: e.target.value.toUpperCase() }))} />
          </Field>
          <Field label={t('sa.plans.name')} required>
            <Input value={d.name} onChange={(e) => setD((x) => ({ ...x, name: e.target.value }))} />
          </Field>
          <Field label={t('sa.plans.tierOrder')} required>
            <NumberInput value={d.tierOrder} min={1} onChange={(v) => setD((x) => ({ ...x, tierOrder: v }))} />
          </Field>
          <Field label={t('sa.plans.trialDaysLabel')} hint={plan ? undefined : t('sa.plans.trialDaysDefault')}>
            <NumberInput value={d.trialDays} min={0} max={365} onChange={(v) => setD((x) => ({ ...x, trialDays: v }))} />
          </Field>
          <Field label={t('sa.plans.descriptionLabel')} className="sm:col-span-2">
            <Input value={d.description} onChange={(e) => setD((x) => ({ ...x, description: e.target.value }))} />
          </Field>
        </div>
        {plan && <Switch checked={d.isActive} onChange={(v) => setD((x) => ({ ...x, isActive: v }))} label={t('p.active')} description={t('sa.plans.inactiveHint')} />}
        <fieldset data-testid="plan-entitlements">
          <legend className="mb-2 text-[13px] font-semibold">{t('sa.plans.entitlements')}</legend>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {catalogue
              .filter((f) => f.isActive)
              .map((f) =>
                f.kind === 'LIMIT' ? (
                  <div key={f.key} className="flex items-center justify-between gap-2 text-[13px]">
                    <span>{featureName(f.key)}</span>
                    <span className="flex items-center gap-2">
                      <Checkbox checked={d.ent[f.key].limit === null} onChange={(v) => setD((x) => ({ ...x, ent: { ...x.ent, [f.key]: { enabled: true, limit: v ? null : 0 } } }))} label={t('p.unlimited')} />
                      {d.ent[f.key].limit !== null && (
                        <Input
                          type="number"
                          min={0}
                          aria-label={featureName(f.key)}
                          className="w-24"
                          inputSize="sm"
                          value={d.ent[f.key].limit ?? 0}
                          onChange={(e) => setD((x) => ({ ...x, ent: { ...x.ent, [f.key]: { enabled: true, limit: Number(e.target.value) } } }))}
                        />
                      )}
                    </span>
                  </div>
                ) : (
                  <Checkbox key={f.key} checked={d.ent[f.key].enabled} onChange={(v) => setD((x) => ({ ...x, ent: { ...x.ent, [f.key]: { enabled: v, limit: null } } }))} label={featureName(f.key)} description={codeLabel('p.kind', f.kind)} />
                ),
              )}
          </div>
        </fieldset>
        <fieldset data-testid="plan-prices">
          <legend className="mb-2 text-[13px] font-semibold">{t('sa.plans.prices')}</legend>
          <ul className="space-y-2">
            {d.prices.map((p, i) => (
              <li key={i} className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[1fr_80px_80px_1fr_auto]">
                <Field label={t('sa.sub.cycle')}>
                  <Select selectSize="sm" value={p.billingCycle} onChange={(v) => setPrice(i, { billingCycle: v as BillingCycle })} options={BILLING_CYCLES.map((c) => ({ value: c, label: codeLabel('p.cycle', c) }))} />
                </Field>
                <Field label={t('sa.plans.minLevels')}>
                  <Input type="number" inputSize="sm" min={1} value={p.minLevels ?? 1} onChange={(e) => setPrice(i, { minLevels: Number(e.target.value) || 1 })} />
                </Field>
                <Field label={t('sa.plans.maxLevels')}>
                  <Input type="number" inputSize="sm" min={1} value={p.maxLevels ?? ''} placeholder="∞" onChange={(e) => setPrice(i, { maxLevels: e.target.value === '' ? null : Number(e.target.value) })} />
                </Field>
                <Field label={t('sa.pay.amount')} error={AMOUNT.test(p.amount) ? null : t('v.amount')}>
                  <Input inputSize="sm" value={p.amount} onChange={(e) => setPrice(i, { amount: e.target.value })} />
                </Field>
                <IconButton icon={Trash2} label={t('sa.plans.removePrice')} size="sm" disabled={d.prices.length === 1} onClick={() => setD((x) => ({ ...x, prices: x.prices.filter((_, j) => j !== i) }))} />
              </li>
            ))}
          </ul>
          <Button size="xs" className="mt-2" icon={Plus} onClick={() => setD((x) => ({ ...x, prices: [...x.prices, { billingCycle: 'MONTHLY', minLevels: 1, maxLevels: null, currency: 'INR', amount: '0' }] }))}>
            {t('sa.plans.addPrice')}
          </Button>
        </fieldset>
      </div>
    </ReasonDialog>
  );
}

/**
 * W-M8: what saving a plan edit does to the organizations on it — deactivation, lowered limits (unlimited → a number
 * counts as lowered) and modules / features switched off.
 */
export function planEditImpact(plan: PlanRow, isActive: boolean, ent: Record<string, { enabled: boolean; limit: number | null }>) {
  const lowered: string[] = [];
  const removed: string[] = [];
  for (const e of plan.entitlements) {
    const next = ent[e.featureKey];
    if (!next) continue;
    if (e.kind === 'LIMIT') {
      if (next.limit !== null && (e.limitValue === null || next.limit < e.limitValue)) lowered.push(e.featureKey);
    } else if (e.enabled && !next.enabled) removed.push(e.featureKey);
  }
  const deactivated = plan.isActive && !isActive;
  return { deactivated, lowered, removed, risky: deactivated || lowered.length > 0 || removed.length > 0 };
}

/* ---------------- feature catalogue ---------------- */
function FeaturesTab({ catalogue, onChanged }: { catalogue: FeatureRow[]; onChanged: () => void }) {
  const [editing, setEditing] = useState<FeatureRow | 'new' | null>(null);
  const canWrite = useCanWritePlatform();
  return (
    <Panel
      title={t('sa.plans.tab.features')}
      description={t('sa.feat.help')}
      bodyClassName="p-0"
      actions={
        <WriteButton size="sm" icon={Plus} onClick={() => setEditing('new')}>
          {t('sa.feat.new')}
        </WriteButton>
      }
    >
      <DataTable
        rows={catalogue}
        rowKey={(r) => r.key}
        dense
        onRowClick={canWrite ? setEditing : undefined}
        rowLabel={(r) => t('sa.feat.editNamed', { name: featureName(r.key) })}
        emptyTitle={t('sa.feat.none')}
        columns={[
          { key: 'key', header: t('sa.plans.key'), cell: (r) => <span className="font-mono text-xs">{r.key}</span>, sortValue: (r) => r.key },
          { key: 'label', header: t('sa.feat.label'), cell: (r) => pickLabel(r.labels, undefined, r.key), sortValue: (r) => pickLabel(r.labels, undefined, r.key) },
          { key: 'kind', header: t('sa.feat.kind'), cell: (r) => <Badge tone={r.kind === 'MODULE' ? 'sky' : r.kind === 'LIMIT' ? 'amber' : 'teal'}>{codeLabel('p.kind', r.kind)}</Badge>, sortValue: (r) => r.kind },
          { key: 'cat', header: t('sa.feat.category'), cell: (r) => r.category, hideBelow: 'md' },
          { key: 'unit', header: t('sa.feat.unit'), cell: (r) => r.unit ?? '—', hideBelow: 'lg' },
          { key: 'active', header: t('p.col.status'), cell: (r) => (r.isActive ? <Badge tone="green">{t('p.active')}</Badge> : <Badge tone="neutral">{t('p.inactive')}</Badge>) },
        ]}
      />
      {editing && <FeatureDialog feature={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={onChanged} />}
    </Panel>
  );
}

function FeatureDialog({ feature, onClose, onSaved }: { feature: FeatureRow | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ key: feature?.key ?? '', kind: (feature?.kind ?? 'MODULE') as FeatureKind, category: feature?.category ?? 'core', en: feature?.labels.en ?? '', hi: feature?.labels.hi ?? '', mr: feature?.labels.mr ?? '', description: feature?.description ?? '', unit: feature?.unit ?? '', sortOrder: feature?.sortOrder ?? 100, isActive: feature?.isActive ?? true });
  const missing = [...(feature || FKEY.test(f.key) ? [] : [t('sa.plans.key')]), ...(f.en.trim().length >= 2 ? [] : [t('sa.feat.labelEn')]), ...(f.category.trim().length >= 2 ? [] : [t('sa.feat.category')])];
  const labels = { en: f.en.trim(), ...(f.hi.trim() ? { hi: f.hi.trim() } : {}), ...(f.mr.trim() ? { mr: f.mr.trim() } : {}) };
  return (
    <ReasonDialog
      open
      title={feature ? t('sa.feat.editNamed', { name: f.en || f.key }) : t('sa.feat.new')}
      confirmLabel={t('p.save')}
      tone={feature?.isActive && !f.isActive ? 'danger' : 'primary'}
      missing={missing}
      onClose={onClose}
      onConfirm={async (reason) => {
        if (feature) await platformApi.updateFeature(feature.key, { category: f.category, labels, description: f.description || undefined, unit: f.unit || undefined, sortOrder: f.sortOrder, isActive: f.isActive, reason });
        else await platformApi.createFeature({ key: f.key, kind: f.kind, category: f.category, labels, description: f.description || undefined, unit: f.unit || undefined, sortOrder: f.sortOrder, reason });
        toast.success(t('sa.feat.saved'));
        onClose();
        onSaved();
      }}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label={t('sa.plans.key')} required hint={t('sa.feat.keyHint')} error={!feature && f.key && !FKEY.test(f.key) ? t('v.featureKey') : null}>
          <Input value={f.key} disabled={Boolean(feature)} className="font-mono" onChange={(e) => setF((x) => ({ ...x, key: e.target.value.toLowerCase() }))} />
        </Field>
        <Field label={t('sa.feat.kind')}>
          <Select value={f.kind} disabled={Boolean(feature)} onChange={(v) => setF((x) => ({ ...x, kind: v as FeatureKind }))} options={FEATURE_KINDS.map((k) => ({ value: k, label: codeLabel('p.kind', k) }))} />
        </Field>
        <Field label={t('sa.feat.labelEn')} required>
          <Input value={f.en} onChange={(e) => setF((x) => ({ ...x, en: e.target.value }))} />
        </Field>
        <Field label={t('sa.feat.category')} required>
          <Input value={f.category} onChange={(e) => setF((x) => ({ ...x, category: e.target.value }))} />
        </Field>
        <Field label={t('sa.feat.labelHi')}>
          <Input value={f.hi} lang="hi" onChange={(e) => setF((x) => ({ ...x, hi: e.target.value }))} />
        </Field>
        <Field label={t('sa.feat.labelMr')}>
          <Input value={f.mr} lang="mr" onChange={(e) => setF((x) => ({ ...x, mr: e.target.value }))} />
        </Field>
        <Field label={t('sa.feat.unit')}>
          <Input value={f.unit} onChange={(e) => setF((x) => ({ ...x, unit: e.target.value }))} />
        </Field>
        <Field label={t('sa.feat.sortOrder')}>
          <NumberInput value={f.sortOrder} min={0} onChange={(v) => setF((x) => ({ ...x, sortOrder: v ?? 0 }))} />
        </Field>
        <Field label={t('sa.plans.descriptionLabel')} className="sm:col-span-2">
          <Input value={f.description} onChange={(e) => setF((x) => ({ ...x, description: e.target.value }))} />
        </Field>
      </div>
      {feature && <Switch checked={f.isActive} onChange={(v) => setF((x) => ({ ...x, isActive: v }))} label={t('p.active')} />}
    </ReasonDialog>
  );
}

/* ---------------- add-ons ---------------- */
function AddonsTab({ catalogue }: { catalogue: FeatureRow[] }) {
  const addons = useAsync(() => platformApi.addons(), []);
  const [editing, setEditing] = useState<AddonRow | 'new' | null>(null);
  const canWrite = useCanWritePlatform();
  return (
    <Panel
      title={t('sa.plans.tab.addons')}
      description={t('sa.addon.help')}
      bodyClassName="p-0"
      actions={
        <WriteButton size="sm" icon={Plus} onClick={() => setEditing('new')}>
          {t('sa.addon.new')}
        </WriteButton>
      }
    >
      <Async state={addons} isEmpty={(r) => r.length === 0} empty={<EmptyState icon={Package} title={t('sa.addon.none')} compact />}>
        {(rows) => (
          <DataTable
            rows={rows}
            rowKey={(r) => r.id}
            dense
            onRowClick={canWrite ? setEditing : undefined}
            rowLabel={(r) => t('sa.addon.editNamed', { name: r.name })}
            columns={[
              { key: 'name', header: t('sa.plans.name'), cell: (r) => r.name, sortValue: (r) => r.name },
              { key: 'feature', header: t('sa.ent.feature'), cell: (r) => featureName(r.featureKey) },
              { key: 'inc', header: t('sa.addon.increment'), cell: (r) => r.limitIncrement ?? '—', hideBelow: 'md' },
              { key: 'prices', header: t('sa.plans.prices'), cell: (r) => Object.entries(r.prices).map(([c, a]) => `${codeLabel('p.cycle', c)} ${money(a, r.currency)}`).join(' · '), sortable: false, hideBelow: 'md' },
              { key: 'active', header: t('p.col.status'), cell: (r) => (r.isActive ? <Badge tone="green">{t('p.active')}</Badge> : <Badge tone="neutral">{t('p.inactive')}</Badge>) },
            ]}
          />
        )}
      </Async>
      {editing && <AddonDialog addon={editing === 'new' ? null : editing} catalogue={catalogue} onClose={() => setEditing(null)} onSaved={addons.reload} />}
    </Panel>
  );
}

function AddonDialog({ addon, catalogue, onClose, onSaved }: { addon: AddonRow | null; catalogue: FeatureRow[]; onClose: () => void; onSaved: () => void }) {
  const [a, setA] = useState({ key: addon?.key ?? '', name: addon?.name ?? '', description: addon?.description ?? '', featureKey: addon?.featureKey ?? '', limitIncrement: addon?.limitIncrement ?? null, prices: { ...(addon?.prices ?? {}) } as Record<string, string>, isActive: addon?.isActive ?? true });
  const feature = catalogue.find((f) => f.key === a.featureKey);
  const priceOk = Object.values(a.prices).every((v) => v === '' || AMOUNT.test(v)) && Object.values(a.prices).some((v) => v !== '');
  const missing = [
    ...(addon || KEY.test(a.key) ? [] : [t('sa.plans.key')]),
    ...(a.name.trim().length >= 2 ? [] : [t('sa.plans.name')]),
    ...(feature ? [] : [t('sa.ent.feature')]),
    ...(feature?.kind === 'LIMIT' && (a.limitIncrement ?? 0) < 1 ? [t('sa.addon.increment')] : []),
    ...(priceOk ? [] : [t('sa.plans.prices')]),
  ];
  const prices = Object.fromEntries(Object.entries(a.prices).filter(([, v]) => v !== '')) as AddonCreateRequest['prices'];
  return (
    <ReasonDialog
      open
      title={addon ? t('sa.addon.editNamed', { name: addon.name }) : t('sa.addon.new')}
      confirmLabel={t('p.save')}
      tone={addon?.isActive && !a.isActive ? 'danger' : 'primary'}
      missing={missing}
      onClose={onClose}
      onConfirm={async (reason) => {
        if (addon) await platformApi.updateAddon(addon.id, { name: a.name, description: a.description || undefined, limitIncrement: a.limitIncrement ?? undefined, prices, isActive: a.isActive, reason });
        else await platformApi.createAddon({ key: a.key, name: a.name, description: a.description || undefined, featureKey: a.featureKey, limitIncrement: a.limitIncrement ?? undefined, prices, reason });
        toast.success(t('sa.addon.saved'));
        onClose();
        onSaved();
      }}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label={t('sa.plans.key')} required error={!addon && a.key && !KEY.test(a.key) ? t('v.planKey') : null}>
          <Input value={a.key} disabled={Boolean(addon)} className="font-mono" onChange={(e) => setA((x) => ({ ...x, key: e.target.value.toUpperCase() }))} />
        </Field>
        <Field label={t('sa.plans.name')} required>
          <Input value={a.name} onChange={(e) => setA((x) => ({ ...x, name: e.target.value }))} />
        </Field>
        <Field label={t('sa.ent.feature')} required>
          <Select value={a.featureKey} disabled={Boolean(addon)} placeholder={t('sa.addon.pickFeature')} onChange={(v) => setA((x) => ({ ...x, featureKey: v }))} options={catalogue.filter((f) => f.isActive).map((f) => ({ value: f.key, label: `${featureName(f.key)} (${codeLabel('p.kind', f.kind)})` }))} />
        </Field>
        <Field label={t('sa.addon.increment')} hint={feature?.kind === 'LIMIT' ? t('sa.addon.incrementHint') : t('sa.addon.incrementNa')}>
          <NumberInput value={a.limitIncrement} min={1} disabled={feature?.kind !== 'LIMIT'} onChange={(v) => setA((x) => ({ ...x, limitIncrement: v }))} />
        </Field>
        {BILLING_CYCLES.map((c) => (
          <Field key={c} label={t('sa.addon.priceFor', { cycle: codeLabel('p.cycle', c) })} error={a.prices[c] && !AMOUNT.test(a.prices[c]) ? t('v.amount') : null}>
            <Input value={a.prices[c] ?? ''} onChange={(e) => setA((x) => ({ ...x, prices: { ...x.prices, [c]: e.target.value } }))} />
          </Field>
        ))}
        <Field label={t('sa.plans.descriptionLabel')} className="sm:col-span-2">
          <Input value={a.description} onChange={(e) => setA((x) => ({ ...x, description: e.target.value }))} />
        </Field>
      </div>
      {addon && <Switch checked={a.isActive} onChange={(v) => setA((x) => ({ ...x, isActive: v }))} label={t('p.active')} />}
    </ReasonDialog>
  );
}
