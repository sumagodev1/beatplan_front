/**
 * Form submissions (PHASE6_CONTRACT §3 / §11.4, menu `org-form-submissions`): pick a published form, list its
 * submissions (the server filters them to the caller's scope — the submitter must be visible), open one, and fill in a
 * `custom`-purpose form on the web. Forms of other purposes are filled where they belong (visits, tasks, claims,
 * entity records).
 */
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { ClipboardCheck, Send } from 'lucide-react';
import { t } from '@/i18n';
import { useAsync } from '@/auth/hooks';
import { Badge, Button, Callout, Card, DataTable, Drawer, PageHeader, SavingFieldset, Select, Tabs, type Column, type TabItem } from '@/components/ui';
import { ActionError, ErrorState, LoadingState } from '@/features/platform/ui';
import { OverlapNote, useOperationId } from '@/features/platform/operation';
import { FormRenderer, type Values } from '@/features/forms/FormRenderer';
import type { FieldError, FormSchema } from '@/features/forms/engine';
import { fmtDateTime } from '@/lib/time';
import { formsApi } from './api';
import { labelOf, useStudioPerms } from './hooks';
import { loadOptions } from './publish';
import { serverFieldErrors } from './RecordsWorkspace';
import { PlacesHidden } from '@/features/fieldwork/PlacesHidden';
import { FormAnswers } from './FormAnswers';
import { UploadGuardMessage, useUploadGuard } from '@/features/forms/FileFields';
import { Gate } from './ui';
import { useTerm } from '@/hooks';
import type { FormSubmission } from './schemas';

type TabKey = 'list' | 'fill';
type FormOption = { key: string; label: string; purpose: string };

export function SubmissionsWorkspace() {
  const perms = useStudioPerms();
  const canView = perms.has('form.submission.view');
  const canCreate = perms.has('form.submission.create');
  const [params, setParams] = useSearchParams();
  // Studio managers see every form; others the published forms they may fill in or read (create or view, sim run 2).
  const forms = useAsync<FormOption[]>(
    perms.formManage
      ? () => formsApi.list().then((rows) => rows.filter((f) => f.publishedVersion !== null).map((f) => ({ key: f.key, label: labelOf(f.labels, f.key), purpose: f.purpose })))
      : canCreate || canView
        ? () => formsApi.publishedList().then((rows) => rows.map((f) => ({ key: f.key, label: labelOf(f.labels, f.key), purpose: f.purpose })))
        : null,
    [perms.formManage, canCreate, canView],
  );
  const formKey = params.get('form') ?? '';
  // round 3: answers about one customer (server `?customerId=`; visit form answers keep the visit's customer)
  const customerId = params.get('customer') ?? '';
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
      ) : !forms.data && (perms.formManage || canCreate || canView) ? (
        <LoadingState />
      ) : (
        <div className="space-y-4">
          <Card>
            <div className="max-w-md">
              <Select
                value={formKey}
                onChange={(v) => setParams((p) => { const n = new URLSearchParams(p); n.set('form', v); n.delete('tab'); n.delete('customer'); return n; }, { replace: true })}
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
          {form && tab === 'list' && canView && (
            <SubmissionList
              key={`${form.key}|${customerId}`}
              formKey={form.key}
              custom={form.purpose === 'custom'}
              customerId={customerId || null}
              onCustomer={(id) => set('customer', id)}
            />
          )}
          {form && tab === 'fill' && canFill && <FillForm key={form.key} formKey={form.key} onDone={() => canView && set('tab', null)} />}
        </div>
      )}
    </Gate>
  );
}

