import { useMemo, useState, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { produce, type Draft } from 'immer';
import { BarChart3, Boxes, CircleAlert, Copy, FileText, GitBranch, Languages, LayoutGrid, ListChecks, Network, Plus, RotateCcw, Save, Send, ShieldCheck, Trash2, Users2, Wand2 } from 'lucide-react';
import type { Blueprint, DataScope, EntityDef, FormDef, FormPurpose, KpiDef, RoleTemplate, Tone, WorkflowDef, WorkflowState } from '@/types';
import { cn, slugify, uid } from '@/lib/utils';
import { fmtDateTime, nowISO } from '@/lib/time';
import { DynIcon, ICON_CHOICES } from '@/lib/icons';
import { buildTerminology, DEFAULT_TERMINOLOGY, TERM_LABELS } from '@/lib/terminology';
import { defaultValues, validateValues } from '@/lib/forms';
import { SCOPE_META } from '@/lib/rbac';
import { entity as makeEntity, fld, form as makeForm } from '@/data/builders';
import { ENTITY_ACTIONS, PERMISSION_GROUPS, entityPerm } from '@/data/permissions';
import { REPORT_CATALOG, REPORT_TITLE_NOTE } from '@/data/reports';
import { mutatePlatform, usePlatform } from '@/store/platform';
import { confirm, toast } from '@/store/toast';
import {
  Badge,
  Button,
  Callout,
  Card,
  CardHeader,
  Checkbox,
  Dialog,
  EmptyState,
  Field,
  IconButton,
  Input,
  KeyValue,
  NumberInput,
  PageHeader,
  Panel,
  Radio,
  Segmented,
  Select,
  Switch,
  Tabs,
  Textarea,
} from '@/components/ui';
import { DynamicForm } from '@/components/domain/DynamicForm';
import { FieldListEditor } from '@/features/sa/FieldListEditor';
import { ChipListEditor, LevelListEditor } from '@/features/sa/ListEditors';
import { WorkflowDiagram, gridPos } from '@/features/sa/WorkflowDiagram';
import { TREE_TITLE } from '@/features/sa/QuotaEditor';

type TabKey = 'overview' | 'terminology' | 'hierarchy' | 'customers' | 'entities' | 'forms' | 'workflows' | 'roles' | 'kpis' | 'features';
type Patch = (fn: (x: Draft<Blueprint>) => void) => void;
type BumpKind = 'patch' | 'minor' | 'major';

const SECTIONS: { key: keyof Blueprint; label: string }[] = [
  { key: 'name', label: 'Name' },
  { key: 'industry', label: 'Industry' },
  { key: 'description', label: 'Description' },
  { key: 'icon', label: 'Icon' },
  { key: 'fit', label: 'Fit' },
  { key: 'terminology', label: 'Terminology' },
  { key: 'levels', label: 'Hierarchy levels' },
  { key: 'customerTypes', label: 'Customer types' },
  { key: 'visitOutcomes', label: 'Visit outcomes' },
  { key: 'entities', label: 'Entities' },
  { key: 'forms', label: 'Forms' },
  { key: 'workflows', label: 'Workflows' },
  { key: 'roleTemplates', label: 'Role templates' },
  { key: 'kpis', label: 'KPIs' },
  { key: 'features', label: 'Features' },
  { key: 'industryReports', label: 'Industry reports' },
];
const STRUCTURAL = new Set<keyof Blueprint>(['entities', 'forms', 'workflows', 'roleTemplates', 'levels']);
const PURPOSES: FormPurpose[] = ['VISIT', 'ENTITY', 'TASK', 'EXPENSE', 'ATTENDANCE', 'SURVEY', 'INSPECTION', 'ORDER'];
const TONES: Tone[] = ['neutral', 'blue', 'sky', 'teal', 'green', 'amber', 'red', 'violet'];
const KPI_UNITS: KpiDef['unit'][] = ['%', 'count', 'INR', 'km', 'hrs', 'min', 'score'];
const NO_EVIDENCE = { photo: false, gps: false, signature: false, comment: false };

function bumpVersion(v: string, kind: BumpKind) {
  const [a, b, c] = v.split('.').map((n) => parseInt(n, 10) || 0);
  return kind === 'major' ? `${a + 1}.0.0` : kind === 'minor' ? `${a}.${(b ?? 0) + 1}.0` : `${a}.${b ?? 0}.${(c ?? 0) + 1}`;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function dupes(keys: string[]) {
  const seen = new Set<string>();
  return [...new Set(keys.filter((k) => (seen.has(k) ? true : (seen.add(k), false))))];
}

/** Structural validation; anything returned blocks saving. */
function validate(d: Blueprint): string[] {
  const out: string[] = [];
  if (!d.name.trim()) out.push('Blueprint name is required.');
  (['ORG_REPORTING', 'TERRITORY'] as const).forEach((t) => {
    if (d.levels[t].some((l) => !l.trim())) out.push(`${TREE_TITLE[t]}: every level needs a name.`);
  });
  if (d.customerTypes.length === 0) out.push('At least one customer type is required.');
  dupes(d.entities.map((e) => e.key)).forEach((k) => out.push(`Duplicate entity key "${k}".`));
  d.entities.forEach((e) => {
    if (!e.displayName.trim()) out.push(`Entity ${e.key}: display name is required.`);
    dupes(e.fields.map((f) => f.key)).forEach((k) => out.push(`Entity ${e.displayName}: duplicate field key "${k}".`));
  });
  dupes(d.forms.map((f) => f.key)).forEach((k) => out.push(`Duplicate form key "${k}".`));
  d.forms.forEach((f) => {
    if (f.fields.length === 0) out.push(`Form ${f.name}: add at least one field.`);
    dupes(f.fields.map((x) => x.key)).forEach((k) => out.push(`Form ${f.name}: duplicate field key "${k}".`));
  });
  d.workflows.forEach((w) => {
    const initial = w.states.filter((s) => s.isInitial).length;
    if (initial !== 1) out.push(`Workflow ${w.name}: exactly one initial state is required (found ${initial}).`);
    if (!w.states.some((s) => s.isFinal)) out.push(`Workflow ${w.name}: at least one final state is required.`);
    dupes(w.states.map((s) => s.key)).forEach((k) => out.push(`Workflow ${w.name}: duplicate state key "${k}".`));
    const keys = new Set(w.states.map((s) => s.key));
    if (w.transitions.some((t) => !keys.has(t.from) || !keys.has(t.to))) out.push(`Workflow ${w.name}: a transition points to a missing state.`);
    if (!d.entities.some((e) => e.key === w.entityKey)) out.push(`Workflow ${w.name}: bound entity "${w.entityKey}" does not exist.`);
  });
  if (d.roleTemplates.length === 0) out.push('At least one role template is required.');
  dupes(d.roleTemplates.map((r) => r.name.trim().toLowerCase())).forEach((k) => out.push(`Duplicate role template "${k}".`));
  if (d.roleTemplates.some((r) => !r.name.trim())) out.push('Every role template needs a name.');
  dupes(d.kpis.map((k) => k.key)).forEach((k) => out.push(`Duplicate KPI key "${k}".`));
  if (d.kpis.some((k) => !k.key || !k.name.trim() || !k.formula.trim())) out.push('Every KPI needs a key, name and formula.');
  return out;
}

/** States reachable from the initial state — used to flag orphans. */
function unreachable(w: WorkflowDef) {
  const start = w.states.find((s) => s.isInitial)?.key;
  if (!start) return [];
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length) {
    const k = queue.shift()!;
    w.transitions.filter((t) => t.from === k).forEach((t) => {
      if (!seen.has(t.to)) {
        seen.add(t.to);
        queue.push(t.to);
      }
    });
  }
  return w.states.filter((s) => !seen.has(s.key)).map((s) => s.label);
}

export default function BlueprintEditorPage() {
  const { code } = useParams();
  const bp = usePlatform((s) => s.blueprints.find((b) => b.code === code));
  if (!bp)
    return (
      <>
        <PageHeader title="Blueprint not found" breadcrumbs={[{ label: 'Blueprint Studio', to: '/sa/blueprints' }, { label: code ?? '—' }]} />
        <Card>
          <EmptyState
            title={`No blueprint with code ${code}`}
            description="It may have been deleted, or the link is wrong."
            action={
              <Link to="/sa/blueprints">
                <Button>Back to studio</Button>
              </Link>
            }
          />
        </Card>
      </>
    );
  return <Editor key={`${bp.code}:${bp.updatedAt}`} bp={bp} />;
}

const TABS: { key: TabKey; label: string; icon: typeof Boxes }[] = [
  { key: 'overview', label: 'Overview', icon: LayoutGrid },
  { key: 'terminology', label: 'Terminology', icon: Languages },
  { key: 'hierarchy', label: 'Hierarchy', icon: Network },
  { key: 'customers', label: 'Customer types & outcomes', icon: Users2 },
  { key: 'entities', label: 'Entities', icon: Boxes },
  { key: 'forms', label: 'Forms', icon: FileText },
  { key: 'workflows', label: 'Workflows', icon: GitBranch },
  { key: 'roles', label: 'Role templates', icon: ShieldCheck },
  { key: 'kpis', label: 'KPIs', icon: BarChart3 },
  { key: 'features', label: 'Features & reports', icon: ListChecks },
];

function Editor({ bp }: { bp: Blueprint }) {
  const [sp, setSp] = useSearchParams();
  const tab = (TABS.some((t) => t.key === sp.get('tab')) ? sp.get('tab') : 'overview') as TabKey;
  const setTab = (k: TabKey) =>
    setSp(
      (p) => {
        p.set('tab', k);
        return p;
      },
      { replace: true },
    );
  const [d, setD] = useState<Blueprint>(() => structuredClone(bp));
  const patch: Patch = (fn) => setD((prev) => produce(prev, fn));
  const allTenants = usePlatform((s) => s.tenants);
  const tenants = useMemo(() => allTenants.filter((t) => t.blueprintCode === bp.code && t.status !== 'ARCHIVED'), [allTenants, bp.code]);
  const changed = useMemo(() => SECTIONS.filter((s) => !same(d[s.key], bp[s.key])), [d, bp]);
  const dirty = changed.length > 0;
  const issues = useMemo(() => validate(d), [d]);
  const [saveOpen, setSaveOpen] = useState(false);

  const discard = async () => {
    if (await confirm({ title: 'Discard unsaved changes?', message: `Changes to ${changed.map((c) => c.label).join(', ')} will be lost.`, confirmLabel: 'Discard', tone: 'danger' })) setD(structuredClone(bp));
  };

  const publish = async () => {
    if (!(await confirm({ title: `Publish ${bp.name} v${bp.version}?`, message: 'It becomes selectable in the tenant onboarding wizard. Existing tenants are not changed.', confirmLabel: 'Publish' }))) return;
    mutatePlatform(
      (x) => {
        const b = x.blueprints.find((y) => y.code === bp.code)!;
        b.status = 'PUBLISHED';
        b.updatedAt = nowISO();
      },
      { module: 'Blueprints', action: 'blueprint.published', target: bp.name, before: { status: 'DRAFT', version: bp.version }, after: { status: 'PUBLISHED', version: bp.version } },
    ) && toast.success(`${bp.name} published`);
  };

  const counts: Partial<Record<TabKey, number>> = { entities: d.entities.length, forms: d.forms.length, workflows: d.workflows.length, roles: d.roleTemplates.length, kpis: d.kpis.length };

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Blueprint Studio', to: '/sa/blueprints' }, { label: bp.name }]}
        title={
          <span className="inline-flex items-center gap-2">
            <DynIcon name={d.icon} size={20} className="text-brand-600" />
            {d.name || 'Untitled blueprint'}
          </span>
        }
        badge={
          <span className="inline-flex flex-wrap gap-1.5">
            <Badge tone={bp.status === 'PUBLISHED' ? 'green' : 'amber'} dot>
              {bp.status === 'PUBLISHED' ? 'Published' : 'Draft'}
            </Badge>
            <Badge tone="neutral">v{bp.version}</Badge>
            {dirty && <Badge tone="violet">Unsaved changes</Badge>}
          </span>
        }
        description={`${d.industry} · code ${bp.code} · last saved ${fmtDateTime(bp.updatedAt)}`}
        actions={
          <>
            <Button variant="ghost" icon={RotateCcw} disabled={!dirty} onClick={discard}>
              Discard
            </Button>
            {bp.status === 'DRAFT' && !dirty && (
              <Button icon={Send} onClick={publish}>
                Publish
              </Button>
            )}
            <Button variant="primary" icon={Save} disabled={!dirty} onClick={() => setSaveOpen(true)}>
              Save version…
            </Button>
          </>
        }
      />
      <Callout tone="neutral" className="mb-3">
        {tenants.length > 0 ? (
          <>
            {tenants.length} tenant{tenants.length === 1 ? ' was' : 's were'} onboarded from this blueprint ({tenants.slice(0, 3).map((t) => t.name).join(', ')}
            {tenants.length > 3 ? '…' : ''}). They own their copy of the configuration — saving here creates a new version for future onboarding and is <b>not applied retroactively</b>.
          </>
        ) : (
          <>No tenant uses this blueprint yet. Saved versions apply to tenants onboarded afterwards; tenants never receive blueprint changes retroactively.</>
        )}
      </Callout>
      {dirty && issues.length > 0 && (
        <Callout tone="warning" className="mb-3" title={`${issues.length} issue${issues.length === 1 ? '' : 's'} must be fixed before saving`}>
          <ul className="list-disc pl-4">
            {issues.slice(0, 6).map((i) => (
              <li key={i}>{i}</li>
            ))}
            {issues.length > 6 && <li>…and {issues.length - 6} more</li>}
          </ul>
        </Callout>
      )}
      <Tabs<TabKey> className="mb-4" value={tab} onChange={setTab} items={TABS.map((t) => ({ ...t, count: counts[t.key] }))} />
      {tab === 'overview' && <OverviewTab d={d} bp={bp} patch={patch} tenants={tenants} />}
      {tab === 'terminology' && <TerminologyTab d={d} patch={patch} />}
      {tab === 'hierarchy' && <HierarchyTab d={d} patch={patch} />}
      {tab === 'customers' && <CustomersTab d={d} patch={patch} />}
      {tab === 'entities' && <EntitiesTab d={d} patch={patch} />}
      {tab === 'forms' && <FormsTab d={d} patch={patch} />}
      {tab === 'workflows' && <WorkflowsTab d={d} patch={patch} />}
      {tab === 'roles' && <RolesTab d={d} patch={patch} />}
      {tab === 'kpis' && <KpisTab d={d} bp={bp} patch={patch} />}
      {tab === 'features' && <FeaturesTab d={d} patch={patch} />}
      {saveOpen && <SaveDialog bp={bp} d={d} changed={changed.map((c) => c.key)} issues={issues} onClose={() => setSaveOpen(false)} />}
    </>
  );
}

