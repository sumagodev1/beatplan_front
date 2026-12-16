/**
 * OA-12 Customer verification queue and duplicate review queue (PHASE7_CONTRACT §11.5; navigation §11.1
 * org-customer-verification / org-customer-duplicates). Verification: pending customers in the reviewer's scope,
 * approve or reject with a master reason. Duplicates: pairs created with an override reason; mark "not a duplicate"
 * or deactivate one of the two (deactivation keeps history and cancels its future visits).
 */
import { useState } from 'react';
import { Link } from 'react-router';
import { BadgeCheck, Copy } from 'lucide-react';
import { t } from '@/i18n';
import { useTerm } from '@/hooks';
import { Button, Card, DataTable, Dialog, EmptyState, Field, Input, PageHeader, Tabs, type Column } from '@/components/ui';
import { ActionError, ErrorState, LoadingState, Pager, ReasonDialog, usePaged } from '@/features/platform/ui';
import { DeniedState } from '@/features/rbac/ui';
import { invalidateStudio } from '@/features/studio/hooks';
import { toast } from '@/store/toast';
import { customersApi } from './api';
import type { CustomerRow, DuplicateReview } from './schemas';
import { MasterSelect, useMaster, useP7 } from './ui';
import { matchedOnLabel } from './Customers';

/** Approve / reject a pending customer (reject needs a `verification_reason` code). */
export function VerifyDialog({ customer, onClose }: { customer: Pick<CustomerRow, 'id' | 'name' | 'version'>; onClose: () => void }) {
  const [decision, setDecision] = useState<'APPROVE' | 'REJECT'>('APPROVE');
  const [reasonCode, setReasonCode] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const ok = decision === 'APPROVE' || Boolean(reasonCode);
  return (
    <Dialog
      open
      icon={BadgeCheck}
      onClose={onClose}
      title={t('p7.ver.reviewOf', { name: customer.name })}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant={decision === 'APPROVE' ? 'primary' : 'danger'}
            loading={busy}
            disabled={!ok}
            data-testid="p7-ver-submit"
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await customersApi.verify(customer.id, { decision, reasonCode: decision === 'REJECT' ? reasonCode : null, comment: comment.trim() || null, version: customer.version });
                invalidateStudio();
                toast.success(decision === 'APPROVE' ? t('p7.ver.approved', { name: customer.name }) : t('p7.ver.rejected', { name: customer.name }));
                onClose();
              } catch (e) {
                setError(e);
              } finally {
                setBusy(false);
              }
            }}
          >
            {decision === 'APPROVE' ? t('p7.ver.approve') : t('p7.ver.reject')}
          </Button>
        </>
      }
    >
      <div className="space-y-3" data-testid="p7-ver-dialog">
        <fieldset className="flex flex-wrap gap-4">
          <legend className="sr-only">{t('p7.ver.decision')}</legend>
          {(['APPROVE', 'REJECT'] as const).map((d) => (
            <label key={d} className="flex min-h-6 items-center gap-2 text-sm">
              <input type="radio" name="p7-ver-decision" checked={decision === d} onChange={() => setDecision(d)} className="h-4 w-4 accent-[var(--brand)]" data-testid={`p7-ver-${d}`} />
              {d === 'APPROVE' ? t('p7.ver.approve') : t('p7.ver.reject')}
            </label>
          ))}
        </fieldset>
        {decision === 'REJECT' && <MasterSelect listKey="verification_reason" label={t('p7.ver.reason')} required value={reasonCode} onChange={setReasonCode} testId="p7-ver-reason" />}
        <Field label={t('p7.ver.comment')}>
          <Input value={comment} onChange={(e) => setComment(e.target.value)} />
        </Field>
        <ActionError error={error} />
      </div>
    </Dialog>
  );
}

export function VerificationQueuePage() {
  const p = useP7();
  const term = useTerm();
  const list = usePaged(p.customerVerify ? (pg) => customersApi.list({ verificationStatus: 'PENDING_VERIFICATION', page: pg, pageSize: 25 }) : null, []);
  const [open, setOpen] = useState<CustomerRow | null>(null);
  if (!p.customerVerify) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'customer.record.verify' } }} />;
  const cols: Column<CustomerRow>[] = [
    { key: 'name', header: t('p7.name'), cell: (c) => <Link to={`/org/customers/${c.id}`} className="font-medium text-brand-700 hover:underline">{c.name}</Link> },
    { key: 'code', header: t('p7.cust.code'), cell: (c) => <span className="font-mono text-[12px]">{c.code}</span>, hideBelow: 'md' },
    { key: 'territory', header: term.territory, cell: (c) => c.territoryName ?? '—', hideBelow: 'md' },
    { key: 'assigned', header: t('p7.cust.assigned'), cell: (c) => c.assignedUserName ?? '—', hideBelow: 'lg' },
    {
      key: 'act',
      header: <span className="sr-only">{t('p7.actions')}</span>,
      sortable: false,
      cell: (c) => (
        <Button size="xs" variant="primary" onClick={() => setOpen(c)} aria-label={t('p7.ver.reviewOf', { name: c.name })} data-testid="p7-ver-open">
          {t('p7.ver.review')}
        </Button>
      ),
    },
  ];
  return (
    <>
      <PageHeader icon={BadgeCheck} title={t('p7.nav.verification')} description={t('p7.ver.subtitle', { customers: term.customers.toLowerCase() })} breadcrumbs={[{ label: term.customers, to: '/org/customers' }, { label: t('p7.nav.verification') }]} />
      {list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : list.data.rows.length === 0 ? (
        <EmptyState icon={BadgeCheck} title={t('p7.ver.empty')} description={t('p7.ver.emptyHint')} />
      ) : (
        <div data-testid="p7-ver-queue">
          <DataTable rows={list.data.rows} columns={cols} rowKey={(c) => c.id} pageSize={100} />
          <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} />
        </div>
      )}
      {open && <VerifyDialog customer={open} onClose={() => { setOpen(null); list.reload(); }} />}
    </>
  );
}

