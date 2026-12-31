/**
 * Absence replanning (PHASE8_CONTRACT §5.4, §8; shapes §11.5): the list of absence events and a wizard per event —
 * (1) mark the absence (person, days, reason): every planned weekly visit of those days becomes an ABSENCE exception,
 * (2) the affected visits, (3) team availability per day (planned / capacity / free, unavailable), (4) suggestions
 * (same {beat} that day, then the nearest teammate, then the most free capacity) applied one by one or in bulk, each
 * line editable before it is applied. Lines are acted on with the exception actions (bulk, results per line);
 * acted lines stay as history. The event is closed when done, or cancelled when the person is available after all.
 */
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useP8Paths } from './paths';
import { CheckCheck, Plus, UserMinus } from 'lucide-react';
import { t, tn, type MessageKey } from '@/i18n';
import { ApiError } from '@/api/errors';
import { useTerm } from '@/hooks';
import { useAsyncFor } from '@/auth/hooks';
import { orgDayOf } from '@/lib/time';
import { Badge, Button, Callout, Card, Checkbox, DataTable, EmptyState, Field, FilterBar, Input, PageHeader, Select, StepperBar, Textarea, type Column } from '@/components/ui';
import { LoadingState, Pager, ReasonDialog, useAttemptKey, usePaged, useUrlPage } from '@/features/platform/ui';
import { ErrorState } from './states';
import { errorMessage, isNotFound } from '@/features/platform/errors';
import { DeniedState } from '@/features/rbac/ui';
import { PersonSelect } from '@/features/orgcore/ui';
import { toast } from '@/store/toast';
import { exceptionsApi, replanApi, type ExceptionActionInput } from './api';
import { linesOfFailedGroup, type LineResult } from './bulkOutcome';
import { REPLAN_STATUSES, type ExceptionRow, type ReplanDetail, type ReplanEvent, type ReplanStatus } from './schemas';
import { ActionDialog, codeText, usePlanFormat, useP8, weekdayOf } from './ui';

const STATUS_TONE = { OPEN: 'amber', DONE: 'green', CANCELLED: 'neutral' } as const;

export function ReplanningListPage() {
  const paths = useP8Paths();
  const p = useP8();
  const term = useTerm();
  const fmt = usePlanFormat();
  const navigate = useNavigate();
  const [page, setPage] = useUrlPage();
  const [status, setStatus] = useState<ReplanStatus | ''>('OPEN');
  const [creating, setCreating] = useState(false);
  const canView = p.replanManage || p.exceptionView;
  const list = usePaged(canView ? (pg) => replanApi.list({ status: status || undefined, page: pg, pageSize: 25 }) : null, [status, canView], [page, setPage]);
  const cols: Column<ReplanEvent>[] = [
    { key: 'user', header: term.employee, cell: (r) => <span className="font-medium text-ink-1">{r.userName ?? '—'}</span> },
    { key: 'days', header: t('p8.replan.days'), cell: (r) => fmt.range(r.fromDate, r.toDate) },
    { key: 'reason', header: t('p8.replan.reason'), hideBelow: 'md', cell: (r) => r.reason ?? '—' },
    { key: 'trigger', header: t('p8.replan.trigger'), hideBelow: 'lg', cell: (r) => codeText('p8.replan.trigger', r.trigger) },
    { key: 'open', header: t('p8.replan.open'), align: 'right', cell: (r) => t('p8.replan.openOf', { open: r.openCount, n: r.affectedCount }) },
    { key: 'status', header: t('p8.plan.status'), cell: (r) => <Badge tone={STATUS_TONE[r.status]}>{t(`p8.replan.status.${r.status}` as MessageKey)}</Badge> },
  ];
  if (!canView) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'replan.record.manage' } }} />;
  return (
    <>
      <PageHeader
        icon={UserMinus}
        breadcrumbs={[{ label: t('p8.exc.title'), to: paths.exceptions }, { label: t('p8.replan.title') }]}
        title={t('p8.replan.title')}
        description={t('p8.replan.subtitle')}
        actions={
          p.replanManage && (
            <Button variant="primary" icon={Plus} onClick={() => setCreating(true)} data-testid="p8-replan-new">
              {t('p8.replan.new')}
            </Button>
          )
        }
      />
      <FilterBar>
        <Select
          selectSize="sm"
          className="w-40"
          aria-label={t('p8.plan.status')}
          value={status}
          onChange={(v) => setStatus(v as ReplanStatus | '')}
          placeholder={t('p8.allStatuses')}
          options={REPLAN_STATUSES.map((s) => ({ value: s, label: t(`p8.replan.status.${s}` as MessageKey) }))}
        />
      </FilterBar>
      {list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : list.data.rows.length === 0 ? (
        <EmptyState icon={UserMinus} title={t('p8.replan.empty')} description={t('p8.replan.emptyHint')} />
      ) : (
        <>
          <DataTable
            rows={list.data.rows}
            columns={cols}
            rowKey={(r) => r.id}
            sortMode="none"
            pageSize={100}
            onRowClick={(r) => navigate(paths.replanEvent(r.id))}
            rowLabel={(r) => t('p8.replan.openEvent', { name: r.userName ?? '—' })}
          />
          <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} />
        </>
      )}
      {creating && <MarkAbsence onClose={() => setCreating(false)} onCreated={(id) => navigate(paths.replanEvent(id))} />}
    </>
  );
}

