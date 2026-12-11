import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Archive, CheckCircle2, CloudOff, Copy, Eye, EyeOff, FormInput, Monitor, Plus, RotateCcw, Save, Send, Smartphone, Undo2 } from 'lucide-react';
import type { FieldDef, FieldType, FormDef, FormPurpose } from '@/types';
import { defaultValues, isFieldVisible, toJsonSchema, toUiSchema, validateValues } from '@/lib/forms';
import { cn, slugify, uid } from '@/lib/utils';
import { fmtDateTime, nowISO } from '@/lib/time';
import { mutateWs, useWriteBlock } from '@/store/workspaces';
import { confirm, toast } from '@/store/toast';
import { usePerms, useScope, useTenant, useWorkspace } from '@/hooks';
import {
  Badge, Button, Callout, Dialog, EmptyState, Field, Input, MultiSelect, Panel, PageHeader, SearchInput, Segmented, Select, SimulatedBadge, StatusBadge, Switch, Tabs, Textarea, Checkbox,
} from '@/components/ui';
import { DynamicForm } from '@/components/domain/DynamicForm';
import { FieldCanvas, FieldPalette, FieldProperties, JsonBlock, PhoneFrame } from '@/features/studio/FieldDesigner';
import { cleanFields, fieldDiffSummary, fieldProblems, newField, sameJson } from '@/features/studio/fieldUtils';
import { referenceOptionsFor } from '@/features/studio/records';

const PURPOSES: { value: FormPurpose; label: string }[] = [
  { value: 'VISIT', label: 'Visit report' },
  { value: 'ENTITY', label: 'Entity record' },
  { value: 'ORDER', label: 'Order capture' },
  { value: 'INSPECTION', label: 'Inspection / audit' },
  { value: 'SURVEY', label: 'Survey' },
  { value: 'TASK', label: 'Task evidence' },
  { value: 'EXPENSE', label: 'Expense' },
  { value: 'ATTENDANCE', label: 'Attendance' },
];
const purposeLabel = (p: FormPurpose) => PURPOSES.find((x) => x.value === p)?.label ?? p;

type TabKey = 'build' | 'preview' | 'schema';