/* ------------------------------ Save ------------------------------ */
function SaveDialog({ bp, d, changed, issues, onClose }: { bp: Blueprint; d: Blueprint; changed: (keyof Blueprint)[]; issues: string[]; onClose: () => void }) {
  const [kind, setKind] = useState<BumpKind>(changed.some((c) => STRUCTURAL.has(c)) ? 'minor' : 'patch');
  const [note, setNote] = useState('');
  const [publishNow, setPublishNow] = useState(bp.status === 'PUBLISHED');
  const next = bumpVersion(bp.version, kind);
  const labels = SECTIONS.filter((s) => changed.includes(s.key)).map((s) => s.label);

  const save = () => {
    const ts = nowISO();
    // KPI definitions carry their own version — bump those whose formula/unit/target changed.
    const kpis = d.kpis.map((k) => {
      const prev = bp.kpis.find((p) => p.key === k.key);
      return prev && (prev.formula !== k.formula || prev.unit !== k.unit || prev.target !== k.target) ? { ...k, version: prev.version + 1 } : k;
    });
    const status = publishNow ? 'PUBLISHED' : 'DRAFT';
    const ok = mutatePlatform(
      (x) => {
        const i = x.blueprints.findIndex((y) => y.code === bp.code);
        x.blueprints[i] = { ...structuredClone(d), kpis, version: next, status, updatedAt: ts };
      },
      {
        module: 'Blueprints',
        action: status === 'PUBLISHED' && bp.status === 'DRAFT' ? 'blueprint.published' : 'blueprint.updated',
        target: d.name,
        before: { version: bp.version, status: bp.status },
        after: { version: next, status, changed: labels.join(', '), ...(note.trim() ? { note: note.trim() } : {}) },
        reason: note.trim() || undefined,
      },
    );
    if (ok) {
      toast.success(`${d.name} saved as v${next}${status === 'PUBLISHED' ? ' (published)' : ' (draft)'}`);
      onClose();
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Save blueprint version"
      description={`v${bp.version} → v${next}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" icon={Save} disabled={issues.length > 0} onClick={save}>
            Save v{next}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {issues.length > 0 && (
          <Callout tone="danger" title="Fix validation issues first">
            {issues[0]}
            {issues.length > 1 ? ` (+${issues.length - 1} more)` : ''}
          </Callout>
        )}
        <Field label="Changed sections">
          <div className="flex flex-wrap gap-1.5">
            {labels.map((l) => (
              <Badge key={l} tone="blue">
                {l}
              </Badge>
            ))}
          </div>
        </Field>
        <Field label="Version bump" hint="Minor is suggested when entities, forms, workflows, roles or levels change.">
          <Segmented<BumpKind>
            value={kind}
            onChange={setKind}
            options={[
              { key: 'patch', label: `Patch · ${bumpVersion(bp.version, 'patch')}` },
              { key: 'minor', label: `Minor · ${bumpVersion(bp.version, 'minor')}` },
              { key: 'major', label: `Major · ${bumpVersion(bp.version, 'major')}` },
            ]}
          />
        </Field>
        <Field label="Change note" hint="Recorded in the platform audit trail.">
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="e.g. Added competitor-activity form and Distributor entity" />
        </Field>
        <Switch checked={publishNow} onChange={setPublishNow} label="Publish this version" description={publishNow ? 'Offered in the onboarding wizard immediately.' : 'Kept as a draft — not offered in onboarding.'} />
        <p className="text-xs text-ink-3">Existing tenants are not changed retroactively. Changed KPI formulas get their own version incremented.</p>
      </div>
    </Dialog>
  );
}

/* ------------------------------ Overview ------------------------------ */
function OverviewTab({ d, bp, patch, tenants }: { d: Blueprint; bp: Blueprint; patch: Patch; tenants: { id: string; name: string; status: string }[] }) {
  const maxLevels = Math.max(d.levels.ORG_REPORTING.length, d.levels.TERRITORY.length);
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <CardHeader title="Identity" description="Shown to Super Admin in the onboarding wizard." />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Name" required>
            <Input value={d.name} onChange={(e) => patch((x) => void (x.name = e.target.value))} />
          </Field>
          <Field label="Code" hint="Immutable identifier">
            <Input value={d.code} disabled className="font-mono" />
          </Field>
          <Field label="Industry">
            <Input value={d.industry} onChange={(e) => patch((x) => void (x.industry = e.target.value))} />
          </Field>
          <Field label="Fit">
            <Select value={d.fit} onChange={(v) => patch((x) => void (x.fit = v as Blueprint['fit']))} options={['Strong Fit', 'Good Fit']} />
          </Field>
          <Field label="Icon" className="sm:col-span-2">
            <div className="flex flex-wrap gap-1">
              {ICON_CHOICES.map((n) => (
                <button
                  key={n}
                  type="button"
                  title={n}
                  onClick={() => patch((x) => void (x.icon = n))}
                  className={cn('flex h-8 w-8 items-center justify-center rounded-md border', d.icon === n ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-line text-ink-3 hover:bg-slate-50')}
                >
                  <DynIcon name={n} size={15} />
                </button>
              ))}
            </div>
          </Field>
          <Field label="Description" className="sm:col-span-2">
            <Textarea value={d.description} rows={3} onChange={(e) => patch((x) => void (x.description = e.target.value))} />
          </Field>
        </div>
      </Card>
      <div className="space-y-4">
        <Card>
          <CardHeader title="Contents" />
          <KeyValue
            cols={2}
            items={[
              { label: 'Entities', value: d.entities.length },
              { label: 'Forms', value: d.forms.length },
              { label: 'Workflows', value: d.workflows.length },
              { label: 'Role templates', value: d.roleTemplates.length },
              { label: 'KPIs', value: d.kpis.length },
              { label: 'Industry reports', value: d.industryReports.length },
              { label: 'Hierarchy depth', value: `${maxLevels} levels` },
              { label: 'Live version', value: `v${bp.version}` },
            ]}
          />
          <p className="mt-3 text-xs text-ink-3">Tenants onboarded with this blueprint need a hierarchy-level quota of at least {maxLevels}; the onboarding wizard enforces this.</p>
        </Card>
        <Panel title={`Tenants using it (${tenants.length})`}>
          {tenants.length === 0 ? (
            <div className="px-4 py-5 text-[13px] text-ink-3">None yet.</div>
          ) : (
            <ul className="divide-y divide-line">
              {tenants.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-2 px-4 py-2 text-[13px]">
                  <Link to={`/sa/tenants/${t.id}`} className="truncate font-medium hover:text-brand-600">
                    {t.name}
                  </Link>
                  <Badge tone="neutral">{t.status.toLowerCase()}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}

/* ------------------------------ Terminology ------------------------------ */
function TerminologyTab({ d, patch }: { d: Blueprint; patch: Patch }) {
  const term = buildTerminology(d.terminology);
  const keys = Object.keys(TERM_LABELS) as (keyof typeof TERM_LABELS)[];
  const overridden = keys.filter((k) => d.terminology[k]);
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
      <Panel
        className="xl:col-span-2"
        title="Terminology overrides"
        description="Blank = platform default. Plurals and compounds are derived when left blank."
        actions={
          <Button size="sm" variant="ghost" icon={RotateCcw} disabled={overridden.length === 0} onClick={() => patch((x) => void (x.terminology = {}))}>
            Reset all
          </Button>
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-[13px]">
            <thead className="bg-slate-50 text-left text-xs text-ink-3">
              <tr>
                <th className="px-4 py-2 font-medium">Term</th>
                <th className="px-2 py-2 font-medium">Default</th>
                <th className="px-2 py-2 font-medium">Blueprint label</th>
                <th className="px-4 py-2 font-medium">Effective</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {keys.map((k) => (
                <tr key={k}>
                  <td className="px-4 py-1.5 text-ink-2">{TERM_LABELS[k]}</td>
                  <td className="px-2 py-1.5 text-ink-3">{DEFAULT_TERMINOLOGY[k]}</td>
                  <td className="px-2 py-1.5">
                    <Input
                      inputSize="sm"
                      value={d.terminology[k] ?? ''}
                      placeholder={DEFAULT_TERMINOLOGY[k]}
                      onChange={(e) =>
                        patch((x) => {
                          if (e.target.value) x.terminology[k] = e.target.value;
                          else delete x.terminology[k];
                        })
                      }
                    />
                  </td>
                  <td className="px-4 py-1.5">
                    <span className={cn(d.terminology[k] ? 'font-medium text-brand-700' : 'text-ink-2')}>{term[k]}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      <Card className="self-start">
        <CardHeader title="Preview" description="How field users will read the app." />
        <div className="space-y-2 rounded-lg border border-line bg-slate-50 p-3 text-[13px] text-ink-2">
          <p>
            <b>Today's {term.beatPlan}</b>: 14 {term.visits.toLowerCase()} across 2 {term.beats.toLowerCase()}.
          </p>
          <p>
            Add a new {term.customer.toLowerCase()} · Search {term.customers.toLowerCase()}
          </p>
          <p>
            Your {term.manager.toLowerCase()} approved 3 {term.claims.toLowerCase()} and assigned 2 {term.tasks.toLowerCase()}.
          </p>
          <p>
            {term.territories} › {term.employees}
          </p>
        </div>
        <p className="mt-3 text-xs text-ink-3">{overridden.length} of {keys.length} terms overridden.</p>
      </Card>
    </div>
  );
}

/* ------------------------------ Hierarchy ------------------------------ */
function HierarchyTab({ d, patch }: { d: Blueprint; patch: Patch }) {
  return (
    <>
      <Callout tone="info" className="mb-4">
        Level templates seed each tenant's two independent trees. Org Admins can add, insert (e.g. between Zone and Area) or deactivate levels later, up to the hierarchy-level quota Super Admin sets per tenant.
      </Callout>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {(['ORG_REPORTING', 'TERRITORY'] as const).map((t) => (
          <Card key={t}>
            <CardHeader title={TREE_TITLE[t]} description={t === 'ORG_REPORTING' ? 'Who reports to whom — drives approval routing and REPORTING_SUBTREE scope.' : 'Where work happens — drives customer ownership and TERRITORY_SUBTREE scope.'} />
            <LevelListEditor levels={d.levels[t]} onChange={(v) => patch((x) => void (x.levels[t] = v))} />
            <div className="mt-4 rounded-lg bg-slate-50 px-3 py-2 text-[13px] text-ink-2">
              <span className="text-xs text-ink-3">Breadcrumb preview: </span>
              {d.levels[t].map((l, i) => (
                <span key={i}>
                  {i > 0 && <span className="px-1 text-ink-4">›</span>}
                  {l || <i className="text-red-600">unnamed</i>}
                </span>
              ))}
            </div>
          </Card>
        ))}
      </div>
    </>
  );
}

/* ------------------------------ Customer types & outcomes ------------------------------ */
function CustomersTab({ d, patch }: { d: Blueprint; patch: Patch }) {
  const term = buildTerminology(d.terminology);
  const setTypes = (v: string[]) =>
    patch((x) => {
      x.customerTypes = v;
      // keep the core customer entity's Type dropdown in step
      const f = x.entities.find((e) => e.isSystem)?.fields.find((f) => f.key === 'type');
      if (f) f.options = v;
    });
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader title={`${term.customer} types`} description={`Options of the core ${term.customer.toLowerCase()} Type field; used in coverage norms and filters.`} />
        <ChipListEditor items={d.customerTypes} onChange={setTypes} min={1} placeholder="e.g. Modern Trade" />
      </Card>
      <Card>
        <CardHeader title={`${term.visit} outcomes`} description="Picked by field users when closing a visit; feed productivity reports." />
        <ChipListEditor items={d.visitOutcomes} onChange={(v) => patch((x) => void (x.visitOutcomes = v))} min={1} placeholder="e.g. Order booked" />
      </Card>
    </div>
  );
}

/* ------------------------------ Entities ------------------------------ */
function SideList<T extends { id: string }>({ items, selected, onSelect, render, onAdd, title }: { items: T[]; selected?: string; onSelect: (id: string) => void; render: (i: T) => { title: string; sub: string; icon?: string; badge?: ReactNode }; onAdd: () => void; title: string }) {
  return (
    <Panel
      title={title}
      actions={
        <Button size="xs" icon={Plus} onClick={onAdd}>
          Add
        </Button>
      }
      className="self-start"
    >
      <ul className="max-h-[60vh] divide-y divide-line overflow-y-auto">
        {items.map((i) => {
          const r = render(i);
          return (
            <li key={i.id}>
              <button type="button" onClick={() => onSelect(i.id)} className={cn('flex w-full items-center gap-2.5 px-3 py-2 text-left', selected === i.id ? 'bg-brand-50' : 'hover:bg-slate-50')}>
                {r.icon && (
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-slate-100 text-ink-3">
                    <DynIcon name={r.icon} size={14} />
                  </span>
                )}
                <span className="min-w-0 flex-1">
                  <span className={cn('block truncate text-[13px] font-medium', selected === i.id && 'text-brand-700')}>{r.title}</span>
                  <span className="block truncate text-xs text-ink-3">{r.sub}</span>
                </span>
                {r.badge}
              </button>
            </li>
          );
        })}
        {items.length === 0 && <li className="px-3 py-5 text-center text-[13px] text-ink-3">None yet</li>}
      </ul>
    </Panel>
  );
}

function EntitiesTab({ d, patch }: { d: Blueprint; patch: Patch }) {
  const [sel, setSel] = useState<string | undefined>(d.entities[0]?.id);
  const ent = d.entities.find((e) => e.id === sel) ?? d.entities[0];
  const upd = (fn: (e: Draft<EntityDef>) => void) =>
    patch((x) => {
      const e = x.entities.find((y) => y.id === ent!.id);
      if (e) fn(e);
    });

  const add = () => {
    let key = 'new_entity';
    let i = 2;
    while (d.entities.some((e) => e.key === key)) key = `new_entity_${i++}`;
    const e = { ...makeEntity(key, 'New entity', 'New entities', 'Box', '', [fld('name', 'Name', 'text', { required: true, showInList: true })]), id: uid('ent'), source: 'BLUEPRINT' as const, createdAt: nowISO(), updatedAt: nowISO() };
    patch((x) => void x.entities.push(e));
    setSel(e.id);
  };

  const remove = async () => {
    if (!ent || ent.isSystem) return;
    const wfs = d.workflows.filter((w) => w.entityKey === ent.key);
    const ok = await confirm({
      title: `Remove ${ent.displayName}?`,
      message: `Its fields, ${wfs.length} bound workflow(s) and entity permissions in role templates are removed from this blueprint draft.`,
      confirmLabel: 'Remove',
      tone: 'danger',
    });
    if (!ok) return;
    patch((x) => {
      x.entities = x.entities.filter((e) => e.id !== ent.id);
      x.workflows = x.workflows.filter((w) => w.entityKey !== ent.key);
      x.roleTemplates.forEach((r) => (r.permissions = r.permissions.filter((p) => !p.startsWith(`entity.${ent.key}.`))));
    });
    setSel(undefined);
  };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
      <SideList
        items={d.entities}
        selected={ent?.id}
        onSelect={setSel}
        onAdd={add}
        title="Entities"
        render={(e) => ({ title: e.displayName, sub: `${e.key} · ${e.fields.length} fields`, icon: e.icon, badge: e.isSystem ? <Badge tone="neutral">core</Badge> : !e.isActive ? <Badge tone="amber">off</Badge> : null })}
      />
      {!ent ? (
        <Card>
          <EmptyState icon={Boxes} title="No entities" description="Add a custom business entity such as Asset, Dealer or Sample issue." />
        </Card>
      ) : (
        <div className="min-w-0 space-y-4">
          <Card>
            <CardHeader
              title={ent.displayName}
              description={ent.isSystem ? 'Core customer entity — system fields are locked, custom fields can be added.' : 'Custom business entity'}
              actions={
                !ent.isSystem && (
                  <Button size="sm" variant="ghost" icon={Trash2} onClick={remove} className="text-red-600">
                    Remove entity
                  </Button>
                )
              }
            />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Field label="Display name">
                <Input inputSize="sm" value={ent.displayName} onChange={(e) => upd((x) => void (x.displayName = e.target.value))} />
              </Field>
              <Field label="Plural name">
                <Input inputSize="sm" value={ent.pluralName} onChange={(e) => upd((x) => void (x.pluralName = e.target.value))} />
              </Field>
              <Field label="Key" hint={ent.isSystem ? 'Locked' : 'Used in permissions'}>
                <Input
                  inputSize="sm"
                  className="font-mono"
                  value={ent.key}
                  disabled={ent.isSystem}
                  onChange={(e) => {
                    const nk = slugify(e.target.value);
                    const old = ent.key;
                    patch((x) => {
                      const en = x.entities.find((y) => y.id === ent.id)!;
                      en.key = nk;
                      x.workflows.forEach((w) => w.entityKey === old && (w.entityKey = nk));
                      x.roleTemplates.forEach((r) => (r.permissions = r.permissions.map((p) => (p.startsWith(`entity.${old}.`) ? p.replace(`entity.${old}.`, `entity.${nk}.`) : p))));
                    });
                  }}
                />
              </Field>
              <Field label="Icon">
                <Select selectSize="sm" value={ent.icon} onChange={(v) => upd((x) => void (x.icon = v))} options={ICON_CHOICES as unknown as string[]} />
              </Field>
              <Field label="Description" className="sm:col-span-2 xl:col-span-4">
                <Input inputSize="sm" value={ent.description} onChange={(e) => upd((x) => void (x.description = e.target.value))} />
              </Field>
            </div>
            <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
              <Switch size="sm" checked={ent.hasLocation} onChange={(v) => upd((x) => void (x.hasLocation = v))} label="Has geo-location" />
              <Switch size="sm" checked={ent.linkToTerritory} onChange={(v) => upd((x) => void (x.linkToTerritory = v))} label="Owned by a territory node" />
              <Switch size="sm" checked={ent.isActive} disabled={ent.isSystem} onChange={(v) => upd((x) => void (x.isActive = v))} label="Active" />
              <span className="text-xs text-ink-3">Workflow: {d.workflows.find((w) => w.key === ent.workflowKey)?.name ?? d.workflows.find((w) => w.entityKey === ent.key)?.name ?? 'none'}</span>
            </div>
          </Card>
          <Card>
            <CardHeader title={`Fields (${ent.fields.length})`} description="Expand a field to set its type, options, validation and conditional visibility." />
            <FieldListEditor
              fields={ent.fields}
              showListToggle
              referenceEntities={d.entities.filter((e) => e.id !== ent.id).map((e) => ({ key: e.key, label: e.displayName }))}
              onChange={(f) => upd((x) => void (x.fields = f as typeof x.fields))}
            />
          </Card>
          <Card>
            <CardHeader
              title={`Relationships (${ent.relationships.length})`}
              actions={
                <Button
                  size="xs"
                  icon={Plus}
                  disabled={d.entities.length < 2}
                  onClick={() => {
                    const target = d.entities.find((e) => e.id !== ent.id)!;
                    upd((x) => void x.relationships.push({ id: uid('rel'), key: target.key, label: `Belongs to ${target.displayName}`, targetEntityKey: target.key, cardinality: 'MANY_TO_ONE' }));
                  }}
                >
                  Add relationship
                </Button>
              }
            />
            {ent.relationships.length === 0 ? (
              <p className="text-[13px] text-ink-3">No relationships. Link this entity to another (e.g. Work order → Asset).</p>
            ) : (
              <div className="space-y-2">
                {ent.relationships.map((r) => (
                  <div key={r.id} className="flex flex-wrap items-center gap-2">
                    <Input inputSize="sm" value={r.label} className="min-w-[160px] flex-1" onChange={(e) => upd((x) => void (x.relationships.find((y) => y.id === r.id)!.label = e.target.value))} aria-label="Relationship label" />
                    <Select
                      selectSize="sm"
                      className="w-44"
                      value={r.cardinality}
                      onChange={(v) => upd((x) => void (x.relationships.find((y) => y.id === r.id)!.cardinality = v as typeof r.cardinality))}
                      options={[
                        { value: 'MANY_TO_ONE', label: 'Many → one' },
                        { value: 'ONE_TO_MANY', label: 'One → many' },
                        { value: 'MANY_TO_MANY', label: 'Many ↔ many' },
                      ]}
                    />
                    <Select
                      selectSize="sm"
                      className="w-44"
                      value={r.targetEntityKey}
                      onChange={(v) =>
                        upd((x) => {
                          const y = x.relationships.find((z) => z.id === r.id)!;
                          y.targetEntityKey = v;
                          y.key = v;
                        })
                      }
                      options={d.entities.filter((e) => e.id !== ent.id).map((e) => ({ value: e.key, label: e.displayName }))}
                    />
                    <IconButton icon={Trash2} label="Remove relationship" size="sm" variant="danger" onClick={() => upd((x) => void (x.relationships = x.relationships.filter((y) => y.id !== r.id)))} />
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}

/* ------------------------------ Forms ------------------------------ */
function FormsTab({ d, patch }: { d: Blueprint; patch: Patch }) {
  const [sel, setSel] = useState<string | undefined>(d.forms[0]?.id);
  const f = d.forms.find((x) => x.id === sel) ?? d.forms[0];
  const upd = (fn: (x: Draft<FormDef>) => void) =>
    patch((x) => {
      const y = x.forms.find((z) => z.id === f!.id);
      if (y) fn(y);
    });
  const add = () => {
    let key = 'new_form';
    let i = 2;
    while (d.forms.some((x) => x.key === key)) key = `new_form_${i++}`;
    const nf = { ...makeForm(key, 'New form', 'VISIT', '', [fld('notes', 'Notes', 'textarea')]), id: uid('frm'), updatedAt: nowISO() };
    patch((x) => void x.forms.push(nf));
    setSel(nf.id);
  };
  const remove = async () => {
    if (!f) return;
    if (await confirm({ title: `Remove ${f.name}?`, message: 'The form is removed from this blueprint draft.', confirmLabel: 'Remove', tone: 'danger' })) {
      patch((x) => void (x.forms = x.forms.filter((y) => y.id !== f.id)));
      setSel(undefined);
    }
  };
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
      <SideList items={d.forms} selected={f?.id} onSelect={setSel} onAdd={add} title="Forms" render={(x) => ({ title: x.name, sub: `${x.purpose.toLowerCase()} · ${x.fields.length} fields`, icon: 'FileText' })} />
      {!f ? (
        <Card>
          <EmptyState icon={FileText} title="No forms" description="Add a visit, inspection, survey or order form." />
        </Card>
      ) : (
        <div className="min-w-0 space-y-4">
          <Card>
            <CardHeader
              title={f.name}
              description={`Form v${f.version} · ${f.availableOffline ? 'available offline' : 'online only'}`}
              actions={
                <Button size="sm" variant="ghost" icon={Trash2} onClick={remove} className="text-red-600">
                  Remove form
                </Button>
              }
            />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Field label="Name">
                <Input inputSize="sm" value={f.name} onChange={(e) => upd((x) => void (x.name = e.target.value))} />
              </Field>
              <Field label="Key">
                <Input inputSize="sm" className="font-mono" value={f.key} onChange={(e) => upd((x) => void (x.key = slugify(e.target.value)))} />
              </Field>
              <Field label="Purpose">
                <Select selectSize="sm" value={f.purpose} onChange={(v) => upd((x) => void (x.purpose = v as FormPurpose))} options={PURPOSES.map((p) => ({ value: p, label: p.charAt(0) + p.slice(1).toLowerCase() }))} />
              </Field>
              <Field label="Linked entity">
                <Select selectSize="sm" value={f.entityKey ?? ''} placeholder="None" onChange={(v) => upd((x) => void (x.entityKey = v || undefined))} options={[{ value: '', label: 'None' }, ...d.entities.map((e) => ({ value: e.key, label: e.displayName }))]} />
              </Field>
              <Field label="Description" className="sm:col-span-2 xl:col-span-3">
                <Input inputSize="sm" value={f.description} onChange={(e) => upd((x) => void (x.description = e.target.value))} />
              </Field>
              <div className="flex items-end pb-1">
                <Switch size="sm" checked={f.availableOffline} onChange={(v) => upd((x) => void (x.availableOffline = v))} label="Available offline" />
              </div>
            </div>
          </Card>
          <div className="grid grid-cols-1 gap-4 2xl:grid-cols-2">
            <Card className="min-w-0">
              <CardHeader title={`Fields (${f.fields.length})`} description="Reorder with the arrows; expand a field for options and conditional visibility." />
              <FieldListEditor fields={f.fields} referenceEntities={d.entities.map((e) => ({ key: e.key, label: e.displayName }))} onChange={(v) => upd((x) => void (x.fields = v as typeof x.fields))} />
            </Card>
            <FormPreview key={f.id} form={f} />
          </div>
        </div>
      )}
    </div>
  );
}

function FormPreview({ form }: { form: FormDef }) {
  const [values, setValues] = useState<Record<string, unknown>>(() => defaultValues(form.fields));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [mode, setMode] = useState<'web' | 'mobile'>('web');
  const [showHidden, setShowHidden] = useState(false);
  return (
    <Card className="min-w-0 self-start">
      <CardHeader
        title="Live preview"
        description="Rendered by the dynamic form engine from the field metadata."
        actions={
          <Segmented<'web' | 'mobile'>
            size="sm"
            value={mode}
            onChange={setMode}
            options={[
              { key: 'web', label: 'Web' },
              { key: 'mobile', label: 'Mobile' },
            ]}
          />
        }
      />
      <div className={cn('rounded-lg border border-line bg-slate-50/50 p-3', mode === 'mobile' && 'mx-auto max-w-[360px]')}>
        <DynamicForm fields={form.fields} values={values} onChange={setValues} errors={errors} mobile={mode === 'mobile'} showHidden={showHidden} />
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <Switch size="sm" checked={showHidden} onChange={setShowHidden} label="Show conditionally hidden fields" />
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setValues(defaultValues(form.fields));
              setErrors({});
            }}
          >
            Reset
          </Button>
          <Button
            size="sm"
            icon={ListChecks}
            onClick={() => {
              const e = validateValues(form.fields, values);
              setErrors(e);
              const n = Object.keys(e).length;
              if (n) toast.warning(`${n} field${n === 1 ? '' : 's'} need attention`);
              else toast.success('Preview submission is valid (nothing is saved)');
            }}
          >
            Test validation
          </Button>
        </div>
      </div>
    </Card>
  );
}

/* ------------------------------ Workflows ------------------------------ */
function WorkflowsTab({ d, patch }: { d: Blueprint; patch: Patch }) {
  const [sel, setSel] = useState<string | undefined>(d.workflows[0]?.id);
  const [hl, setHl] = useState<string | null>(null);
  const w = d.workflows.find((x) => x.id === sel) ?? d.workflows[0];
  const upd = (fn: (x: Draft<WorkflowDef>) => void) =>
    patch((x) => {
      const y = x.workflows.find((z) => z.id === w!.id);
      if (y) fn(y);
    });

  const add = () => {
    const target = d.entities.find((e) => !e.isSystem) ?? d.entities[0];
    if (!target) return toast.error('Add an entity first — workflows are bound to an entity.');
    let key = `${target.key}_flow`;
    let i = 2;
    while (d.workflows.some((x) => x.key === key)) key = `${target.key}_flow_${i++}`;
    const nw: WorkflowDef = {
      id: uid('wf'),
      key,
      entityKey: target.key,
      name: `${target.displayName} workflow`,
      description: '',
      states: [
        { key: 'open', label: 'Open', tone: 'blue', isInitial: true, ...gridPos(0) },
        { key: 'in_progress', label: 'In progress', tone: 'amber', ...gridPos(1) },
        { key: 'closed', label: 'Closed', tone: 'green', isFinal: true, ...gridPos(2) },
      ],
      transitions: [
        { id: uid('tr'), from: 'open', to: 'in_progress', label: 'Start', allowedRoleIds: [], evidence: { ...NO_EVIDENCE, gps: true }, requiresApproval: false },
        { id: uid('tr'), from: 'in_progress', to: 'closed', label: 'Close', allowedRoleIds: [], evidence: { ...NO_EVIDENCE, photo: true, comment: true }, requiresApproval: false },
      ],
      version: 1,
      status: 'PUBLISHED',
      isCore: false,
      updatedAt: nowISO(),
      source: 'BLUEPRINT',
    };
    patch((x) => void x.workflows.push(nw));
    setSel(nw.id);
  };
  const remove = async () => {
    if (!w) return;
    if (await confirm({ title: `Remove ${w.name}?`, message: 'The workflow is removed from this blueprint draft.', confirmLabel: 'Remove', tone: 'danger' })) {
      patch((x) => {
        x.workflows = x.workflows.filter((y) => y.id !== w.id);
        x.entities.forEach((e) => e.workflowKey === w.key && (e.workflowKey = undefined));
      });
      setSel(undefined);
    }
  };

  const addState = () =>
    upd((x) => {
      let k = `state_${x.states.length + 1}`;
      let i = 2;
      while (x.states.some((s) => s.key === k)) k = `state_${x.states.length + i++}`;
      x.states.push({ key: k, label: 'New state', tone: 'neutral', ...gridPos(x.states.length) });
    });
  const renameState = (old: string, nk: string) =>
    upd((x) => {
      x.states.find((s) => s.key === old)!.key = nk;
      x.transitions.forEach((t) => {
        if (t.from === old) t.from = nk;
        if (t.to === old) t.to = nk;
      });
    });
  const stateOpts = w?.states.map((s) => ({ value: s.key, label: s.label })) ?? [];
  const orphans = w ? unreachable(w) : [];

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
      <SideList
        items={d.workflows}
        selected={w?.id}
        onSelect={setSel}
        onAdd={add}
        title="Workflows"
        render={(x) => ({ title: x.name, sub: `${d.entities.find((e) => e.key === x.entityKey)?.displayName ?? x.entityKey} · ${x.states.length} states`, icon: 'GitBranch' })}
      />
      {!w ? (
        <Card>
          <EmptyState icon={GitBranch} title="No custom workflows" description="Core modules (visits, tasks, claims…) use built-in workflows. Add a state machine for a custom entity." />
        </Card>
      ) : (
        <div className="min-w-0 space-y-4">
          <Card>
            <CardHeader
              title={w.name}
              description="Custom statuses, allowed transitions and mandatory evidence. Transition roles are mapped to the tenant's roles after onboarding."
              actions={
                <Button size="sm" variant="ghost" icon={Trash2} onClick={remove} className="text-red-600">
                  Remove workflow
                </Button>
              }
            />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Field label="Name">
                <Input inputSize="sm" value={w.name} onChange={(e) => upd((x) => void (x.name = e.target.value))} />
              </Field>
              <Field label="Key">
                <Input inputSize="sm" className="font-mono" value={w.key} onChange={(e) => upd((x) => void (x.key = slugify(e.target.value)))} />
              </Field>
              <Field label="Bound entity">
                <Select selectSize="sm" value={w.entityKey} onChange={(v) => upd((x) => void (x.entityKey = v))} options={d.entities.map((e) => ({ value: e.key, label: e.displayName }))} />
              </Field>
            </div>
          </Card>
          <Panel
            title="State diagram"
            actions={
              <Button size="xs" variant="ghost" icon={Wand2} onClick={() => upd((x) => x.states.forEach((s, i) => Object.assign(s, gridPos(i))))}>
                Auto-layout
              </Button>
            }
            bodyClassName="p-3"
          >
            <WorkflowDiagram wf={w} highlight={hl} />
            {orphans.length > 0 && (
              <p className="mt-2 flex items-center gap-1.5 text-xs text-amber-700">
                <CircleAlert size={13} /> Not reachable from the initial state: {orphans.join(', ')}
              </p>
            )}
          </Panel>
          <Panel
            title={`States (${w.states.length})`}
            actions={
              <Button size="xs" icon={Plus} onClick={addState}>
                Add state
              </Button>
            }
          >
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-[13px]">
                <thead className="bg-slate-50 text-left text-xs text-ink-3">
                  <tr>
                    <th className="px-3 py-2 font-medium">Key</th>
                    <th className="px-2 py-2 font-medium">Label</th>
                    <th className="px-2 py-2 font-medium">Colour</th>
                    <th className="px-2 py-2 font-medium">Initial</th>
                    <th className="px-2 py-2 font-medium">Final</th>
                    <th className="px-2 py-2 font-medium">SLA (h)</th>
                    <th className="px-2 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {w.states.map((s: WorkflowState) => (
                    <tr key={s.key}>
                      <td className="px-3 py-1.5">
                        <Input inputSize="sm" className="w-32 font-mono" defaultValue={s.key} onBlur={(e) => {
                          const nk = slugify(e.target.value);
                          if (!nk || nk === s.key) return void (e.target.value = s.key);
                          if (w.states.some((x) => x.key === nk)) {
                            toast.error(`State key "${nk}" already exists`);
                            e.target.value = s.key;
                            return;
                          }
                          renameState(s.key, nk);
                        }} aria-label="State key" />
                      </td>
                      <td className="px-2 py-1.5">
                        <Input inputSize="sm" className="w-40" value={s.label} onChange={(e) => upd((x) => void (x.states.find((y) => y.key === s.key)!.label = e.target.value))} aria-label="State label" />
                      </td>
                      <td className="px-2 py-1.5">
                        <Select selectSize="sm" className="w-28" value={s.tone} onChange={(v) => upd((x) => void (x.states.find((y) => y.key === s.key)!.tone = v as Tone))} options={TONES} />
                      </td>
                      <td className="px-2 py-1.5">
                        <Radio name={`initial-${w.id}`} checked={Boolean(s.isInitial)} onChange={() => upd((x) => x.states.forEach((y) => (y.isInitial = y.key === s.key)))} label={<span className="sr-only">Initial</span>} />
                      </td>
                      <td className="px-2 py-1.5">
                        <Checkbox checked={Boolean(s.isFinal)} onChange={(v) => upd((x) => void (x.states.find((y) => y.key === s.key)!.isFinal = v))} label={<span className="sr-only">Final</span>} />
                      </td>
                      <td className="px-2 py-1.5">
                        <NumberInput className="w-20" value={s.slaHours ?? null} min={0} onChange={(v) => upd((x) => void (x.states.find((y) => y.key === s.key)!.slaHours = v ?? undefined))} />
                      </td>
                      <td className="px-2 py-1.5 text-right">
                        <IconButton
                          icon={Trash2}
                          label="Remove state"
                          size="xs"
                          variant="danger"
                          disabled={w.states.length <= 2}
                          onClick={() =>
                            upd((x) => {
                              x.states = x.states.filter((y) => y.key !== s.key);
                              x.transitions = x.transitions.filter((t) => t.from !== s.key && t.to !== s.key);
                            })
                          }
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
          <Panel
            title={`Transitions (${w.transitions.length})`}
            description="Hover a row to highlight it in the diagram."
            actions={
              <Button
                size="xs"
                icon={Plus}
                onClick={() => upd((x) => void x.transitions.push({ id: uid('tr'), from: x.states[0].key, to: x.states[x.states.length - 1].key, label: 'Move', allowedRoleIds: [], evidence: { ...NO_EVIDENCE }, requiresApproval: false }))}
              >
                Add transition
              </Button>
            }
          >
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-[13px]">
                <thead className="bg-slate-50 text-left text-xs text-ink-3">
                  <tr>
                    <th className="px-3 py-2 font-medium">From</th>
                    <th className="px-2 py-2 font-medium">To</th>
                    <th className="px-2 py-2 font-medium">Action label</th>
                    <th className="px-2 py-2 font-medium">Mandatory evidence</th>
                    <th className="px-2 py-2 font-medium">Approval</th>
                    <th className="px-2 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {w.transitions.map((t) => {
                    const ut = (fn: (y: Draft<WorkflowDef['transitions'][number]>) => void) => upd((x) => fn(x.transitions.find((y) => y.id === t.id)!));
                    return (
                      <tr key={t.id} onMouseEnter={() => setHl(t.id)} onMouseLeave={() => setHl(null)} className={cn(hl === t.id && 'bg-brand-50/50')}>
                        <td className="px-3 py-1.5">
                          <Select selectSize="sm" className="w-36" value={t.from} onChange={(v) => ut((y) => void (y.from = v))} options={stateOpts} />
                        </td>
                        <td className="px-2 py-1.5">
                          <Select selectSize="sm" className="w-36" value={t.to} onChange={(v) => ut((y) => void (y.to = v))} options={stateOpts} />
                        </td>
                        <td className="px-2 py-1.5">
                          <Input inputSize="sm" className="w-36" value={t.label} onChange={(e) => ut((y) => void (y.label = e.target.value))} aria-label="Transition label" />
                        </td>
                        <td className="px-2 py-1.5">
                          <div className="flex gap-3">
                            {(['photo', 'gps', 'signature', 'comment'] as const).map((k) => (
                              <Checkbox key={k} checked={t.evidence[k]} onChange={(v) => ut((y) => void (y.evidence[k] = v))} label={<span className="text-xs">{k === 'gps' ? 'GPS' : k.charAt(0).toUpperCase() + k.slice(1)}</span>} />
                            ))}
                          </div>
                        </td>
                        <td className="px-2 py-1.5">
                          <Checkbox checked={t.requiresApproval} onChange={(v) => ut((y) => void (y.requiresApproval = v))} label={<span className="text-xs">Required</span>} />
                        </td>
                        <td className="px-2 py-1.5 text-right">
                          <IconButton icon={Trash2} label="Remove transition" size="xs" variant="danger" onClick={() => upd((x) => void (x.transitions = x.transitions.filter((y) => y.id !== t.id)))} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
}

/* ------------------------------ Role templates ------------------------------ */
function RolesTab({ d, patch }: { d: Blueprint; patch: Patch }) {
  const [idx, setIdx] = useState(0);
  const r = d.roleTemplates[Math.min(idx, d.roleTemplates.length - 1)];
  const i = Math.min(idx, d.roleTemplates.length - 1);
  const upd = (fn: (x: Draft<RoleTemplate>) => void) => patch((x) => fn(x.roleTemplates[i]));
  const has = (p: string) => r?.permissions.includes(p);
  const toggle = (keys: string[], on: boolean) =>
    upd((x) => {
      const set = new Set(x.permissions);
      keys.forEach((k) => (on ? set.add(k) : set.delete(k)));
      x.permissions = [...set];
    });
  const items = d.roleTemplates.map((t, j) => ({ ...t, id: String(j) }));

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
      <SideList
        items={items}
        selected={String(i)}
        onSelect={(id) => setIdx(Number(id))}
        title="Role templates"
        onAdd={() => {
          patch((x) => void x.roleTemplates.push({ name: `New role ${x.roleTemplates.length + 1}`, description: '', dataScope: 'OWN', permissions: ['portal.employee.access', 'portal.mobile.access'] }));
          setIdx(d.roleTemplates.length);
        }}
        render={(t) => ({ title: t.name, sub: `${SCOPE_META[t.dataScope].label} · ${t.permissions.length} permissions`, icon: 'ShieldCheck' })}
      />
      {!r ? (
        <Card>
          <EmptyState icon={ShieldCheck} title="No role templates" />
        </Card>
      ) : (
        <div className="min-w-0 space-y-4">
          <Card>
            <CardHeader
              title={r.name || 'Untitled role'}
              description="Seeded as an editable tenant role at onboarding."
              actions={
                <>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={Copy}
                    onClick={() => {
                      patch((x) => void x.roleTemplates.push({ ...structuredClone(r), name: `${r.name} (copy)` }));
                      setIdx(d.roleTemplates.length);
                    }}
                  >
                    Duplicate
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={Trash2}
                    className="text-red-600"
                    disabled={d.roleTemplates.length <= 1}
                    onClick={() => {
                      patch((x) => void x.roleTemplates.splice(i, 1));
                      setIdx(0);
                    }}
                  >
                    Remove
                  </Button>
                </>
              }
            />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Role name">
                <Input inputSize="sm" value={r.name} onChange={(e) => upd((x) => void (x.name = e.target.value))} />
              </Field>
              <Field label="Data scope" hint={SCOPE_META[r.dataScope].description}>
                <Select selectSize="sm" value={r.dataScope} onChange={(v) => upd((x) => void (x.dataScope = v as DataScope))} options={(Object.keys(SCOPE_META) as DataScope[]).map((s) => ({ value: s, label: `${s} — ${SCOPE_META[s].label}` }))} />
              </Field>
              <Field label="Description" className="sm:col-span-2">
                <Input inputSize="sm" value={r.description} onChange={(e) => upd((x) => void (x.description = e.target.value))} />
              </Field>
            </div>
            <p className="mt-3 text-xs text-ink-3">
              {r.permissions.length} permissions selected · scope {r.dataScope}
            </p>
          </Card>
          <Panel title="Module permissions" description="Granular module.entity.action keys.">
            <div className="divide-y divide-line">
              {PERMISSION_GROUPS.map((g) => {
                const keys = g.perms.map((p) => p.key);
                const n = keys.filter(has).length;
                return (
                  <div key={g.key} className="px-4 py-3">
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      <Checkbox checked={n === keys.length} indeterminate={n > 0 && n < keys.length} onChange={(v) => toggle(keys, v)} label={<span className="text-[13px] font-semibold">{g.label}</span>} />
                      <span className="text-xs text-ink-3">
                        {g.module} · {n}/{keys.length}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 gap-x-4 gap-y-1.5 pl-6 sm:grid-cols-2 xl:grid-cols-3">
                      {g.perms.map((p) => (
                        <Checkbox key={p.key} checked={Boolean(has(p.key))} onChange={(v) => toggle([p.key], v)} label={<span className={cn('text-[13px]', p.sensitive && 'text-amber-700')}>{p.label}</span>} />
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </Panel>
          <Panel title="Entity permissions" description="Generated from this blueprint's entities.">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[420px] text-[13px]">
                <thead className="bg-slate-50 text-left text-xs text-ink-3">
                  <tr>
                    <th className="px-4 py-2 font-medium">Entity</th>
                    {ENTITY_ACTIONS.map((a) => (
                      <th key={a} className="px-2 py-2 text-center font-medium capitalize">
                        {a}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {d.entities.map((e) => (
                    <tr key={e.id}>
                      <td className="px-4 py-1.5">{e.displayName}</td>
                      {ENTITY_ACTIONS.map((a) => (
                        <td key={a} className="px-2 py-1.5">
                          <div className="flex justify-center">
                            <Checkbox checked={Boolean(has(entityPerm(e.key, a)))} onChange={(v) => toggle([entityPerm(e.key, a)], v)} label={<span className="sr-only">{`${a} ${e.displayName}`}</span>} />
                          </div>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
}

/* ------------------------------ KPIs ------------------------------ */
function KpisTab({ d, bp, patch }: { d: Blueprint; bp: Blueprint; patch: Patch }) {
  return (
    <Panel
      title={`KPI definitions (${d.kpis.length})`}
      description="Formulas are evaluated by the KPI engine. Changing a formula, unit or target increments that KPI's version on save."
      actions={
        <Button
          size="xs"
          icon={Plus}
          onClick={() =>
            patch((x) => {
              let k = 'new_kpi';
              let i = 2;
              while (x.kpis.some((y) => y.key === k)) k = `new_kpi_${i++}`;
              x.kpis.push({ key: k, name: 'New KPI', formula: 'count(visits.completed)', unit: 'count', version: 1 });
            })
          }
        >
          Add KPI
        </Button>
      }
    >
      {d.kpis.length === 0 ? (
        <EmptyState compact icon={BarChart3} title="No industry KPIs" description="Core KPIs (attendance %, visit compliance…) are always available." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-[13px]">
            <thead className="bg-slate-50 text-left text-xs text-ink-3">
              <tr>
                <th className="px-3 py-2 font-medium">Key</th>
                <th className="px-2 py-2 font-medium">Name</th>
                <th className="px-2 py-2 font-medium">Formula</th>
                <th className="px-2 py-2 font-medium">Unit</th>
                <th className="px-2 py-2 font-medium">Target</th>
                <th className="px-2 py-2 font-medium">Version</th>
                <th className="px-2 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {d.kpis.map((k, i) => {
                const prev = bp.kpis.find((p) => p.key === k.key);
                const willBump = prev && (prev.formula !== k.formula || prev.unit !== k.unit || prev.target !== k.target);
                return (
                  <tr key={i}>
                    <td className="px-3 py-1.5">
                      <Input inputSize="sm" className="w-36 font-mono" value={k.key} onChange={(e) => patch((x) => void (x.kpis[i].key = slugify(e.target.value)))} aria-label="KPI key" />
                    </td>
                    <td className="px-2 py-1.5">
                      <Input inputSize="sm" className="w-48" value={k.name} onChange={(e) => patch((x) => void (x.kpis[i].name = e.target.value))} aria-label="KPI name" />
                    </td>
                    <td className="px-2 py-1.5">
                      <Input inputSize="sm" className="w-64 font-mono" value={k.formula} onChange={(e) => patch((x) => void (x.kpis[i].formula = e.target.value))} aria-label="KPI formula" />
                    </td>
                    <td className="px-2 py-1.5">
                      <Select selectSize="sm" className="w-24" value={k.unit} onChange={(v) => patch((x) => void (x.kpis[i].unit = v as KpiDef['unit']))} options={KPI_UNITS} />
                    </td>
                    <td className="px-2 py-1.5">
                      <NumberInput className="w-24" value={k.target ?? null} onChange={(v) => patch((x) => void (x.kpis[i].target = v ?? undefined))} />
                    </td>
                    <td className="px-2 py-1.5 whitespace-nowrap">
                      v{k.version}
                      {willBump && <span className="ml-1 text-xs text-violet-700">→ v{prev!.version + 1}</span>}
                      {!prev && <span className="ml-1 text-xs text-violet-700">new</span>}
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      <IconButton icon={Trash2} label="Remove KPI" size="xs" variant="danger" onClick={() => patch((x) => void x.kpis.splice(i, 1))} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

/* ------------------------------ Features & reports ------------------------------ */
function FeaturesTab({ d, patch }: { d: Blueprint; patch: Patch }) {
  const industry = REPORT_CATALOG.filter((r) => r.kind === 'INDUSTRY');
  const core = REPORT_CATALOG.filter((r) => r.kind === 'CORE').length;
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Card className="self-start">
        <CardHeader title="Industry-specific features" description="Highlights shown in the onboarding wizard and to the tenant." />
        <ChipListEditor items={d.features} onChange={(v) => patch((x) => void (x.features = v))} placeholder="e.g. Offline order capture" />
      </Card>
      <Panel title={`Industry reports (${d.industryReports.length} of ${industry.length})`} description={`All ${core} core reports (RPT-01..21) are available to every tenant; pick the industry reports this blueprint enables.`}>
        <ul className="divide-y divide-line">
          {industry.map((r) => (
            <li key={r.id} className="flex items-start gap-3 px-4 py-2">
              <Checkbox
                checked={d.industryReports.includes(r.id)}
                onChange={(v) => patch((x) => void (x.industryReports = v ? [...x.industryReports, r.id].sort() : x.industryReports.filter((y) => y !== r.id)))}
                label={
                  <span className="text-[13px]">
                    <span className="font-mono text-xs text-ink-3">{r.id}</span> <span className="font-medium">{r.name}</span>
                    <span className="block text-xs text-ink-3">
                      {r.category} · {r.description}
                    </span>
                  </span>
                }
              />
            </li>
          ))}
        </ul>
        <p className="border-t border-line px-4 py-2 text-xs text-ink-3">{REPORT_TITLE_NOTE}</p>
      </Panel>
    </div>
  );
}
