/**
 * OA-12 Customer verification queue and duplicate review queue (PHASE7_CONTRACT §11.5; navigation §11.1
 * org-customer-verification / org-customer-duplicates).
 *
 * Verification: pending customers in the reviewer's scope, filtered by territory and assigned person. The review
 * dialog shows what to check (address, location with GPS accuracy, who added it and when, the source) before approve
 * or reject (reject needs a master reason, one at a time). Several can be approved together: each one is verified in
 * turn with progress and a result summary (UI review M20).
 *
 * Duplicates: pairs created with an override reason. "Compare" opens both records side by side (code, phone, tax ID,
 * address, territory, assignee, distance); the reviewer marks them as different, or deactivates the one that should not
 * stay — after the server's impact preview (future visits, beats) and with a reason (UI review M1). A record outside
 * the reviewer's scope is shown as such, without details (§11.8.1). Both lists are server-paged and keep the server's
 * order (no header sort).
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { BadgeCheck, Columns2, Copy, EyeOff, Power } from 'lucide-react';
import { t } from '@/i18n';
import { useTerm } from '@/hooks';
import { Button, Card, Checkbox, DataTable, Dialog, Drawer, EmptyState, Field, FilterBar, Input, KeyValue, PageHeader, Select, Tabs, type Column } from '@/components/ui';
import { ActionError, ErrorState, LoadingState, Pager, ReasonDialog, usePaged } from '@/features/platform/ui';
import { platformErrorView } from '@/features/platform/errors';
import { DeniedState } from '@/features/rbac/ui';
import { invalidateStudio, labelOf, useStudioCached } from '@/features/studio/hooks';
import { SimulatedMap } from '@/components/domain/SimulatedMap';
import { useAsync } from '@/auth/hooks';
import { toast } from '@/store/toast';
import { customersApi } from './api';
import type { CustomerDetail, CustomerRow, DuplicateReview, Impact } from './schemas';
import { ImpactDialog, isPendingVerification, MasterSelect, PersonSelect, TerritorySelect, useMaster, useOrgFormat, useP7 } from './ui';
import { matchedOnLabel, sourceLabel } from './Customers';

type VerifyTarget = Pick<CustomerRow, 'id' | 'name' | 'version'> & Partial<CustomerRow>;

/** What the reviewer checks before deciding (UI review M20). Photos: the customer record has none yet. */
function VerifySummary({ customer }: { customer: VerifyTarget }) {
  const fmt = useOrgFormat();
  const term = useTerm();
  const hist = useStudioCached(`p7-cust-hist:${customer.id}`, () => customersApi.history(customer.id));
  const created = hist.data?.find((h) => h.action === 'CREATED') ?? (hist.data?.length ? hist.data[hist.data.length - 1] : undefined);
  const c = customer;
  const addr = [c.address, c.addressLine2, c.city, c.district, c.state, c.pinCode].filter(Boolean).join(', ');
  const hasPoint = typeof c.lat === 'number' && typeof c.lng === 'number';
  return (
    <section aria-label={t('p7.ver.summary')} className="rounded-xl border border-line bg-surface-2 p-3" data-testid="p7-ver-summary">
      <h3 className="mb-2 text-sm font-semibold text-ink-1">{t('p7.ver.summary')}</h3>
      <KeyValue
        cols={2}
        items={[
          { label: t('p7.cust.code'), value: c.code ?? '—' },
          { label: t('p7.cust.phone'), value: c.phone ?? '—' },
          { label: term.territory, value: c.territoryName ?? '—' },
          { label: t('p7.cust.assigned'), value: c.assignedUserName ?? '—' },
          { label: t('p7.ver.createdBy'), value: hist.loading && !hist.data ? '…' : (created?.actorName ?? '—') },
          { label: t('p7.ver.createdAt'), value: fmt.dateTime(c.createdAt ?? created?.at) },
          { label: t('p7.cust.source'), value: sourceLabel(c.source) },
          { label: t('p7.cust.taxId'), value: c.taxId ?? '—' },
          { label: t('p7.cust.address'), value: addr || '—', full: true },
          {
            label: t('p7.ver.location'),
            full: true,
            value: hasPoint ? (
              <span data-testid="p7-ver-location">
                {c.lat!.toFixed(5)}, {c.lng!.toFixed(5)}
                {typeof c.locationAccuracyM === 'number' ? ` · ${t('p7.ver.accuracy', { m: fmt.distance(c.locationAccuracyM) })}` : ''}
                {c.locationCapturedAt ? ` · ${t('p7.ver.capturedAt', { at: fmt.dateTime(c.locationCapturedAt) })}` : ''}
              </span>
            ) : (
              t('p7.c360.noLocation')
            ),
          },
        ]}
      />
      {hasPoint && (
        <div className="mt-2">
          <SimulatedMap markers={[{ id: c.id, pos: { lat: c.lat!, lng: c.lng! }, kind: 'pin', title: c.name }]} height={160} seed={`ver-${c.id}`} compact />
        </div>
      )}
      <Link to={`/org/customers/${c.id}`} className="mt-2 inline-block text-[13px] text-brand-700 underline underline-offset-2">
        {t('p7.ver.openFull')}
      </Link>
    </section>
  );
}