function MarkAbsence({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const term = useTerm();
  const today = orgDayOf();
  const [user, setUser] = useState<{ id: string | null; name: string | null }>({ id: null, name: null });
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const key = useAttemptKey();
  const missing = [!user.id && term.employee, (!from || !to || to < from || to < today) && t('p8.replan.days')].filter((x): x is string => Boolean(x));
  return (
    <ReasonDialog
      open
      title={t('p8.replan.new')}
      description={t('p8.replan.newHint')}
      confirmLabel={t('p8.replan.findAffected')}
      reasonLabel={t('p8.replan.reason')}
      canConfirm={missing.length === 0}
      missing={missing}
      onClose={onClose}
      onConfirm={async (reason) => {
        const body = { userId: user.id!, fromDate: from, toDate: to, reason };
        const ev = await replanApi.create(body, key('replan.create', null, body));
        onCreated(ev.id);
      }}
    >
      <div className="space-y-3" data-testid="p8-replan-create">
        <PersonSelect label={term.employee} value={user.id} name={user.name} onChange={(id, name) => setUser({ id, name })} allowNone={false} testId="p8-replan-user" />
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label={t('p8.replan.from')} required path="fromDate">
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} data-testid="p8-replan-from" />
          </Field>
          <Field label={t('p8.replan.to')} required error={to && from && to < from ? t('p8.replan.toBeforeFrom') : null} path="toDate">
            <Input type="date" min={from > today ? from : today} value={to} onChange={(e) => setTo(e.target.value)} data-testid="p8-replan-to" />
          </Field>
        </div>
        <p className="text-xs text-ink-3">{t('p8.replan.rangeHint')}</p>
      </div>
    </ReasonDialog>
  );
}

export function ReplanningEventPage() {
  const paths = useP8Paths();
  const { eventId = '' } = useParams();
  const p = useP8();
  const canView = p.replanManage || p.exceptionView;
  const res = useAsyncFor(eventId, canView ? () => replanApi.get(eventId) : null, [eventId, canView]);
  // Kept across the reload after applying (the wizard remounts on the new version). The per-group Idempotency-Keys live
  // in the open-key memory (useAttemptKey), so they survive the remount too.
  const [results, setResults] = useState<LineResult[] | null>(null);
  if (!canView) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'replan.record.manage' } }} />;
  if (res.error && !res.data) {
    if (isNotFound(res.error))
      return (
        <EmptyState
          icon={UserMinus}
          heading="h1"
          title={t('p8.replan.notFound')}
          action={
            <Link to={paths.replanning} className="text-brand-700 underline underline-offset-2">
              {t('p8.replan.back')}
            </Link>
          }
        />
      );
    return <ErrorState error={res.error} onRetry={res.reload} />;
  }
  if (!res.data) return <LoadingState />;
  return <Wizard key={`${res.data.id}:${res.data.version}:${res.data.openCount}`} ev={res.data} reload={res.reload} results={results} setResults={setResults} />;
}

