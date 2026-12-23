/**
 * Form submissions (PHASE6_CONTRACT §3 / §11.4, menu `org-form-submissions`): pick a published form, list its
 * submissions (the server filters them to the caller's scope — the submitter must be visible), open one, and fill in a
 * `custom`-purpose form on the web. Forms of other purposes are filled where they belong (visits, tasks, claims,
 * entity records).
 */
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { ClipboardCheck, Send } from 'lucide-react';
import { t } from '@/i18n';
import { useAsync } from '@/auth/hooks';
import { Badge, Button, Callout, Card, DataTable, Drawer, KeyValue, PageHeader, Select, Tabs, type Column, type TabItem } from '@/components/ui';
import { ActionError, ErrorState, LoadingState } from '@/features/platform/ui';
import { FormRenderer, type Values } from '@/features/forms/FormRenderer';
import type { Field, FieldError, FormSchema } from '@/features/forms/engine';
import { toast } from '@/store/toast';
import { uuid } from '@/lib/utils';
import { fmtDateTime } from '@/lib/time';
import { formsApi } from './api';
import { labelOf, useStudioPerms } from './hooks';
import { loadOptions } from './publish';
import { serverFieldErrors } from './RecordsWorkspace';
import { fieldLabel, fieldMap } from './display';
import { DetailValue, UntypedValue, wideValue } from './DetailValue';
import { UploadGuardMessage, useUploadGuard } from '@/features/forms/FileFields';
import { Gate } from './ui';
import type { FormSubmission } from './schemas';

type TabKey = 'list' | 'fill';
type FormOption = { key: string; label: string; purpose: string };

export function SubmissionsWorkspace() {
  const perms = useStudioPerms();
  const canView = perms.has('form.submission.view');
  const canCreate = perms.has('form.submission.create');
  const [params, setParams] = useSearchParams();
  // Studio managers see every form; others the published forms they may fill in.
  const forms = useAsync<FormOption[]>(
    perms.formManage
      ? () => formsApi.list().then((rows) => rows.filter((f) => f.publishedVersion !== null).map((f) => ({ key: f.key, label: labelOf(f.labels, f.key), purpose: f.purpose })))
      : canCreate
        ? () => formsApi.publishedList().then((rows) => rows.map((f) => ({ key: f.key, label: labelOf(f.labels, f.key), purpose: f.purpose })))
        : null,
    [perms.formManage, canCreate],
  );
  const formKey = params.get('form') ?? '';
  const form = forms.data?.find((f) => f.key === formKey) ?? null;
  const canFill = canCreate && form?.purpose === 'custom';
  const tab: TabKey = params.get('tab') === 'fill' && canFill ? 'fill' : canView ? 'list' : 'fill';
  const set = (k: string, v: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (v) n.set(k, v); else n.delete(k); return n; }, { replace: true });
  const items: TabItem<TabKey>[] = [...(canView ? [{ key: 'list' as const, label: t('sub.tab.list') }] : []), ...(canFill ? [{ key: 'fill' as const, label: t('sub.tab.fill') }] : [])];
  return (
    <Gate allowed={canView || canCreate} permission="form.submission.view">
      <PageHeader icon={ClipboardCheck} title={t('sub.title')} description={t('sub.subtitle')} />
      {forms.error && !forms.data ? (
        <ErrorState error={forms.error} onRetry={forms.reload} />
      ) : !forms.data && (perms.formManage || canCreate) ? (
        <LoadingState />
      ) : (
        <div className="space-y-4">
          <Card>
            <div className="max-w-md">
              <Select
                value={formKey}
                onChange={(v) => setParams((p) => { const n = new URLSearchParams(p); n.set('form', v); n.delete('tab'); return n; }, { replace: true })}
                placeholder={t('sub.pickForm')}
                options={(forms.data ?? []).map((f) => ({ value: f.key, label: f.label }))}
                aria-label={t('sub.form')}
                data-testid="sub-form"
              />
            </div>
            {!forms.data?.length && <p className="mt-2 text-sm text-ink-3">{t('sub.noForms')}</p>}
            {form && canCreate && form.purpose !== 'custom' && <p className="mt-2 text-xs text-ink-3">{t('sub.fillElsewhere')}</p>}
          </Card>
          {form && items.length > 1 && <Tabs items={items} value={tab} onChange={(k) => set('tab', k)} />}
          {form && tab === 'list' && canView && <SubmissionList key={form.key} formKey={form.key} />}
          {form && tab === 'fill' && canFill && <FillForm key={form.key} formKey={form.key} onDone={() => canView && set('tab', null)} />}
        </div>
      )}
    </Gate>
  );
}