export function DuplicateReviewPage() {
  const p = useP7();
  const term = useTerm();
  const [status, setStatus] = useState<'OPEN' | 'NOT_DUPLICATE' | 'RESOLVED' | 'ALL'>('OPEN');
  const list = usePaged(p.customerDuplicateReview ? (pg) => customersApi.duplicates({ status, page: pg, pageSize: 25 }) : null, [status]);
  const [act, setAct] = useState<{ d: DuplicateReview; resolution: 'NOT_DUPLICATE' | 'DEACTIVATE'; deactivateCustomerId?: string } | null>(null);
  const reasonMaster = useMaster('duplicate_override_reason');
  if (!p.customerDuplicateReview) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'customer.duplicate.review' } }} />;
  const reasons = (code: string | null) => (code ? reasonMaster.label(code) : '—');
  const cols: Column<DuplicateReview>[] = [
    {
      key: 'new',
      header: t('p7.dup.newCustomer'),
      cell: (d) => (
        <Link to={`/org/customers/${d.customerId}`} className="font-medium text-brand-700 hover:underline">
          {d.customerName} <span className="font-mono text-[12px] text-ink-3">{d.customerCode}</span>
        </Link>
      ),
    },
    {
      key: 'existing',
      header: t('p7.dup.existing'),
      cell: (d) => (
        <Link to={`/org/customers/${d.candidateId}`} className="text-brand-700 hover:underline">
          {d.candidateName} <span className="font-mono text-[12px] text-ink-3">{d.candidateCode}</span>
        </Link>
      ),
    },
    { key: 'on', header: t('p7.dup.matchedOn'), cell: (d) => [d.matchedOn.map(matchedOnLabel).join(', '), d.distanceM !== null && d.distanceM !== undefined ? t('p7.dup.distance', { m: Math.round(d.distanceM) }) : null].filter(Boolean).join(' · '), hideBelow: 'md' },
    { key: 'reason', header: t('p7.dup.reason'), cell: (d) => [reasons(d.overrideReasonCode), d.remark].filter(Boolean).join(' · '), hideBelow: 'lg' },
    { key: 'by', header: t('p7.import.by'), cell: (d) => d.createdByName ?? '—', hideBelow: 'lg' },
    {
      key: 'act',
      header: <span className="sr-only">{t('p7.actions')}</span>,
      sortable: false,
      cell: (d) =>
        d.status === 'OPEN' ? (
          <div className="flex flex-wrap gap-1">
            <Button size="xs" onClick={() => setAct({ d, resolution: 'NOT_DUPLICATE' })} data-testid="p7-dup-notdup">
              {t('p7.dup.notDuplicate')}
            </Button>
            <Button size="xs" variant="danger" onClick={() => setAct({ d, resolution: 'DEACTIVATE', deactivateCustomerId: d.customerId })} aria-label={t('p7.dup.deactivateOf', { name: d.customerName })} data-testid="p7-dup-deactivate">
              {t('p7.dup.deactivateNew')}
            </Button>
          </div>
        ) : (
          <span className="text-xs text-ink-3">
            {t(`p7.dup.status.${d.status}` as never)}
            {d.resolutionReason ? ` · ${d.resolutionReason}` : ''}
          </span>
        ),
    },
  ];
  return (
    <>
      <PageHeader icon={Copy} title={t('p7.nav.duplicates')} description={t('p7.dup.subtitle', { customers: term.customers.toLowerCase() })} breadcrumbs={[{ label: term.customers, to: '/org/customers' }, { label: t('p7.nav.duplicates') }]} />
      <Tabs className="mb-3" value={status} onChange={setStatus} items={(['OPEN', 'NOT_DUPLICATE', 'RESOLVED', 'ALL'] as const).map((k) => ({ key: k, label: t(`p7.dup.status.${k}`) }))} />
      <Card padded={false}>
        {list.error && !list.data ? (
          <ErrorState error={list.error} onRetry={list.reload} />
        ) : !list.data ? (
          <LoadingState />
        ) : list.data.rows.length === 0 ? (
          <EmptyState compact icon={Copy} title={t('p7.dup.empty')} />
        ) : (
          <div data-testid="p7-dup-queue">
            <DataTable rows={list.data.rows} columns={cols} rowKey={(d) => d.id} pageSize={100} />
            <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} />
          </div>
        )}
      </Card>
      <ReasonDialog
        open={Boolean(act)}
        tone={act?.resolution === 'DEACTIVATE' ? 'danger' : 'primary'}
        title={act?.resolution === 'DEACTIVATE' ? t('p7.dup.deactivateOf', { name: act.d.customerName }) : t('p7.dup.notDuplicateOf', { a: act?.d.customerName ?? '', b: act?.d.candidateName ?? '' })}
        confirmLabel={act?.resolution === 'DEACTIVATE' ? t('p7.dup.deactivateNew') : t('p7.dup.notDuplicate')}
        onClose={() => setAct(null)}
        onConfirm={async (reason) => {
          await customersApi.resolveDuplicate(act!.d.id, { resolution: act!.resolution, deactivateCustomerId: act!.deactivateCustomerId ?? null, reason });
          setAct(null);
          invalidateStudio();
          list.reload();
          toast.success(t('p7.saved'));
        }}
      />
    </>
  );
}
