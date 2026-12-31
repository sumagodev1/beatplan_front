/**
 * Phase 9 leave on the web (PHASE9_CONTRACT §4, A2.7 OA-18 / MG-02 / EW): requests (decided here when no approval
 * rule routes them, else through the approvals inbox), the team leave calendar, balances with the ledger (every
 * accrual, use, restore and adjustment) and manual adjustment with a reason. Leave types, their accrual and half-day
 * rules are tenant masters (`leave_type`); the server computes days, balance and overlap. My leave (employee portal):
 * my balances, apply and cancel.
 */
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { CalendarDays, CalendarOff, CalendarPlus, ListChecks, Scale, SlidersHorizontal } from 'lucide-react';
import { t, tn } from '@/i18n';
import { useAsyncFor } from '@/auth/hooks';
import { usePerms, useTerm } from '@/hooks';
import { addDays, orgDayOf } from '@/lib/time';
import { leaveYearLabel, leaveYearOf, rememberLeaveStartMonth } from '@/lib/leaveYear';
import {
  Badge,
  Button,
  Callout,
  Card,
  DataTable,
  Dialog,
  Drawer,
  EmptyState,
  Field,
  FilterBar,
  Input,
  NumberInput,
  PageHeader,
  SearchInput,
  Select,
  Tabs,
  Textarea,
  type Column,
} from '@/components/ui';
import { ActionError, LoadingState, Pager, useAttemptKey, usePaged } from '@/features/platform/ui';
import { useMaster, PersonSelect } from '@/features/orgcore/ui';
import { labelOf } from '@/features/studio/hooks';
import { ErrorState } from '@/features/planning/states';
import { DeniedState } from '@/features/rbac/ui';
import { useOrgPolicy } from '@/features/rbac/hooks';
import { toast } from '@/store/toast';
import { leaveApi, type LeaveCreate } from './api';
import { type LeaveBalance, type LeaveBalancePart, type LeaveRequest } from './schemas';
import { DecideDialog, shortLabels } from './Attendance';
import { teamsApi } from '@/features/orgcore/api';
import { codeWord, dayHead, errorFacts, requestTone, useData, useFieldFormat, useP9, useMyUserId, useP9Paths, useLeaveStartMonth } from './ui';

const useMe = useMyUserId;
const REQ_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'];

/* ---------------- page (org / manager) ---------------- */
type Tab = 'requests' | 'calendar' | 'balances';
export function LeavePage() {
  const p = useP9();
  const term = useTerm();
  const [params, setParams] = useSearchParams();
  const tabs: Tab[] = [...(p.leaveApprove || p.leaveBalanceView ? (['requests', 'calendar'] as const) : []), ...(p.leaveBalanceView ? (['balances'] as const) : [])];
  const raw = params.get('tab') as Tab | null;
  const tab = raw && tabs.includes(raw) ? raw : tabs[0];
  return (
    <>
      <PageHeader icon={CalendarOff} title={t('p9.leave.title')} description={t('p9.leave.subtitle', { employees: term.employees.toLowerCase() })} />
      {!tab ? (
        <DeniedState />
      ) : (
        <>
          <Tabs
            className="mb-4"
            value={tab}
            onChange={(k) => setParams({ tab: k }, { replace: true })}
            items={[
              { key: 'requests', label: t('p9.leave.requests'), icon: ListChecks, hidden: !tabs.includes('requests') },
              { key: 'calendar', label: t('p9.leave.calendar'), icon: CalendarDays, hidden: !tabs.includes('calendar') },
              { key: 'balances', label: t('p9.leave.balances'), icon: Scale, hidden: !tabs.includes('balances') },
            ]}
          />
          {tab === 'requests' && <RequestsPanel canDecide={p.leaveApprove} />}
          {tab === 'calendar' && <CalendarPanel />}
          {tab === 'balances' && <BalancesPanel canAdjust={p.leaveBalanceManage} />}
        </>
      )}
    </>
  );
}

/**
 * The half days of a request as the server reads them (leave-rules `leaveDays`, P11-W4): `fromHalf` SECOND = the leave
 * starts in the afternoon, `toHalf` FIRST = it ends at noon; any other flag is a full day and is not shown.
 */
function halfText(r: Pick<LeaveRequest, 'fromDate' | 'toDate' | 'fromHalf' | 'toHalf'>) {
  const afternoonStart = r.fromHalf === 'SECOND';
  const morningEnd = r.toHalf === 'FIRST';
  const parts =
    r.fromDate === r.toDate
      ? [afternoonStart ? t('p11.leave.afternoonOnly') : morningEnd ? t('p11.leave.morningOnly') : null]
      : [afternoonStart ? t('p11.leave.firstDayAfternoon') : null, morningEnd ? t('p11.leave.lastDayMorning') : null];
  const shown = parts.filter(Boolean);
  return shown.length ? ` (${shown.join(' – ')})` : '';
}

/* ---------------- requests ---------------- */
/**
 * §13.L1: the days of a leave year that are not on the balance yet, in words — per leave year: days on the balance,
 * days the monthly accrual still adds, days carried over from the year before (only the parts that are not 0).
 */
/**
 * §13.L1 (server 29dd712): one part per leave year of a request — sent when the request has days in more than one leave
 * year (also when every day is posted), or when `expected` (days not posted yet). Only `expected` means "counts days not
 * on the balance yet". `after`: the approver's wording (review of 83b947a S6).
 * - `held` (review of e989cd4 M1): a waiting request's own days are already taken off its `available` (server views(),
 *   "pending days are already held"), so what is left after it is `available`; otherwise `available - requested`.
 * - A year is short when what is left is below zero, unless the type may go below zero. `allowNegative`: known from the
 *   caller (apply dialog: GET /me/leave); otherwise the type's setting, else the organization policy when readable.
 *   While it is unknown no year is called short.
 * - `startMonth`: the answer's own `yearStartMonth` when it has one (an older snapshot has none).
 */
