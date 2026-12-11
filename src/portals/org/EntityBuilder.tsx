import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { CheckCircle2, Database, ExternalLink, Link2, Lock, Plus, RotateCcw, Save, ShieldCheck, Trash2, Undo2 } from 'lucide-react';
import type { EntityDef, EntityRelationship, FieldDef, FieldType } from '@/types';
import { toJsonSchema, toUiSchema, validateValues, defaultValues } from '@/lib/forms';
import { DynIcon, ICON_CHOICES } from '@/lib/icons';
import { cn, slugify, uid } from '@/lib/utils';
import { fmtDateTime, nowISO } from '@/lib/time';
import { ENTITY_ACTIONS, entityPerm } from '@/data/permissions';
import { mutateWs, useWriteBlock } from '@/store/workspaces';
import { confirm, toast } from '@/store/toast';
import { usePerms, useScope, useTenant, useTerm, useWorkspace } from '@/hooks';
import {
  Badge, Button, Callout, Checkbox, Dialog, EmptyState, Field, IconButton, Input, Panel, PageHeader, QuotaMeter, Select, SimulatedBadge, Switch, Tabs, Textarea,
} from '@/components/ui';
import { DynamicForm } from '@/components/domain/DynamicForm';
import { FieldCanvas, FieldPalette, FieldProperties, JsonBlock } from '@/features/studio/FieldDesigner';
import { cleanFields, fieldDiffSummary, fieldProblems, newField, sameJson } from '@/features/studio/fieldUtils';
import { recordCount, referenceOptionsFor } from '@/features/studio/records';

type TabKey = 'fields' | 'relationships' | 'preview' | 'schema' | 'settings';