type LineAction = 'REASSIGN' | 'RESCHEDULE' | 'CARRY_FORWARD' | 'CANCEL';
type Line = { pick: boolean; action: LineAction; userId: string | null; date: string | null };

/** The working day after the absence (weekends are not known here: the server checks the day; code review M5). */
export function dayAfter(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
/** Load of each (person, day) after the picked lines are applied: planned + lines moved there, against capacity. */
export function loadAfter(
  availability: ReplanDetail['availability'],
  lines: { action: LineAction; userId: string | null; date: string | null }[],
): { userId: string; userName: string; date: string; planned: number; capacity: number; free: number }[] {
  const add = new Map<string, number>();
  for (const l of lines) if (l.action === 'REASSIGN' && l.userId && l.date) add.set(`${l.userId}|${l.date}`, (add.get(`${l.userId}|${l.date}`) ?? 0) + 1);
  const out: ReturnType<typeof loadAfter> = [];
  for (const a of availability)
    for (const d of a.days) {
      const n = add.get(`${a.userId}|${d.date}`) ?? 0;
      if (n) out.push({ userId: a.userId, userName: a.userName, date: d.date, planned: d.planned + n, capacity: d.capacity, free: d.free - n });
    }
  return out;
}
/** One bulk call per (action, person, day); the Idempotency-Key of a group is reused when the same group is retried. */
export function groupLines(picked: ExceptionRow[], plan: Record<string, Line>, reason: string) {
  const groups = new Map<string, { input: ExceptionActionInput; rows: ExceptionRow[] }>();
  for (const e of picked) {
    const x = plan[e.id];
    const input: ExceptionActionInput = {
      action: x.action,
      date: x.action === 'CANCEL' ? undefined : (x.date ?? undefined),
      userId: x.action === 'REASSIGN' ? (x.userId ?? undefined) : undefined,
      reason,
    };
    const k = `${input.action}|${input.userId ?? ''}|${input.date ?? ''}`;
    const g = groups.get(k) ?? { input, rows: [] };
    g.rows.push(e);
    groups.set(k, g);
  }
  return [...groups.values()];
}

function Wizard({ ev, reload, results, setResults }: { ev: ReplanDetail; reload: () => void; results: LineResult[] | null; setResults: (r: LineResult[] | null) => void }) {
  const attemptKey = useAttemptKey();
  const paths = useP8Paths();
  const p = useP8();
  const term = useTerm();
  const fmt = usePlanFormat();
  const canAct = p.replanManage && ev.status === 'OPEN';
  const open = ev.affected.filter((e) => e.status === 'OPEN');
  const done = ev.affected.filter((e) => e.status !== 'OPEN');
  const [step, setStep] = useState(open.length === 0 ? 2 : 0);
  const initial = useMemo(
    () =>
      Object.fromEntries(
        open.map((e) => {
          const s = ev.suggestions.find((x) => x.exceptionId === e.id);
          return [e.id, s ? { pick: true, action: 'REASSIGN', userId: s.userId, date: s.date } : { pick: true, action: 'CARRY_FORWARD', userId: null, date: dayAfter(ev.toDate) }] as [string, Line];
        }),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ev],
  );
  const [plan, setPlan] = useState<Record<string, Line>>(initial);
  const [applying, setApplying] = useState(false);
  const [closing, setClosing] = useState<'close' | 'cancel' | null>(null);
  const picked = open.filter((e) => plan[e.id]?.pick);
  const incomplete = picked.filter((e) => {
    const x = plan[e.id];
    return (x.action === 'REASSIGN' && !x.userId) || ((x.action === 'RESCHEDULE' || x.action === 'CARRY_FORWARD') && !x.date);
  });
  const mates = ev.availability.map((a) => ({ id: a.userId, name: a.userName }));
  const set = (id: string, patch: Partial<Line>) => setPlan((s) => ({ ...s, [id]: { ...s[id], ...patch } }));
  const steps = [t('p8.replan.step.affected'), t('p8.replan.step.team'), t('p8.replan.step.plan')];
  const name = ev.userName ?? '—';
  const loads = loadAfter(
    ev.availability,
    picked.map((e) => plan[e.id]),
  );
  const freeOf = (userId: string, date: string) =>
    loads.find((l) => l.userId === userId && l.date === date)?.free ?? ev.availability.find((a) => a.userId === userId)?.days.find((d) => d.date === date)?.free ?? null;
  /**
   * One bulk call per (action, person, day), each in its own try (code review M6): a failed group never hides the
   * results of the others, every line keeps its own result, the event is always reloaded, and a retry of the same group
   * reuses its Idempotency-Key.
   */
  const apply = async (reason: string) => {
    const groups = groupLines(picked, plan, reason);
    const out: LineResult[] = [];
    let okGroups = 0;
    for (const g of groups) {
      const body = { ...g.input, items: g.rows.map((e) => ({ id: e.id, version: e.version })) };
      try {
        const r = await exceptionsApi.bulk(body, attemptKey('replan.apply', ev.id, body));
        okGroups++;
        out.push(
          ...r.map((x): LineResult => ({
            id: x.id,
            ok: x.ok,
            state: x.ok ? 'done' : 'failed',
            message: x.error ? errorMessage(new ApiError({ code: x.error.code, message: x.error.message, status: 409, details: x.error.details })) : null,
          })),
        );
      } catch (err) {
        // ALREADY_SAVED: processed by the first attempt (done); still being saved / not known: waiting, not failed.
        const lines = linesOfFailedGroup(
          g.rows.map((e) => e.id),
          err,
        );
        if (lines.every((l) => l.state === 'done')) okGroups++;
        out.push(...lines);
      }
    }
    const ok = out.filter((x) => x.ok).length;
    if (ok === out.length) toast.success(t('p8.replan.applied', { n: ok }));
    else if (okGroups < groups.length && out.some((x) => x.state === 'failed')) toast.warning(t('p8.replan.partial', { ok: okGroups, n: groups.length }));
    setResults(out.filter((x) => !x.ok).length ? out : null);
    setApplying(false);
    reload();
  };
  return (
    <>
      <PageHeader
        icon={UserMinus}
        breadcrumbs={[{ label: t('p8.exc.title'), to: paths.exceptions }, { label: t('p8.replan.title'), to: paths.replanning }, { label: name }]}
        title={t('p8.replan.eventTitle', { name })}
        description={[fmt.range(ev.fromDate, ev.toDate), ev.reason].filter(Boolean).join(' · ')}
        badge={<Badge tone={STATUS_TONE[ev.status]}>{t(`p8.replan.status.${ev.status}` as MessageKey)}</Badge>}
        actions={
          canAct && (
            <div className="flex flex-wrap gap-2">
              <Button variant="ghost" onClick={() => setClosing('cancel')} data-testid="p8-replan-cancel">
                {t('p8.replan.cancelEvent')}
              </Button>
              <Button onClick={() => setClosing('close')} data-testid="p8-replan-close">
                {t('p8.replan.closeEvent')}
              </Button>
            </div>
          )
        }
      />
      <div className="mb-4">
        <StepperBar steps={steps} current={step} onStepClick={setStep} reachable={2} label={t('p8.replan.stepsLabel')} />
      </div>
      {results && (
        <Callout tone="warning" className="mb-3" data-testid="p8-replan-results">
          {t('p8.exc.bulkDone', { ok: results.filter((r) => r.ok).length, n: results.length })}
          <ul className="mt-1 text-[13px]">
            {results
              .filter((r) => r.state === 'failed')
              .map((r) => {
                const e = ev.affected.find((x) => x.id === r.id);
                return (
                  <li key={r.id} data-testid="p8-replan-result-failed">
                    {e ? `${e.customerName ?? '—'} · ${fmt.date(e.date)}: ` : ''}
                    {r.message}
                  </li>
                );
              })}
          </ul>
          {results.some((r) => r.state === 'waiting') && (
            <p className="mt-1 text-[13px]" data-testid="p8-replan-waiting">
              {t('p8.exc.waiting', { n: results.filter((r) => r.state === 'waiting').length })}
            </p>
          )}
        </Callout>
      )}
      {step === 0 && (
        <Card data-testid="p8-replan-affected">
          <h2 className="mb-2 text-base font-semibold text-ink-1">{t('p8.replan.affected', { n: ev.affected.length })}</h2>
          {ev.affected.length === 0 ? (
            <EmptyState compact title={t('p8.replan.noneAffected')} />
          ) : (
            <DataTable
              rows={ev.affected}
              rowKey={(e) => e.id}
              sortMode="none"
              pageSize={200}
              columns={[
                { key: 'date', header: t('p8.exc.date'), cell: (e: ExceptionRow) => `${weekdayOf(e.date)} ${fmt.date(e.date)}` },
                { key: 'customer', header: term.customer, cell: (e: ExceptionRow) => e.customerName ?? '—' },
                { key: 'status', header: t('p8.plan.status'), cell: (e: ExceptionRow) => <LineStatus row={e} /> },
              ]}
            />
          )}
          <div className="mt-3 flex justify-end">
            <Button variant="primary" onClick={() => setStep(1)} disabled={open.length === 0} data-testid="p8-replan-next">
              {t('p8.replan.next')}
            </Button>
          </div>
        </Card>
      )}
      {step === 1 && (
        <Card data-testid="p8-replan-team">
          <h2 className="mb-2 text-base font-semibold text-ink-1">{t('p8.replan.team')}</h2>
          {ev.availability.length === 0 ? (
            <EmptyState compact title={t('p8.replan.noTeam')} />
          ) : (
            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={t('p8.replan.team')}>
              <table className="w-full text-[13px]">
                <caption className="sr-only">{t('p8.replan.team')}</caption>
                <thead>
                  <tr className="border-b border-line text-left text-xs text-ink-3">
                    <th scope="col" className="py-1.5 pr-2 font-medium">
                      {term.employee}
                    </th>
                    {ev.availability[0].days.map((d) => (
                      <th key={d.date} scope="col" className="py-1.5 pr-2 font-medium whitespace-nowrap">
                        {weekdayOf(d.date)} {fmt.date(d.date)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {ev.availability.map((a) => (
                    <tr key={a.userId} className="border-b border-line last:border-0">
                      <th scope="row" className="py-1.5 pr-2 text-left font-medium text-ink-1">
                        {a.userName}
                      </th>
                      {a.days.map((d) => (
                        <td key={d.date} className="py-1.5 pr-2 whitespace-nowrap">
                          {!d.available ? (
                            <Badge tone="neutral">{t('p8.replan.unavailable')}</Badge>
                          ) : (
                            <span className={d.free <= 0 ? 'font-semibold text-red-700' : 'text-ink-2'} title={t('p8.replan.freeN', { n: d.free })}>
                              {t('p8.builder.capacity', { n: d.planned, max: d.capacity })}
                            </span>
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="mt-3 flex justify-between">
            <Button variant="ghost" onClick={() => setStep(0)}>
              {t('p8.replan.back1')}
            </Button>
            <Button variant="primary" onClick={() => setStep(2)} data-testid="p8-replan-next">
              {t('p8.replan.next')}
            </Button>
          </div>
        </Card>
      )}
      {step === 2 && (
        <Card data-testid="p8-replan-plan">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <h2 className="mr-auto text-base font-semibold text-ink-1">{t('p8.replan.suggestions')}</h2>
            {canAct && open.length > 0 && (
              <>
                <Button size="sm" variant="ghost" onClick={() => setPlan((s) => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, { ...v, pick: true }])))}>
                  {t('p8.replan.pickAll')}
                </Button>
                <Button size="sm" variant="primary" icon={CheckCheck} disabled={picked.length === 0} onClick={() => setApplying(true)} data-testid="p8-replan-apply">
                  {t('p8.replan.apply', { n: picked.length })}
                </Button>
              </>
            )}
          </div>
          {open.length === 0 ? (
            <Callout tone="success">{t('p8.replan.allDone')}</Callout>
          ) : (
            <ul className="divide-y divide-line" data-testid="p8-replan-lines">
              {open.map((e) => {
                const x = plan[e.id];
                const ideas = ev.suggestions.filter((y) => y.exceptionId === e.id);
                const cname = e.customerName ?? '—';
                return (
                  <li key={e.id} className="grid gap-2 py-2 md:grid-cols-[auto_minmax(0,1fr)_minmax(0,2fr)]" data-testid="p8-replan-line">
                    <Checkbox checked={x.pick} disabled={!canAct} onChange={(v) => set(e.id, { pick: v })} aria-label={t('p8.replan.pick', { name: cname })} />
                    <div className="text-[13px]">
                      <p className="font-medium text-ink-1">{cname}</p>
                      <p className="text-ink-3">
                        {weekdayOf(e.date)} {fmt.date(e.date)}
                      </p>
                      {ideas.length > 0 && (
                        <ul className="mt-1 text-xs text-ink-3" aria-label={t('p8.replan.ideasOf', { name: cname })}>
                          {ideas.map((s) => {
                            const on = x.action === 'REASSIGN' && x.userId === s.userId && x.date === s.date;
                            // Free capacity after the lines already planned onto this person and day (UI review M8).
                            const free = freeOf(s.userId, s.date) ?? s.free;
                            return (
                              <li key={s.userId}>
                                <button
                                  type="button"
                                  aria-pressed={on}
                                  className={`inline-flex min-h-6 items-center gap-1 rounded px-1 text-left underline-offset-2 hover:underline disabled:no-underline ${on ? 'bg-mint font-medium text-brand-700' : ''}`}
                                  disabled={!canAct}
                                  onClick={() => set(e.id, { action: 'REASSIGN', userId: s.userId, date: s.date })}
                                  data-testid="p8-replan-idea"
                                >
                                  {on && <CheckCheck size={12} aria-hidden />}
                                  {s.userName} · {codeText('p8.replan.basis', s.basis)}
                                  {s.distanceKm !== null ? ` · ${t('p8.replan.km', { n: s.distanceKm })}` : ''} ·{' '}
                                  <span className={free <= 0 ? 'text-red-700' : ''}>{t('p8.replan.freeN', { n: free })}</span>
                                  {on && <span className="sr-only">{t('p8.replan.selected')}</span>}
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                    <div className="grid items-start gap-2 sm:grid-cols-3">
                      <Select
                        selectSize="sm"
                        aria-label={t('p8.replan.actionOf', { name: cname })}
                        value={x.action}
                        disabled={!canAct}
                        onChange={(v) => set(e.id, { action: v as LineAction })}
                        options={(['REASSIGN', 'RESCHEDULE', 'CARRY_FORWARD', 'CANCEL'] as const).map((a) => ({ value: a, label: t(`p8.exc.action.${a}` as MessageKey) }))}
                      />
                      {x.action === 'REASSIGN' && (
                        <Select
                          selectSize="sm"
                          aria-label={t('p8.replan.toUserOf', { name: cname })}
                          value={x.userId ?? ''}
                          disabled={!canAct}
                          onChange={(v) => set(e.id, { userId: v || null })}
                          placeholder={t('p7.choose')}
                          invalid={x.pick && !x.userId}
                          options={mates.map((m) => ({ value: m.id, label: m.name }))}
                        />
                      )}
                      {x.action !== 'CANCEL' && (
                        <Input
                          inputSize="sm"
                          type="date"
                          min={orgDayOf()}
                          disabled={!canAct}
                          aria-label={t('p8.replan.dateOf', { name: cname })}
                          aria-invalid={x.pick && !x.date ? true : undefined}
                          value={x.date ?? ''}
                          onChange={(ev2) => set(e.id, { date: ev2.target.value || null })}
                        />
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {incomplete.length > 0 && <p className="mt-2 text-xs text-amber-800">{tn('p8.replan.incomplete', incomplete.length)}</p>}
          {done.length > 0 && (
            <details className="mt-3 text-[13px]">
              <summary className="cursor-pointer text-ink-2">{t('p8.replan.done', { n: done.length })}</summary>
              <ul className="mt-1 space-y-1" data-testid="p8-replan-history">
                {done.map((e) => (
                  <li key={e.id}>
                    {e.customerName ?? '—'} · {fmt.date(e.date)} · <LineStatus row={e} />
                  </li>
                ))}
              </ul>
            </details>
          )}
          <div className="mt-3">
            <Button variant="ghost" onClick={() => setStep(1)}>
              {t('p8.replan.back2')}
            </Button>
          </div>
        </Card>
      )}
      {applying && (
        <ReasonDialog
          open
          title={t('p8.replan.apply', { n: picked.length })}
          description={t('p8.replan.applyHint')}
          confirmLabel={t('p8.replan.applyNow')}
          canConfirm={incomplete.length === 0}
          missing={incomplete.length ? [tn('p8.replan.incomplete', incomplete.length)] : undefined}
          onClose={() => setApplying(false)}
          onConfirm={apply}
        >
          <ul className="max-h-60 overflow-y-auto text-[13px]" data-testid="p8-replan-preview">
            {picked.map((e) => {
              const x = plan[e.id];
              const to = x.action === 'REASSIGN' ? mates.find((m) => m.id === x.userId)?.name : null;
              return (
                <li key={e.id}>
                  {e.customerName ?? '—'} — {t(`p8.exc.action.${x.action}` as MessageKey)}
                  {to ? ` → ${to}` : ''}
                  {x.date && x.action !== 'CANCEL' ? ` · ${fmt.date(x.date)}` : ''}
                </li>
              );
            })}
          </ul>
          {loads.length > 0 && (
            <ul className="mt-2 space-y-0.5 text-[13px]" data-testid="p8-replan-capacity">
              {loads.map((l) => (
                <li key={`${l.userId}|${l.date}`} className={l.free < 0 ? 'font-medium text-red-700' : 'text-ink-2'}>
                  {t('p8.replan.capacityLine', { person: l.userName, day: fmt.date(l.date), n: l.planned, max: l.capacity })}
                  {l.free < 0 ? ` — ${t('p8.replan.overCapacity')}` : ''}
                </li>
              ))}
            </ul>
          )}
        </ReasonDialog>
      )}
      {closing && <CloseEvent ev={ev} action={closing} onClose={() => setClosing(null)} onDone={reload} />}
    </>
  );
}

function CloseEvent({ ev, action, onClose, onDone }: { ev: ReplanDetail; action: 'close' | 'cancel'; onClose: () => void; onDone: () => void }) {
  const [comment, setComment] = useState('');
  const key = useAttemptKey();
  const openCount = ev.affected.filter((e) => e.status === 'OPEN').length;
  return (
    <ActionDialog
      title={action === 'close' ? t('p8.replan.closeEvent') : t('p8.replan.cancelEvent')}
      description={action === 'close' ? t('p8.replan.closeHint') : t('p8.replan.cancelHint')}
      confirmLabel={action === 'close' ? t('p8.replan.closeEvent') : t('p8.replan.cancelEvent')}
      cancelLabel={action === 'cancel' ? t('p8.goBack') : undefined}
      tone={action === 'cancel' ? 'danger' : 'primary'}
      onClose={onClose}
      onConfirm={async () => {
        const b = { action, version: ev.version, comment: comment.trim() || undefined };
        await replanApi.transition(ev.id, b, key('replan.transition', ev.id, b));
        toast.success(action === 'close' ? t('p8.replan.closed') : t('p8.replan.cancelled'));
        onClose();
        onDone();
      }}
    >
      <div className="space-y-2" data-testid="p8-replan-transition">
        {openCount > 0 && (
          <Callout tone={action === 'cancel' ? 'info' : 'warning'}>{action === 'cancel' ? t('p8.replan.cancelImpact', { n: openCount }) : t('p8.replan.closeImpact', { n: openCount })}</Callout>
        )}
        <Field label={t('p8.exc.remark')}>
          <Textarea rows={2} maxLength={500} value={comment} onChange={(e) => setComment(e.target.value)} />
        </Field>
      </div>
    </ActionDialog>
  );
}

function LineStatus({ row }: { row: ExceptionRow }) {
  if (row.status === 'OPEN') return <Badge tone="amber">{t('p8.replan.item.OPEN')}</Badge>;
  return (
    <Badge tone={row.lastAction === 'CANCEL' || row.status === 'CLOSED' ? 'neutral' : 'green'}>
      {row.lastAction ? codeText('p8.exc.action', row.lastAction) : t(`p8.exc.status.${row.status}` as MessageKey)}
    </Badge>
  );
}