export function ExpectedParts({
  parts,
  expected = false,
  held = false,
  typeCode,
  allowNegative,
  startMonth: own,
  testId = 'leave-expected',
  after = false,
}: {
  parts: readonly LeaveBalancePart[] | null | undefined;
  expected?: boolean;
  held?: boolean;
  typeCode?: string | null;
  allowNegative?: boolean | null;
  startMonth?: number | null;
  testId?: string;
  after?: boolean;
}) {
  const fmt = useFieldFormat();
  const known = useLeaveStartMonth();
  const fromType = useAllowNegative(typeCode);
  const mayGoNegative = allowNegative === undefined ? fromType : allowNegative;
  if (!parts?.length || (!expected && parts.length < 2)) return null;
  const startMonth = own ?? known;
  const head = expected ? (after ? 'p11.leave.expectedAfter' : 'p11.leave.expected') : 'p11.leave.byYear';
  return (
    <div className="text-[13px] text-ink-2" data-testid={testId} data-negative={mayGoNegative === null ? 'unknown' : String(mayGoNegative)}>
      <p>{t(head)}</p>
      <ul className="list-disc pl-5">
        {parts.map((x) => {
          const left = Math.round((held ? x.available : x.available - x.requested) * 100) / 100;
          const short = mayGoNegative === false && left < 0 ? -left : 0;
          return (
            <li key={x.year}>
              {t('p11.leave.part', {
                year: leaveYearLabel(x.year, startMonth),
                pieces: [
                  tn('p11.leave.part.requested', x.requested, { n: fmt.num(x.requested) }),
                  tn('p11.leave.part.posted', x.posted, { n: fmt.num(x.posted) }),
                  x.accrual ? tn('p11.leave.part.accrual', x.accrual, { n: fmt.num(x.accrual) }) : null,
                  x.carryForward ? tn('p11.leave.part.carry', x.carryForward, { n: fmt.num(x.carryForward) }) : null,
                  held && left >= 0 ? tn('p11.leave.part.left', left, { n: fmt.num(left) }) : null,
                ]
                  .filter(Boolean)
                  .join(', '),
              })}
              {short > 0 && (
                <span className="ml-1 font-medium text-amber-800" data-testid={`${testId}-short`}>
                  {tn('p11.leave.part.short', short, { n: fmt.num(short) })}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * May this leave type go below zero: the type's own setting, else the organization policy (`leave.allowNegative`) when
 * this person may read it and it is loaded — never the seed default standing in for it (review of e989cd4, S3).
 * null = not known (yet): no year is called short.
 */
function useAllowNegative(typeCode: string | null | undefined): boolean | null {
  const types = useMaster('leave_type');
  const readable = usePerms().has('org.profile.view');
  const policy = useOrgPolicy(readable);
  if (types.loading) return null;
  const own = typeCode ? types.metaOf(typeCode)?.allowNegative : undefined;
  if (typeof own === 'boolean') return own;
  const org = readable ? policy.data?.effective?.leave?.allowNegative : undefined;
  return typeof org === 'boolean' ? org : null;
}

/** `onChanged`: a decision or a cancellation landed — the page reads what depends on it again (my balances). */
export function RequestsPanel({ canDecide, mine = false, epoch = 0, onChanged }: { canDecide: boolean; mine?: boolean; epoch?: number; onChanged?: () => void }) {
  const fmt = useFieldFormat();
  const me = useMe();
  const types = useMaster('leave_type');
  const [status, setStatus] = useState(mine ? '' : 'PENDING');
  const [typeCode, setType] = useState('');
  const [deciding, setDeciding] = useState<{ row: LeaveRequest; decision: 'APPROVE' | 'REJECT'; reasonRequired: boolean } | null>(null);
  const paths = useP9Paths();
  const [cancelling, setCancelling] = useState<LeaveRequest | null>(null);
  const list = usePaged((pg) => leaveApi.requests({ status: status || undefined, typeCode: typeCode || undefined, mine: mine || undefined, page: pg, pageSize: 25 }), [status, typeCode, mine, epoch]);
  const cols: Column<LeaveRequest>[] = [
    ...(mine ? [] : [{ key: 'who', header: t('p9.person'), cell: (r: LeaveRequest) => <span className="font-medium text-ink-1">{r.userName}</span> }]),
    { key: 'type', header: t('p9.leave.type'), cell: (r) => labelOf(r.typeLabels, types.label(r.typeCode)) },
    { key: 'dates', header: t('p9.leave.dates'), cell: (r) => (r.fromDate === r.toDate ? fmt.date(r.fromDate) : fmt.range(r.fromDate, r.toDate)) + halfText(r) },
    { key: 'days', header: t('p9.leave.days'), cell: (r) => fmt.num(r.days), align: 'right' },
    { key: 'reason', header: t('p9.reason'), cell: (r) => r.reason, hideBelow: 'lg' },
    {
      key: 'impact',
      header: t('p9.leave.impact'),
      hideBelow: 'md',
      cell: (r) => (r.impact?.plannedVisits ? <Badge tone="amber">{tn('p9.leave.visitsAffected', r.impact.plannedVisits)}</Badge> : '—'),
    },
    {
      key: 'status',
      header: t('p9.status'),
      cell: (r) => (
        <span title={r.decisionComment ?? undefined}>
          <Badge tone={requestTone(r.status)}>{labelOf(r.statusLabels, codeWord('req', r.status))}</Badge>
        </span>
      ),
    },
    {
      key: 'act',
      header: <span className="sr-only">{t('p9.actions')}</span>,
      align: 'right',
      cell: (r) => (
        <span className="flex justify-end gap-1">
          {/* §11.12 (UI M15): only what the server allows on this row — DIRECT decides here, INBOX goes to approvals. */}
          {canDecide &&
            r.actions
              .filter((a) => a.via === 'DIRECT')
              .map((a) =>
                a.action === 'APPROVE' ? (
                  <Button
                    key={a.action}
                    size="xs"
                    onClick={() => setDeciding({ row: r, decision: 'APPROVE', reasonRequired: a.reasonRequired })}
                    aria-label={t('p9.approveFor', { name: r.userName ?? '—' })}
                    data-testid="p9-leave-approve"
                  >
                    {t('p9.approve')}
                  </Button>
                ) : (
                  <Button
                    key={a.action}
                    size="xs"
                    variant="secondary"
                    onClick={() => setDeciding({ row: r, decision: 'REJECT', reasonRequired: a.reasonRequired })}
                    aria-label={t('p9.rejectFor', { name: r.userName ?? '—' })}
                    data-testid="p9-leave-reject"
                  >
                    {t('p9.reject')}
                  </Button>
                ),
              )}
          {canDecide && paths.approvals && r.actions.some((a) => a.via === 'INBOX') && (
            <Link to={paths.approvals} className="text-xs font-medium text-brand-700 hover:underline" title={t('p9.leave.viaInboxHint')} data-testid="p9-leave-inbox">
              {t('p9.leave.viaInbox')}
            </Link>
          )}
          {r.userId === me && (r.status === 'PENDING' || (r.status === 'APPROVED' && r.fromDate > orgDayOf())) && (
            <Button size="xs" variant="ghost" onClick={() => setCancelling(r)} data-testid="p9-leave-cancel">
              {t('p9.leave.cancel')}
            </Button>
          )}
        </span>
      ),
    },
  ];
  return (
    <div data-testid="p9-leave-requests">
      <FilterBar>
        <Select
          value={status}
          onChange={setStatus}
          options={[{ value: '', label: t('p9.allStatuses') }, ...REQ_STATUSES.map((s) => ({ value: s, label: codeWord('req', s) }))]}
          aria-label={t('p9.status')}
        />
        <Select value={typeCode} onChange={setType} options={[{ value: '', label: t('p9.leave.allTypes') }, ...types.options]} aria-label={t('p9.leave.type')} />
      </FilterBar>
      {list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : list.data.rows.length === 0 ? (
        <EmptyState icon={CalendarOff} title={t('p9.leave.empty')} description={t(mine ? 'p9.leave.emptyMine' : 'p9.leave.emptyHint')} />
      ) : (
        <>
          <DataTable rows={list.data.rows} columns={cols} rowKey={(r) => r.id} pageSize={100} sortMode="none" />
          <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} />
        </>
      )}
      {deciding && (
        <DecideDialog
          title={t(deciding.decision === 'APPROVE' ? 'p9.leave.approveTitle' : 'p9.leave.rejectTitle', { name: deciding.row.userName ?? '—' })}
          decision={deciding.decision}
          reasonRequired={deciding.reasonRequired}
          onClose={() => setDeciding(null)}
          onConfirm={async (comment) => {
            await leaveApi.decide(deciding.row.id, { decision: deciding.decision, version: deciding.row.version, ...(comment ? { comment } : {}) });
            toast.success(t(deciding.decision === 'APPROVE' ? 'p9.approved' : 'p9.rejected'));
            setDeciding(null);
            list.reload();
            onChanged?.();
          }}
        >
          <p className="mb-3 text-sm text-ink-2">
            {labelOf(deciding.row.typeLabels, types.label(deciding.row.typeCode))} · {fmt.range(deciding.row.fromDate, deciding.row.toDate)} · {tn('p9.leave.daysN', deciding.row.days)}
            {deciding.row.balance && ` · ${tn('p9.leave.balanceAfter', deciding.row.balance.afterApproval)}`}
          </p>
          {/* §13.L1: the figures count days the next leave year will still get — said, so the approver sees no false minus. */}
          <ExpectedParts
            parts={deciding.row.balance?.parts}
            expected={deciding.row.balance?.expected === true}
            held={deciding.row.status === 'PENDING'}
            typeCode={deciding.row.typeCode}
            testId="leave-decide-expected"
            after
          />
          {deciding.row.impact?.plannedVisits ? <p className="mb-3 text-sm text-amber-900">{tn('p9.leave.impactHint', deciding.row.impact.plannedVisits)}</p> : null}
        </DecideDialog>
      )}
      {cancelling && (
        <CancelLeaveDialog
          row={cancelling}
          typeLabel={labelOf(cancelling.typeLabels, types.label(cancelling.typeCode))}
          onClose={() => setCancelling(null)}
          onDone={() => {
            setCancelling(null);
            list.reload();
            onChanged?.();
          }}
        />
      )}
    </div>
  );
}

/**
 * Review UI H2: cancelling your own leave is its own confirmation — the request restated, a danger "Cancel leave"
 * and a "Keep request" button, and a note that an approved leave gives the days back to the balance.
 */
export function CancelLeaveDialog({ row, typeLabel, onClose, onDone }: { row: LeaveRequest; typeLabel: string; onClose: () => void; onDone: () => void }) {
  const fmt = useFieldFormat();
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await leaveApi.cancel(row.id, { version: row.version, ...(comment.trim() ? { comment: comment.trim() } : {}) });
      toast.success(t('p9.leave.cancelled'));
      onDone();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={() => !busy && onClose()}
      title={t('p9.leave.cancelTitle')}
      tone="danger"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy} data-testid="p9-leave-keep">
            {t('p9.leave.keepRequest')}
          </Button>
          <Button variant="danger" loading={busy} onClick={() => void go()} data-testid="p9-leave-cancel-confirm">
            {t('p9.leave.cancelLeave')}
          </Button>
        </>
      }
    >
      <p className="text-sm text-ink-1" data-testid="p9-leave-cancel-summary">
        {typeLabel} · {row.fromDate === row.toDate ? fmt.date(row.fromDate) : fmt.range(row.fromDate, row.toDate)}
        {halfText(row)} · {tn('p9.leave.daysN', row.days)}
      </p>
      {row.status === 'APPROVED' && <p className="mt-2 text-sm text-ink-2">{tn('p9.leave.cancelRestores', row.days)}</p>}
      <Field label={t('p9.commentOptional')} htmlFor="p9-leave-cancel-comment" className="mt-3">
        <Textarea id="p9-leave-cancel-comment" rows={2} value={comment} maxLength={500} onChange={(e) => setComment(e.target.value)} />
      </Field>
      <ActionError error={error} />
    </Dialog>
  );
}

/* ---------------- calendar ---------------- */
const CAL_PAGE = 25;
/**
 * Review UI M2: weekday + day headers in the user's language, leave types by their master label / colour with a
 * legend, a team filter (server), a name search and pages of 25 people.
 */
export function CalendarPanel() {
  const fmt = useFieldFormat();
  const term = useTerm();
  const types = useMaster('leave_type');
  const [from, setFrom] = useState(orgDayOf());
  const [teamId, setTeam] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const to = addDays(from, 13);
  const teams = useData(() => teamsApi.list({ active: 'true' }), []);
  const res = useData(() => leaveApi.calendar({ from, to, teamId: teamId || undefined }), [from, to, teamId]);
  const days = useMemo(() => Array.from({ length: 14 }, (_, i) => addDays(from, i)), [from]);
  const shorts = useMemo(() => shortLabels(types.options.map((o) => ({ code: o.value, label: o.label, short: types.metaOf(o.value)?.shortLabel }))), [types]);
  const needle = q.trim().toLocaleLowerCase();
  const rows = (res.data ?? []).filter((r) => !needle || r.userName.toLocaleLowerCase().includes(needle));
  const pages = Math.max(1, Math.ceil(rows.length / CAL_PAGE));
  const pg = Math.min(page, pages);
  const shown = rows.slice((pg - 1) * CAL_PAGE, pg * CAL_PAGE);
  const used = useMemo(() => [...new Set((res.data ?? []).flatMap((r) => r.days.map((d) => d.typeCode)))], [res.data]);
  const go = (f: () => void) => {
    f();
    setPage(1);
  };
  const swatch = (code: string) => types.colors.get(code) ?? null;
  return (
    <div data-testid="p9-leave-calendar">
      <FilterBar>
        <Button size="sm" variant="ghost" onClick={() => go(() => setFrom(addDays(from, -14)))} aria-label={t('p9.prevPeriod')}>
          ‹
        </Button>
        <Input type="date" value={from} onChange={(e) => e.target.value && go(() => setFrom(e.target.value))} aria-label={t('p9.from')} inputSize="sm" className="w-40" />
        <Button size="sm" variant="ghost" onClick={() => go(() => setFrom(addDays(from, 14)))} aria-label={t('p9.nextPeriod')}>
          ›
        </Button>
        <span className="text-sm text-ink-3">{fmt.range(from, to)}</span>
        <Select
          value={teamId}
          onChange={(v) => go(() => setTeam(v))}
          options={[{ value: '', label: t('p9.trk.allTeams') }, ...(teams.data ?? []).map((x) => ({ value: x.id, label: x.name }))]}
          aria-label={t('p9.trk.team')}
          data-testid="p9-leave-cal-team"
        />
        <SearchInput value={q} onChange={(v) => go(() => setQ(v))} placeholder={t('p9.searchPerson', { employee: term.employee.toLowerCase() })} className="w-56" />
      </FilterBar>
      {res.error && !res.data ? (
        <ErrorState error={res.error} onRetry={res.reload} />
      ) : !res.data ? (
        <LoadingState />
      ) : rows.length === 0 ? (
        <EmptyState icon={CalendarDays} title={t('p9.leave.calEmpty')} description={t('p9.leave.calEmptyHint')} />
      ) : (
        <>
          <Card padded={false}>
            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={t('p9.leave.calendarRegion')}>
              <table className="w-full border-collapse text-xs" data-testid="p9-leave-cal-grid">
                <caption className="sr-only">{t('p9.leave.calCaption', { range: fmt.range(from, to) })}</caption>
                <thead>
                  <tr className="border-b border-line text-ink-3">
                    <th scope="col" className="px-2 py-2 text-left font-medium">
                      {t('p9.person')}
                    </th>
                    {days.map((d) => {
                      const h = dayHead(d);
                      return (
                        <th key={d} scope="col" className="px-1 py-1.5 text-center font-medium" title={fmt.date(d)}>
                          <span className="block text-[11px] font-normal">{h.weekday}</span>
                          <span className="block text-ink-1">{h.day}</span>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r) => (
                    <tr key={r.userId} className="border-b border-line last:border-0">
                      <th scope="row" className="px-2 py-1.5 text-left font-medium whitespace-nowrap text-ink-1">
                        {r.userName}
                      </th>
                      {days.map((d) => {
                        const hit = r.days.find((x) => x.date === d);
                        const color = hit ? swatch(hit.typeCode) : null;
                        return (
                          <td key={d} className="px-1 py-1 text-center">
                            {hit ? (
                              <span
                                className={`inline-flex min-w-7 items-center justify-center gap-0.5 rounded px-1 py-0.5 ${hit.status === 'APPROVED' ? 'bg-sky-100 text-sky-900' : 'border border-dashed border-amber-400 bg-amber-50 text-amber-900'}`}
                                title={`${types.label(hit.typeCode)} · ${codeWord('req', hit.status)}`}
                              >
                                {color && <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: color }} aria-hidden />}
                                <span aria-hidden>
                                  {shorts.get(hit.typeCode) ?? '•'}
                                  {hit.half ? '½' : ''}
                                </span>
                                <span className="sr-only">
                                  {fmt.date(d)} {types.label(hit.typeCode)} {hit.half ? codeWord('half', hit.half) : ''} {codeWord('req', hit.status)}
                                </span>
                              </span>
                            ) : (
                              <span className="text-ink-4" aria-hidden>
                                ·
                              </span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <Pager page={pg} pageSize={CAL_PAGE} total={rows.length} hasMore={pg < pages} onPage={setPage} />
          <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-ink-2" data-testid="p9-leave-cal-legend" aria-label={t('p9.att.legendTitle')}>
            {used.map((code) => (
              <li key={code} className="inline-flex items-center gap-1.5">
                <span className="inline-flex min-w-7 items-center justify-center gap-0.5 rounded bg-sky-100 px-1 py-0.5 font-semibold text-sky-900" aria-hidden>
                  {swatch(code) && <span className="h-2 w-2 rounded-full" style={{ background: swatch(code)! }} />}
                  {shorts.get(code) ?? '•'}
                </span>
                {types.label(code)}
              </li>
            ))}
            <li className="inline-flex items-center gap-1.5">
              <span className="inline-block h-4 w-7 rounded border border-dashed border-amber-400 bg-amber-50" aria-hidden />
              {t('p9.leave.legendPending')}
            </li>
            <li className="inline-flex items-center gap-1.5">
              <span aria-hidden>½</span>
              {t('p9.leave.legendHalf')}
            </li>
          </ul>
        </>
      )}
    </div>
  );
}

/* ---------------- balances ---------------- */
export function BalancesPanel({ canAdjust, userId }: { canAdjust: boolean; userId?: string }) {
  const fmt = useFieldFormat();
  const types = useMaster('leave_type');
  // review of 83b947a S5: opens on the running leave year; the start month only when really known (no guessed date)
  // §13.L1 (server 82ebd02): the rows say the start month too (for those who may not read the organization policy).
  const [fromRows, setFromRows] = useState<number | null>(null);
  const startMonth = useLeaveStartMonth() ?? fromRows;
  const year = leaveYearOf(orgDayOf(), startMonth);
  const [picked, setY] = useState<number | null>(null);
  const y = picked ?? year;
  const [typeCode, setType] = useState('');
  const [ledgerOf, setLedgerOf] = useState<LeaveBalance | null>(null);
  const [adjusting, setAdjusting] = useState<LeaveBalance | 'new' | null>(null);
  const list = usePaged((pg) => leaveApi.balances({ year: y, typeCode: typeCode || undefined, userId, page: pg, pageSize: 50 }), [y, typeCode, userId]);
  const rowsStart = list.data?.rows.find((r) => r.yearStartMonth)?.yearStartMonth ?? null;
  if (rowsStart && rowsStart !== fromRows) {
    rememberLeaveStartMonth(rowsStart);
    setFromRows(rowsStart);
  }
  // §13.L1: a leave year that has not begun shows posted days only (none yet); say when the monthly days come, for the
  // types that accrue (metadata `accrualPerMonth`). The year starts in the policy's month (`leave.yearStartMonth`).
  const yearStart = startMonth ? `${y}-${String(startMonth).padStart(2, '0')}-01` : null;
  const comingAccrual =
    (yearStart ? yearStart > orgDayOf() : y > year)
      ? types.options.filter((o) => (!typeCode || o.value === typeCode) && Number(types.metaOf(o.value)?.accrualPerMonth ?? 0) > 0).map((o) => o.label)
      : [];
  const cols: Column<LeaveBalance>[] = [
    ...(userId ? [] : [{ key: 'who', header: t('p9.person'), cell: (r: LeaveBalance) => <span className="font-medium text-ink-1">{r.userName}</span> }]),
    { key: 'type', header: t('p9.leave.type'), cell: (r) => types.label(r.typeCode) },
    { key: 'opening', header: t('p9.leave.opening'), cell: (r) => fmt.num(r.opening), align: 'right', hideBelow: 'md' },
    { key: 'accrued', header: t('p9.leave.accrued'), cell: (r) => fmt.num(r.accrued), align: 'right', hideBelow: 'md' },
    { key: 'used', header: t('p9.leave.used'), cell: (r) => fmt.num(r.used), align: 'right' },
    { key: 'pending', header: t('p9.leave.pending'), cell: (r) => fmt.num(r.pending), align: 'right', hideBelow: 'sm' },
    { key: 'adjusted', header: t('p9.leave.adjusted'), cell: (r) => fmt.num(r.adjusted), align: 'right', hideBelow: 'lg' },
    { key: 'available', header: t('p9.leave.available'), cell: (r) => <strong>{fmt.num(r.available)}</strong>, align: 'right' },
    {
      key: 'act',
      header: <span className="sr-only">{t('p9.actions')}</span>,
      align: 'right',
      cell: (r) => (
        <span className="flex justify-end gap-1">
          <Button size="xs" variant="ghost" onClick={() => setLedgerOf(r)} aria-label={t('p9.leave.ledgerOf', { name: r.userName ?? '—', type: types.label(r.typeCode) })}>
            {t('p9.leave.ledger')}
          </Button>
          {canAdjust && (
            <Button
              size="xs"
              variant="secondary"
              onClick={() => setAdjusting(r)}
              aria-label={t('p9.leave.adjustOf', { name: r.userName ?? '—', type: types.label(r.typeCode) })}
              data-testid="p9-leave-adjust"
            >
              {t('p9.leave.adjust')}
            </Button>
          )}
        </span>
      ),
    },
  ];
  return (
    <div data-testid="p9-leave-balances">
      <FilterBar
        right={
          canAdjust && !userId ? (
            <Button size="sm" variant="secondary" icon={SlidersHorizontal} onClick={() => setAdjusting('new')}>
              {t('p9.leave.adjust')}
            </Button>
          ) : undefined
        }
      >
        <Select value={String(y)} onChange={(v) => setY(Number(v))} options={[year - 1, year, year + 1].map((v) => ({ value: String(v), label: leaveYearLabel(v, startMonth) }))} aria-label={t('p9.year')} />
        <Select value={typeCode} onChange={setType} options={[{ value: '', label: t('p9.leave.allTypes') }, ...types.options]} aria-label={t('p9.leave.type')} />
      </FilterBar>
      {comingAccrual.length > 0 && (
        <p className="mb-2 text-[13px] text-ink-2" data-testid="leave-year-ahead">
          {yearStart
            ? t('p11.leave.yearAhead', { year: leaveYearLabel(y, startMonth), date: fmt.date(yearStart), types: comingAccrual.join(', ') })
            : t('p11.leave.yearAheadNoDate', { year: leaveYearLabel(y, startMonth), types: comingAccrual.join(', ') })}
        </p>
      )}
      {list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : list.data.rows.length === 0 ? (
        <EmptyState icon={Scale} title={t('p9.leave.balEmpty')} description={t('p9.leave.balEmptyHint')} />
      ) : (
        <>
          <DataTable rows={list.data.rows} columns={cols} rowKey={(r) => `${r.userId}|${r.typeCode}|${r.year}`} pageSize={100} sortMode="none" />
          <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} />
        </>
      )}
      {ledgerOf && <LedgerDrawer balance={ledgerOf} onClose={() => setLedgerOf(null)} />}
      {adjusting && (
        <AdjustDialog
          balance={adjusting === 'new' ? null : adjusting}
          year={y}
          onClose={() => setAdjusting(null)}
          onDone={() => {
            setAdjusting(null);
            list.reload();
          }}
        />
      )}
    </div>
  );
}

function LedgerDrawer({ balance, onClose }: { balance: LeaveBalance; onClose: () => void }) {
  const fmt = useFieldFormat();
  const types = useMaster('leave_type');
  const res = useData(() => leaveApi.ledger({ userId: balance.userId, typeCode: balance.typeCode, year: balance.year }), [balance.userId, balance.typeCode, balance.year]);
  return (
    <Drawer open onClose={onClose} title={t('p9.leave.ledgerTitle', { name: balance.userName ?? '—', type: types.label(balance.typeCode), year: balance.year })} width="lg">
      {res.error && !res.data ? (
        <ErrorState error={res.error} onRetry={res.reload} />
      ) : !res.data ? (
        <LoadingState />
      ) : (
        <DataTable
          rows={res.data}
          rowKey={(r) => r.id}
          pageSize={100}
          sortMode="none"
          emptyTitle={t('p9.leave.ledgerEmpty')}
          columns={[
            { key: 'at', header: t('p9.date'), cell: (r) => fmt.dateTime(r.createdAt) },
            { key: 'kind', header: t('p9.leave.entry'), cell: (r) => codeWord('ledger', r.kind) },
            {
              key: 'amount',
              header: t('p9.leave.days'),
              cell: (r) => <span className={r.amount < 0 ? 'text-red-700' : 'text-emerald-800'}>{(r.amount > 0 ? '+' : '') + fmt.num(r.amount)}</span>,
              align: 'right',
            },
            { key: 'reason', header: t('p9.reason'), cell: (r) => [r.reason, r.actorName].filter(Boolean).join(' · ') || '—' },
          ]}
        />
      )}
    </Drawer>
  );
}

export function AdjustDialog({ balance, year, onClose, onDone }: { balance: LeaveBalance | null; year: number; onClose: () => void; onDone: () => void }) {
  const types = useMaster('leave_type');
  const [userId, setUserId] = useState<string | null>(balance?.userId ?? null);
  const [userName, setUserName] = useState<string | null>(balance?.userName ?? null);
  const [typeCode, setType] = useState(balance?.typeCode ?? '');
  const [delta, setDelta] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const key = useAttemptKey();
  const fmt = useFieldFormat();
  // Review UI M3: the balance before → after, and a block when the leave type does not allow a negative balance.
  const looked = useAsyncFor(JSON.stringify([userId, typeCode, year]), !balance && userId && typeCode ? () => leaveApi.balances({ userId, typeCode, year, page: 1, pageSize: 1 }) : null, [balance, userId, typeCode, year]);
  const current = balance ?? looked.data?.rows[0] ?? null;
  const after = current && delta ? Math.round((current.available + delta) * 100) / 100 : null;
  const negativeBlocked = after !== null && after < 0 && types.metaOf(typeCode)?.allowNegative !== true;
  const [insufficient, setInsufficient] = useState<number | null>(null);
  const go = async () => {
    if (!userId || delta === null) return;
    setBusy(true);
    setError(null);
    try {
      const body = { userId, typeCode, year, delta, reason: reason.trim() };
      await leaveApi.adjust(body, key('leave.adjust', body.userId, body));
      toast.success(t('p9.leave.adjusted'));
      onDone();
    } catch (e) {
      // §11.12 (UI M3): the server refuses an adjustment below zero — say it with the server's figure.
      const f = errorFacts(e);
      if (f.code === 'INSUFFICIENT_BALANCE') setInsufficient(Number(f.details.available ?? current?.available ?? 0));
      else setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={() => !busy && onClose()}
      title={balance ? t('p9.leave.adjustOf', { name: balance.userName ?? '—', type: types.label(balance.typeCode) }) : t('p9.leave.adjust')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button loading={busy} disabled={!userId || !typeCode || !delta || !reason.trim() || negativeBlocked} onClick={() => void go()} data-testid="p9-leave-adjust-save">
            {after !== null && delta ? t('p9.leave.adjustTo', { delta: `${delta > 0 ? '+' : ''}${fmt.num(delta)}`, n: fmt.num(after) }) : t('p9.leave.adjust')}
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        {!balance && (
          <>
            <PersonSelect
              label={t('p9.person')}
              value={userId}
              name={userName}
              allowNone={false}
              onChange={(id, name) => {
                setUserId(id);
                setUserName(name);
              }}
            />
            <Field label={t('p9.leave.type')} required>
              <Select value={typeCode} onChange={setType} options={types.options} placeholder={t('p7.choose')} aria-label={t('p9.leave.type')} />
            </Field>
          </>
        )}
        <Field label={t('p9.leave.delta')} hint={t('p9.leave.deltaHint')} required>
          <NumberInput value={delta} onChange={setDelta} step={0.5} aria-label={t('p9.leave.delta')} data-testid="p9-leave-delta" />
        </Field>
        {current && (
          <p className="text-sm text-ink-1" data-testid="p9-leave-adjust-preview" aria-live="polite">
            {after !== null
              ? t('p9.leave.adjustPreview', { now: fmt.num(current.available), delta: `${(delta ?? 0) > 0 ? '+' : ''}${fmt.num(delta ?? 0)}`, after: fmt.num(after) })
              : t('p9.leave.availableNow', { n: fmt.num(current.available) })}
          </p>
        )}
        {after !== null && after < 0 && <Callout tone={negativeBlocked ? 'danger' : 'warning'}>{t(negativeBlocked ? 'p9.leave.negativeBlocked' : 'p9.leave.negativeWarn')}</Callout>}
        {insufficient !== null && (
          <div data-testid="p9-leave-insufficient">
            <Callout tone="danger">{t('p9.leave.adjustInsufficient', { n: fmt.num(insufficient) })}</Callout>
          </div>
        )}
        <Field label={t('p9.reason')} required htmlFor="p9-adj-reason">
          <Textarea id="p9-adj-reason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </div>
      <ActionError error={error} />
    </Dialog>
  );
}

/* ---------------- apply ---------------- */
export function ApplyDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const types = useMaster('leave_type');
  const today = orgDayOf();
  const [typeCode, setType] = useState('');
  const [fromDate, setFrom] = useState(addDays(today, 1));
  const [toDate, setTo] = useState(addDays(today, 1));
  // Server halves (P11-W4): '' or 'SECOND' (starts in the afternoon) for the first day, '' or 'FIRST' (ends at noon)
  // for the last day; a one-day leave uses one of the two.
  const [fromHalf, setFromHalf] = useState<'' | 'SECOND'>('');
  const [toHalf, setToHalf] = useState<'' | 'FIRST'>('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const key = useAttemptKey();
  const halfAllowed = typeCode ? types.metaOf(typeCode)?.halfDayAllowed !== false : true;
  const fmt = useFieldFormat();
  // Review of e989cd4 S3: whether this type may go below zero, as GET /me/leave says it for the person (the organization
  // policy may not be readable for them); unknown while it loads or when it fails — then no year is called short.
  const mine = useData(() => Promise.resolve().then(() => leaveApi.mine()), []);
  const negative = typeCode && mine.data ? (mine.data.types.find((x) => x.code === typeCode)?.allowNegative ?? mine.data.policy.allowNegative) : null;
  // §11.12 (UI M4): the server's preview — working days (weekly offs / holidays left out), balance before and after,
  // planned visits, a required document and an overlapping request — with an inline date error.
  const rangeError = fromDate && toDate && toDate < fromDate ? t('p9.leave.toBeforeFrom') : null;
  const oneDay = fromDate === toDate;
  // A one-day leave is either a morning or an afternoon; an old choice from the other shape is dropped when the dates
  // change (both flags on one day would be "from the afternoon to noon", which the server refuses).
  const effFromHalf = halfAllowed && fromHalf && !(oneDay && toHalf) ? fromHalf : '';
  const effToHalf = halfAllowed && toHalf ? toHalf : '';
  const preview = useAsyncFor(
    JSON.stringify([typeCode, fromDate, toDate, effFromHalf, effToHalf]),
    typeCode && fromDate && toDate && !rangeError ? () => leaveApi.preview({ typeCode, fromDate, toDate, ...(effFromHalf ? { fromHalf: effFromHalf } : {}), ...(effToHalf ? { toHalf: effToHalf } : {}) }) : null,
    [typeCode, fromDate, toDate, effFromHalf, effToHalf, rangeError],
  );
  const pv = preview.data && !rangeError && typeCode ? preview.data : null;
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      const body: LeaveCreate = {
        typeCode,
        fromDate,
        toDate,
        reason: reason.trim(),
        ...(effFromHalf ? { fromHalf: effFromHalf } : {}),
        ...(effToHalf ? { toHalf: effToHalf } : {}),
      };
      await leaveApi.create(body, key('leave.create', null, body));
      toast.success(t('p9.leave.sent'));
      onDone();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const full = { value: '', label: t('p9.leave.fullDay') };
  const dayPart = effFromHalf ? 'AFTERNOON' : effToHalf ? 'MORNING' : '';
  const setDayPart = (v: string) => {
    setFromHalf(v === 'AFTERNOON' ? 'SECOND' : '');
    setToHalf(v === 'MORNING' ? 'FIRST' : '');
  };
  return (
    <Dialog
      open
      onClose={() => !busy && onClose()}
      title={t('p9.leave.apply')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button loading={busy} disabled={!typeCode || !fromDate || !toDate || toDate < fromDate || !reason.trim() || Boolean(pv?.overlapping)} onClick={() => void go()} data-testid="p9-leave-send">
            {t('p9.leave.send')}
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('p9.leave.type')} required className="sm:col-span-2">
          <Select value={typeCode} onChange={setType} options={types.options} placeholder={t('p7.choose')} aria-label={t('p9.leave.type')} data-testid="p9-leave-type" />
        </Field>
        {pv && (
          <p className="text-sm text-ink-1 sm:col-span-2" data-testid="p9-leave-available">
            {tn('p9.leave.availableDays', pv.available, { n: fmt.num(pv.available) })}
          </p>
        )}
        <Field label={t('p9.from')} required htmlFor="p9-leave-from">
          <Input id="p9-leave-from" type="date" value={fromDate} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label={t('p9.to')} required htmlFor="p9-leave-to" error={rangeError}>
          <Input id="p9-leave-to" type="date" value={toDate} min={fromDate} onChange={(e) => setTo(e.target.value)} />
        </Field>
        {halfAllowed &&
          (oneDay ? (
            <Field label={t('p11.leave.dayPart')}>
              <Select
                value={dayPart}
                onChange={setDayPart}
                options={[full, { value: 'MORNING', label: t('p11.leave.morningOnly') }, { value: 'AFTERNOON', label: t('p11.leave.afternoonOnly') }]}
                aria-label={t('p11.leave.dayPart')}
                data-testid="p9-leave-day-part"
              />
            </Field>
          ) : (
            <>
              <Field label={t('p9.leave.fromHalf')}>
                <Select value={effFromHalf} onChange={(v) => setFromHalf(v === 'SECOND' ? 'SECOND' : '')} options={[full, { value: 'SECOND', label: t('p11.leave.fromAfternoon') }]} aria-label={t('p9.leave.fromHalf')} />
              </Field>
              <Field label={t('p9.leave.toHalf')}>
                <Select value={effToHalf} onChange={(v) => setToHalf(v === 'FIRST' ? 'FIRST' : '')} options={[full, { value: 'FIRST', label: t('p11.leave.untilNoon') }]} aria-label={t('p9.leave.toHalf')} />
              </Field>
            </>
          ))}
      </div>
      {pv && (
        <div className="mt-3 space-y-1 text-sm text-ink-1" data-testid="p9-leave-span" aria-live="polite">
          <p>
            {tn('p9.leave.workingDays', pv.days, { n: fmt.num(pv.days) })} {t('p9.leave.balanceAfterIs', { n: fmt.num(pv.afterApproval) })}
            {pv.afterApproval < 0 && <span className="ml-1 font-medium text-amber-800">{t('p9.leave.moreThanAvailable')}</span>}
          </p>
          <ExpectedParts parts={pv.parts} expected={pv.expected === true} typeCode={typeCode} allowNegative={negative} />
          {pv.plannedVisits > 0 && <p className="text-amber-900">{tn('p9.leave.impactHint', pv.plannedVisits)}</p>}
          {pv.documentRequired && <p className="text-ink-2">{t('p9.leave.documentRequired')}</p>}
          {pv.overlapping && (
            <p className="font-medium text-danger-700" role="alert" data-testid="p9-leave-overlap">
              {t('p9.leave.overlapping')}
            </p>
          )}
        </div>
      )}
      {preview.error && typeCode && !rangeError ? <ActionError error={preview.error} /> : null}
      <Field label={t('p9.reason')} required htmlFor="p9-leave-reason" className="mt-3">
        <Textarea id="p9-leave-reason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="p9-leave-reason" />
      </Field>
      <p className="mt-2 text-xs text-ink-3">{t('p9.leave.applyHint')}</p>
      <ActionError error={error} />
    </Dialog>
  );
}

/* ---------------- my leave (EW) ---------------- */
/**
 * §13.B7a-3: my balances come from `GET /me/leave` — the balance routes under `/admin/leave` need a manager's rights
 * (approve, manage balances or view attendance), which a person who only requests leave does not have. One row per
 * active leave type of the current leave year; no ledger and no adjustment here.
 */
function MyBalancesPanel({ epoch }: { epoch: number }) {
  const fmt = useFieldFormat();
  const res = useData(() => leaveApi.mine(), [epoch]);
  const d = res.data;
  const cols: Column<LeaveBalance>[] = [
    { key: 'type', header: t('p9.leave.type'), cell: (r) => labelOf(r.typeLabels, r.typeCode) },
    { key: 'opening', header: t('p9.leave.opening'), cell: (r) => fmt.num(r.opening), align: 'right', hideBelow: 'md' },
    { key: 'accrued', header: t('p9.leave.accrued'), cell: (r) => fmt.num(r.accrued), align: 'right', hideBelow: 'md' },
    { key: 'used', header: t('p9.leave.used'), cell: (r) => fmt.num(r.used), align: 'right' },
    { key: 'pending', header: t('p9.leave.pending'), cell: (r) => fmt.num(r.pending), align: 'right', hideBelow: 'sm' },
    { key: 'adjusted', header: t('p9.leave.adjusted'), cell: (r) => fmt.num(r.adjusted), align: 'right', hideBelow: 'lg' },
    { key: 'available', header: t('p9.leave.available'), cell: (r) => <strong>{fmt.num(r.available)}</strong>, align: 'right' },
  ];
  // A leave year that starts after January spans two calendar years (server `leaveYearOf`: the year it starts in).
  if (d) rememberLeaveStartMonth(d.policy.yearStartMonth);
  const yearText = d ? t('p11.myLeave.year', { year: leaveYearLabel(d.year, d.policy.yearStartMonth) }) : null;
  return (
    <section data-testid="p9-my-leave-balances" aria-labelledby="my-leave-balances">
      <h2 id="my-leave-balances" className="mb-1 text-base font-semibold">
        {t('p9.leave.balances')}
      </h2>
      {/* P11-L1 (expected balance of the next leave year) will add its line of explanation here. */}
      {yearText && (
        <p className="mb-2 text-[13px] text-ink-3" data-testid="my-leave-year">
          {yearText}
        </p>
      )}
      {res.error && !d ? (
        <ErrorState error={res.error} onRetry={res.reload} />
      ) : !d ? (
        <LoadingState />
      ) : d.balances.length === 0 ? (
        <EmptyState icon={Scale} title={t('p9.leave.balEmpty')} description={t('p11.myLeave.balEmptyHint')} />
      ) : (
        <DataTable rows={d.balances} columns={cols} rowKey={(r) => `${r.typeCode}|${r.year}`} pageSize={100} sortMode="none" />
      )}
    </section>
  );
}

export function MyLeavePage() {
  const p = useP9();
  const [applying, setApplying] = useState(false);
  const [epoch, setEpoch] = useState(0);
  return (
    <>
      <PageHeader
        icon={CalendarOff}
        title={t('p9.leave.myTitle')}
        description={t('p9.leave.mySubtitle')}
        actions={
          p.leaveRequest ? (
            <Button icon={CalendarPlus} onClick={() => setApplying(true)} data-testid="p9-leave-apply">
              {t('p9.leave.apply')}
            </Button>
          ) : undefined
        }
      />
      {/* §11.12: "My leave" is for people who may request leave (leave.request.create); no seeded web role has it, so
          an admin sees the permission-denied state, not someone else's balances. */}
      {!p.leaveRequest ? (
        <DeniedState />
      ) : (
        <>
          <MyBalancesPanel epoch={epoch} />
          {p.leaveRequest && (
            <section className="mt-6">
              <h2 className="mb-2 text-base font-semibold">{t('p9.leave.myRequests')}</h2>
              <RequestsPanel canDecide={false} mine epoch={epoch} onChanged={() => setEpoch((x) => x + 1)} />
            </section>
          )}
        </>
      )}
      {applying && (
        <ApplyDialog
          onClose={() => setApplying(false)}
          onDone={() => {
            setApplying(false);
            setEpoch((x) => x + 1);
          }}
        />
      )}
    </>
  );
}