export default function FormBuilderPage() {
  const ws = useWorkspace();
  const perms = usePerms();
  const block = useWriteBlock();
  const canManage = perms.has('studio.form.manage') && !block;
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState('');
  const [purposeFilter, setPurposeFilter] = useState('');
  const selectedId = params.get('id') ?? ws.forms.find((f) => f.status !== 'ARCHIVED')?.id ?? ws.forms[0]?.id;
  const saved = ws.forms.find((f) => f.id === selectedId);
  const tab = (params.get('tab') as TabKey) || 'build';

  const [draft, setDraft] = useState<FormDef | null>(null);
  const [selField, setSelField] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    setDraft(saved ? structuredClone(saved) : null);
    setSelField(null);
  }, [saved?.id, saved?.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = !!draft && !!saved && !sameJson(draft, saved);
  const problems = draft ? fieldProblems(draft.fields) : [];
  const readOnly = !canManage || draft?.status === 'ARCHIVED';

  const forms = ws.forms.filter((f) => (!purposeFilter || f.purpose === purposeFilter) && (!q || f.name.toLowerCase().includes(q.toLowerCase())));

  const setTab = (t: TabKey) => {
    const p = new URLSearchParams(params);
    p.set('tab', t);
    setParams(p, { replace: true });
  };
  const select = async (id: string) => {
    if (id === selectedId) return;
    if (dirty && !(await confirm({ title: 'Discard unsaved changes?', message: `“${draft?.name}” has unsaved edits.`, confirmLabel: 'Discard', tone: 'danger' }))) return;
    const p = new URLSearchParams(params);
    p.set('id', id);
    setParams(p);
  };
  const update = (patch: Partial<FormDef>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const setFields = (fields: FieldDef[]) => update({ fields });
  const addField = (type: FieldType) => {
    if (!draft || readOnly) return;
    const f = newField(type, draft.fields);
    setFields([...draft.fields, f]);
    setSelField(f.id);
  };

  const commit = async (mode: 'draft' | 'publish') => {
    if (!draft || !saved) return;
    if (problems.length) {
      toast.error('Fix the field problems first', problems[0]);
      return;
    }
    if (draft.fields.length === 0) {
      toast.error('Add at least one field');
      return;
    }
    if (mode === 'draft' && saved.status === 'PUBLISHED' && !(await confirm({ title: 'Take the live form offline?', message: `v${saved.version} is published. Saving as a draft withdraws it from field users until you publish again. To keep it live, use Publish instead.`, confirmLabel: 'Save as draft' }))) return;
    const now = nowISO();
    const next: FormDef =
      mode === 'publish'
        ? { ...draft, fields: cleanFields(draft.fields), status: 'PUBLISHED', version: saved.publishedAt ? saved.version + 1 : saved.version, publishedAt: now, updatedAt: now }
        : { ...draft, fields: cleanFields(draft.fields), status: 'DRAFT', updatedAt: now };
    const diff = fieldDiffSummary(saved.fields, draft.fields);
    const summary = mode === 'publish' ? `Published form “${next.name}” v${next.version} (${diff})` : `Saved draft of form “${next.name}” (${diff})`;
    const ok = mutateWs(
      (w) => {
        const i = w.forms.findIndex((f) => f.id === next.id);
        if (i < 0) throw new Error('Form no longer exists');
        w.forms[i] = next;
      },
      { config: { area: 'FORMS', summary }, audit: { module: 'Form Builder', action: mode === 'publish' ? 'form.published' : 'form.draft_saved', target: next.name, before: { version: saved.version, status: saved.status }, after: { version: next.version, status: next.status } } },
    );
    if (ok) toast.success(mode === 'publish' ? `Published v${next.version}` : 'Draft saved', mode === 'publish' ? 'Devices download the new form version on next sync (simulated).' : 'Not visible to field users until published.');
  };

  const duplicate = () => {
    if (!saved) return;
    const now = nowISO();
    const keyBase = `${saved.key}_copy`;
    let key = keyBase;
    let i = 2;
    while (ws.forms.some((f) => f.key === key)) key = `${keyBase}_${i++}`;
    const copy: FormDef = { ...structuredClone(saved), id: uid('frm'), key, name: `${saved.name} (copy)`, status: 'DRAFT', version: 1, publishedAt: undefined, updatedAt: now, source: 'TENANT', fields: saved.fields.map((f) => ({ ...structuredClone(f), id: uid('fld') })) };
    const ok = mutateWs((w) => void w.forms.push(copy), { config: { area: 'FORMS', summary: `Duplicated form “${saved.name}”` }, audit: { module: 'Form Builder', action: 'form.duplicated', target: copy.name } });
    if (ok) {
      toast.success('Form duplicated', 'The copy is a draft.');
      const p = new URLSearchParams(params);
      p.set('id', copy.id);
      setParams(p);
    }
  };

  const archive = async () => {
    if (!saved) return;
    const restoring = saved.status === 'ARCHIVED';
    if (!restoring && !(await confirm({ title: `Archive “${saved.name}”?`, message: 'Archived forms are removed from mobile devices on next sync. Submitted data is kept.', confirmLabel: 'Archive' }))) return;
    const ok = mutateWs(
      (w) => {
        const f = w.forms.find((x) => x.id === saved.id);
        if (f) {
          f.status = restoring ? 'DRAFT' : 'ARCHIVED';
          f.updatedAt = nowISO();
        }
      },
      { config: { area: 'FORMS', summary: `${restoring ? 'Restored' : 'Archived'} form “${saved.name}”` }, audit: { module: 'Form Builder', action: restoring ? 'form.restored' : 'form.archived', target: saved.name } },
    );
    if (ok) toast.success(restoring ? 'Form restored as draft' : 'Form archived');
  };

  return (
    <>
      <PageHeader
        icon={FormInput}
        title="Form builder"
        description="Drag-and-drop forms for visits, orders, inspections and surveys. Conditional logic, validation and offline availability are configured here and rendered identically on web and mobile."
        actions={
          <Button variant="primary" icon={Plus} disabled={!canManage} title={!perms.has('studio.form.manage') ? 'Requires studio.form.manage' : undefined} onClick={() => setCreating(true)}>
            New form
          </Button>
        }
      />
      {block && <Callout tone="warning" className="mb-4">{block}</Callout>}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[260px_minmax(0,1fr)] xl:grid-cols-[260px_minmax(0,1fr)_330px]">
        <Panel title="Forms" description={`${ws.forms.length} forms`} bodyClassName="p-2">
          <div className="mb-2 space-y-2 px-1 pt-1">
            <SearchInput value={q} onChange={setQ} placeholder="Search forms" />
            <Select selectSize="sm" value={purposeFilter} onChange={setPurposeFilter} placeholder="All purposes" options={PURPOSES} />
          </div>
          {forms.length === 0 ? (
            <EmptyState title="No forms match" compact />
          ) : (
            <ul className="space-y-1">
              {forms.map((f) => (
                <li key={f.id}>
                  <button
                    type="button"
                    onClick={() => select(f.id)}
                    className={cn('w-full rounded-lg px-2.5 py-2 text-left', f.id === selectedId ? 'bg-brand-50 ring-1 ring-brand-200' : 'hover:bg-slate-50', f.status === 'ARCHIVED' && 'opacity-60')}
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{f.name}</span>
                      {f.availableOffline && <CloudOff size={12} className="shrink-0 text-ink-4" aria-label="Available offline" />}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[11px] text-ink-3">
                      <span>{purposeLabel(f.purpose)}</span>·<span>v{f.version}</span>·<span>{f.fields.length} fields</span>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      <StatusBadge status={f.status} />
                      <Badge tone="neutral">{f.assignedRoleIds.length ? `${f.assignedRoleIds.length} role${f.assignedRoleIds.length > 1 ? 's' : ''}` : 'All roles'}</Badge>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        {!draft || !saved ? (
          <Panel className="xl:col-span-2">
            <EmptyState icon={FormInput} title="No form selected" description="Create a form to start building." />
          </Panel>
        ) : (
          <>
            <div className="min-w-0 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface px-4 py-3 shadow-card">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h2 className="truncate text-[15px] font-semibold">{draft.name}</h2>
                    <StatusBadge status={saved.status} />
                    <Badge tone="neutral">v{saved.version}</Badge>
                    {dirty && <Badge tone="amber" dot>Unsaved changes</Badge>}
                  </div>
                  <div className="text-xs text-ink-3">
                    {purposeLabel(draft.purpose)}
                    {draft.entityKey ? ` · entity ${draft.entityKey}` : ''} · {saved.publishedAt ? `published ${fmtDateTime(saved.publishedAt)}` : 'never published'}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" icon={Undo2} disabled={!dirty} onClick={() => setDraft(structuredClone(saved))}>
                    Discard
                  </Button>
                  <Button size="sm" icon={Save} disabled={readOnly || !dirty} onClick={() => commit('draft')}>
                    Save draft
                  </Button>
                  <Button size="sm" variant="primary" icon={Send} disabled={readOnly || (!dirty && saved.status === 'PUBLISHED')} onClick={() => commit('publish')}>
                    Publish
                  </Button>
                </div>
              </div>

              <Tabs
                value={tab}
                onChange={setTab}
                items={[
                  { key: 'build', label: 'Build', count: draft.fields.length },
                  { key: 'preview', label: 'Preview' },
                  { key: 'schema', label: 'JSON schema' },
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
              {saved.status === 'ARCHIVED' && <Callout tone="neutral">This form is archived. Restore it to edit.</Callout>}

              {tab === 'build' && (
                <>
                  {!readOnly && (
                    <div className="rounded-xl border border-line bg-surface p-3 shadow-card">
                      <div className="mb-2 text-xs font-medium text-ink-3">Palette — drag a field type onto the canvas, or click to append</div>
                      <FieldPalette compact onAdd={addField} />
                    </div>
                  )}
                  <div className="rounded-xl border border-line bg-slate-50/60 p-3">
                    <FieldCanvas fields={draft.fields} onChange={setFields} selectedId={selField} onSelect={setSelField} readOnly={readOnly} emptyHint="Drag fields here to build the form." />
                  </div>
                </>
              )}
              {tab === 'preview' && <FormPreview form={draft} />}
              {tab === 'schema' && (
                <div className="grid grid-cols-1 gap-3 2xl:grid-cols-2">
                  <Panel title="JSON Schema" description="forms.json_schema — conditional requirements become if/then rules.">
                    <JsonBlock value={toJsonSchema(draft.fields, draft.name)} className="rounded-none border-0" />
                  </Panel>
                  <Panel title="UI schema" description="forms.ui_schema — order, widgets and visibility rules.">
                    <JsonBlock value={toUiSchema(draft.fields)} className="rounded-none border-0" />
                  </Panel>
                </div>
              )}
            </div>

            <div className="min-w-0 lg:col-span-2 xl:col-span-1">
              {tab === 'build' && selField && draft.fields.find((f) => f.id === selField) ? (
                <Panel title="Field properties" actions={<Button size="xs" variant="ghost" onClick={() => setSelField(null)}>Close</Button>} bodyClassName="p-4">
                  <FieldProperties
                    mode="form"
                    field={draft.fields.find((f) => f.id === selField)!}
                    fields={draft.fields}
                    readOnly={readOnly}
                    entityOptions={ws.entities.map((e) => ({ value: e.key, label: e.displayName }))}
                    onChange={(patch) => setFields(draft.fields.map((f) => (f.id === selField ? { ...f, ...patch } : f)))}
                    onDelete={() => {
                      const victim = draft.fields.find((f) => f.id === selField)!;
                      setFields(draft.fields.filter((f) => f.id !== selField).map((f) => (f.visibleIf?.fieldKey === victim.key ? { ...f, visibleIf: null } : f)));
                      setSelField(null);
                    }}
                  />
                </Panel>
              ) : (
                <FormSettings draft={draft} saved={saved} update={update} readOnly={readOnly} canManage={canManage} onDuplicate={duplicate} onArchive={archive} />
              )}
            </div>
          </>
        )}
      </div>

      <NewFormDialog
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(id) => {
          setCreating(false);
          const p = new URLSearchParams();
          p.set('id', id);
          setParams(p);
        }}
      />
    </>
  );
}

function FormSettings({ draft, saved, update, readOnly, canManage, onDuplicate, onArchive }: { draft: FormDef; saved: FormDef; update: (p: Partial<FormDef>) => void; readOnly: boolean; canManage: boolean; onDuplicate: () => void; onArchive: () => void }) {
  const ws = useWorkspace();
  const roles = ws.roles.filter((r) => r.isActive);
  const conditional = draft.fields.filter((f) => f.visibleIf).length;
  const required = draft.fields.filter((f) => f.required).length;
  const evidence = draft.fields.filter((f) => ['photo', 'signature', 'geo'].includes(f.type)).length;
  return (
    <Panel title="Form settings" bodyClassName="p-4 space-y-4">
      <Field label="Name" required>
        <Input value={draft.name} disabled={readOnly} onChange={(e) => update({ name: e.target.value })} />
      </Field>
      <Field label="Description">
        <Textarea rows={2} value={draft.description} disabled={readOnly} onChange={(e) => update({ description: e.target.value })} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Purpose">
          <Select value={draft.purpose} disabled={readOnly} onChange={(v) => update({ purpose: v as FormPurpose })} options={PURPOSES} />
        </Field>
        <Field label="Entity">
          <Select value={draft.entityKey ?? ''} disabled={readOnly} onChange={(v) => update({ entityKey: v || undefined })} placeholder="None" options={ws.entities.map((e) => ({ value: e.key, label: e.displayName }))} />
        </Field>
      </div>
      <Field label="Assigned roles" hint="Empty = available to every role.">
        <MultiSelect value={draft.assignedRoleIds} onChange={(v) => !readOnly && update({ assignedRoleIds: v })} options={roles.map((r) => ({ value: r.id, label: r.name }))} placeholder="All roles" />
      </Field>
      <Switch checked={draft.availableOffline} disabled={readOnly} onChange={(v) => update({ availableOffline: v })} label="Available offline" description="Cached on device; submissions queue in the offline outbox" />
      <div className="grid grid-cols-3 gap-2 text-center">
        {[
          ['Required', required],
          ['Conditional', conditional],
          ['Evidence', evidence],
        ].map(([l, v]) => (
          <div key={l as string} className="rounded-lg bg-slate-50 py-2">
            <div className="tabular text-lg font-semibold">{v}</div>
            <div className="text-[11px] text-ink-3">{l}</div>
          </div>
        ))}
      </div>
      <div className="text-xs text-ink-3">
        Key <span className="font-mono">{draft.key}</span> · source {draft.source === 'TENANT' ? 'this organization' : 'blueprint'} · updated {fmtDateTime(saved.updatedAt)}
      </div>
      <div className="flex flex-wrap gap-2 border-t border-line pt-3">
        <Button size="sm" icon={Copy} disabled={!canManage} onClick={onDuplicate}>
          Duplicate
        </Button>
        <Button size="sm" icon={Archive} disabled={!canManage} onClick={onArchive}>
          {saved.status === 'ARCHIVED' ? 'Restore' : 'Archive'}
        </Button>
      </div>
    </Panel>
  );
}

function FormPreview({ form }: { form: FormDef }) {
  const ws = useWorkspace();
  const tenant = useTenant();
  const scope = useScope();
  const [device, setDevice] = useState<'web' | 'mobile'>('mobile');
  const [values, setValues] = useState<Record<string, unknown>>(() => defaultValues(form.fields));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [checked, setChecked] = useState(false);
  const [showHidden, setShowHidden] = useState(false);
  const refOptions = useMemo(() => referenceOptionsFor(ws, scope.customerIds), [ws, scope.customerIds]);
  useEffect(() => {
    setErrors({});
    setChecked(false);
  }, [form.fields]);
  const visible = form.fields.filter((f) => isFieldVisible(f, values, form.fields)).length;
  const run = () => {
    setErrors(validateValues(form.fields, values));
    setChecked(true);
  };
  const reset = () => {
    setValues(defaultValues(form.fields));
    setErrors({});
    setChecked(false);
  };
  const result = checked && (Object.keys(errors).length ? <Callout tone="danger" className="mb-3">{Object.keys(errors).length} error(s): {Object.values(errors).slice(0, 2).join('; ')}</Callout> : <Callout tone="success" className="mb-3">All visible mandatory fields are valid — submission would be accepted.</Callout>);
  const body = (
    <>
      {result}
      <DynamicForm fields={form.fields} values={values} onChange={setValues} errors={errors} referenceOptions={refOptions} mobile={device === 'mobile'} showHidden={showHidden} />
    </>
  );
  return (
    <Panel
      title="Live preview"
      description={`${visible} of ${form.fields.length} fields visible with the current answers — conditional fields react as you fill the form.`}
      actions={
        <>
          <Segmented size="sm" value={device} onChange={setDevice} options={[{ key: 'web', label: 'Web', icon: Monitor }, { key: 'mobile', label: 'Mobile', icon: Smartphone }]} />
          <Button size="sm" variant="ghost" icon={showHidden ? EyeOff : Eye} onClick={() => setShowHidden((s) => !s)}>
            {showHidden ? 'Hide rules' : 'Show hidden'}
          </Button>
          <Button size="sm" icon={RotateCcw} onClick={reset}>
            Reset
          </Button>
          <Button size="sm" variant="primary" icon={CheckCircle2} onClick={run}>
            Validate
          </Button>
        </>
      }
      bodyClassName="p-4"
    >
      {device === 'mobile' ? (
        <PhoneFrame title={form.name} brand={tenant.branding.primary}>
          {body}
          <button type="button" onClick={run} className="mt-4 h-11 w-full rounded-lg text-sm font-semibold text-white" style={{ background: tenant.branding.primary }}>
            Submit
          </button>
        </PhoneFrame>
      ) : (
        <div className="mx-auto max-w-3xl rounded-xl border border-line p-5">{body}</div>
      )}
      <div className="mt-3 flex items-center justify-center gap-2 text-xs text-ink-3">
        <SimulatedBadge label="Preview only" /> Nothing is submitted from the preview.
      </div>
    </Panel>
  );
}

function NewFormDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const ws = useWorkspace();
  const [name, setName] = useState('');
  const [purpose, setPurpose] = useState<FormPurpose>('VISIT');
  const [entityKey, setEntityKey] = useState('');
  const [desc, setDesc] = useState('');
  const [seed, setSeed] = useState<'blank' | 'entity' | 'form'>('blank');
  const [copyFrom, setCopyFrom] = useState('');
  const [offline, setOffline] = useState(true);
  useEffect(() => {
    if (open) {
      setName('');
      setDesc('');
      setSeed('blank');
      setCopyFrom('');
    }
  }, [open]);
  const key = slugify(name);
  const clash = ws.forms.some((f) => f.key === key);
  const create = () => {
    let fields: FieldDef[] = [];
    if (seed === 'entity') {
      const ent = ws.entities.find((e) => e.key === entityKey);
      fields = (ent?.fields ?? []).map((f) => ({ ...structuredClone(f), id: uid('fld'), system: false }));
    } else if (seed === 'form') {
      const src = ws.forms.find((f) => f.id === copyFrom);
      fields = (src?.fields ?? []).map((f) => ({ ...structuredClone(f), id: uid('fld') }));
    } else {
      fields = [{ ...newField('dropdown', []), key: 'outcome', label: 'Outcome', required: true }, { ...newField('textarea', []), key: 'remarks', label: 'Remarks' }];
    }
    const now = nowISO();
    const form: FormDef = { id: uid('frm'), key, name: name.trim(), description: desc.trim(), purpose, entityKey: entityKey || undefined, fields, version: 1, status: 'DRAFT', updatedAt: now, availableOffline: offline, assignedRoleIds: [], source: 'TENANT' };
    const ok = mutateWs((w) => void w.forms.push(form), { config: { area: 'FORMS', summary: `Created form “${form.name}”` }, audit: { module: 'Form Builder', action: 'form.created', target: form.name, after: { purpose, fields: fields.length } } });
    if (ok) {
      toast.success('Form created as draft');
      onCreated(form.id);
    }
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="New form"
      size="lg"
      icon={FormInput}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={name.trim().length < 2 || clash || (seed === 'entity' && !entityKey) || (seed === 'form' && !copyFrom)} onClick={create}>
            Create draft
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Form name" required error={clash ? 'A form with this key exists' : null} hint={key ? `Key: ${key}` : undefined}>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Cooler audit" />
        </Field>
        <Field label="Purpose">
          <Select value={purpose} onChange={(v) => setPurpose(v as FormPurpose)} options={PURPOSES} />
        </Field>
        <Field label="Linked entity">
          <Select value={entityKey} onChange={setEntityKey} placeholder="None" options={ws.entities.map((e) => ({ value: e.key, label: e.displayName }))} />
        </Field>
        <Field label="Description">
          <Input value={desc} onChange={(e) => setDesc(e.target.value)} />
        </Field>
        <Field label="Start from" className="sm:col-span-2">
          <Segmented value={seed} onChange={setSeed} options={[{ key: 'blank', label: 'Blank' }, { key: 'entity', label: 'Entity fields' }, { key: 'form', label: 'Copy a form' }]} />
        </Field>
        {seed === 'form' && (
          <Field label="Form to copy" className="sm:col-span-2">
            <Select value={copyFrom} onChange={setCopyFrom} placeholder="Choose…" options={ws.forms.map((f) => ({ value: f.id, label: `${f.name} (v${f.version})` }))} />
          </Field>
        )}
        {seed === 'entity' && !entityKey && <p className="text-xs text-amber-700 sm:col-span-2">Pick the linked entity above to copy its fields.</p>}
        <Checkbox checked={offline} onChange={setOffline} label="Available offline on mobile" />
      </div>
    </Dialog>
  );
}
