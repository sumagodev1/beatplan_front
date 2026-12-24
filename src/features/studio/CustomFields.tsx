/**
 * Organization → Custom fields of core objects (PHASE6_CONTRACT §11.3, `org.custom_field.manage`): one schema per
 * target (customer, user, visit, task, claim, plan), designed with the shared schema designer and published as a new
 * append-only version (optimistic version, reason). Customer and user are wired into their write paths now; the other
 * targets can be prepared and say so.
 */
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Rocket, SlidersHorizontal, Undo2 } from 'lucide-react';
import { t, type MessageKey } from '@/i18n';
import { Badge, Button, Callout, Card, PageHeader, Tabs, type TabItem } from '@/components/ui';
import { ErrorState, LoadingState, ReasonDialog, useDialog } from '@/features/platform/ui';
import { toast } from '@/store/toast';
import { SchemaDesigner } from '@/features/forms/SchemaDesigner';
import { checkSchema, type FormSchema } from '@/features/forms/engine';
import { customFieldsApi } from './api';
import { invalidateStudio, useStudioCached, useStudioPerms } from './hooks';
import { useDesignerSources } from './publish';
import { Gate } from './ui';
import { DiscardDialog, useUnsavedGuard } from './unsaved';
import { CUSTOM_FIELD_TARGETS, type CustomFieldTarget, type CustomFieldsView } from './schemas';
import { formatOrgDateTime } from '@/lib/orgFormat';

const PERM = 'org.custom_field.manage';

export function CustomFieldsWorkspace() {
  const perms = useStudioPerms();
  const allowed = perms.has(PERM);
  const [params, setParams] = useSearchParams();
  const list = useStudioCached('custom-fields', () => customFieldsApi.list(), allowed);
  const target = (CUSTOM_FIELD_TARGETS.includes(params.get('target') as CustomFieldTarget) ? params.get('target') : 'customer') as CustomFieldTarget;
  const items: TabItem<CustomFieldTarget>[] = CUSTOM_FIELD_TARGETS.map((k) => ({ key: k, label: t(`cf.target.${k}` as MessageKey) }));
  const view = list.data?.find((v) => v.target === target);
  return (
    <Gate allowed={allowed} permission={PERM}>
      <PageHeader icon={SlidersHorizontal} title={t('cf.title')} description={t('cf.subtitle')} />
      <Tabs items={items} value={target} onChange={(k) => setParams((p) => { const n = new URLSearchParams(p); n.set('target', k); return n; }, { replace: true })} className="mb-3" />
      {list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : view ? (
        <TargetEditor key={`${view.target}:${view.version}`} view={view} />
      ) : (
        <ErrorState error={{ code: 'NOT_FOUND', message: t('cf.unknown') }} />
      )}
    </Gate>
  );
}

function TargetEditor({ view }: { view: CustomFieldsView }) {
  const { sources, loadOptions } = useDesignerSources();
  const [schema, setSchema] = useState<FormSchema>(view.schema);
  const publish = useDialog();
  const dirty = useMemo(() => JSON.stringify(schema) !== JSON.stringify(view.schema), [schema, view.schema]);
  const issues = useMemo(() => checkSchema(schema), [schema]);
  const guard = useUnsavedGuard(dirty);
  const discard = useDialog();
  const lockedKeys = useMemo(() => new Set(view.version ? view.schema.fields.flatMap((f) => [f.key, ...(f.fields ?? []).map((c) => c.key)]) : []), [view]);
  const name = t(`cf.target.${view.target}` as MessageKey);
  return (
    <div className="min-w-0 space-y-3" data-testid="cf-editor" data-target={view.target}>
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold text-ink-1">{t('cf.fieldsOf', { target: name })}</h2>
            <p className="flex flex-wrap items-center gap-1.5 text-xs text-ink-3" data-testid="cf-meta">
              {view.version ? <Badge>{t('st.version', { n: view.version })}</Badge> : <Badge tone="neutral">{t('cf.none')}</Badge>}
              {view.publishedAt && <span>{t('cf.publishedAt', { at: formatOrgDateTime(view.publishedAt) })}</span>}
              <Badge tone={view.wired ? 'green' : 'amber'}>{view.wired ? t('cf.wired') : t('cf.notWired')}</Badge>
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {dirty && <Button variant="ghost" icon={Undo2} onClick={() => discard.open(true)} data-testid="cf-discard">{t('tm.discard')}</Button>}
            <Button variant="primary" icon={Rocket} disabled={!dirty || issues.length > 0} title={issues.length ? t('fb.fixFirst') : undefined} onClick={() => publish.open(true)} data-testid="cf-publish">{t('pub.confirm')}</Button>
          </div>
        </div>
        {!view.wired && <div className="mt-2"><Callout tone="info">{t('cf.notWiredBody', { target: name })}</Callout></div>}
        {dirty && <p className="mt-2 text-xs text-amber-800">{t('fb.unsaved')}</p>}
      </Card>
      <SchemaDesigner value={schema} onChange={setSchema} sources={sources} loadOptions={loadOptions} lockedKeys={lockedKeys} testId="cf-designer" />
      <DiscardDialog open={discard.isOpen} onClose={discard.close} onDiscard={() => setSchema(view.schema)} />
      {guard}
      <ReasonDialog
        open={publish.isOpen}
        title={t('cf.publishTitle', { target: name })}
        confirmLabel={t('pub.confirm')}
        onClose={publish.close}
        onConfirm={async (reason) => {
          const saved = await customFieldsApi.put(view.target, { schema, version: view.version, reason });
          publish.close();
          invalidateStudio();
          toast.success(t('cf.published', { n: saved.version }));
        }}
      >
        <p className="text-sm text-ink-2">{t('cf.publishBody', { n: view.version + 1 })}</p>
      </ReasonDialog>
    </div>
  );
}
