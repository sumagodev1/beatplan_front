/**
 * OA-11 Customer 360 (PHASE7_CONTRACT §11.5) on the API: profile with custom fields and contacts, location on the map,
 * beats (with sequence), recent and upcoming visits, linked records, the assignment history (who / which territory
 * held the customer, effective-dated), the timeline and the field-level change history. Actions: edit, verify / reject
 * (a waiting state of the verification workflow, by category), deactivate with an impact preview (future visits, beats) and an optional inactive
 * customer_status, reactivate. "Active" is the server's `active` (§11.8.4) or the customer_status master's
 * metadata.active. Out-of-scope customers: 404. Everything shown is a label, never a code (UI review M11): visit
 * statuses from the published visit workflow (when readable), outcomes from the visit_outcome master, linked-record
 * states from their entity's published workflow, history values from the master lists / known names; dates and times
 * use the organization's formats (M12).
 */
import { reasonText } from '@/features/handover/systemReason';
import { useMemo, useState, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { BadgeCheck, CalendarClock, History, ListTree, MessageSquareText, Pencil, Power, Store, UserRound } from 'lucide-react';
import { t, type MessageKey } from '@/i18n';
import { usePerms, useTerm } from '@/hooks';
import { Button, Card, DataTable, EmptyState, Field, Input, KeyValue, PageHeader, Select, Tabs, Textarea, Timeline, type Column } from '@/components/ui';
import { ActionError, ErrorState, LoadingState, ReasonDialog } from '@/features/platform/ui';
import { isNotFound } from '@/features/platform/errors';
import { DeniedState } from '@/features/rbac/ui';
import { SimulatedMap } from '@/components/domain/SimulatedMap';
import { FormRenderer } from '@/features/forms/FormRenderer';
import { loadOptions } from '@/features/studio/publish';
import { invalidateStudio, labelOf, useStudioCached } from '@/features/studio/hooks';
import { recordsApi, workflowsApi } from '@/features/studio/api';
import { humanize } from '@/lib/format';
import { toast } from '@/store/toast';
import { customersApi } from './api';
import type { Customer360, CustomerAssignmentEntry, CustomerHistoryEntry, CustomerStatusResult, Impact } from './schemas';
import { CustomerFormDialog, rowActive, sourceLabel } from './Customers';
import { useCustomSchema } from './Employees';
import { VerifyDialog } from './CustomerQueues';
import { CodePill, ImpactDialog, isPendingVerification, useMaster, useOrgFormat, useP7, verificationTone, type OrgFormat } from './ui';

const TABS = ['overview', 'visits', 'assignments', 'notes', 'timeline', 'history'] as const;
/** A customer history action / timeline title in words (falls back to the code). */
const actionLabel = (a: string) => (t(`p7.chist.${a}` as MessageKey) === `p7.chist.${a}` ? humanize(a) : t(`p7.chist.${a}` as MessageKey));
/** A message for `prefix + code` when one exists, else the code in readable words (never the raw code). */
const keyed = (prefix: string, code: string | null | undefined) => {
  if (!code) return '—';
  const k = `${prefix}${code}` as MessageKey;
  return t(k) === k ? humanize(code) : t(k);
};
/** A history field name in words. */
const fieldLabel = (f: string) => keyed('p7.cust.field.', f);

/** Visit status labels from the published `visit` workflow (Studio readers only; else the codes in words). */
function useVisitStatusLabel() {
  const perms = usePerms();
  const canRead = perms.has('studio.workflow.manage');
  const wf = useStudioCached('p7-wf:visit', () => workflowsApi.get('visit'), canRead);
  const outcomes = useMaster('visit_outcome');
  return useMemo(() => {
    const states = new Map((wf.data?.published?.states ?? []).map((x) => [x.code, labelOf(x.labels, humanize(x.code))]));
    return { status: (code: string | null | undefined) => (code ? (states.get(code) ?? humanize(code)) : '—'), outcome: (code: string | null | undefined) => (code ? outcomes.label(code) : '') };
  }, [wf.data, outcomes]);
}
type Tab = (typeof TABS)[number];

/** §11.9.5 / §11.9.9 what a status change did to future work, in words ("2 future visits cancelled · 1 visits kept (you can't cancel them)"). */
export function effectsText(r: CustomerStatusResult): string | undefined {
  const e = r.effects;
  if (!e || e.visitsCancelled + e.visitsKept + e.beatsUpdated === 0) return undefined;
  const parts = [
    e.visitsCancelled > 0 && t('p7.cust.effects.cancelled', { n: e.visitsCancelled }),
    e.visitsKept > 0 && t('p7.cust.effects.kept', { n: e.visitsKept }),
    e.beatsUpdated > 0 && t('p7.cust.effects.beats', { n: e.beatsUpdated }),
  ];
  return parts.filter(Boolean).join(' · ');
}

/** §11.9.6 append-only notes: newest first; adding needs `customer.note.create` or record edit (1–2000 characters). */
function Notes({ customerId, canAdd, fmt }: { customerId: string; canAdd: boolean; fmt: OrgFormat }) {
  const list = useStudioCached(`p7-c360-notes:${customerId}`, () => customersApi.notes(customerId));
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [tried, setTried] = useState(false);
  const empty = !text.trim();
  const add = async () => {
    setTried(true);
    if (empty || text.length > 2000) return;
    setBusy(true);
    setError(null);
    try {
      await customersApi.addNote(customerId, text.trim());
      setText('');
      setTried(false);
      invalidateStudio();
      toast.success(t('p7.c360.noteAdded'));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card data-testid="p7-c360-notes">
      {canAdd && (
        <div className="mb-4 space-y-2 border-b border-line pb-4">
          <Field label={t('p7.c360.noteNew')} hint={t('p7.c360.noteHint')} error={tried && empty ? t('common.required') : text.length > 2000 ? t('p7.c360.noteTooLong') : null}>
            <Textarea value={text} rows={3} maxLength={2000} onChange={(e) => setText(e.target.value)} data-testid="p7-c360-note-text" />
          </Field>
          <ActionError error={error} />
          <div className="flex justify-end">
            <Button variant="primary" size="sm" loading={busy} onClick={() => void add()} data-testid="p7-c360-note-add">
              {t('p7.c360.noteAdd')}
            </Button>
          </div>
        </div>
      )}
      {list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} compact />
      ) : !list.data ? (
        <LoadingState />
      ) : !list.data.length ? (
        <EmptyState compact icon={MessageSquareText} title={t('p7.c360.noNotes')} />
      ) : (
        <ul className="space-y-3" data-testid="p7-c360-note-list">
          {list.data.map((n) => (
            <li key={n.id} className="rounded-lg border border-line p-3">
              <p className="text-xs text-ink-3">
                {n.author.name} · {fmt.dateTime(n.createdAt)}
              </p>
              <p className="mt-1 text-sm whitespace-pre-wrap text-ink-1">{n.text}</p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export default function Customer360Page() {
  const { customerId = '' } = useParams();
  const p = useP7();
  const term = useTerm();
  const [params, setParams] = useSearchParams();
  const tab: Tab = (TABS as readonly string[]).includes(params.get('tab') ?? '') ? (params.get('tab') as Tab) : 'overview';
  const res = useStudioCached(`p7-c360:${customerId}`, () => customersApi.view360(customerId), p.customerView);
  const [editing, setEditing] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [deact, setDeact] = useState<{ impact: Impact | null; error: unknown } | null>(null);
  const [activating, setActivating] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonErr, setReasonErr] = useState(false);
  const fmt = useOrgFormat();
  const [inactiveStatus, setInactiveStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const st = useMaster('customer_status');
  if (!p.customerView) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'customer.record.view' } }} />;
  if (res.error && !res.data) {
    if (isNotFound(res.error)) return <EmptyState icon={Store} heading="h1" title={t('p7.cust.notFound')} action={<Link to="/org/customers" className="text-brand-700 underline underline-offset-2">{t('p7.cust.back')}</Link>} />;
    return <ErrorState error={res.error} onRetry={res.reload} />;
  }
  if (!res.data) return <LoadingState />;
  const v = res.data;
  const c = v.customer;
  const active = rowActive(c, st.isActive);
  const openDeactivate = async () => {
    setDeact({ impact: null, error: null });
    try {
      setDeact({ impact: await customersApi.deactivatePreview(c.id), error: null });
    } catch (e) {
      setDeact({ impact: null, error: e });
    }
  };
  return (
    <>
      <PageHeader
        icon={Store}
        title={c.name}
        badge={
          <span className="flex gap-1">
            <CodePill code={c.status} labels={c.statusLabels} tone={active ? 'green' : 'neutral'} testId="p7-c360-status" />
            {c.verificationStatus ? (
              <CodePill code={c.verificationStatus} labels={c.verificationLabels} tone={verificationTone(c.verificationCategory)} testId="p7-c360-verification" />
            ) : (
              <span className="text-xs text-ink-3" data-testid="p7-c360-verification">
                {t('p7.cust.verificationNotRequired')}
              </span>
            )}
          </span>
        }
        description={[c.code, c.phone, c.territoryName].filter(Boolean).join(' · ')}
        breadcrumbs={[{ label: term.customers, to: '/org/customers' }, { label: c.name }]}
        actions={
          <div className="flex flex-wrap gap-2">
            {p.customerVerify && isPendingVerification(c.verificationCategory) && (
              <Button variant="primary" icon={BadgeCheck} onClick={() => setVerifying(true)} data-testid="p7-c360-verify">
                {t('p7.ver.review')}
              </Button>
            )}
            {p.customerEdit && active && (
              <Button icon={Pencil} onClick={() => setEditing(true)} data-testid="p7-c360-edit">
                {t('p7.edit')}
              </Button>
            )}
            {p.customerDeactivate && active && (
              <Button variant="danger" icon={Power} onClick={openDeactivate} data-testid="p7-c360-deactivate">
                {t('p7.cust.deactivate')}
              </Button>
            )}
            {p.customerDeactivate && !active && (
              <Button icon={Power} onClick={() => setActivating(true)} data-testid="p7-c360-activate">
                {t('p7.cust.activate')}
              </Button>
            )}
          </div>
        }
      />
      <Tabs
        className="mb-4"
        value={tab}
        onChange={(k) => {
          const n = new URLSearchParams(params);
          n.set('tab', k);
          setParams(n, { replace: true });
        }}
        items={[
          { key: 'overview', label: t('p7.c360.overview'), icon: UserRound },
          { key: 'visits', label: t('p7.c360.visits'), icon: CalendarClock, count: v.visits.total },
          { key: 'assignments', label: t('p7.c360.assignments'), icon: ListTree, count: v.assignments.length },
          { key: 'notes', label: t('p7.c360.notes'), icon: MessageSquareText, count: v.notes.length },
          { key: 'timeline', label: t('p7.c360.timeline'), icon: History },
          { key: 'history', label: t('p7.c360.changes'), icon: History },
        ]}
      />
      {tab === 'overview' && <Overview v={v} />}
      {tab === 'visits' && <Visits v={v} fmt={fmt} />}
      {tab === 'assignments' && <Assignments rows={v.assignments} fmt={fmt} />}
      {tab === 'history' && <ChangeHistory v={v} />}
      {tab === 'notes' && <Notes customerId={c.id} canAdd={p.customerNote} fmt={fmt} />}
      {tab === 'timeline' && (
        <Card data-testid="p7-c360-timeline">
          {v.timeline.length ? (
            <TimelineList v={v} fmt={fmt} />
          ) : (
            <EmptyState compact title={t('p7.hist.empty')} />
          )}
        </Card>
      )}
      {editing && <CustomerFormDialog customer={c} onClose={() => setEditing(false)} />}
      {verifying && <VerifyDialog customer={c} onClose={() => setVerifying(false)} />}
      {deact && (
        <ImpactDialog
          open
          title={t('p7.cust.deactivateOf', { name: c.name })}
          impact={deact.impact}
          error={deact.error}
          loading={busy}
          confirmLabel={t('p7.cust.deactivate')}
          testId="p7-c360-deact-impact"
          onClose={() => {
            setDeact(null);
            setReasonErr(false);
          }}
          onConfirm={async () => {
            // UI review M2: an empty reason is a field error, never a silent no-op.
            if (!reason.trim()) {
              setReasonErr(true);
              document.querySelector<HTMLElement>('[data-testid="p7-c360-deact-reason"]')?.focus();
              return;
            }
            setBusy(true);
            try {
              const r = await customersApi.deactivate(c.id, { version: c.version, reason, ...(inactiveStatus ? { status: inactiveStatus } : {}) });
              setDeact(null);
              invalidateStudio();
              toast.success(t('p7.cust.deactivated', { name: c.name }), effectsText(r));
            } catch (e) {
              setDeact((d) => (d ? { ...d, error: e } : d));
            } finally {
              setBusy(false);
            }
          }}
        >
          {st.optionsWhere(false).length > 1 && (
            <Field label={t('p7.cust.newStatus')} className="mt-3">
              <Select value={inactiveStatus} onChange={setInactiveStatus} placeholder={t('p7.cust.defaultStatus')} options={st.optionsWhere(false)} data-testid="p7-c360-deact-status" />
            </Field>
          )}
          <Field label={t('p7.reason')} required className="mt-3" error={reasonErr && !reason.trim() ? t('p7.reasonRequired') : null}>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} data-testid="p7-c360-deact-reason" />
          </Field>
        </ImpactDialog>
      )}
      <ReasonDialog
        open={activating}
        title={t('p7.cust.activateOf', { name: c.name })}
        confirmLabel={t('p7.cust.activate')}
        onClose={() => setActivating(false)}
        onConfirm={async (r) => {
          const res = await customersApi.activate(c.id, { version: c.version, reason: r });
          setActivating(false);
          invalidateStudio();
          toast.success(t('p7.saved'), effectsText(res));
        }}
      />
    </>
  );
}

function Overview({ v }: { v: Customer360 }) {
  const c = v.customer;
  const term = useTerm();
  const fmt = useOrgFormat();
  const m = { type: useMaster('customer_type'), cat: useMaster('customer_category'), cls: useMaster('customer_class'), pri: useMaster('priority'), freq: useMaster('visit_frequency') };
  const cf = useCustomSchema('customer');
  const entities = useStudioCached('p7-c360-entities', () => recordsApi.entities(), v.records.some((r) => r.state));
  const recordState = (entityKey: string, code: string) => {
    const s = entities.data?.find((e) => e.key === entityKey)?.workflow?.states.find((x) => x.code === code);
    return s ? labelOf(s.labels, humanize(code)) : humanize(code);
  };
  const addr = [c.address, c.addressLine2, c.city, c.district, c.state, c.pinCode].filter(Boolean).join(', ');
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_380px]" data-testid="p7-c360-overview">
      <div className="space-y-4">
        <Card>
          <KeyValue
            cols={3}
            items={[
              { label: t('p7.cust.type'), value: m.type.label(c.type) },
              { label: t('p7.cust.category'), value: m.cat.label(c.category) },
              { label: t('p7.cust.class'), value: m.cls.label(c.customerClass) },
              { label: t('p7.cust.priority'), value: m.pri.label(c.priority) },
              { label: t('p7.cust.frequency'), value: c.visitEveryDays ? t('p7.cust.everyN', { n: c.visitEveryDays }) : m.freq.label(c.visitFrequency) },
              { label: t('p7.cust.assigned'), value: c.assignedUserName ?? '—' },
              { label: term.territory, value: c.territoryName ?? '—' },
              { label: t('p7.cust.taxId'), value: c.taxId ?? '—' },
              { label: t('p7.emp.email'), value: c.email ?? '—' },
              { label: t('p7.cust.parent'), value: c.parentCustomerId ? <Link to={`/org/customers/${c.parentCustomerId}`} className="text-brand-700 underline underline-offset-2">{c.parentName ?? t('p7.cust.parent')}</Link> : '—' },
              { label: t('p7.cust.source'), value: sourceLabel(c.source) },
              { label: t('p7.cust.address'), value: addr || '—', full: true },
            ]}
          />
        </Card>
        <Card>
          <h2 className="mb-2 text-base font-semibold text-ink-1">{t('p7.cust.contacts')}</h2>
          {c.contacts.length ? (
            <ul className="space-y-1 text-sm">
              {c.contacts.map((x, i) => (
                <li key={x.id || i}>
                  <span className="font-medium text-ink-1">{x.name}</span>
                  {x.isPrimary && <span className="ml-1 text-xs text-brand-700">({t('p7.terr.primary')})</span>}
                  <span className="text-ink-3"> {[x.designation, x.phone, x.email].filter(Boolean).join(' · ')}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ink-3">{t('p7.cust.noContacts')}</p>
          )}
        </Card>
        {cf.schema && (
          <Card data-testid="p7-c360-custom">
            <h2 className="mb-2 text-base font-semibold text-ink-1">{t('p7.customFields')}</h2>
            <FormRenderer schema={cf.schema} values={c.customData} onChange={() => undefined} loadOptions={loadOptions} reviewMode disabled idPrefix="c360cf" />
          </Card>
        )}
        {v.tasks.length > 0 && (
          <Card data-testid="p7-c360-tasks">
            <h2 className="mb-2 text-base font-semibold text-ink-1">{t('p7.c360.tasks')}</h2>
            <ul className="space-y-1 text-sm">
              {v.tasks.map((x) => (
                <li key={x.id}>
                  <span className="font-medium text-ink-1">{x.title}</span>
                  <span className="text-ink-3">
                    {' '}
                    · {x.assigneeName ?? '—'} · {t('p7.c360.taskDue', { date: fmt.date(x.dueAt) })}
                  </span>
                  {x.overdue && <span className="ml-1 text-xs font-medium text-red-700">{t('p7.c360.taskOverdue')}</span>}
                </li>
              ))}
            </ul>
          </Card>
        )}
        {v.records.length > 0 && (
          <Card>
            <h2 className="mb-2 text-base font-semibold text-ink-1">{t('p7.c360.records')}</h2>
            <ul className="space-y-1 text-sm">
              {v.records.map((r) => (
                <li key={`${r.entityKey}-${r.id}`}>
                  <Link to={`/org/records/${r.entityKey}?record=${r.id}`} className="text-brand-700 underline underline-offset-2">
                    {r.title || r.id}
                  </Link>
                  {r.state && <span className="text-ink-3"> · {recordState(r.entityKey, r.state)}</span>}
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
      <div className="space-y-4">
        <Card>
          <h2 className="mb-2 text-base font-semibold text-ink-1">{t('p7.c360.location')}</h2>
          {c.lat !== null && c.lng !== null ? (
            <>
              <SimulatedMap markers={[{ id: c.id, pos: { lat: c.lat, lng: c.lng }, kind: 'pin', title: c.name }]} height={220} seed={`c-${c.id}`} compact />
              <p className="mt-1 text-xs text-ink-3">
                {c.lat.toFixed(5)}, {c.lng.toFixed(5)}
                {c.locationAccuracyM ? ` · ±${c.locationAccuracyM} m` : ''}
              </p>
            </>
          ) : (
            <p className="text-sm text-ink-3">{t('p7.c360.noLocation')}</p>
          )}
        </Card>
        <Card>
          <h2 className="mb-2 text-base font-semibold text-ink-1">{t('p7.beats.title')}</h2>
          {c.beats.length ? (
            <ul className="space-y-1 text-sm">
              {c.beats.map((b) => (
                <li key={b.id}>
                  <Link to={`/org/beats/${b.id}`} className="text-brand-700 underline underline-offset-2">
                    {b.name}
                  </Link>
                  <span className="text-ink-3"> · {b.code} · {t('p7.beats.seqN', { n: b.sequence })}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ink-3">{t('p7.c360.noBeats')}</p>
          )}
        </Card>
      </div>
    </div>
  );
}

function Visits({ v, fmt }: { v: Customer360; fmt: OrgFormat }) {
  const vl = useVisitStatusLabel();
  const list = (rows: Customer360['visits']['recent'], empty: string) =>
    rows.length ? (
      <ul className="divide-y divide-line text-sm">
        {rows.map((x) => (
          <li key={x.id} className="flex flex-wrap gap-2 py-1.5">
            <span className="text-[13px] whitespace-nowrap tabular-nums">{fmt.date(x.date)}</span>
            <span className="text-ink-1">{x.employeeName ?? '—'}</span>
            <span className="text-ink-3">{[vl.status(x.status), x.outcome ? t('p7.c360.outcome', { outcome: vl.outcome(x.outcome) }) : null].filter(Boolean).join(' · ')}</span>
          </li>
        ))}
      </ul>
    ) : (
      <p className="text-sm text-ink-3">{empty}</p>
    );
  return (
    <div className="grid gap-4 lg:grid-cols-2" data-testid="p7-c360-visits">
      <Card>
        <h2 className="mb-2 text-base font-semibold text-ink-1">{t('p7.c360.upcoming')}</h2>
        {list(v.visits.upcoming, t('p7.c360.noUpcoming'))}
      </Card>
      <Card>
        <h2 className="mb-2 text-base font-semibold text-ink-1">{t('p7.c360.recent')}</h2>
        {list(v.visits.recent, t('p7.c360.noRecent'))}
      </Card>
    </div>
  );
}

/** Effective-dated customer_assignments rows (newest first). */
function Assignments({ rows, fmt }: { rows: CustomerAssignmentEntry[]; fmt: OrgFormat }) {
  const term = useTerm();
  const cols: Column<CustomerAssignmentEntry>[] = [
    { key: 'user', header: t('p7.cust.assigned'), cell: (a) => a.userName ?? '—' },
    { key: 'territory', header: term.territory, cell: (a) => a.territoryName ?? '—' },
    { key: 'from', header: t('p7.c360.from'), cell: (a) => <span className="whitespace-nowrap">{fmt.date(a.validFrom)}</span> },
    { key: 'to', header: t('p7.c360.to'), cell: (a) => (a.validTo ? <span className="whitespace-nowrap">{fmt.date(a.validTo)}</span> : t('p7.c360.open')) },
    { key: 'reason', header: t('p7.reason'), cell: (a) => reasonText(a.reason, a.systemReason) ?? '—', hideBelow: 'md' },
  ];
  return (
    <Card padded={false} data-testid="p7-c360-assignments">
      {rows.length ? <DataTable rows={rows} columns={cols} rowKey={(a) => a.id} /> : <EmptyState compact title={t('p7.c360.noAssignments')} />}
    </Card>
  );
}

/** The timeline (history actions and visits), newest first, with labels and the organization's date format. */
function TimelineList({ v, fmt }: { v: Customer360; fmt: OrgFormat }) {
  const vl = useVisitStatusLabel();
  return <Timeline items={v.timeline.map((x) => ({ id: x.id, title: x.kind === 'VISIT' ? t('p7.c360.visitOf', { status: vl.status(x.title) }) : x.kind === 'NOTE' ? t('p7.c360.noteEntry') : actionLabel(x.title), meta: `${fmt.dateTime(x.at)}${x.actorName ? ` · ${x.actorName}` : ''}`, body: reasonText(x.detail, x.systemReason) ?? undefined }))} />;
}

/** Master list behind each coded customer field (history values show its label). */
const MASTER_FIELDS: Record<string, string> = { type: 'customer_type', category: 'customer_category', customerClass: 'customer_class', priority: 'priority', visitFrequency: 'visit_frequency', status: 'customer_status' };

/** Field-level change history (`GET /admin/customers/:id/history`, newest first), values in words. */
function ChangeHistory({ v }: { v: Customer360 }) {
  const c = v.customer;
  const fmt = useOrgFormat();
  const res = useStudioCached(`p7-cust-hist:${c.id}`, () => customersApi.history(c.id));
  const masters: Record<string, ReturnType<typeof useMaster>> = {
    type: useMaster('customer_type'),
    category: useMaster('customer_category'),
    customerClass: useMaster('customer_class'),
    priority: useMaster('priority'),
    visitFrequency: useMaster('visit_frequency'),
    status: useMaster('customer_status'),
  };
  const ver = useStudioCached('p7-cust-ver-states', () => customersApi.verificationStates());
  // Names the screen already knows for the ids a change may carry (people, territories, the parent).
  const names = useMemo(() => {
    const m = new Map<string, string>();
    for (const a of v.assignments) {
      if (a.userId && a.userName) m.set(a.userId, a.userName);
      if (a.territoryNodeId && a.territoryName) m.set(a.territoryNodeId, a.territoryName);
    }
    if (c.assignedUserId && c.assignedUserName) m.set(c.assignedUserId, c.assignedUserName);
    if (c.territoryNodeId && c.territoryName) m.set(c.territoryNodeId, c.territoryName);
    if (c.parentCustomerId && c.parentName) m.set(c.parentCustomerId, c.parentName);
    return m;
  }, [v, c]);
  const val = (field: string, x: unknown): ReactNode => {
    if (x === null || x === undefined || x === '') return '—';
    if (typeof x === 'boolean') return x ? t('p7.c360.yes') : t('p7.c360.no');
    if (Array.isArray(x)) return field === 'contacts' ? t('p7.c360.contactsN', { n: x.length }) : x.map((y) => (typeof y === 'object' && y ? ((y as { name?: string }).name ?? '…') : String(y))).join(', ');
    if (typeof x === 'object') return t('p7.c360.fieldsChanged', { n: Object.keys(x as object).length });
    const sv = String(x);
    if (MASTER_FIELDS[field]) return masters[field].label(sv);
    if (field === 'verificationStatus') {
      const s = ver.data?.find((y) => y.code === sv);
      return s ? labelOf(s.labels, humanize(sv)) : humanize(sv);
    }
    if (field === 'assignedUserId' || field === 'territoryNodeId' || field === 'parentId' || field === 'parentCustomerId') return names.get(sv) ?? t('p7.c360.unknownRef');
    return sv;
  };
  return (
    <Card data-testid="p7-c360-history">
      {res.error && !res.data ? (
        <ErrorState error={res.error} onRetry={res.reload} />
      ) : !res.data ? (
        <LoadingState />
      ) : !res.data.length ? (
        <EmptyState compact title={t('p7.hist.empty')} />
      ) : (
        <Timeline
          items={res.data.map((h: CustomerHistoryEntry) => ({
            id: h.id,
            title: actionLabel(h.action),
            meta: [fmt.dateTime(h.at), h.actorName, sourceLabel(h.source)].filter(Boolean).join(' · '),
            body: (
              <div className="space-y-0.5 text-xs">
                {h.changes.map((ch, i) => (
                  <p key={i}>
                    <span className="text-ink-2">{fieldLabel(ch.field)}</span>: {val(ch.field, ch.from)} → {val(ch.field, ch.to)}
                  </p>
                ))}
                {reasonText(h.reason, h.systemReason) && <p className="text-ink-3">{reasonText(h.reason, h.systemReason)}</p>}
              </div>
            ),
          }))}
        />
      )}
    </Card>
  );
}