/** `custom`: filled in on this page; otherwise the form belongs to work (a visit purpose, a task, a claim). */
function SubmissionList({ formKey, custom, customerId, onCustomer }: { formKey: string; custom: boolean; customerId: string | null; onCustomer: (id: string | null) => void }) {
  const term = useTerm();
  const [cursor, setCursor] = useState<string | null>(null);
  const [rows, setRows] = useState<FormSubmission[]>([]);
  const page = useAsync(() => formsApi.submissions(formKey, customerId ? { customerId } : {}, cursor).then((p) => { setRows((r) => (cursor ? [...r, ...p.items] : p.items)); return p; }), [formKey, customerId, cursor]);
  const [open, setOpen] = useState<FormSubmission | null>(null);
  const withCustomer = customerId !== null || rows.some((r) => r.customerId);
  // the filtered customer's name comes from its answers (no customer permission needed)
  const filteredName = customerId ? (rows.find((r) => r.customerId === customerId)?.customerName ?? null) : null;
  const cols: Column<FormSubmission>[] = [
    { key: 'createdAt', header: t('sub.when'), cell: (r) => fmtDateTime(r.createdAt), sortable: false },
    { key: 'by', header: t('sub.by'), cell: (r) => r.submittedByName ?? t('rec.unknownPerson'), sortable: false },
    ...(withCustomer
      ? [
          {
            key: 'customer',
            header: term.customer,
            sortable: false,
            cell: (r: FormSubmission) =>
              r.customerId && !customerId ? (
                <button
                  type="button"
                  className="text-left text-brand-700 underline-offset-2 hover:underline focus-visible:underline"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCustomer(r.customerId);
                  }}
                  aria-label={t('sub.customer.only', { name: r.customerName ?? t('sub.customer.unknown', { customer: term.customer.toLowerCase() }) })}
                  data-testid="sub-customer"
                >
                  {r.customerName ?? t('sub.customer.unknown', { customer: term.customer.toLowerCase() })}
                </button>
              ) : (
                (r.customerName ?? (r.customerId ? t('sub.customer.unknown', { customer: term.customer.toLowerCase() }) : '—'))
              ),
          } satisfies Column<FormSubmission>,
        ]
      : []),
    { key: 'formVersion', header: t('sub.version'), cell: (r) => <Badge>{t('sub.versionN', { n: r.formVersion })}</Badge>, sortable: false, hideBelow: 'sm' },
  ];
  if (page.error && !rows.length) return <ErrorState error={page.error} onRetry={page.reload} />;
  if (!page.data && !rows.length) return <LoadingState />;
  return (
    <>
      {customerId && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-sm text-ink-2" data-testid="sub-customer-filter">
          <span>{t('sub.customer.filtered', { customer: term.customer.toLowerCase(), name: filteredName ?? t('sub.customer.unknown', { customer: term.customer.toLowerCase() }) })}</span>
          <Button size="xs" variant="secondary" onClick={() => onCustomer(null)} data-testid="sub-customer-clear">
            {t('sub.customer.clear')}
          </Button>
        </div>
      )}
      <Card padded={false}>
        <DataTable
          rows={rows}
          columns={cols}
          rowKey={(r) => r.id}
          onRowClick={setOpen}
          rowLabel={(r) => t('sub.open', { when: fmtDateTime(r.createdAt) })}
          pageSize={Math.max(50, rows.length)}
          emptyTitle={customerId ? t('sub.customer.none', { customer: term.customer.toLowerCase() }) : t('sub.none')}
          emptyDescription={customerId ? undefined : custom ? t('sub.noneBody') : t('sub.noneBodyWork')}
          footer={page.data?.hasMore ? <div className="p-3 text-center"><Button variant="secondary" size="sm" loading={page.loading} onClick={() => setCursor(page.data?.nextCursor ?? null)} data-testid="sub-more">{t('common.loadMore')}</Button></div> : undefined}
        />
      </Card>
      {open && <SubmissionDrawer submission={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function SubmissionDrawer({ submission: s, onClose }: { submission: FormSubmission; onClose: () => void }) {
  const perms = useStudioPerms();
  // The schema of the version that was filled in (form.submission.create or .view); otherwise the values by key.
  const schema = useAsync(perms.has('form.submission.create') || perms.has('form.submission.view') ? () => formsApi.published(s.formKey, s.formVersion).then((f) => f.schema as FormSchema) : null, [s.formKey, s.formVersion]);
  return (
    <Drawer open onClose={onClose} width="lg" title={t('sub.detail', { when: fmtDateTime(s.createdAt) })} description={[s.submittedByName, s.customerName].filter(Boolean).join(' · ') || undefined}>
      <div className="space-y-3" data-testid="sub-detail">
        {s.positionsHidden && <PlacesHidden />}
        {schema.loading && !schema.data ? <LoadingState /> : <FormAnswers schema={schema.data ?? null} values={s.data} testId="sub-value" />}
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
  // One operation id per filled form: a retried submit is the same submission (§11.4); a form changed after an
  // unclear answer is a new one (review of 9e7203e).
  const op = useOperationId();
  const uploads = useUploadGuard();
  if (form.error && !form.data) return <ErrorState error={form.error} onRetry={form.reload} />;
  if (!form.data) return <LoadingState />;
  const submit = async () => {
    setTried(true);
    if (!uploads.check() || bad) return;
    setBusy(true);
    setError(null);
    setErrors([]);
    const payload = { formVersion: form.data!.version, values };
    try {
      await formsApi.submit(formKey, { operationId: op.idFor(payload), ...payload, clientTime: new Date().toISOString() });
      op.succeeded(t('sub.sent'));
      setValues({});
      setTried(false);
      onDone();
    } catch (e) {
      op.failed(e, payload);
      setErrors(serverFieldErrors(e, 'values.'));
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="space-y-4" data-testid="sub-fill">
      <SavingFieldset busy={busy}>
        <FormRenderer schema={form.data.schema as FormSchema} values={values} onChange={setValues} loadOptions={loadOptions} showAllErrors={tried} serverErrors={errors} idPrefix="sub" onEvaluate={(ev) => setBad(ev.errors.length > 0)} onPendingChange={uploads.onPendingChange} />
      </SavingFieldset>
      <UploadGuardMessage message={uploads.message} />
      {tried && bad && <Callout tone="danger">{t('rec.fixErrors')}</Callout>}
      <ActionError
        error={errors.length ? null : error}
        onAlreadySaved={() => {
          setValues({});
          setTried(false);
          setError(null);
          onDone();
        }}
      />
      <OverlapNote op={op} />
      <div className="flex justify-end">
        <Button variant="primary" icon={Send} loading={busy} onClick={() => void submit()} data-testid="sub-submit">{t('sub.submit')}</Button>
      </div>
    </Card>
  );
}
