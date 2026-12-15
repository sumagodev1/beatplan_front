/**
 * Organization → Form builder (PHASE6_CONTRACT §3, §7): forms of the organization (standalone or bound to an entity),
 * the schema designer (palette → canvas → inspector, conditions, rules, live web / phone preview), draft save with
 * optimistic version, publish with impact preview and the version history.
 */
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { FormInput, History, Plus, Rocket, Save, Undo2 } from 'lucide-react';
import { t, type MessageKey } from '@/i18n';
import { Badge, Button, Callout, Card, EmptyState, Field, Input, PageHeader, SearchInput, Select } from '@/components/ui';
import { ErrorState, LoadingState, ReasonDialog, useDialog } from '@/features/platform/ui';
import { toast } from '@/store/toast';
import { cn } from '@/lib/utils';
import { SchemaDesigner } from '@/features/forms/SchemaDesigner';
import { checkSchema, emptySchema, type FormSchema } from '@/features/forms/engine';
import { entitiesApi, formsApi } from './api';
import { invalidateStudio, labelOf, useStudioCached, useStudioPerms } from './hooks';
import { PublishDialog, useDesignerSources } from './publish';
import { DefStatusBadge, Gate, LabelsFields, keyFromLabel, labelsBody, labelsDraft, type LabelsDraft } from './ui';
import type { FormDetail } from './schemas';

/** Binding kinds of a form (contract §3: visit / task / claim / entity / custom). */
export const FORM_PURPOSES = ['custom', 'entity', 'visit', 'task', 'claim'] as const;
const FORM_KEY_RE = /^[a-z][a-z0-9_]{1,63}$/;