export default function EntityBuilderPage() {
  const ws = useWorkspace();
  const tenant = useTenant();
  const perms = usePerms();
  const term = useTerm();
  const block = useWriteBlock();
  const canManage = perms.has('studio.entity.manage') && !block;
  const [params, setParams] = useSearchParams();
  const entities = ws.entities;
  const selectedId = params.get('id') ?? entities.find((e) => !e.isSystem)?.id ?? entities[0]?.id;
  const saved = entities.find((e) => e.id === selectedId);
  const tab = (params.get('tab') as TabKey) || 'fields';

  const [draft, setDraft] = useState<EntityDef | null>(null);
  const [selField, setSelField] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    setDraft(saved ? structuredClone(saved) : null);
    setSelField(null);
  }, [saved?.id, saved?.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = !!draft && !!saved && !sameJson(draft, saved);
  const problems = draft ? fieldProblems(draft.fields) : [];
  const customCount = entities.filter((e) => !e.isSystem).length;
  const maxEntities = tenant.limits.maxEntities;
  const atLimit = maxEntities !== null && customCount >= maxEntities;

  const setTab = (t: TabKey) => {
    const p = new URLSearchParams(params);
    p.set('tab', t);
    setParams(p, { replace: true });
  };

  const select = async (id: string) => {
    if (id === selectedId) return;
    if (dirty && !(await confirm({ title: 'Discard unpublished changes?', message: `Changes to “${draft?.displayName}” have not been published.`, confirmLabel: 'Discard', tone: 'danger' }))) return;
    const p = new URLSearchParams(params);
    p.set('id', id);
    setParams(p);
  };

  const update = (patch: Partial<EntityDef>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const setFields = (fields: FieldDef[]) => update({ fields });

  const addField = (type: FieldType) => {
    if (!draft || !canManage) return;
    const f = newField(type, draft.fields);
    setFields([...draft.fields, f]);
    setSelField(f.id);
  };

  const publish = async () => {
    if (!draft || !saved) return;
    if (problems.length) {
      toast.error('Fix the field problems first', problems[0]);
      return;
    }
    const removed = saved.fields.filter((f) => !draft.fields.some((x) => x.id === f.id));
    const recordsWithData = removed.length && !saved.isSystem ? ws.records.filter((r) => r.entityKey === saved.key && removed.some((f) => r.data[f.key] !== undefined && r.data[f.key] !== '')).length : 0;
    if (recordsWithData && !(await confirm({ title: 'Remove fields that hold data?', message: `${recordsWithData} record(s) have values in ${removed.map((f) => `“${f.label}”`).join(', ')}. Values are retained in storage but no longer shown or validated.`, confirmLabel: 'Publish anyway' }))) return;
    const summary = `Entity “${draft.displayName}”: ${fieldDiffSummary(saved.fields, draft.fields)}`;
    const next: EntityDef = { ...draft, fields: cleanFields(draft.fields), updatedAt: nowISO() };
    const ok = mutateWs(
      (w) => {
        const i = w.entities.findIndex((e) => e.id === next.id);
        if (i < 0) throw new Error('Entity no longer exists');
        w.entities[i] = next;
      },
      { config: { area: 'ENTITIES', summary }, audit: { module: 'Entity Builder', action: 'entity.published', target: draft.displayName, before: { fields: saved.fields.length }, after: { fields: next.fields.length } } },
    );
    if (ok) toast.success('Entity published', `${summary}. New config version created; mobile apps pick it up on next sync (simulated).`);
  };

  const recCount = saved ? recordCount(ws, saved) : 0;
  const entityOptions = entities.filter((e) => e.isActive).map((e) => ({ value: e.key, label: `${e.displayName} (${e.key})` }));

  return (
    <>
      <PageHeader
        icon={Database}
        title="Entity builder"
        description="Define business objects with custom fields, validations and relationships — no code. Every entity gets auto-generated permissions, a records screen and API schema."
        actions={
          <>
            {maxEntities !== null && <QuotaMeter used={customCount} limit={maxEntities} label="Custom entities (plan limit)" className="w-48" />}
            <Button variant="primary" icon={Plus} disabled={!canManage || atLimit} title={!perms.has('studio.entity.manage') ? 'Requires studio.entity.manage' : atLimit ? 'Plan limit reached — ask Sumago to raise maxEntities' : undefined} onClick={() => setCreating(true)}>
              New entity
            </Button>
          </>
        }
      />
      {block && <Callout tone="warning" className="mb-4">{block}</Callout>}
      {!perms.has('studio.entity.manage') && <Callout tone="neutral" className="mb-4">You can view entity definitions; editing needs the “studio.entity.manage” permission.</Callout>}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[250px_minmax(0,1fr)] xl:grid-cols-[250px_minmax(0,1fr)_330px]">
        {/* entity list */}
        <Panel title="Entities" description={`${entities.length} defined`} bodyClassName="p-2">
          <ul className="space-y-1">
            {entities.map((e) => (
              <li key={e.id}>
                <button
                  type="button"
                  onClick={() => select(e.id)}
                  className={cn('flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left', e.id === selectedId ? 'bg-brand-50 ring-1 ring-brand-200' : 'hover:bg-slate-50', !e.isActive && 'opacity-60')}
                >
                  <span className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-lg', e.id === selectedId ? 'bg-brand-600 text-brand-contrast' : 'bg-slate-100 text-ink-2')}>
                    <DynIcon name={e.icon} size={15} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1 truncate text-[13px] font-medium">
                      {e.displayName}
                      {e.isSystem && <Lock size={11} className="text-ink-4" />}
                    </span>
                    <span className="block truncate text-[11px] text-ink-3">
                      {e.fields.length} fields · {recordCount(ws, e)} records
                    </span>
                  </span>
                  <Badge tone={e.isSystem ? 'neutral' : e.source === 'TENANT' ? 'blue' : 'violet'}>{e.isSystem ? 'Core' : e.source === 'TENANT' ? 'Custom' : 'Blueprint'}</Badge>
                </button>
              </li>
            ))}
          </ul>
        </Panel>

        {!draft || !saved ? (
          <Panel className="xl:col-span-2">
            <EmptyState icon={Database} title="No entity selected" description="Create an entity to model a business object such as Orders, Assets or Inspections." />
          </Panel>
        ) : (
          <>
            {/* center */}
            <div className="min-w-0 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface px-4 py-3 shadow-card">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
                    <DynIcon name={draft.icon} size={18} />
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h2 className="truncate text-[15px] font-semibold">{draft.displayName}</h2>
                      <span className="font-mono text-xs text-ink-3">{draft.key}</span>
                      {dirty ? <Badge tone="amber" dot>Unpublished changes</Badge> : <Badge tone="green" dot>Published</Badge>}
                    </div>
                    <div className="text-xs text-ink-3">
                      {recCount} records · updated {fmtDateTime(saved.updatedAt)} · config v{ws.configVersion}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Button size="sm" icon={Undo2} disabled={!dirty} onClick={() => setDraft(structuredClone(saved))}>
                    Discard
                  </Button>
                  <Button size="sm" variant="primary" icon={Save} disabled={!dirty || !canManage} onClick={publish}>
                    Publish
                  </Button>
                </div>
              </div>

              <Tabs
                value={tab}
                onChange={setTab}
                items={[
                  { key: 'fields', label: 'Fields', count: draft.fields.length },
                  { key: 'relationships', label: 'Relationships', count: draft.relationships.length },
                  { key: 'preview', label: 'Record preview' },
                  { key: 'schema', label: 'JSON schema' },
                  { key: 'settings', label: 'Settings' },
                ]}
              />

              {problems.length > 0 && (
                <Callout tone="warning" title="Resolve before publishing">
                  <ul className="list-disc pl-4">
                    {problems.slice(0, 5).map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                </Callout>
              )}

              {tab === 'fields' && (
                <>
                  {canManage && (
                    <div className="rounded-xl border border-line bg-surface p-3 shadow-card">
                      <div className="mb-2 text-xs font-medium text-ink-3">Field palette — drag onto the canvas or click to append</div>
                      <FieldPalette compact onAdd={addField} />
                    </div>
                  )}
                  <div className="rounded-xl border border-line bg-slate-50/60 p-3">
                    <FieldCanvas
                      fields={draft.fields}
                      onChange={setFields}
                      selectedId={selField}
                      onSelect={setSelField}
                      readOnly={!canManage}
                      renderBadges={(f) => (f.showInList ? <Badge tone="sky">List</Badge> : f.unique ? <Badge tone="teal">Unique</Badge> : null)}
                    />
                  </div>
                </>
              )}

              {tab === 'relationships' && <RelationshipsTab draft={draft} onChange={(relationships) => update({ relationships })} readOnly={!canManage} />}
              {tab === 'preview' && <PreviewTab ent={draft} />}
              {tab === 'schema' && (
                <div className="grid grid-cols-1 gap-3 2xl:grid-cols-2">
                  <Panel title="JSON Schema (draft 2020-12)" description="Stored in dynamic_entities.json_schema; validated server-side (AJV) and on device.">
                    <JsonBlock value={toJsonSchema(draft.fields, draft.displayName)} className="rounded-none border-0" />
                  </Panel>
                  <Panel title="UI schema" description="Consumed by the web and React Native renderers.">
                    <JsonBlock value={toUiSchema(draft.fields)} className="rounded-none border-0" />
                  </Panel>
                </div>
              )}
              {tab === 'settings' && <SettingsTab draft={draft} saved={saved} update={update} readOnly={!canManage} recCount={recCount} />}
            </div>

            {/* right pane */}
            <div className="min-w-0 lg:col-span-2 xl:col-span-1">
              {tab === 'fields' && selField && draft.fields.find((f) => f.id === selField) ? (
                <Panel title="Field properties" actions={<Button size="xs" variant="ghost" onClick={() => setSelField(null)}>Close</Button>} bodyClassName="p-4">
                  <FieldProperties
                    mode="entity"
                    field={draft.fields.find((f) => f.id === selField)!}
                    fields={draft.fields}
                    readOnly={!canManage}
                    entityOptions={entityOptions}
                    onChange={(patch) => setFields(draft.fields.map((f) => (f.id === selField ? { ...f, ...patch } : f)))}
                    onDelete={() => {
                      const victim = draft.fields.find((f) => f.id === selField)!;
                      setFields(draft.fields.filter((f) => f.id !== selField).map((f) => (f.visibleIf?.fieldKey === victim.key ? { ...f, visibleIf: null } : f)));
                      setSelField(null);
                    }}
                  />
                </Panel>
              ) : (
                <EntityOverview ent={draft} recCount={recCount} customerTerm={term.customers} />
              )}
            </div>
          </>
        )}
      </div>

      <NewEntityDialog
        open={creating}
        onClose={() => setCreating(false)}
        existingKeys={entities.map((e) => e.key)}
        onCreated={(id) => {
          setCreating(false);
          const p = new URLSearchParams();
          p.set('id', id);
          p.set('tab', 'fields');
          setParams(p);
        }}
      />
    </>
  );
}

/* ------------------------------------------------------------------ overview */
function EntityOverview({ ent, recCount, customerTerm }: { ent: EntityDef; recCount: number; customerTerm: string }) {
  const ws = useWorkspace();
  const rolesWith = (perm: string) => ws.roles.filter((r) => r.isActive && (r.permissions.includes(perm) || r.name === 'Org Admin')).length;
  const forms = ws.forms.filter((f) => f.entityKey === ent.key || f.fields.some((x) => x.referenceEntity === ent.key));
  const wfDef = ws.workflows.find((w) => w.key === ent.workflowKey);
  return (
    <div className="space-y-3">
      <Panel title="Generated for this entity" bodyClassName="p-4 space-y-4">
        <div>
          <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-ink-3">
            <ShieldCheck size={13} /> Permissions (auto-generated)
          </div>
          {ent.isSystem ? (
            <p className="text-xs text-ink-2">The core {customerTerm.toLowerCase()} entity uses the customer.record.* permissions.</p>
          ) : (
            <ul className="space-y-1">
              {ENTITY_ACTIONS.map((a) => (
                <li key={a} className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-mono text-ink-2">{entityPerm(ent.key, a)}</span>
                  <span className="text-ink-3">{rolesWith(entityPerm(ent.key, a))} roles</span>
                </li>
              ))}
            </ul>
          )}
          <Link to="/org/permissions" className="mt-2 inline-flex text-xs font-medium text-brand-700 hover:underline">
            Assign in permission matrix
          </Link>
        </div>
        <div>
          <div className="mb-1 text-xs font-medium text-ink-3">Navigation & screens</div>
          {ent.isSystem ? (
            <Link to="/org/customers" className="inline-flex items-center gap-1 text-[13px] text-brand-700 hover:underline">
              {customerTerm} screen <ExternalLink size={12} />
            </Link>
          ) : ent.isActive ? (
            <p className="text-[13px] text-ink-2">
              Appears under <b>Records</b> in the menu for users with view permission.{' '}
              <Link to={`/org/records/${ent.key}`} className="inline-flex items-center gap-0.5 text-brand-700 hover:underline">
                Open {ent.pluralName} <ExternalLink size={12} />
              </Link>
            </p>
          ) : (
            <p className="text-[13px] text-ink-3">Inactive — hidden from menus and mobile forms.</p>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2 text-center">
          <div className="rounded-lg bg-slate-50 py-2">
            <div className="tabular text-lg font-semibold">{recCount}</div>
            <div className="text-[11px] text-ink-3">Records</div>
          </div>
          <div className="rounded-lg bg-slate-50 py-2">
            <div className="tabular text-lg font-semibold">{forms.length}</div>
            <div className="text-[11px] text-ink-3">Forms using it</div>
          </div>
        </div>
        <div className="text-xs text-ink-2">
          Workflow:{' '}
          {wfDef ? (
            <Link to={`/org/studio/workflows?id=${wfDef.id}`} className="font-medium text-brand-700 hover:underline">
              {wfDef.name}
            </Link>
          ) : (
            <span className="text-ink-3">none (status-less records)</span>
          )}
        </div>
      </Panel>
      <Callout tone="neutral" icon={CheckCircle2}>
        Select a field on the canvas to edit its properties, validation and conditional visibility.
      </Callout>
    </div>
  );
}

/* ------------------------------------------------------------------ preview */
function PreviewTab({ ent }: { ent: EntityDef }) {
  const ws = useWorkspace();
  const scope = useScope();
  const [values, setValues] = useState<Record<string, unknown>>(() => defaultValues(ent.fields));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [checked, setChecked] = useState(false);
  const refOptions = useMemo(() => referenceOptionsFor(ws, scope.customerIds), [ws, scope.customerIds]);
  useEffect(() => {
    setErrors({});
    setChecked(false);
  }, [ent.fields]);
  const run = () => {
    const e = validateValues(ent.fields, values);
    setErrors(e);
    setChecked(true);
  };
  return (
    <Panel
      title={`New ${ent.displayName.toLowerCase()} — live preview`}
      description="Rendered from the current draft. Conditional fields appear as you fill values; validation mirrors the server."
      actions={
        <>
          <Button size="sm" icon={RotateCcw} onClick={() => { setValues(defaultValues(ent.fields)); setErrors({}); setChecked(false); }}>
            Reset
          </Button>
          <Button size="sm" variant="primary" icon={CheckCircle2} onClick={run}>
            Validate
          </Button>
        </>
      }
      bodyClassName="p-4"
    >
      {checked && (Object.keys(errors).length ? <Callout tone="danger" className="mb-4">{Object.keys(errors).length} validation error(s) — see the highlighted fields.</Callout> : <Callout tone="success" className="mb-4">Valid. This payload would be accepted.</Callout>)}
      <DynamicForm fields={ent.fields} values={values} onChange={setValues} errors={errors} referenceOptions={refOptions} />
      <details className="mt-4">
        <summary className="cursor-pointer text-xs font-medium text-ink-3">Payload (data JSONB)</summary>
        <JsonBlock value={values} className="mt-2" />
      </details>
    </Panel>
  );
}

/* ------------------------------------------------------------------ relationships */
const CARDINALITY: Record<EntityRelationship['cardinality'], string> = { MANY_TO_ONE: 'Many → one', ONE_TO_MANY: 'One → many', MANY_TO_MANY: 'Many ↔ many' };

function RelationshipsTab({ draft, onChange, readOnly }: { draft: EntityDef; onChange: (r: EntityRelationship[]) => void; readOnly: boolean }) {
  const ws = useWorkspace();
  const [label, setLabel] = useState('');
  const [target, setTarget] = useState('');
  const [card, setCard] = useState<EntityRelationship['cardinality']>('MANY_TO_ONE');
  const referencedBy = ws.entities.filter((e) => e.key !== draft.key && (e.fields.some((f) => f.type === 'reference' && f.referenceEntity === draft.key) || e.relationships.some((r) => r.targetEntityKey === draft.key)));
  const add = () => {
    const key = slugify(label);
    if (!key || !target) return;
    if (draft.relationships.some((r) => r.key === key)) return toast.error('Relationship key already exists');
    onChange([...draft.relationships, { id: uid('rel'), key, label: label.trim(), targetEntityKey: target, cardinality: card }]);
    setLabel('');
  };
  return (
    <div className="space-y-3">
      <Panel title="Relationships" description="Links to other entities. Many → one relationships also appear as reference fields on forms.">
        {draft.relationships.length === 0 ? (
          <EmptyState icon={Link2} title="No relationships yet" compact />
        ) : (
          <ul className="divide-y divide-line">
            {draft.relationships.map((r) => {
              const t = ws.entities.find((e) => e.key === r.targetEntityKey);
              return (
                <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                  <span className="flex h-7 w-7 items-center justify-center rounded-md bg-slate-100 text-ink-2">
                    <DynIcon name={t?.icon} size={14} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-medium">{r.label}</div>
                    <div className="text-xs text-ink-3">
                      <span className="font-mono">{r.key}</span> → {t?.displayName ?? r.targetEntityKey}
                    </div>
                  </div>
                  <Select
                    selectSize="sm"
                    className="w-36"
                    disabled={readOnly}
                    value={r.cardinality}
                    onChange={(v) => onChange(draft.relationships.map((x) => (x.id === r.id ? { ...x, cardinality: v as EntityRelationship['cardinality'] } : x)))}
                    options={Object.entries(CARDINALITY).map(([value, l]) => ({ value, label: l }))}
                  />
                  {!readOnly && <IconButton icon={Trash2} label="Remove relationship" size="sm" variant="danger" onClick={() => onChange(draft.relationships.filter((x) => x.id !== r.id))} />}
                </li>
              );
            })}
          </ul>
        )}
        {!readOnly && (
          <div className="grid grid-cols-1 gap-2 border-t border-line p-4 sm:grid-cols-[1fr_1fr_140px_auto]">
            <Input placeholder="Label, e.g. Distributor" value={label} onChange={(e) => setLabel(e.target.value)} />
            <Select value={target} onChange={setTarget} placeholder="Target entity…" options={ws.entities.filter((e) => e.key !== draft.key).map((e) => ({ value: e.key, label: e.displayName }))} />
            <Select value={card} onChange={(v) => setCard(v as EntityRelationship['cardinality'])} options={Object.entries(CARDINALITY).map(([value, l]) => ({ value, label: l }))} />
            <Button icon={Plus} disabled={!label.trim() || !target} onClick={add}>
              Add
            </Button>
          </div>
        )}
      </Panel>
      <Panel title="Referenced by" description="Other entities that point to this one.">
        {referencedBy.length === 0 ? (
          <p className="px-4 py-3 text-[13px] text-ink-3">No other entity references {draft.displayName}.</p>
        ) : (
          <ul className="divide-y divide-line">
            {referencedBy.map((e) => (
              <li key={e.id} className="flex items-center gap-2 px-4 py-2 text-[13px]">
                <DynIcon name={e.icon} size={14} className="text-ink-3" />
                {e.displayName}
                <span className="text-xs text-ink-3">via {e.fields.filter((f) => f.referenceEntity === draft.key).map((f) => f.label).join(', ') || 'relationship'}</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

/* ------------------------------------------------------------------ settings */
function SettingsTab({ draft, saved, update, readOnly, recCount }: { draft: EntityDef; saved: EntityDef; update: (p: Partial<EntityDef>) => void; readOnly: boolean; recCount: number }) {
  const ws = useWorkspace();
  const [, setParams] = useSearchParams();
  const removable = !saved.isSystem && saved.source === 'TENANT' && recCount === 0;
  const remove = async () => {
    if (!(await confirm({ title: `Delete “${saved.displayName}”?`, message: 'The definition, its permissions and its menu entry are removed. This creates a new config version that can be rolled back.', confirmLabel: 'Delete entity', tone: 'danger' }))) return;
    const ok = mutateWs(
      (w) => {
        w.entities = w.entities.filter((e) => e.id !== saved.id);
        for (const r of w.roles) r.permissions = r.permissions.filter((p) => !p.startsWith(`entity.${saved.key}.`));
      },
      { config: { area: 'ENTITIES', summary: `Deleted entity “${saved.displayName}”` }, audit: { module: 'Entity Builder', action: 'entity.deleted', target: saved.displayName } },
    );
    if (ok) {
      toast.success('Entity deleted');
      setParams(new URLSearchParams());
    }
  };
  return (
    <Panel title="Entity settings" bodyClassName="p-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Display name" required>
          <Input value={draft.displayName} disabled={readOnly || draft.isSystem} onChange={(e) => update({ displayName: e.target.value })} />
        </Field>
        <Field label="Plural name" required>
          <Input value={draft.pluralName} disabled={readOnly || draft.isSystem} onChange={(e) => update({ pluralName: e.target.value })} />
        </Field>
        <Field label="Key" hint="Immutable after creation — used in APIs, permissions and JSONB.">
          <Input value={draft.key} disabled className="font-mono" />
        </Field>
        <Field label="Workflow" hint="State machine that governs record status.">
          <Select
            value={draft.workflowKey ?? ''}
            disabled={readOnly}
            onChange={(v) => update({ workflowKey: v || undefined })}
            placeholder="No workflow"
            options={ws.workflows.map((w) => ({ value: w.key, label: `${w.name}${w.entityKey === draft.key ? '' : ` (for ${w.entityKey})`}` }))}
          />
        </Field>
        <Field label="Description" className="sm:col-span-2">
          <Textarea value={draft.description} disabled={readOnly} onChange={(e) => update({ description: e.target.value })} rows={2} />
        </Field>
        <Field label="Icon" className="sm:col-span-2">
          <div className="flex flex-wrap gap-1.5">
            {ICON_CHOICES.map((name) => (
              <button
                key={name}
                type="button"
                disabled={readOnly}
                title={name}
                onClick={() => update({ icon: name })}
                className={cn('flex h-8 w-8 items-center justify-center rounded-md border', draft.icon === name ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-line text-ink-3 hover:bg-slate-50')}
              >
                <DynIcon name={name} size={15} />
              </button>
            ))}
          </div>
        </Field>
        <Switch checked={draft.linkToTerritory} disabled={readOnly} onChange={(v) => update({ linkToTerritory: v })} label="Link records to territory" description="Enables TERRITORY_SUBTREE data scope" />
        <Switch checked={draft.hasLocation} disabled={readOnly} onChange={(v) => update({ hasLocation: v })} label="Records have a location" description="Captures GPS on create; shown on maps" />
        {!draft.isSystem && (
          <Switch checked={draft.isActive} disabled={readOnly} onChange={(v) => update({ isActive: v })} label="Active" description="Inactive entities disappear from menus and mobile forms" />
        )}
      </div>
      <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-4">
        <span className="text-xs text-ink-3">
          Source: {draft.source === 'TENANT' ? 'created by this organization' : 'industry blueprint'} · created {fmtDateTime(draft.createdAt)}
        </span>
        {!draft.isSystem && (
          <Button size="sm" variant="ghost" icon={Trash2} className="text-red-600 hover:bg-red-50" disabled={readOnly || !removable} title={!removable ? 'Only custom entities without records can be deleted — deactivate instead' : undefined} onClick={remove}>
            Delete entity
          </Button>
        )}
      </div>
    </Panel>
  );
}

/* ------------------------------------------------------------------ create */
function NewEntityDialog({ open, onClose, existingKeys, onCreated }: { open: boolean; onClose: () => void; existingKeys: string[]; onCreated: (id: string) => void }) {
  const [name, setName] = useState('');
  const [plural, setPlural] = useState('');
  const [key, setKey] = useState('');
  const [keyTouched, setKeyTouched] = useState(false);
  const [desc, setDesc] = useState('');
  const [icon, setIcon] = useState('Box');
  const [territory, setTerritory] = useState(true);
  const [location, setLocation] = useState(false);
  const [starter, setStarter] = useState(true);
  useEffect(() => {
    if (open) {
      setName('');
      setPlural('');
      setKey('');
      setKeyTouched(false);
      setDesc('');
      setIcon('Box');
    }
  }, [open]);
  const effKey = keyTouched ? key : slugify(name);
  const clash = existingKeys.includes(effKey);
  const valid = name.trim().length > 1 && /^[a-z][a-z0-9_]*$/.test(effKey) && !clash;
  const create = () => {
    const now = nowISO();
    const fields: FieldDef[] = [];
    if (starter) {
      fields.push({ ...newField('text', []), key: 'name', label: `${name.trim()} name`, required: true, showInList: true });
      fields.push({ ...newField('date', fields), key: 'date', label: 'Date', showInList: true });
      fields.push({ ...newField('textarea', fields), key: 'notes', label: 'Notes' });
    }
    if (location) fields.push({ ...newField('geo', fields), key: 'location', label: 'Location', required: true });
    const ent: EntityDef = {
      id: uid('ent'),
      key: effKey,
      displayName: name.trim(),
      pluralName: plural.trim() || `${name.trim()}s`,
      description: desc.trim(),
      icon,
      fields,
      relationships: [],
      isSystem: false,
      isActive: true,
      linkToTerritory: territory,
      hasLocation: location,
      source: 'TENANT',
      createdAt: now,
      updatedAt: now,
    };
    const ok = mutateWs(
      (w) => {
        if (w.entities.some((e) => e.key === ent.key)) throw new Error('An entity with this key already exists');
        w.entities.push(ent);
        const admin = w.roles.find((r) => r.name === 'Org Admin');
        if (admin) for (const a of ENTITY_ACTIONS) if (!admin.permissions.includes(entityPerm(ent.key, a))) admin.permissions.push(entityPerm(ent.key, a));
      },
      { config: { area: 'ENTITIES', summary: `Created entity “${ent.displayName}”` }, audit: { module: 'Entity Builder', action: 'entity.created', target: ent.displayName, after: { key: ent.key, fields: fields.length } } },
    );
    if (ok) {
      toast.success(`${ent.displayName} created`, 'Permissions entity.' + ent.key + '.* were generated and the Records menu updated.');
      onCreated(ent.id);
    }
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="New entity"
      description="A custom business object stored as JSONB with its own schema, permissions and screens."
      size="lg"
      icon={Database}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!valid} onClick={create}>
            Create entity
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Display name" required>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Asset" />
        </Field>
        <Field label="Plural name">
          <Input value={plural} onChange={(e) => setPlural(e.target.value)} placeholder={name ? `${name}s` : 'e.g. Assets'} />
        </Field>
        <Field label="Key" hint="Lowercase, used in APIs and permissions" error={clash ? 'Key already used' : null}>
          <Input
            value={effKey}
            className="font-mono"
            onChange={(e) => {
              setKeyTouched(true);
              setKey(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_'));
            }}
          />
        </Field>
        <Field label="Description">
          <Input value={desc} onChange={(e) => setDesc(e.target.value)} />
        </Field>
        <Field label="Icon" className="sm:col-span-2">
          <div className="flex flex-wrap gap-1.5">
            {ICON_CHOICES.slice(0, 24).map((n) => (
              <button key={n} type="button" title={n} onClick={() => setIcon(n)} className={cn('flex h-8 w-8 items-center justify-center rounded-md border', icon === n ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-line text-ink-3 hover:bg-slate-50')}>
                <DynIcon name={n} size={15} />
              </button>
            ))}
          </div>
        </Field>
        <Checkbox checked={territory} onChange={setTerritory} label="Link records to territory" />
        <Checkbox checked={location} onChange={setLocation} label="Capture a location (geo-point field)" />
        <Checkbox checked={starter} onChange={setStarter} label="Start with name / date / notes fields" />
      </div>
      <div className="mt-4 flex items-center gap-2 text-xs text-ink-3">
        <SimulatedBadge label="Local" /> Creates a new config version in this browser. Migration of the JSONB schema is not needed — that is the point of the entity engine.
      </div>
    </Dialog>
  );
}