function SubmissionList({ formKey }: { formKey: string }) {
  const [cursor, setCursor] = useState<string | null>(null);
  const [rows, setRows] = useState<FormSubmission[]>([]);
  const page = useAsync(() => formsApi.submissions(formKey, {}, cursor).then((p) => { setRows((r) => (cursor ? [...r, ...p.items] : p.items)); return p; }), [formKey, cursor]);
  const [open, setOpen] = useState<FormSubmission | null>(null);
  const cols: Column<FormSubmission>[] = [
    { key: 'createdAt', header: t('sub.when'), cell: (r) => fmtDateTime(r.createdAt), sortable: false },
    { key: 'by', header: t('sub.by'), cell: (r) => r.submittedByName ?? t('rec.unknownPerson'), sortable: false },
    { key: 'formVersion', header: t('sub.version'), cell: (r) => <Badge>{t('sub.versionN', { n: r.formVersion })}</Badge>, sortable: false, hideBelow: 'sm' },
  ];
  if (page.error && !rows.length) return <ErrorState error={page.error} onRetry={page.reload} />;
  if (!page.data && !rows.length) return <LoadingState />;
  return (
    <>
      <Card padded={false}>
        <DataTable
          rows={rows}
          columns={cols}
          rowKey={(r) => r.id}
          onRowClick={setOpen}
          rowLabel={(r) => t('sub.open', { when: fmtDateTime(r.createdAt) })}
          pageSize={Math.max(50, rows.length)}
          emptyTitle={t('sub.none')}
          emptyDescription={t('sub.noneBody')}
          footer={page.data?.hasMore ? <div className="p-3 text-center"><Button variant="secondary" size="sm" loading={page.loading} onClick={() => setCursor(page.data?.nextCursor ?? null)} data-testid="sub-more">{t('common.loadMore')}</Button></div> : undefined}
        />
      </Card>
      {open && <SubmissionDrawer submission={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function SubmissionDrawer({ submission: s, onClose }: { submission: FormSubmission; onClose: () => void }) {
  const perms = useStudioPerms();
  // The schema of the version that was filled in (needs form.submission.create); otherwise the values by key.
  const schema = useAsync(perms.has('form.submission.create') ? () => formsApi.published(s.formKey, s.formVersion).then((f) => f.schema as FormSchema) : null, [s.formKey, s.formVersion]);
  const fields = useMemo(() => (schema.data ? [...fieldMap(schema.data).values()] : []), [schema.data]);
  return (
    <Drawer open onClose={onClose} width="lg" title={t('sub.detail', { when: fmtDateTime(s.createdAt) })} description={s.submittedByName ?? undefined}>
      <div className="space-y-3" data-testid="sub-detail">
        {schema.data ? (
          <KeyValue cols={2} items={fields.filter((f: Field) => s.data[f.key] !== undefined).map((f) => ({ label: fieldLabel(f), value: <DetailValue f={f} value={s.data[f.key]} testId={`sub-value-${f.key}`} />, full: wideValue(f) }))} />
        ) : schema.loading ? (
          <LoadingState />
        ) : (
          <KeyValue cols={2} items={Object.entries(s.data).map(([k, v]) => ({ label: k, value: <UntypedValue value={v} testId={`sub-value-${k}`} /> }))} />
        )}
        <p className="text-xs text-ink-3">{t('sub.meta', { v: s.formVersion })}</p>
      </div>
    </Drawer>
  );
}

function FillForm({ formKey, onDone }: { formKey: string; onDone: () => void }) {
  const form = useAsync(() => formsApi.published(formKey), [formKey]);
  const [values, setValues] = useState<Values>({});
  const [bad, setBad] = useState(false);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [errors, setErrors] = useState<FieldError[]>([]);
  // One operation id per filled form: a retried submit is the same submission (§11.4).
  const [operationId, setOperationId] = useState(() => uuid());
  const uploads = useUploadGuard();
  if (form.error && !form.data) return <ErrorState error={form.error} onRetry={form.reload} />;
  if (!form.data) return <LoadingState />;
  const submit = async () => {
    setTried(true);
    if (!uploads.check() || bad) return;
    setBusy(true);
    setError(null);
    setErrors([]);
    try {
      await formsApi.submit(formKey, { operationId, formVersion: form.data!.version, values, clientTime: new Date().toISOString() });
      toast.success(t('sub.sent'));
      setValues({});
      setTried(false);
      setOperationId(uuid());
      onDone();
    } catch (e) {
      setErrors(serverFieldErrors(e, 'values.'));
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="space-y-4" data-testid="sub-fill">
      <FormRenderer schema={form.data.schema as FormSchema} values={values} onChange={setValues} loadOptions={loadOptions} showAllErrors={tried} serverErrors={errors} idPrefix="sub" onEvaluate={(ev) => setBad(ev.errors.length > 0)} onPendingChange={uploads.onPendingChange} />
      <UploadGuardMessage message={uploads.message} />
      {tried && bad && <Callout tone="danger">{t('rec.fixErrors')}</Callout>}
      <ActionError error={errors.length ? null : error} />
      <div className="flex justify-end">
        <Button variant="primary" icon={Send} loading={busy} onClick={() => void submit()} data-testid="sub-submit">{t('sub.submit')}</Button>
      </div>
    </Card>
  );
}
