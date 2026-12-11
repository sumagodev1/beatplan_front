import { useState } from 'react';
import { Check, Minus, Pencil, Plus, Power } from 'lucide-react';
import type { ModuleKey, Plan, PlanTier } from '@/types';
import { cn } from '@/lib/utils';
import { fmtMoney, fmtNumber } from '@/lib/format';
import { MODULE_LABEL } from '@/data/plans';
import { mutatePlatform, usePlatform } from '@/store/platform';
import { confirm, toast } from '@/store/toast';
import { Badge, Button, Callout, Checkbox, Drawer, Field, Input, NumberInput, PageHeader, Panel, Textarea } from '@/components/ui';

const ALL_MODULES = Object.keys(MODULE_LABEL) as ModuleKey[];

function blankPlan(n: number): Plan {
  return {
    id: `CUSTOM_${n}` as PlanTier,
    name: 'New plan',
    segment: 'Custom segment',
    description: '',
    priceMonthly: 399,
    priceAnnual: 3990,
    modules: ['CORE_USERS', 'BEAT_PLANS', 'VISITS', 'ATTENDANCE'],
    highlights: [],
    defaults: { maxUsers: 100, storageGb: 25, apiCallsPerMonth: 0, maxEntities: 2, maxWorkflows: 2, maxHierarchyLevels: 4 },
    isActive: false,
  };
}