export function FormBuilderWorkspace() {
  const perms = useStudioPerms();
  const [params, setParams] = useSearchParams();
  const forms = useStudioCached('forms', () => formsApi.list(), perms.formManage);
  const [q, setQ] = useState('');
  const create = useDialog();
  const selected = params.get('form') ?? forms.data?.[0]?.key ?? null;
  const select = (k: string) => setParams((p) => { const n = new URLSearchParams(p); n.set('form', k); return n; }, { replace: true });
  const shown = (forms.data ?? []).filter((f) => !q.trim() || f.key.includes(q.trim().toLowerCase()) || labelOf(f.labels, f.key).toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <Gate allowed={perms.formManage} permission="studio.form.manage">
      <PageHeader icon={FormInput} title={t('fb.title')} description={t('fb.subtitle')} actions={<Button icon={Plus} onClick={() => create.open(true)} data-testid="fb-new">{t('fb.new')}</Button>} />
      {forms.error && !forms.data ? (
        <ErrorState error={forms.error} onRetry={forms.reload} />
      ) : !forms.data ? (
        <LoadingState />
      ) : !forms.data.length ? (
        <EmptyState icon={FormInput} title={t('fb.none')} description={t('fb.noneBody')} action={<Button icon={Plus} onClick={() => create.open(true)}>{t('fb.new')}</Button>} />
      ) : (
        <div className="grid gap-4 2xl:grid-cols-[240px_minmax(0,1fr)]">
          <Card padded={false} className="self-start">
            <div className="border-b border-line p-3">
              <SearchInput value={q} onChange={setQ} placeholder={t('st.search')} />
            </div>
            <ul className="flex max-h-[40vh] flex-wrap gap-1 overflow-y-auto p-1 2xl:block 2xl:max-h-[70vh]" aria-label={t('fb.title')} data-testid="fb-list">
              {shown.map((f) => (
                <li key={f.key}>
                  <button type="button" onClick={() => select(f.key)} aria-current={f.key === selected ? 'true' : undefined} className={cn('w-full rounded-md px-2.5 py-2 text-left hover:bg-surface-2', f.key === selected && 'bg-brand-50')} data-testid={`fb-item-${f.key}`}>
                    <span className="block truncate text-sm font-medium text-ink-1">{labelOf(f.labels, f.key)}</span>
                    <span className="mt-0.5 flex items-center gap-1.5 text-xs text-ink-3">
                      <DefStatusBadge status={f.status} />
                      {f.hasDraftChanges && f.publishedVersion && <Badge tone="amber">{t('st.draft')}</Badge>}
                      <span className="truncate">{t(`fb.purpose.${f.purpose}` as MessageKey) === `fb.purpose.${f.purpose}` ? f.purpose : t(`fb.purpose.${f.purpose}` as MessageKey)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
          {selected && <FormEditor key={selected} formKey={selected} />}
        </div>
      )}
      {create.isOpen && <NewFormDialog onClose={create.close} onCreated={(k) => { create.close(); select(k); }} />}
    </Gate>
  );
}

function FormEditor({ formKey }: { formKey: string }) {
  const def = useStudioCached(`form:${formKey}`, () => formsApi.get(formKey));
  if (def.error && !def.data) return <ErrorState error={def.error} onRetry={def.reload} />;
  if (!def.data) return <LoadingState />;
  return <FormEditorLoaded key={def.data.version} def={def.data} />;
}

function FormEditorLoaded({ def }: { def: FormDetail }) {
  const { sources, loadOptions } = useDesignerSources();
  const base = def.draft ?? def.published ?? emptySchema();
  const [schema, setSchema] = useState<FormSchema>(base);
  const publish = useDialog();
  const saveDlg = useDialog();
  const discard = useDialog();
  const dirty = useMemo(() => JSON.stringify(schema) !== JSON.stringify(base), [schema, base]);
  const issues = useMemo(() => checkSchema(schema), [schema]);
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);
  return (
    <div className="min-w-0 space-y-3" data-testid="fb-editor">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold text-ink-1">{labelOf(def.labels, def.key)}</h2>
            <p className="flex flex-wrap items-center gap-1.5 text-xs text-ink-3">
              <span className="font-mono">{def.key}</span>
              <DefStatusBadge status={def.status} />
              {def.publishedVersion && <Badge>{t('st.version', { n: def.publishedVersion })}</Badge>}
              {(def.hasDraftChanges || !def.publishedVersion) && <Badge tone="amber">{t('fb.unpublishedDraft')}</Badge>}
              {def.entityKey && <Badge tone="violet">{t('fb.boundTo', { entity: def.entityKey })}</Badge>}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {dirty && <Button variant="ghost" icon={Undo2} onClick={() => discard.open(true)}>{t('tm.discard')}</Button>}
            <Button variant="secondary" icon={Save} disabled={!dirty || issues.length > 0} title={issues.length ? t('fb.fixFirst') : undefined} onClick={() => saveDlg.open(true)} data-testid="fb-save">{t('fb.saveDraft')}</Button>
            <Button icon={Rocket} disabled={dirty || !(def.hasDraftChanges || !def.publishedVersion) || issues.length > 0} title={dirty ? t('fb.saveFirst') : undefined} onClick={() => publish.open(true)} data-testid="fb-publish">{t('pub.confirm')}</Button>
          </div>
        </div>
        {dirty && <p className="mt-2 text-xs text-amber-800">{t('fb.unsaved')}</p>}
      </Card>
      <SchemaDesigner value={schema} onChange={setSchema} sources={sources} loadOptions={loadOptions} testId="fb-designer" />
      {def.versions.length > 0 && (
        <Card>
          <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-ink-1"><History className="h-4 w-4" aria-hidden />{t('fb.versions')}</h3>
          <ul className="space-y-1 text-sm" data-testid="fb-versions">
            {def.versions.map((v) => (
              <li key={v.version} className="flex flex-wrap gap-2 text-ink-2">
                <Badge>{t('st.version', { n: v.version })}</Badge>
                <span>{new Date(v.publishedAt).toLocaleString()}</span>
                {v.reason && <span className="text-ink-3">— {v.reason}</span>}
              </li>
            ))}
          </ul>
        </Card>
      )}
      <PublishDialog
        open={publish.isOpen}
        title={t('fb.publishTitle', { name: labelOf(def.labels, def.key) })}
        run={(b) => formsApi.publish(def.key, { ...b, version: def.version })}
        onClose={publish.close}
        onPublished={() => {
          publish.close();
          invalidateStudio();
          toast.success(t('fb.published'));
        }}
      />
      <ReasonDialog
        open={saveDlg.isOpen}
        title={t('fb.saveDraft')}
        confirmLabel={t('fb.saveDraft')}
        onClose={saveDlg.close}
        onConfirm={async (reason) => {
          await formsApi.update(def.key, { schema, version: def.version, reason });
          saveDlg.close();
          invalidateStudio();
          toast.success(t('fb.draftSaved'));
        }}
      >
        <p className="text-sm text-ink-2">{t('fb.saveBody')}</p>
      </ReasonDialog>
      {discard.isOpen && (
        <Callout tone="warning" action={<div className="flex gap-2"><Button size="sm" variant="ghost" onClick={discard.close}>{t('common.cancel')}</Button><Button size="sm" onClick={() => { setSchema(base); discard.close(); }}>{t('tm.discard')}</Button></div>}>
          {t('fb.discardBody')}
        </Callout>
      )}
    </div>
  );
}

function NewFormDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (k: string) => void }) {
  const perms = useStudioPerms();
  const entities = useStudioCached('entities', () => entitiesApi.list(), perms.entityManage);
  const [labels, setLabels] = useState<LabelsDraft>(labelsDraft());
  const [key, setKey] = useState('');
  const [touched, setTouched] = useState(false);
  const [purpose, setPurpose] = useState<string>('custom');
  const [entityKey, setEntityKey] = useState('');
  const eff = touched ? key : keyFromLabel(labels.en);
  const missing = [...(!labels.en.trim() ? [t('st.labels.en')] : []), ...(!FORM_KEY_RE.test(eff) ? [t('st.key')] : []), ...(purpose === 'entity' && !entityKey ? [t('fb.entity')] : [])];
  return (
    <ReasonDialog
      open
      title={t('fb.new')}
      confirmLabel={t('st.add')}
      onClose={onClose}
      canConfirm={!missing.length}
      missing={missing}
      onConfirm={async (reason) => {
        await formsApi.create({ key: eff, labels: labelsBody(labels), purpose, entityKey: purpose === 'entity' ? entityKey : null, reason });
        invalidateStudio();
        toast.success(t('fb.created'));
        onCreated(eff);
      }}
    >
      <div className="space-y-3">
        <LabelsFields value={labels} onChange={setLabels} testId="fb-new-labels" />
        <Field label={t('st.key')} hint={t('st.key.hint')} required>
          <Input value={eff} maxLength={64} onChange={(e) => { setTouched(true); setKey(e.target.value); }} data-testid="fb-new-key" />
        </Field>
        <Field label={t('fb.purpose')}>
          <Select value={purpose} onChange={setPurpose} options={FORM_PURPOSES.map((p) => ({ value: p, label: t(`fb.purpose.${p}` as MessageKey) }))} data-testid="fb-new-purpose" />
        </Field>
        {purpose === 'entity' && (
          <Field label={t('fb.entity')} required>
            <Select value={entityKey} onChange={setEntityKey} placeholder="—" options={(entities.data ?? []).map((e) => ({ value: e.key, label: labelOf(e.labels, e.key) }))} data-testid="fb-new-entity" />
          </Field>
        )}
      </div>
    </ReasonDialog>
  );
}
