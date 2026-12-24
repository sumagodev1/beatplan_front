/**
 * Organization → Entity builder (PHASE6_CONTRACT §2 / §11.3): the organization's own record types. Fields are a
 * form-engine schema designed in the shared schema designer; settings pick the title template, search fields, list
 * columns, workflow, tree linkage and owner mode; relations link records to other entities, customers or people.
 * Draft save (reason, optimistic version) → publish with the server's dry-run impact (breaking changes need an
 * explicit confirmation) → deactivate / activate. The first publish generates the entity's permissions
 * (`entity.<key>.*`), which the role editor grants — never automatically.
 */
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Database, ExternalLink, History, KeyRound, Plus, Power, Rocket, Save, Trash2, Undo2 } from 'lucide-react';
import { t, type MessageKey } from '@/i18n';
import { Badge, Button, Callout, Card, Checkbox, EmptyState, Field, IconButton, Input, PageHeader, SearchInput, Select, Tabs } from '@/components/ui';
import { ErrorState, LoadingState, ReasonDialog, useDialog } from '@/features/platform/ui';
import { toast } from '@/store/toast';
import { cn } from '@/lib/utils';
import { DynIcon, ICON_CHOICES } from '@/lib/icons';
import { SchemaDesigner, schemaPathLabel } from '@/features/forms/SchemaDesigner';
import { checkSchema, emptySchema, type FormSchema } from '@/features/forms/engine';
import { entitiesApi, workflowsApi, type EntityDefinitionInput } from './api';
import { invalidateStudio, labelOf, useStudioCached, useStudioPerms } from './hooks';
import { ProblemList, PublishDialog, problemDetails, useDesignerSources } from './publish';
import { CORE_TARGETS, ENTITY_KEY_RE, SEARCHABLE_TYPES, definitionIssues } from './rules';
import { fieldLabel } from './display';
import { AutoNumberSettings } from './AutoNumberSettings';
import { EntityAccessNotice } from './EntityAccessNotice';
import { DiscardDialog, useUnsavedGuard } from './unsaved';
import { DefStatusBadge, Gate, LabelsFields, keyFromLabel, labelsBody, labelsDraft, type LabelsDraft } from './ui';
import type { EntityDefinition, EntityDetail, RelationDef } from './schemas';
import { formatOrgDateTime } from '@/lib/orgFormat';

const TREES = ['ORG_REPORTING', 'TERRITORY'] as const;