export default function PlansPage() {
  const { plans, tenants } = usePlatform();
  const [edit, setEdit] = useState<{ plan: Plan; isNew: boolean } | null>(null);

  const tenantsOn = (id: string) => tenants.filter((t) => t.planId === id && t.status !== 'ARCHIVED');

  const toggleActive = async (p: Plan) => {
    if (p.isActive) {
      const n = tenantsOn(p.id).length;
      const ok = await confirm({ title: `Deactivate ${p.name}?`, message: `New tenants can no longer choose this plan. ${n} existing tenant(s) keep it until they change plan.`, confirmLabel: 'Deactivate', tone: 'danger' });
      if (!ok) return;
    }
    mutatePlatform(
      (d) => {
        const x = d.plans.find((y) => y.id === p.id)!;
        x.isActive = !x.isActive;
      },
      { module: 'Plans', action: p.isActive ? 'plan.deactivated' : 'plan.activated', target: p.name, before: { isActive: p.isActive }, after: { isActive: !p.isActive } },
    ) && toast.success(`${p.name} ${p.isActive ? 'deactivated' : 'activated'}`);
  };

  return (
    <>
      <PageHeader
        title="Plan catalogue"
        description="Subscription tiers, the modules they unlock and the default limits applied at onboarding."
        actions={
          <Button variant="primary" icon={Plus} onClick={() => setEdit({ plan: blankPlan(plans.length + 1), isNew: true })}>
            Add plan
          </Button>
        }
      />
      <Callout tone="info" className="mb-4">
        Prices are illustrative placeholders (per active user). Final commercial pricing is outside the PRD's scope.
      </Callout>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {plans.map((p) => (
          <section key={p.id} className={cn('flex flex-col rounded-xl border bg-surface p-4 shadow-card', p.isActive ? 'border-line' : 'border-dashed border-line-strong opacity-80')}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-[15px] font-semibold">{p.name}</h2>
                <p className="text-xs text-ink-3">{p.segment}</p>
              </div>
              <Badge tone={p.isActive ? 'green' : 'neutral'}>{p.isActive ? 'Active' : 'Inactive'}</Badge>
            </div>
            <div className="mt-3">
              <span className="text-2xl font-semibold tabular">{fmtMoney(p.priceMonthly)}</span>
              <span className="text-xs text-ink-3"> /user/month</span>
              <div className="text-xs text-ink-3">or {fmtMoney(p.priceAnnual)} /user/year</div>
            </div>
            <p className="mt-2 text-[13px] text-ink-2">{p.description}</p>
            <ul className="mt-3 flex-1 space-y-1 text-[13px]">
              {p.highlights.map((h) => (
                <li key={h} className="flex gap-2">
                  <Check size={14} className="mt-0.5 shrink-0 text-emerald-600" />
                  {h}
                </li>
              ))}
            </ul>
            <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 border-t border-line pt-3 text-xs">
              <dt className="text-ink-3">Users</dt>
              <dd className="text-right tabular">{p.defaults.maxUsers ?? 'Unlimited'}</dd>
              <dt className="text-ink-3">Hierarchy levels</dt>
              <dd className="text-right tabular">{p.defaults.maxHierarchyLevels}</dd>
              <dt className="text-ink-3">Storage</dt>
              <dd className="text-right tabular">{fmtNumber(p.defaults.storageGb)} GB</dd>
              <dt className="text-ink-3">API calls / month</dt>
              <dd className="text-right tabular">{p.defaults.apiCallsPerMonth ? fmtNumber(p.defaults.apiCallsPerMonth) : '—'}</dd>
              <dt className="text-ink-3">Tenants on plan</dt>
              <dd className="text-right font-medium tabular">{tenantsOn(p.id).length}</dd>
            </dl>
            <div className="mt-3 flex gap-2">
              <Button size="sm" icon={Pencil} onClick={() => setEdit({ plan: structuredClone(p), isNew: false })}>
                Edit
              </Button>
              <Button size="sm" variant="ghost" icon={Power} onClick={() => toggleActive(p)}>
                {p.isActive ? 'Deactivate' : 'Activate'}
              </Button>
            </div>
          </section>
        ))}
      </div>

      <Panel title="Module comparison" className="mt-4">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-[13px]">
            <thead>
              <tr className="border-b border-line bg-slate-50/80 text-xs text-ink-3">
                <th className="px-4 py-2 font-medium">Module</th>
                {plans.map((p) => (
                  <th key={p.id} className="px-3 py-2 text-center font-medium">
                    {p.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ALL_MODULES.map((m) => (
                <tr key={m} className="border-b border-line last:border-0">
                  <td className="px-4 py-2">{MODULE_LABEL[m]}</td>
                  {plans.map((p) => (
                    <td key={p.id} className="px-3 py-2 text-center">
                      {p.modules.includes(m) ? <Check size={15} className="inline text-emerald-600" aria-label="Included" /> : <Minus size={15} className="inline text-ink-4" aria-label="Not included" />}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      {edit && <PlanEditor initial={edit.plan} isNew={edit.isNew} onClose={() => setEdit(null)} />}
    </>
  );
}

function PlanEditor({ initial, isNew, onClose }: { initial: Plan; isNew: boolean; onClose: () => void }) {
  const [p, setP] = useState<Plan>(initial);
  const [highlights, setHighlights] = useState(initial.highlights.join('\n'));
  const set = (patch: Partial<Plan>) => setP((x) => ({ ...x, ...patch }));
  const setDef = (patch: Partial<Plan['defaults']>) => setP((x) => ({ ...x, defaults: { ...x.defaults, ...patch } }));
  const valid = p.name.trim().length >= 2 && p.priceMonthly > 0 && p.priceAnnual > 0 && p.modules.includes('CORE_USERS');

  const save = () => {
    const next: Plan = { ...p, name: p.name.trim(), highlights: highlights.split('\n').map((h) => h.trim()).filter(Boolean) };
    const ok = mutatePlatform(
      (d) => {
        if (isNew) d.plans.push(next);
        else {
          const i = d.plans.findIndex((x) => x.id === next.id);
          d.plans[i] = next;
        }
      },
      { module: 'Plans', action: isNew ? 'plan.created' : 'plan.updated', target: next.name, before: isNew ? undefined : { priceMonthly: initial.priceMonthly, priceAnnual: initial.priceAnnual, modules: initial.modules.length }, after: { priceMonthly: next.priceMonthly, priceAnnual: next.priceAnnual, modules: next.modules.length } },
    );
    if (ok) {
      toast.success(isNew ? 'Plan created (inactive until you activate it)' : 'Plan saved', 'Existing tenants keep their current limits; new defaults apply at onboarding or plan change.');
      onClose();
    }
  };

  return (
    <Drawer
      open
      onClose={onClose}
      width="lg"
      title={isNew ? 'Add plan' : `Edit ${initial.name}`}
      description="Prices are per active user. Changing defaults never alters existing tenants automatically."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!valid} onClick={save}>
            {isNew ? 'Create plan' : 'Save plan'}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Name" required>
            <Input value={p.name} onChange={(e) => set({ name: e.target.value })} />
          </Field>
          <Field label="Segment">
            <Input value={p.segment} onChange={(e) => set({ segment: e.target.value })} />
          </Field>
          <Field label="Description" className="sm:col-span-2">
            <Textarea value={p.description} onChange={(e) => set({ description: e.target.value })} rows={2} />
          </Field>
          <Field label="Price per user / month (INR)" required>
            <NumberInput value={p.priceMonthly} onChange={(v) => set({ priceMonthly: v ?? 0 })} min={1} unit="₹" />
          </Field>
          <Field label="Price per user / year (INR)" required hint={p.priceMonthly ? `${Math.round((1 - p.priceAnnual / (p.priceMonthly * 12)) * 100)}% annual discount` : undefined}>
            <NumberInput value={p.priceAnnual} onChange={(v) => set({ priceAnnual: v ?? 0 })} min={1} unit="₹" />
          </Field>
        </div>
        <div>
          <div className="mb-2 text-[13px] font-semibold">Modules</div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {ALL_MODULES.map((m) => (
              <Checkbox key={m} checked={p.modules.includes(m)} disabled={m === 'CORE_USERS'} onChange={(c) => set({ modules: c ? [...p.modules, m] : p.modules.filter((x) => x !== m) })} label={MODULE_LABEL[m]} />
            ))}
          </div>
        </div>
        <div>
          <div className="mb-2 text-[13px] font-semibold">Default limits</div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label="Max users" hint="Empty = unlimited">
              <NumberInput value={p.defaults.maxUsers} onChange={(v) => setDef({ maxUsers: v })} min={1} />
            </Field>
            <Field label="Hierarchy levels">
              <NumberInput value={p.defaults.maxHierarchyLevels} onChange={(v) => setDef({ maxHierarchyLevels: v ?? 3 })} min={2} max={15} />
            </Field>
            <Field label="Storage (GB)">
              <NumberInput value={p.defaults.storageGb} onChange={(v) => setDef({ storageGb: v ?? 0 })} min={1} />
            </Field>
            <Field label="API calls / month">
              <NumberInput value={p.defaults.apiCallsPerMonth} onChange={(v) => setDef({ apiCallsPerMonth: v ?? 0 })} min={0} />
            </Field>
            <Field label="Max entities" hint="Empty = unlimited">
              <NumberInput value={p.defaults.maxEntities} onChange={(v) => setDef({ maxEntities: v })} min={0} />
            </Field>
            <Field label="Max workflows" hint="Empty = unlimited">
              <NumberInput value={p.defaults.maxWorkflows} onChange={(v) => setDef({ maxWorkflows: v })} min={0} />
            </Field>
          </div>
        </div>
        <Field label="Highlights" hint="One per line — shown on the plan card and in the onboarding wizard.">
          <Textarea value={highlights} onChange={(e) => setHighlights(e.target.value)} rows={5} />
        </Field>
      </div>
    </Drawer>
  );
}