/** Approve / reject a pending customer (reject needs a `verification_reason` code). */
export function VerifyDialog({ customer, onClose }: { customer: VerifyTarget; onClose: () => void }) {
  const [decision, setDecision] = useState<'APPROVE' | 'REJECT'>('APPROVE');
  const [reasonCode, setReasonCode] = useState<string | null>(null);
  const [reasonErr, setReasonErr] = useState(false);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <Dialog
      open
      size="lg"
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
            data-testid="p7-ver-submit"
            onClick={async () => {
              if (decision === 'REJECT' && !reasonCode) return setReasonErr(true);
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
        <VerifySummary customer={customer} />
        <fieldset className="flex flex-wrap gap-4">
          <legend className="sr-only">{t('p7.ver.decision')}</legend>
          {(['APPROVE', 'REJECT'] as const).map((d) => (
            <label key={d} className="flex min-h-8 items-center gap-2 text-sm">
              <input type="radio" name="p7-ver-decision" checked={decision === d} onChange={() => setDecision(d)} className="h-4 w-4 accent-[var(--brand)]" data-testid={`p7-ver-${d}`} />
              {d === 'APPROVE' ? t('p7.ver.approve') : t('p7.ver.reject')}
            </label>
          ))}
        </fieldset>
        {decision === 'REJECT' && (
          <div>
            <MasterSelect listKey="verification_reason" label={t('p7.ver.reason')} required value={reasonCode} onChange={(x) => { setReasonCode(x); setReasonErr(false); }} testId="p7-ver-reason" />
            {reasonErr && !reasonCode && (
              <p className="mt-1 text-xs text-red-700" role="alert" data-testid="p7-ver-reason-error">
                {t('p7.reasonRequired')}
              </p>
            )}
          </div>
        )}
        <Field label={t('p7.ver.comment')}>
          <Input value={comment} onChange={(e) => setComment(e.target.value)} />
        </Field>
        <ActionError error={error} />
      </div>
    </Dialog>
  );
}

/** Approve several pending customers, one call each, with progress and a result summary. */
function BulkApproveDialog({ rows, onClose }: { rows: CustomerRow[]; onClose: (changed: boolean) => void }) {
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState(0);
  const [failed, setFailed] = useState<{ name: string; message: string }[]>([]);
  const [finished, setFinished] = useState(false);
  const run = async () => {
    setRunning(true);
    let ok = 0;
    const bad: { name: string; message: string }[] = [];
    for (const r of rows) {
      try {
        await customersApi.verify(r.id, { decision: 'APPROVE', reasonCode: null, comment: null, version: r.version });
        ok += 1;
      } catch (e) {
        bad.push({ name: r.name, message: platformErrorView(e).message });
      }
      setDone((n) => n + 1);
    }
    setFailed(bad);
    setRunning(false);
    setFinished(true);
    invalidateStudio();
    if (bad.length) toast.warning(t('p7.ver.bulkPartial', { ok, failed: bad.length }));
    else {
      toast.success(t('p7.ver.bulkDone', { ok }));
      onClose(true);
    }
  };
  return (
    <Dialog
      open
      icon={BadgeCheck}
      onClose={() => !running && onClose(finished)}
      title={t('p7.ver.bulkTitle', { n: rows.length })}
      footer={
        finished ? (
          <Button variant="primary" onClick={() => onClose(true)}>
            {t('common.close')}
          </Button>
        ) : (
          <>
            <Button variant="ghost" disabled={running} onClick={() => onClose(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" loading={running} onClick={run} data-testid="p7-ver-bulk-confirm">
              {t('p7.ver.approveSelected', { n: rows.length })}
            </Button>
          </>
        )
      }
    >
      <div className="space-y-3" data-testid="p7-ver-bulk">
        <p className="text-sm text-ink-2">{t('p7.ver.bulkBody')}</p>
        <ul className="max-h-48 list-disc space-y-0.5 overflow-auto pl-5 text-sm text-ink-1">
          {rows.map((r) => (
            <li key={r.id}>{r.name}</li>
          ))}
        </ul>
        {(running || finished) && (
          <div role="status" aria-live="polite" className="text-sm text-ink-2" data-testid="p7-ver-bulk-progress">
            <progress className="mb-1 h-2 w-full" max={rows.length} value={done} aria-hidden />
            {t('p7.ver.bulkProgress', { done, total: rows.length })}
          </div>
        )}
        {failed.length > 0 && (
          <ul className="space-y-0.5 text-xs text-red-700" data-testid="p7-ver-bulk-failed">
            {failed.map((f, i) => (
              <li key={i}>{t('p7.ver.bulkFailedOf', { name: f.name, message: f.message })}</li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
}

export function VerificationQueuePage() {
  const p = useP7();
  const term = useTerm();
  const [node, setNode] = useState<{ id: string | null; name: string | null }>({ id: null, name: null });
  const [user, setUser] = useState<{ id: string | null; name: string | null }>({ id: null, name: null });
  // Code review M4: the pending states are the workflow's OPEN / IN_PROGRESS-category states (tenant data), in
  // workflow order; with several, the reviewer picks which one to work through.
  const states = useStudioCached('p7-ver-states', () => customersApi.verificationStates(), p.customerVerify);
  const pending = useMemo(() => (states.data ?? []).filter((s) => isPendingVerification(s.category)).sort((a, b) => a.sort - b.sort), [states.data]);
  const [picked, setPicked] = useState<string | null>(null);
  const stateCode = pending.some((s) => s.code === picked) ? picked : (pending[0]?.code ?? null);
  const list = usePaged(p.customerVerify && stateCode ? (pg) => customersApi.list({ verificationStatus: stateCode, territoryNodeId: node.id ?? undefined, assignedUserId: user.id ?? undefined, page: pg, pageSize: 25 }) : null, [stateCode, node.id, user.id]);
  const [open, setOpen] = useState<CustomerRow | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState(false);
  const rows = useMemo(() => list.data?.rows ?? [], [list.data]);
  if (!p.customerVerify) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'customer.record.verify' } }} />;
  const allOnPage = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const chosen = rows.filter((r) => selected.has(r.id));
  const toggle = (id: string, on: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  const cols: Column<CustomerRow>[] = [
    {
      key: 'sel',
      header: <Checkbox className="min-h-8 min-w-8 items-center justify-center" checked={allOnPage} onChange={(on) => setSelected(on ? new Set(rows.map((r) => r.id)) : new Set())} aria-label={t('p7.ver.selectPage')} />,
      cell: (c) => <Checkbox className="min-h-8 min-w-8 items-center justify-center" checked={selected.has(c.id)} onChange={(on) => toggle(c.id, on)} aria-label={t('p7.ver.select', { name: c.name })} />,
    },
    { key: 'name', header: t('p7.name'), cell: (c) => <Link to={`/org/customers/${c.id}`} className="font-medium text-brand-700 underline underline-offset-2">{c.name}</Link> },
    { key: 'code', header: t('p7.cust.code'), cell: (c) => <span className="font-mono text-[12px]">{c.code ?? '—'}</span>, hideBelow: 'md' },
    { key: 'territory', header: term.territory, cell: (c) => c.territoryName ?? '—', hideBelow: 'md' },
    { key: 'assigned', header: t('p7.cust.assigned'), cell: (c) => c.assignedUserName ?? '—', hideBelow: 'lg' },
    {
      key: 'act',
      header: <span className="sr-only">{t('p7.actions')}</span>,
      cell: (c) => (
        <Button size="xs" variant="primary" onClick={() => setOpen(c)} aria-label={t('p7.ver.reviewOf', { name: c.name })} data-testid="p7-ver-open">
          {t('p7.ver.review')}
        </Button>
      ),
    },
  ];
  return (
    <>
      <PageHeader icon={BadgeCheck} title={t('p7.nav.verification')} description={t('p7.ver.subtitle')} breadcrumbs={[{ label: term.customers, to: '/org/customers' }, { label: t('p7.nav.verification') }]} />
      <FilterBar className="mb-3 items-end">
        {pending.length > 1 && (
          <Field label={t('p7.ver.state')} className="w-full sm:w-56">
            <Select value={stateCode ?? ''} onChange={(v) => { setPicked(v); setSelected(new Set()); }} options={pending.map((s) => ({ value: s.code, label: labelOf(s.labels, s.code) }))} data-testid="p7-ver-state" />
          </Field>
        )}
        <div className="w-full sm:w-72">
          <TerritorySelect label={term.territory} value={node.id} name={node.name} onChange={(id, name) => { setNode({ id, name }); setSelected(new Set()); }} testId="p7-ver-node" />
        </div>
        <div className="w-full sm:w-72">
          <PersonSelect label={t('p7.cust.assigned')} value={user.id} name={user.name} onChange={(id, name) => { setUser({ id, name }); setSelected(new Set()); }} testId="p7-ver-user" />
        </div>
        {chosen.length > 0 && (
          <Button variant="primary" icon={BadgeCheck} className="sm:ml-auto" onClick={() => setBulk(true)} data-testid="p7-ver-bulk-approve">
            {t('p7.ver.approveSelected', { n: chosen.length })}
          </Button>
        )}
      </FilterBar>
      {states.error && !states.data ? (
        <ErrorState error={states.error} onRetry={states.reload} />
      ) : states.data && !pending.length ? (
        <EmptyState icon={BadgeCheck} title={t('p7.ver.noWorkflow')} description={t('p7.ver.noWorkflowHint')} />
      ) : list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : rows.length === 0 ? (
        <EmptyState icon={BadgeCheck} title={t('p7.ver.empty')} description={t('p7.ver.emptyHint')} />
      ) : (
        <div data-testid="p7-ver-queue">
          <DataTable rows={rows} columns={cols} rowKey={(c) => c.id} pageSize={100} sortMode="none" />
          <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={(n) => { setSelected(new Set()); list.setPage(n); }} />
        </div>
      )}
      {open && <VerifyDialog customer={open} onClose={() => { setOpen(null); list.reload(); }} />}
      {bulk && (
        <BulkApproveDialog
          rows={chosen}
          onClose={(changed) => {
            setBulk(false);
            if (changed) {
              setSelected(new Set());
              list.reload();
            }
          }}
        />
      )}
    </>
  );
}

/** One side of the compare drawer (null id or no access: outside the reviewer's scope). */
function CompareColumn({ heading, id, detail, loading, canAct, onDeactivate, testId }: { heading: string; id: string | null; detail: CustomerDetail | null | undefined; loading: boolean; canAct: boolean; onDeactivate: () => void; testId: string }) {
  const term = useTerm();
  const st = useMaster('customer_status');
  if (!id || (!detail && !loading))
    return (
      <section className="rounded-xl border border-dashed border-line-strong p-3" data-testid={testId}>
        <h3 className="mb-2 text-xs font-semibold tracking-wide text-ink-3 uppercase">{heading}</h3>
        <p className="flex items-start gap-2 text-sm text-ink-2">
          <EyeOff size={16} aria-hidden className="mt-0.5 shrink-0 text-ink-3" /> {t('p7.dup.cantSee')}
        </p>
      </section>
    );
  if (!detail)
    return (
      <section className="rounded-xl border border-line p-3 text-sm text-ink-3" data-testid={testId}>
        {t('p7.dup.loadingDetails')}
      </section>
    );
  const addr = [detail.address, detail.addressLine2, detail.city, detail.state, detail.pinCode].filter(Boolean).join(', ');
  const active = typeof (detail as { active?: unknown }).active === 'boolean' ? Boolean((detail as { active?: boolean }).active) : st.isActive(detail.status);
  return (
    <section className="rounded-xl border border-line p-3" data-testid={testId}>
      <h3 className="mb-1 text-xs font-semibold tracking-wide text-ink-3 uppercase">{heading}</h3>
      <p className="mb-2 font-medium text-ink-1">
        <Link to={`/org/customers/${detail.id}`} className="text-brand-700 underline underline-offset-2">
          {detail.name}
        </Link>
      </p>
      <KeyValue
        cols={1}
        items={[
          { label: t('p7.cust.code'), value: detail.code ?? '—' },
          { label: t('p7.cust.phone'), value: detail.phone ?? '—' },
          { label: t('p7.cust.taxId'), value: detail.taxId ?? '—' },
          { label: t('p7.cust.address'), value: addr || '—' },
          { label: term.territory, value: detail.territoryName ?? '—' },
          { label: t('p7.cust.assigned'), value: detail.assignedUserName ?? '—' },
          { label: t('p7.status'), value: st.label(detail.status) },
        ]}
      />
      {canAct && active && (
        <Button size="sm" variant="danger" icon={Power} className="mt-3" onClick={onDeactivate} data-testid={`${testId}-deactivate`}>
          {t('p7.dup.deactivateThis')}
        </Button>
      )}
    </section>
  );
}

/** Both records side by side; mark them as different or deactivate one of them. */
function CompareDrawer({ d, onClose, onNotDuplicate, onDeactivate }: { d: DuplicateReview; onClose: () => void; onNotDuplicate: () => void; onDeactivate: (id: string, name: string) => void }) {
  const fmt = useOrgFormat();
  const ids = [d.customerId, d.candidateId].filter((x): x is string => Boolean(x));
  const res = useAsync(() => Promise.all(ids.map((id) => customersApi.get(id).catch(() => null))), [ids.join()]);
  const a = res.data?.[0];
  const b = d.candidateId ? res.data?.[1] : null;
  const open = d.status === 'OPEN';
  return (
    <Drawer
      open
      width="lg"
      onClose={onClose}
      title={t('p7.dup.compareTitle')}
      description={t('p7.dup.compareHint')}
      footer={
        open ? (
          <Button onClick={onNotDuplicate} data-testid="p7-dup-compare-notdup">
            {t('p7.dup.notDuplicate')}
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-3" data-testid="p7-dup-compare">
        <p className="text-sm text-ink-2">
          {t('p7.dup.matchedOn')}: {d.matchedOn.map(matchedOnLabel).join(', ')}
          {d.distanceM !== null && d.distanceM !== undefined ? ` · ${t('p7.dup.distanceBetween')}: ${fmt.distance(d.distanceM)}` : ''}
        </p>
        <div className="grid gap-3 md:grid-cols-2">
          <CompareColumn heading={t('p7.dup.newCustomer')} id={d.customerId} detail={a} loading={res.loading} canAct={open} onDeactivate={() => a && onDeactivate(a.id, a.name)} testId="p7-dup-compare-new" />
          <CompareColumn heading={t('p7.dup.existing')} id={d.candidateId} detail={b} loading={res.loading} canAct={open} onDeactivate={() => b && onDeactivate(b.id, b.name)} testId="p7-dup-compare-existing" />
        </div>
      </div>
    </Drawer>
  );
}

export function DuplicateReviewPage() {
  const p = useP7();
  const term = useTerm();
  const fmt = useOrgFormat();
  const [status, setStatus] = useState<'OPEN' | 'NOT_DUPLICATE' | 'RESOLVED' | 'ALL'>('OPEN');
  const list = usePaged(p.customerDuplicateReview ? (pg) => customersApi.duplicates({ status, page: pg, pageSize: 25 }) : null, [status]);
  const [comparing, setComparing] = useState<DuplicateReview | null>(null);
  const [notDup, setNotDup] = useState<DuplicateReview | null>(null);
  const [deact, setDeact] = useState<{ d: DuplicateReview; id: string; name: string; impact: Impact | null; error: unknown } | null>(null);
  const [reason, setReason] = useState('');
  const [reasonErr, setReasonErr] = useState(false);
  const [busy, setBusy] = useState(false);
  const reasonMaster = useMaster('duplicate_override_reason');
  if (!p.customerDuplicateReview) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'customer.duplicate.review' } }} />;
  const reasons = (code: string | null | undefined) => (code ? reasonMaster.label(code) : null);
  const startDeactivate = async (d: DuplicateReview, id: string, name: string) => {
    setReason('');
    setReasonErr(false);
    setDeact({ d, id, name, impact: null, error: null });
    try {
      const impact = await customersApi.deactivatePreview(id);
      setDeact((x) => (x && x.id === id ? { ...x, impact } : x));
    } catch (e) {
      setDeact((x) => (x && x.id === id ? { ...x, error: e } : x));
    }
  };
  const cols: Column<DuplicateReview>[] = [
    {
      key: 'new',
      header: t('p7.dup.newCustomer'),
      cell: (d) => (
        <Link to={`/org/customers/${d.customerId}`} className="font-medium text-brand-700 underline underline-offset-2">
          {d.customerName} <span className="font-mono text-[12px] text-ink-3">{d.customerCode}</span>
        </Link>
      ),
    },
    {
      key: 'existing',
      header: t('p7.dup.existing'),
      cell: (d) =>
        d.candidateId ? (
          <Link to={`/org/customers/${d.candidateId}`} className="text-brand-700 underline underline-offset-2">
            {d.candidateName ?? t('p7.dup.hiddenCandidate')} <span className="font-mono text-[12px] text-ink-3">{d.candidateCode}</span>
          </Link>
        ) : (
          <span className="inline-flex items-center gap-1 text-ink-3" data-testid="p7-dup-existing-hidden">
            <EyeOff size={14} aria-hidden /> {t('p7.dup.hiddenCandidate')}
          </span>
        ),
    },
    { key: 'on', header: t('p7.dup.matchedOn'), cell: (d) => [d.matchedOn.map(matchedOnLabel).join(', '), d.distanceM !== null && d.distanceM !== undefined ? fmt.distance(d.distanceM) : null].filter(Boolean).join(' · '), hideBelow: 'md' },
    { key: 'reason', header: t('p7.dup.reason'), cell: (d) => [reasons(d.overrideReasonCode), d.remark].filter(Boolean).join(' · ') || '—', hideBelow: 'lg' },
    { key: 'by', header: t('p7.import.by'), cell: (d) => d.createdByName ?? '—', hideBelow: 'lg' },
    {
      key: 'act',
      header: <span className="sr-only">{t('p7.actions')}</span>,
      cell: (d) => (
        <div className="flex flex-wrap items-center gap-1">
          <Button size="xs" icon={Columns2} onClick={() => setComparing(d)} aria-label={t('p7.dup.compareOf', { a: d.customerName, b: d.candidateName ?? t('p7.dup.hiddenCandidate') })} data-testid="p7-dup-compare-open">
            {t('p7.dup.compare')}
          </Button>
          {d.status === 'OPEN' ? (
            <>
              <Button size="xs" onClick={() => setNotDup(d)} data-testid="p7-dup-notdup">
                {t('p7.dup.notDuplicate')}
              </Button>
              <Button size="xs" variant="danger" onClick={() => void startDeactivate(d, d.customerId, d.customerName)} aria-label={t('p7.dup.deactivateOf', { name: d.customerName })} data-testid="p7-dup-deactivate">
                {t('p7.dup.deactivateNew')}
              </Button>
            </>
          ) : (
            <span className="text-xs text-ink-3">
              {t(`p7.dup.status.${d.status}` as never)}
              {d.resolutionReason ? ` · ${d.resolutionReason}` : ''}
            </span>
          )}
        </div>
      ),
    },
  ];
  const done = () => {
    invalidateStudio();
    list.reload();
    toast.success(t('p7.dup.resolvedToast'));
  };
  return (
    <>
      <PageHeader icon={Copy} title={t('p7.nav.duplicates')} description={t('p7.dup.subtitle')} breadcrumbs={[{ label: term.customers, to: '/org/customers' }, { label: t('p7.nav.duplicates') }]} />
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
            <DataTable rows={list.data.rows} columns={cols} rowKey={(d) => d.id} pageSize={100} sortMode="none" />
            <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} />
          </div>
        )}
      </Card>
      {comparing && !deact && !notDup && <CompareDrawer d={comparing} onClose={() => setComparing(null)} onNotDuplicate={() => setNotDup(comparing)} onDeactivate={(id, name) => void startDeactivate(comparing, id, name)} />}
      <ReasonDialog
        open={Boolean(notDup)}
        tone="primary"
        title={t('p7.dup.notDuplicateOf', { a: notDup?.customerName ?? '', b: notDup?.candidateName ?? t('p7.dup.hiddenCandidate') })}
        confirmLabel={t('p7.dup.notDuplicate')}
        onClose={() => setNotDup(null)}
        onConfirm={async (r) => {
          await customersApi.resolveDuplicate(notDup!.id, { resolution: 'NOT_DUPLICATE', deactivateCustomerId: null, reason: r });
          setNotDup(null);
          setComparing(null);
          done();
        }}
      />
      {deact && (
        <ImpactDialog
          open
          title={t('p7.dup.deactivateOf', { name: deact.name })}
          impact={deact.impact}
          error={deact.error}
          loading={busy}
          confirmLabel={t('p7.cust.deactivate')}
          testId="p7-dup-deact-impact"
          onClose={() => setDeact(null)}
          onConfirm={async () => {
            if (!reason.trim()) return setReasonErr(true);
            setBusy(true);
            try {
              await customersApi.resolveDuplicate(deact.d.id, { resolution: 'DEACTIVATE', deactivateCustomerId: deact.id, reason });
              setDeact(null);
              setComparing(null);
              done();
            } catch (e) {
              setDeact((x) => (x ? { ...x, error: e } : x));
            } finally {
              setBusy(false);
            }
          }}
        >
          <Field label={t('p7.reason')} required className="mt-3" error={reasonErr && !reason.trim() ? t('p7.reasonRequired') : null}>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} data-testid="p7-dup-deact-reason" />
          </Field>
        </ImpactDialog>
      )}
    </>
  );
}