export function EntityBuilderWorkspace() {
  const perms = useStudioPerms();
  const [params, setParams] = useSearchParams();
  const list = useStudioCached('entities', () => entitiesApi.list(), perms.entityManage);
  const [q, setQ] = useState('');
  const create = useDialog();
  const selected = params.get('entity') ?? list.data?.[0]?.key ?? null;
  const select = (k: string) => setParams((p) => { const n = new URLSearchParams(p); n.set('entity', k); return n; }, { replace: true });
  const shown = (list.data ?? []).filter((e) => !q.trim() || e.key.includes(q.trim().toLowerCase()) || labelOf(e.labels, e.key).toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <Gate allowed={perms.entityManage} permission="studio.entity.manage">
      <PageHeader icon={Database} title={t('eb.title')} description={t('eb.subtitle')} actions={<Button icon={Plus} onClick={() => create.open(true)} data-testid="eb-new">{t('eb.new')}</Button>} />
      {list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : !list.data.length ? (
        <EmptyState icon={Database} title={t('eb.none')} description={t('eb.noneBody')} action={<Button icon={Plus} onClick={() => create.open(true)}>{t('eb.new')}</Button>} />
      ) : (
        <div className="grid gap-4 2xl:grid-cols-[240px_minmax(0,1fr)]">
          <Card padded={false} className="self-start">
            <div className="border-b border-line p-3">
              <SearchInput value={q} onChange={setQ} placeholder={t('st.search')} />
            </div>
            <ul className="flex max-h-[40vh] flex-wrap gap-1 overflow-y-auto p-1 2xl:block 2xl:max-h-[70vh]" aria-label={t('eb.title')} data-testid="eb-list">
              {shown.map((e) => (
                <li key={e.key}>
                  <button type="button" onClick={() => select(e.key)} aria-current={e.key === selected ? 'true' : undefined} className={cn('w-full rounded-md px-2.5 py-2 text-left hover:bg-surface-2', e.key === selected && 'bg-brand-50')} data-testid={`eb-item-${e.key}`}>
                    <span className="flex items-center gap-1.5 truncate text-sm font-medium text-ink-1"><DynIcon name={e.icon} size={14} />{labelOf(e.labels, e.key)}</span>
                    <span className="mt-0.5 flex items-center gap-1.5 text-xs text-ink-3">
                      <DefStatusBadge status={e.status} />
                      {e.hasDraftChanges && e.publishedVersion && <Badge tone="amber">{t('st.draft')}</Badge>}
                      <span>{t('eb.records', { n: e.recordCount })}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
          {selected && <EntityEditor key={selected} entityKey={selected} />}
        </div>
      )}
      {create.isOpen && <NewEntityDialog onClose={create.close} onCreated={(k) => { create.close(); select(k); }} />}
    </Gate>
  );
}

function EntityEditor({ entityKey }: { entityKey: string }) {
  const d = useStudioCached(`entity:${entityKey}`, () => entitiesApi.get(entityKey));
  if (d.error && !d.data) return <ErrorState error={d.error} onRetry={d.reload} />;
  if (!d.data) return <LoadingState />;
  return <EntityEditorLoaded key={d.data.version} def={d.data} />;
}

type Tab = 'fields' | 'settings' | 'relations' | 'permissions';
interface Draft {
  labels: LabelsDraft;
  plural: LabelsDraft;
  icon: string;
  def: EntityDefinition;
}
const draftOf = (d: EntityDetail): Draft => ({ labels: labelsDraft(d.labels), plural: labelsDraft(d.pluralLabels), icon: d.icon ?? '', def: structuredClone(d.draft) });
const defInput = (d: EntityDefinition): EntityDefinitionInput => ({ ...d, schema: d.schema ?? emptySchema(), titleTemplate: d.titleTemplate || undefined });

function EntityEditorLoaded({ def }: { def: EntityDetail }) {
  const { sources, loadOptions } = useDesignerSources();
  const base = useMemo(() => draftOf(def), [def]);
  const [draft, setDraft] = useState<Draft>(base);
  const [tab, setTab] = useState<Tab>('fields');
  const [saveError, setSaveError] = useState<unknown>(null);
  const saveDlg = useDialog();
  const publish = useDialog();
  const toggle = useDialog();
  const [justPublished, setJustPublished] = useState(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(base);
  const schema = draft.def.schema as FormSchema;
  const issues = useMemo(() => [...checkSchema(schema), ...definitionIssues(draft.def)], [schema, draft.def]);
  const setDef = (p: Partial<EntityDefinition>) => setDraft((x) => ({ ...x, def: { ...x.def, ...p } }));
  const guard = useUnsavedGuard(dirty);
  const renameInSettings = (from: string, to: string) =>
    setDraft((x) => {
      const swap = (k: string) => (k === from ? to : k);
      return { ...x, def: { ...x.def, searchFields: x.def.searchFields.map(swap), listColumns: x.def.listColumns.map(swap), ...(x.def.titleTemplate ? { titleTemplate: x.def.titleTemplate.split(`{${from}}`).join(`{${to}}`) } : {}) } };
    });
  const discard = useDialog();
  /** Problem location in words: a field of the schema, or "Automatic numbering" (§11.9.3 paths `[definition.]autoNumber.*`). */
  const pathLabel = (p: string) => (/^(definition\.)?autoNumber\b/.test(p) ? t('eb.path.autoNumber') : schemaPathLabel(schema, p));
  const lockedKeys = useMemo(() => new Set(((def.published?.schema as FormSchema | null | undefined)?.fields ?? []).flatMap((f) => [f.key, ...(f.fields ?? []).map((c) => c.key)])), [def.published]);
  const unpublished = def.hasDraftChanges || !def.publishedVersion;
  const tabs = [
    { key: 'fields' as const, label: t('eb.tab.fields') },
    { key: 'settings' as const, label: t('eb.tab.settings') },
    { key: 'relations' as const, label: t('eb.tab.relations') },
    { key: 'permissions' as const, label: t('eb.tab.permissions') },
  ];
  return (
    <div className="min-w-0 space-y-3" data-testid="eb-editor">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-lg font-semibold text-ink-1"><DynIcon name={def.icon} size={18} />{labelOf(def.labels, def.key)}</h2>
            <p className="flex flex-wrap items-center gap-1.5 text-xs text-ink-3">
              <span className="font-mono">{def.key}</span>
              <DefStatusBadge status={def.status} />
              {def.publishedVersion && <Badge>{t('st.version', { n: def.publishedVersion })}</Badge>}
              {unpublished && <Badge tone="amber">{t('fb.unpublishedDraft')}</Badge>}
              <span>{t('eb.records', { n: def.recordCount })}</span>
              {def.status === 'ACTIVE' && <Link to={`/org/records/${def.key}`} className="inline-flex items-center gap-0.5 font-medium text-brand-700 hover:underline">{t('eb.openRecords')}<ExternalLink className="h-3 w-3" aria-hidden /></Link>}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {dirty && <Button variant="ghost" icon={Undo2} onClick={() => discard.open(true)} data-testid="eb-discard">{t('tm.discard')}</Button>}
            {def.publishedVersion && (
              <Button variant="secondary" icon={Power} disabled={dirty} onClick={() => toggle.open(true)} data-testid="eb-toggle">{def.status === 'INACTIVE' ? t('ms.activate') : t('ms.deactivate')}</Button>
            )}
            <Button variant="secondary" icon={Save} disabled={!dirty || issues.length > 0} title={issues.length ? t('fb.fixFirst') : undefined} onClick={() => saveDlg.open(true)} data-testid="eb-save">{t('fb.saveDraft')}</Button>
            <Button variant="primary" icon={Rocket} disabled={dirty || !unpublished || issues.length > 0} title={dirty ? t('fb.saveFirst') : undefined} onClick={() => publish.open(true)} data-testid="eb-publish">{t('pub.confirm')}</Button>
          </div>
        </div>
        {dirty && <p className="mt-2 text-xs text-amber-800">{t('fb.unsaved')}</p>}
        {issues.length > 0 && tab !== 'fields' && (
          <Callout tone="warning" className="mt-2" title={t('eb.issues')}>
            <ProblemList details={issues} testId="eb-issues" pathLabel={pathLabel} onPick={(p) => setTab(/^(definition\.)?(schema|fields)/.test(p) ? 'fields' : 'settings')} />
          </Callout>
        )}
      </Card>
      <EntityAccessNotice entityKey={def.key} entityName={labelOf(def.labels, def.key)} published={Boolean(def.publishedVersion) && def.status === 'ACTIVE'} justPublished={justPublished} epoch={def.publishedVersion} />
      <Tabs items={tabs} value={tab} onChange={setTab} />
      {tab === 'fields' && <SchemaDesigner value={schema} onChange={(s) => setDef({ schema: s })} sources={sources} loadOptions={loadOptions} lockedKeys={lockedKeys} onKeyRename={renameInSettings} testId="eb-designer" />}
      {tab === 'settings' && <SettingsPanel draft={draft} setDraft={setDraft} setDef={setDef} />}
      {tab === 'relations' && <RelationsPanel relations={draft.def.relations} onChange={(relations) => setDef({ relations })} sources={sources.entities} />}
      {tab === 'permissions' && <PermissionsPanel def={def} />}
      {def.versions.length > 0 && (
        <Card>
          <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-ink-1"><History className="h-4 w-4" aria-hidden />{t('fb.versions')}</h3>
          <ul className="space-y-1 text-sm" data-testid="eb-versions">
            {def.versions.map((v) => (
              <li key={v.version} className="flex flex-wrap gap-2 text-ink-2">
                <Badge>{t('st.version', { n: v.version })}</Badge>
                <span>{formatOrgDateTime(v.publishedAt)}</span>
                {v.reason && <span className="text-ink-3">— {v.reason}</span>}
              </li>
            ))}
          </ul>
        </Card>
      )}
      <ReasonDialog
        open={saveDlg.isOpen}
        title={t('fb.saveDraft')}
        confirmLabel={t('fb.saveDraft')}
        defaultReason={t('st.draftReason')}
        onClose={() => { saveDlg.close(); setSaveError(null); }}
        onAlreadySaved={() => invalidateStudio()}
        onConfirm={async (reason) => {
          try {
            await entitiesApi.update(def.key, { labels: labelsBody(draft.labels), pluralLabels: labelsBody(draft.plural), icon: draft.icon || null, definition: defInput(draft.def), version: def.version, reason });
          } catch (e) {
            setSaveError(e);
            throw e;
          }
          saveDlg.close();
          setSaveError(null);
          invalidateStudio();
          toast.success(t('fb.draftSaved'));
        }}
      >
        <p className="text-sm text-ink-2">{t('eb.saveBody')}</p>
        {problemDetails(saveError) && <Callout tone="danger" className="mt-2" title={t('pub.problems')}><ProblemList details={problemDetails(saveError)!} pathLabel={pathLabel} /></Callout>}
      </ReasonDialog>
      <PublishDialog
        open={publish.isOpen}
        title={t('eb.publishTitle', { name: labelOf(def.labels, def.key) })}
        run={(b) => entitiesApi.publish(def.key, { ...b, version: def.version })}
        schema={(def.draft.schema ?? null) as FormSchema | null}
        onClose={publish.close}
        onPublished={() => {
          publish.close();
          invalidateStudio();
          setJustPublished(true);
          toast.success(def.publishedVersion ? t('fb.published') : t('eb.firstPublished'));
        }}
      />
      <DiscardDialog open={discard.isOpen} onClose={discard.close} onDiscard={() => setDraft(base)} />
      {guard}
      <ReasonDialog
        open={toggle.isOpen}
        tone={def.status === 'INACTIVE' ? 'primary' : 'danger'}
        title={def.status === 'INACTIVE' ? t('eb.activateTitle') : t('eb.deactivateTitle')}
        confirmLabel={def.status === 'INACTIVE' ? t('ms.activate') : t('ms.deactivate')}
        onClose={toggle.close}
        onConfirm={async (reason) => {
          if (def.status === 'INACTIVE') await entitiesApi.activate(def.key, { version: def.version, reason });
          else await entitiesApi.deactivate(def.key, { version: def.version, reason });
          toggle.close();
          invalidateStudio();
          toast.success(t('st.saved'));
        }}
      >
        <p className="text-sm text-ink-2">{def.status === 'INACTIVE' ? t('eb.activateBody') : t('eb.deactivateBody')}</p>
      </ReasonDialog>
    </div>
  );
}

function SettingsPanel({ draft, setDraft, setDef }: { draft: Draft; setDraft: (f: (d: Draft) => Draft) => void; setDef: (p: Partial<EntityDefinition>) => void }) {
  const perms = useStudioPerms();
  const wfs = useStudioCached('workflows', () => workflowsApi.list(), perms.workflowManage);
  const fields = (draft.def.schema as FormSchema).fields.filter((f) => f.type !== 'section');
  const d = draft.def;
  const toggleIn = (list: string[], k: string, max: number) => (list.includes(k) ? list.filter((x) => x !== k) : list.length >= max ? list : [...list, k]);
  return (
    <Card className="space-y-4" data-testid="eb-settings">
      <LabelsFields label={t('eb.singular')} value={draft.labels} onChange={(v) => setDraft((x) => ({ ...x, labels: v }))} testId="eb-labels" />
      <LabelsFields label={t('eb.plural')} value={draft.plural} onChange={(v) => setDraft((x) => ({ ...x, plural: v }))} testId="eb-plural" />
      <Field label={t('eb.icon')}>
        <Select value={draft.icon} onChange={(v) => setDraft((x) => ({ ...x, icon: v }))} placeholder="—" options={ICON_CHOICES.map((i) => ({ value: i, label: i }))} data-testid="eb-icon" />
      </Field>
      <Field label={t('eb.titleTemplate')} hint={t('eb.titleTemplateHint')} htmlFor="eb-title-tpl">
        <Input id="eb-title-tpl" value={d.titleTemplate} maxLength={300} onChange={(e) => setDef({ titleTemplate: e.target.value })} placeholder="{assetTag} – {name}" data-testid="eb-title-template" />
      </Field>
      <fieldset>
        <legend className="mb-1 text-[13px] font-medium text-ink-2">{t('eb.searchFields')}</legend>
        <p className="mb-2 text-xs text-ink-3">{t('eb.searchFieldsHint')}</p>
        <div className="grid gap-1 sm:grid-cols-3" data-testid="eb-search-fields">
          {fields.filter((f) => SEARCHABLE_TYPES.has(f.type)).map((f) => (
            <Checkbox key={f.key} checked={d.searchFields.includes(f.key)} onChange={() => setDef({ searchFields: toggleIn(d.searchFields, f.key, 10) })} label={fieldLabel(f)} />
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="mb-1 text-[13px] font-medium text-ink-2">{t('eb.listColumns')}</legend>
        <p className="mb-2 text-xs text-ink-3">{t('eb.listColumnsHint')}</p>
        <div className="grid gap-1 sm:grid-cols-3" data-testid="eb-list-columns">
          {fields.map((f) => (
            <Checkbox key={f.key} checked={d.listColumns.includes(f.key)} onChange={() => setDef({ listColumns: toggleIn(d.listColumns, f.key, 12) })} label={fieldLabel(f)} />
          ))}
        </div>
        {!fields.length && <p className="text-xs text-ink-3">{t('eb.noFieldsYet')}</p>}
      </fieldset>
      <AutoNumberSettings schema={draft.def.schema as FormSchema} value={d.autoNumber ?? null} onChange={(autoNumber) => setDef({ autoNumber })} entityName={draft.labels.en || draft.plural.en} />
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t('eb.workflow')} hint={perms.workflowManage ? t('eb.workflowHint') : t('eb.workflowNoAccess')}>
          <Select
            value={d.workflowKey ?? ''}
            onChange={(v) => setDef({ workflowKey: v || null })}
            options={[{ value: '', label: t('eb.noWorkflow') }, ...(wfs.data ?? []).filter((w) => w.publishedVersion || w.key === d.workflowKey).map((w) => ({ value: w.key, label: labelOf(w.labels, w.key) })), ...(d.workflowKey && !wfs.data?.some((w) => w.key === d.workflowKey) ? [{ value: d.workflowKey, label: d.workflowKey }] : [])]}
            data-testid="eb-workflow"
          />
        </Field>
        <Field label={t('eb.tree')} hint={t('eb.treeHint')}>
          <Select value={d.nodeTreeKey ?? ''} onChange={(v) => setDef({ nodeTreeKey: v || null })} options={[{ value: '', label: t('eb.noTree') }, ...TREES.map((k) => ({ value: k, label: t(`eb.tree.${k}` as MessageKey) }))]} data-testid="eb-tree" />
        </Field>
        <Field label={t('eb.ownerMode')} hint={t(`eb.ownerMode.${d.ownerMode}.hint` as MessageKey)}>
          <Select value={d.ownerMode} onChange={(v) => setDef({ ownerMode: v as EntityDefinition['ownerMode'] })} options={(['CREATOR', 'ASSIGNED'] as const).map((m) => ({ value: m, label: t(`eb.ownerMode.${m}` as MessageKey) }))} data-testid="eb-owner-mode" />
        </Field>
        {/* Phase 10 §8.3: the owner's / creator's records go to the phone and can be added there without a network. */}
        <div className="sm:col-span-3" data-testid="eb-mobile-offline">
          <Checkbox checked={d.mobileOffline === true} onChange={(v) => setDef({ mobileOffline: v ? true : undefined })} label={t('eb.mobileOffline')} />
          <p className="mt-1 ml-6 text-xs text-ink-3">{t('eb.mobileOfflineHint')}</p>
        </div>
      </div>
    </Card>
  );
}

function RelationsPanel({ relations, onChange, sources }: { relations: RelationDef[]; onChange: (r: RelationDef[]) => void; sources: { key: string; label: string }[] }) {
  const set = (i: number, p: Partial<RelationDef>) => onChange(relations.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const targets = sources.map((s) => ({ value: s.key, label: CORE_TARGETS.has(s.key) ? s.label : `${s.label} (${s.key})` }));
  return (
    <Card className="space-y-3" data-testid="eb-relations">
      <p className="text-sm text-ink-2">{t('eb.relationsBody')}</p>
      {relations.map((r, i) => (
        <div key={i} className="grid items-end gap-2 rounded-lg border border-line p-3 sm:grid-cols-[1fr_1fr_1fr_auto_auto]">
          <Field label={t('eb.relLabel')} htmlFor={`rel-l-${i}`}>
            <Input id={`rel-l-${i}`} value={r.labels.en} onChange={(e) => set(i, { labels: { ...r.labels, en: e.target.value }, ...(r.key === keyFromLabel(r.labels.en) || !r.key ? { key: keyFromLabel(e.target.value) } : {}) })} data-testid={`rel-label-${i}`} />
          </Field>
          <Field label={t('st.key')} htmlFor={`rel-k-${i}`}>
            <Input id={`rel-k-${i}`} value={r.key} maxLength={40} onChange={(e) => set(i, { key: e.target.value })} data-testid={`rel-key-${i}`} />
          </Field>
          <Field label={t('eb.relTarget')}>
            <Select value={r.target} onChange={(v) => set(i, { target: v })} placeholder="—" options={targets} data-testid={`rel-target-${i}`} />
          </Field>
          <Field label={t('eb.relCardinality')}>
            <Select value={r.cardinality} onChange={(v) => set(i, { cardinality: v as RelationDef['cardinality'] })} options={[{ value: 'ONE', label: t('eb.relOne') }, { value: 'MANY', label: t('eb.relMany') }]} />
          </Field>
          <IconButton icon={Trash2} label={t('eb.relRemove', { name: r.labels.en || r.key })} onClick={() => onChange(relations.filter((_, j) => j !== i))} />
        </div>
      ))}
      <Button variant="secondary" icon={Plus} onClick={() => onChange([...relations, { key: '', labels: { en: '' }, target: '', cardinality: 'MANY' }])} data-testid="eb-rel-add">{t('eb.relAdd')}</Button>
    </Card>
  );
}

function PermissionsPanel({ def }: { def: EntityDetail }) {
  return (
    <Card className="space-y-3" data-testid="eb-permissions">
      <p className="text-sm text-ink-2">{t('eb.permsBody')}</p>
      {def.permissions.length ? (
        <ul className="grid gap-1 sm:grid-cols-2">
          {def.permissions.map((p) => (
            <li key={p.key} className="flex items-center gap-2 text-sm"><KeyRound className="h-3.5 w-3.5 text-ink-3" aria-hidden /><span className="font-mono">{p.key}</span><Badge>{p.channel}</Badge></li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-ink-3">{t('eb.permsNone')}</p>
      )}
      <Link to="/org/roles" className="inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline">{t('eb.openRoles')}<ExternalLink className="h-3 w-3" aria-hidden /></Link>
    </Card>
  );
}

function NewEntityDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (k: string) => void }) {
  const [labels, setLabels] = useState<LabelsDraft>(labelsDraft());
  const [plural, setPlural] = useState<LabelsDraft>(labelsDraft());
  const [key, setKey] = useState('');
  const [touched, setTouched] = useState(false);
  const eff = touched ? key : keyFromLabel(labels.en, 40);
  const missing = [...(!labels.en.trim() ? [t('eb.singular')] : []), ...(!plural.en.trim() ? [t('eb.plural')] : []), ...(!ENTITY_KEY_RE.test(eff) || CORE_TARGETS.has(eff) ? [t('st.key')] : [])];
  return (
    <ReasonDialog
      open
      title={t('eb.new')}
      confirmLabel={t('st.add')}
      onClose={onClose}
      canConfirm={!missing.length}
      missing={missing}
      onConfirm={async (reason) => {
        await entitiesApi.create({ key: eff, labels: labelsBody(labels), pluralLabels: labelsBody(plural), reason });
        invalidateStudio();
        toast.success(t('eb.created'));
        onCreated(eff);
      }}
    >
      <div className="space-y-3">
        <LabelsFields label={t('eb.singular')} value={labels} onChange={setLabels} testId="eb-new-labels" />
        <LabelsFields label={t('eb.plural')} value={plural} onChange={setPlural} testId="eb-new-plural" />
        <Field label={t('st.key')} hint={t('eb.keyHint')} required>
          <Input value={eff} maxLength={40} onChange={(e) => { setTouched(true); setKey(e.target.value); }} data-testid="eb-new-key" />
        </Field>
      </div>
    </ReasonDialog>
  );
}
