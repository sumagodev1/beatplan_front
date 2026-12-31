/**
 * Exceptions centre (PHASE8_CONTRACT §5, §8; shapes §11.4): queues by kind (missed, pending, absence, present without
 * visits), status, person and owner, server-paged (open first, newest day first). Each open exception — or a selection —
 * is rescheduled, reassigned, carried forward, cancelled, closed or escalated after a preview built from the target
 * person's weekly plan (§11.2 impact: day capacity and working day; duplicates; the open visit cancelled; the
 * carry-forward count). The detail shows the full carry-forward chain: pending work never disappears and every step
 * stays on record. A carry-forward waiting for approval blocks other actions (409 APPROVAL_PENDING).
 */
import { reasonText } from '@/features/handover/systemReason';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useP8Paths } from './paths';
import { AlertTriangle, CalendarClock, ListChecks, UserMinus } from 'lucide-react';
import { t, tn, type MessageKey } from '@/i18n';
import { ApiError } from '@/api/errors';
import { errorMessage } from '@/features/platform/errors';
import { actionNeeds, allowedExceptionActions, commonExceptionActions, escalateAfterOf, exceptionActionOption, impactPolicyOf, openExceptionCounts } from './adapters';
import { countsAsLoad } from './policy';
import { useTerm } from '@/hooks';
import { useAsync } from '@/auth/hooks';
import { Badge, Button, Callout, Checkbox, DataTable, Dialog, Drawer, EmptyState, Field, FilterBar, Input, KeyValue, PageHeader, Select, Tabs, Textarea, Timeline, type Column } from '@/components/ui';
import { ActionError, FormErrors, LoadingState, Pager, useAttemptKey, usePaged, useUrlPage } from '@/features/platform/ui';

/** §13.B0: the new day is the action's `date`; the impact preview reads that day's week with query `from` / `to`. */
const DATE_PATHS = ['date', 'from', 'to'] as const;
import { ErrorState } from './states';
import { DeniedState } from '@/features/rbac/ui';
import { MasterSelect, PersonSelect, useMaster } from '@/features/orgcore/ui';
import { toast } from '@/store/toast';
import { orgDayOf } from '@/lib/time';
import { exceptionsApi, plansApi, type ExceptionActionInput } from './api';
import { bulkAlreadyProcessed } from './bulkOutcome';
import { EXCEPTION_KINDS, type ExceptionAction, type ExceptionDetail, type ExceptionKind, type ExceptionRow } from './schemas';
import { codeText, usePlanFormat, useP8 } from './ui';
import { labelOf } from '@/features/studio/hooks';
import { WaitingForPlan } from './WaitingWork';
import { WorkReason, isWorkNotCurrent, workReasonText } from './workReasons';
import { useUserNames } from '@/features/studio/userNames';

const KIND_TONE = { MISSED: 'red', PENDING: 'amber', ABSENCE: 'violet', PRESENT_NO_VISIT: 'sky', PLANNED_MOVE: 'neutral' } as const;
/** Carry-forward badge: red once the chain was escalated (the limit itself is the owner's policy, shown in the preview). */
const carryTone = (r: Pick<ExceptionRow, 'escalationLevel'>) => (r.escalationLevel > 0 ? 'red' : 'amber');

/**
 * Label of an exception action: the server's label from the rows' `availableActions` (master `exception_action`), else
 * the master list's label, else the built-in text (terminology applied).
 */
export function useActionLabel(rows: (Pick<ExceptionRow, 'availableActions'> | null | undefined)[] = []) {
  const m = useMaster('exception_action');
  return (a: ExceptionAction) => {
    const o = rows.map((r) => exceptionActionOption(r, a)).find(Boolean);
    if (o && Object.keys(o.labels).length) return labelOf(o.labels, a);
    return m.labels.has(a) ? m.label(a) : t(`p8.exc.action.${a}` as MessageKey);
  };
}

export default function ExceptionsPage() {
  const paths = useP8Paths();
  const p = useP8();
  const term = useTerm();
  const fmt = usePlanFormat();
  const [params, setParams] = useSearchParams();
  const [page, setPage] = useUrlPage();
  const f = (k: string) => params.get(k) ?? '';
  const setF = (k: string, v: string) => {
    const n = new URLSearchParams(params);
    if (v) n.set(k, v);
    else n.delete(k);
    n.delete('page');
    setParams(n, { replace: true });
  };
  const kind = (EXCEPTION_KINDS as readonly string[]).includes(f('kind')) ? (f('kind') as ExceptionKind) : '';
  const status = f('status') || 'OPEN';
  const mine = f('mine') === '1';
  // §11.10: "Waiting for a plan" — moved work with no weekly plan to land in yet.
  const waitingView = f('view') === 'waiting';
  const waitingCount = useAsync(p.exceptionView ? () => exceptionsApi.carryForwards({ waiting: true, page: 1, pageSize: 1 }) : null, [p.exceptionView, waitingView]);
  const [userName, setUserName] = useState<string | null>(null);
  const counts = useAsync(p.exceptionView ? openExceptionCounts : null, [p.exceptionView]);
  const list = usePaged(
    p.exceptionView ? (pg) => exceptionsApi.list({ kind: kind || undefined, status: status === 'ALL' ? undefined : status, mine, userId: f('user') || undefined, page: pg, pageSize: 25 }) : null,
    [kind, status, mine, f('user')],
    [page, setPage],
  );
  // Only the answer of the filters chosen now: its rows can be ticked and acted on.
  const shown = list.current;
  const [selected, setSelected] = useState<string[]>([]);
  // Rows ticked on other pages are kept with the action's figures ("select all matching", UI review L13); this page's rows are always fresh.
  const [picked, setPicked] = useState<Map<string, ExceptionRow>>(new Map());
  // UI review M3: a notification link opens the exception (`?exception=<id>`); the drawer loads and checks it.
  const [openId, setOpenId] = useState<string | null>(() => params.get('exception'));
  const [bulk, setBulk] = useState<ExceptionAction | null>(null);
  const reloadAll = () => {
    list.reload();
    counts.reload();
    setSelected([]);
    setPicked(new Map());
  };
  const cols: Column<ExceptionRow>[] = useMemo(
    () => [
      { key: 'date', header: t('p8.exc.date'), cell: (r) => fmt.date(r.date) },
      { key: 'kind', header: t('p8.exc.kind'), cell: (r) => <Badge tone={KIND_TONE[r.kind]}>{t(`p8.exc.kind.${r.kind}` as MessageKey)}</Badge> },
      { key: 'user', header: term.employee, cell: (r) => r.userName ?? '—' },
      { key: 'customer', header: term.customer, cell: (r) => r.customerName ?? '—' },
      { key: 'reason', header: t('p8.exc.reason'), hideBelow: 'md', cell: (r) => <ReasonText code={r.reasonCode} remark={r.remark} /> },
      {
        key: 'carryCount',
        header: t('p8.exc.carried'),
        align: 'right',
        cell: (r) => (r.carryForwardCount > 0 ? <Badge tone={carryTone(r)}>{r.carryForwardCount}</Badge> : '0'),
      },
      {
        key: 'status',
        header: t('p8.exc.status'),
        cell: (r) => (
          <span className="inline-flex flex-wrap gap-1">
            <Badge tone={r.status === 'OPEN' ? 'amber' : r.status === 'ACTIONED' ? 'blue' : 'neutral'}>{t(`p8.exc.status.${r.status}` as MessageKey)}</Badge>
            {r.pendingAction && <Badge tone="violet">{t('p8.exc.awaitingApproval')}</Badge>}
            {r.escalationLevel > 0 && <Badge tone="red">{t('p8.exc.escalatedN', { n: r.escalationLevel })}</Badge>}
          </span>
        ),
      },
      { key: 'owner', header: t('p8.exc.owner'), hideBelow: 'lg', cell: (r) => r.ownerName ?? '—' },
    ],
    [fmt, term],
  );
  const rowsAll = shown?.rows ?? [];
  const known = new Map([...picked, ...rowsAll.map((r) => [r.id, r] as const)]);
  const selRows = selected.flatMap((id) => (known.has(id) ? [known.get(id)!] : []));
  const choose = (ids: string[]) => {
    setSelected(ids);
    setPicked((m) => {
      const n = new Map([...m].filter(([id]) => ids.includes(id)));
      for (const r of rowsAll) if (ids.includes(r.id)) n.set(r.id, r);
      return n;
    });
  };
  // Other filters show other work: what was ticked before is not ticked any more.
  const filters = JSON.stringify([kind, status, mine, f('user'), waitingView]);
  const filtersNow = useRef(filters);
  useEffect(() => {
    filtersNow.current = filters;
    setSelected([]);
    setPicked(new Map());
    setBulk(null);
  }, [filters]);
  const [selectingAll, setSelectingAll] = useState(false);
  const selectAllMatching = async () => {
    setSelectingAll(true);
    try {
      const all: ExceptionRow[] = [];
      for (let pg = 1; pg <= 20; pg++) {
        const r = await exceptionsApi.list({ kind: kind || undefined, status: status === 'ALL' ? undefined : status, mine, userId: f('user') || undefined, page: pg, pageSize: 100 });
        all.push(...r.rows);
        if (!r.hasMore && (r.total == null || all.length >= r.total)) break;
        if (!r.rows.length) break;
      }
      if (filtersNow.current !== filters) return;
      setPicked(new Map(all.map((r) => [r.id, r])));
      setSelected(all.map((r) => r.id));
    } catch (e) {
      toast.failed(e, errorMessage(e));
    } finally {
      setSelectingAll(false);
    }
  };
  // Bulk actions: those the server allows on every selected row (escalation is one at a time).
  const bulkActions = commonExceptionActions(selRows).filter((a) => a !== 'ESCALATE');
  const actionLabel = useActionLabel(selRows.length ? selRows : rowsAll);
  const total = shown?.total ?? null;
  if (!p.exceptionView) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'exception.record.view' } }} />;
  const byKind: Partial<Record<ExceptionKind, number>> = counts.data?.byKind ?? {};
  return (
    <>
      <PageHeader
        icon={AlertTriangle}
        title={t('p8.exc.title')}
        description={t('p8.exc.subtitle')}
        actions={
          p.replanManage && (
            <Link
              to={paths.replanning}
              className="inline-flex h-9 items-center gap-1 rounded-lg px-3 text-sm font-medium text-brand-700 ring-1 ring-line-strong ring-inset hover:bg-mint"
              data-testid="p8-exc-replan-link"
            >
              <UserMinus size={16} aria-hidden /> {t('p8.replan.title')}
            </Link>
          )
        }
      />
      <Tabs
        className="mb-3"
        value={waitingView ? 'WAITING' : kind || 'ALL'}
        onChange={(v) => {
          const n = new URLSearchParams(params);
          n.delete('page');
          n.delete('kind');
          n.delete('view');
          if (v === 'WAITING') n.set('view', 'waiting');
          else if (v !== 'ALL') n.set('kind', v);
          setParams(n, { replace: true });
        }}
        items={[
          { key: 'ALL', label: t('p8.exc.all') },
          ...EXCEPTION_KINDS.map((k) => ({ key: k, label: t(`p8.exc.kind.${k}` as MessageKey), count: byKind[k] ?? undefined })),
          { key: 'WAITING', label: t('p8.exc.waitingTab'), count: waitingCount.data?.total ?? undefined },
        ]}
      />
      {waitingView ? (
        <WaitingForPlan />
      ) : (
        <>
          {counts.error && !counts.data && (
            <Callout
              tone="warning"
              className="mb-3"
              title={t('p8.exc.countsFailed')}
              action={
                <Button size="sm" variant="secondary" onClick={counts.reload} data-testid="p8-exc-counts-retry">
                  {t('common.retry')}
                </Button>
              }
            >
              <span data-testid="p8-exc-counts-error">{errorMessage(counts.error)}</span>
            </Callout>
          )}
          <FilterBar>
            <Select
              selectSize="sm"
              className="w-36"
              aria-label={t('p8.exc.status')}
              value={status}
              onChange={(v) => setF('status', v === 'OPEN' ? '' : v)}
              options={[
                { value: 'OPEN', label: t('p8.exc.status.OPEN') },
                { value: 'ACTIONED', label: t('p8.exc.status.ACTIONED') },
                { value: 'CLOSED', label: t('p8.exc.status.CLOSED') },
                { value: 'ALL', label: t('p8.allStatuses') },
              ]}
              data-testid="p8-exc-status"
            />
            <Checkbox checked={mine} onChange={(on) => setF('mine', on ? '1' : '')} label={t('p8.exc.mine', { n: counts.data?.mine ?? 0 })} data-testid="p8-exc-mine" />
          </FilterBar>
          <div className="mb-3 max-w-xl">
            <PersonSelect
              label={term.employee}
              value={f('user') || null}
              name={userName}
              onChange={(id, n) => {
                setUserName(n);
                setF('user', id ?? '');
              }}
              noneLabel={t('p8.everyone')}
              testId="p8-exc-user"
            />
          </div>
          {p.exceptionAction && selected.length > 0 && (
            <div className="mb-2 flex flex-wrap items-center gap-2 rounded-lg bg-mint px-3 py-2" role="region" aria-label={t('p8.exc.bulkLabel')} data-testid="p8-exc-bulk">
              <span className="mr-auto text-[13px] font-medium">
                {t('p8.exc.selected', { n: selected.length })}
                {total !== null && total > selected.length && rowsAll.every((r) => selected.includes(r.id)) && (
                  <Button size="sm" variant="link" className="ml-2" loading={selectingAll} onClick={() => void selectAllMatching()} data-testid="p8-exc-select-all">
                    {t('p8.exc.selectAllMatching', { n: total })}
                  </Button>
                )}
              </span>
              {bulkActions.map((a) => (
                <Button key={a} size="sm" variant={a === 'CANCEL' ? 'danger' : 'secondary'} onClick={() => setBulk(a)} data-testid={`p8-exc-bulk-${a}`}>
                  {a === 'CANCEL' ? tn('p8.exc.cancelN', selected.length) : actionLabel(a)}
                </Button>
              ))}
            </div>
          )}
          {list.error && !shown ? (
            <ErrorState error={list.error} onRetry={list.reload} />
          ) : !shown ? (
            <LoadingState />
          ) : shown.rows.length === 0 ? (
            <EmptyState icon={ListChecks} title={t('p8.exc.empty')} description={t('p8.exc.emptyHint')} />
          ) : (
            <div data-testid="p8-exc-list">
              <DataTable
                rows={shown.rows}
                columns={cols}
                rowKey={(r) => r.id}
                pageSize={100}
                selectable={p.exceptionAction}
                selected={selected}
                onSelectedChange={choose}
                sortMode="none"
                onRowClick={(r) => setOpenId(r.id)}
                rowLabel={(r) => t('p8.exc.open', { name: r.customerName ?? '—', date: fmt.date(r.date) })}
              />
              <Pager page={list.page} pageSize={shown.pageSize} total={shown.total} hasMore={shown.hasMore} onPage={list.setPage} />
            </div>
          )}
          {openId && <ExceptionDrawer id={openId} onClose={() => setOpenId(null)} onChanged={reloadAll} />}
          {bulk && <ActionDialog rows={selRows} action={bulk} onClose={() => setBulk(null)} onDone={reloadAll} />}
        </>
      )}
    </>
  );
}

function ReasonText({ code, remark }: { code: string | null; remark: string | null }) {
  const m = useMaster('missed_reason');
  if (!code && !remark) return <span className="text-ink-3">—</span>;
  return (
    <span>
      {code ? m.label(code) : null}
      {remark ? <span className="block text-xs text-ink-3">{remark}</span> : null}
    </span>
  );
}

function ExceptionDrawer({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const p = useP8();
  const term = useTerm();
  const fmt = usePlanFormat();
  const res = useAsync(() => exceptionsApi.get(id), [id]);
  const reasons = useMaster('missed_reason');
  const [action, setAction] = useState<ExceptionAction | null>(null);
  const e = res.data;
  // the new person of each action, by name (an absence moves its pieces of work to several people)
  const actionNames = useUserNames((e?.actions ?? []).flatMap((x) => (x.newUserId ? [x.newUserId] : [])));
  const actionLabel = useActionLabel([e]);
  // What I may do now, as the server lists it.
  const actions = allowedExceptionActions(e);
  return (
    <Drawer open onClose={onClose} title={t('p8.exc.detail')} description={e ? `${e.customerName ?? '—'} · ${fmt.date(e.date)}` : undefined} width="lg">
      <div data-testid="p8-exc-detail">
        {res.error && !e ? (
          <ErrorState error={res.error} onRetry={res.reload} compact />
        ) : !e ? (
          <LoadingState />
        ) : (
          <div className="space-y-4">
            <KeyValue
              items={[
                { label: t('p8.exc.kind'), value: t(`p8.exc.kind.${e.kind}` as MessageKey) },
                { label: t('p8.exc.status'), value: t(`p8.exc.status.${e.status}` as MessageKey) },
                { label: term.employee, value: e.userName ?? '—' },
                { label: term.customer, value: e.customerName ?? '—' },
                { label: t('p8.exc.reason'), value: <ReasonText code={e.reasonCode} remark={e.remark} /> },
                { label: t('p8.exc.owner'), value: e.escalationLevel > 0 ? `${e.ownerName ?? '—'} · ${t('p8.exc.escalatedN', { n: e.escalationLevel })}` : (e.ownerName ?? '—') },
                { label: t('p8.exc.source'), value: codeText('p8.exc.sourceOf', e.source) },
              ]}
            />
            {e.pendingAction && (
              <Callout tone="info" data-testid="p8-exc-pending">
                {t('p8.exc.pendingApproval', { action: codeText('p8.exc.action', String((e.pendingAction as { action?: unknown }).action ?? '')) })}
              </Callout>
            )}
            {p.exceptionAction && e.status === 'OPEN' && !e.pendingAction && actions.length > 0 && (
              <div className="flex flex-wrap gap-2" data-testid="p8-exc-actions">
                {actions.map((a) => (
                  <Button key={a} size="sm" variant={a === 'CANCEL' ? 'danger' : a === 'CLOSE' ? 'ghost' : 'secondary'} onClick={() => setAction(a)} data-testid={`p8-exc-act-${a}`}>
                    {actionLabel(a)}
                  </Button>
                ))}
              </div>
            )}
            <section>
              <h3 className="mb-2 text-sm font-semibold text-ink-1">{t('p8.exc.chain')}</h3>
              {e.chain.length === 0 ? (
                <p className="text-[13px] text-ink-3">{t('p8.exc.noChain')}</p>
              ) : (
                <ol className="space-y-2" data-testid="p8-exc-chain">
                  {e.chain.map((c) => (
                    <li key={c.id} className="rounded-lg border border-line p-2 text-[13px]">
                      <p className="font-medium text-ink-1">
                        {t('p8.exc.chainStep', { n: c.chainCount })} · {codeText('p8.exc.action', c.decision)}
                        {!c.toItemId && (
                          <Badge tone="amber" className="ml-1">
                            {t('p8.exc.waitingWeek')}
                          </Badge>
                        )}
                      </p>
                      <p className="text-ink-2">
                        {t('p8.exc.chainMove', { from: fmt.date(c.originalDate), fromUser: c.originalUserName ?? '—', to: fmt.date(c.newDate), toUser: c.newUserName ?? '—' })}
                      </p>
                      <p className="text-xs text-ink-3">
                        {fmt.dateTime(c.at)}
                        {c.reasonCode ? ` · ${workReasonText(c.reasonCode, {}) ?? reasons.label(c.reasonCode)}` : ''}
                        {reasonText(c.remark, c.systemReason) ? ` · ${reasonText(c.remark, c.systemReason)}` : ''}
                      </p>
                    </li>
                  ))}
                </ol>
              )}
            </section>
            <section>
              <h3 className="mb-2 text-sm font-semibold text-ink-1">{t('p8.exc.actions')}</h3>
              {e.actions.length === 0 ? (
                <p className="text-[13px] text-ink-3">{t('p8.exc.noActions')}</p>
              ) : (
                <Timeline
                  items={e.actions.map((a) => ({
                    id: a.id,
                    title: codeText('p8.exc.action', a.action),
                    meta: `${fmt.dateTime(a.at)} · ${a.actorName ?? (a.params && (a.params as { auto?: unknown }).auto ? t('p8.exc.automatic') : '—')}`,
                    // P11-C48 review 2: a system reason (hand-over, moved, cancelled, …) says where the work went
                    body: workReasonText(a.reason, {}) ? (
                      <>
                        <WorkReason reason={a.reason} name={a.newUserId ? (actionNames.get(a.newUserId) ?? null) : null} date={a.newDate ? fmt.date(a.newDate) : null} visitId={a.newVisitId} />
                        {a.remark ? ` · ${a.remark}` : ''}
                      </>
                    ) : (
                      [a.newDate ? fmt.date(a.newDate) : null, a.reason ? reasons.label(a.reason) : null, a.remark].filter(Boolean).join(' · ') || undefined
                    ),
                  }))}
                />
              )}
            </section>
          </div>
        )}
      </div>
      {action && e && (
        <ActionDialog
          rows={[e]}
          detail={e}
          action={action}
          onClose={() => setAction(null)}
          onDone={() => {
            res.reload();
            onChanged();
          }}
        />
      )}
    </Drawer>
  );
}

/** What an action would do, read from the target person's weekly plan (§11.2 impact) — the server re-checks it. */
interface ActionPreview {
  creates: { name: string; date: string; user: string } | null;
  cancelsVisit: boolean;
  capacity: { planned: number; max: number } | null;
  nonWorking: string | null;
  duplicate: boolean;
  noWeekPlan: boolean;
  carryNumber: number | null;
  /** The organization's carry-forward escalation limit (0 = never). */
  escalateAfter: number;
  escalates: boolean;
}
async function previewOf(e: ExceptionDetail, input: ExceptionActionInput, userName: string | null): Promise<ActionPreview> {
  const moves = input.action === 'RESCHEDULE' || input.action === 'REASSIGN' || input.action === 'CARRY_FORWARD';
  const out: ActionPreview = {
    creates: null,
    cancelsVisit: Boolean(e.visitId) && (moves || input.action === 'CANCEL'),
    capacity: null,
    nonWorking: null,
    duplicate: false,
    noWeekPlan: false,
    carryNumber: input.action === 'CARRY_FORWARD' ? e.carryForwardCount + 1 : null,
    escalateAfter: escalateAfterOf(e) ?? 0,
    escalates: input.action === 'ESCALATE',
  };
  if (!moves) return out;
  const user = input.userId ?? e.userId;
  const date = input.date ?? (input.action === 'REASSIGN' ? (e.date >= orgDayOf() ? e.date : orgDayOf()) : orgDayOf());
  out.creates = { name: e.customerName ?? '—', date, user: input.userId ? (userName ?? '—') : (e.userName ?? '—') };
  const week = (await plansApi.list({ kind: 'WEEK', ownerUserId: user, from: date, to: date, pageSize: 5 })).rows.find((r) => r.statusCategory !== 'CANCELLED');
  if (!week) {
    out.noWeekPlan = true;
    return out;
  }
  // One impact read (code review M2): day load, capacity, working day and the duplicate policy the server applies.
  const impact = await plansApi.impact(week.id);
  const pol = impactPolicyOf(impact);
  out.escalateAfter = escalateAfterOf(e, impact) ?? out.escalateAfter;
  const day = impact.days.find((d) => d.date === date);
  if (day) {
    if (day.capacity !== null) out.capacity = { planned: day.planned + 1, max: day.capacity };
    if (!day.working) out.nonWorking = day.reason ?? 'NOT_WORKING_DAY';
  }
  if (pol.allowDuplicateVisits !== true && e.customerId) {
    const dup = impact.duplicates.some((d) => d.date === date && d.customerId === e.customerId);
    out.duplicate = dup || (await plansApi.get(week.id)).items.some((i) => i.date === date && i.customerId === e.customerId && countsAsLoad(i.state));
  }
  return out;
}

/** One action for one exception (preview first) or for a selection (bulk; results per row). */
function ActionDialog({ rows, detail, action, onClose, onDone }: { rows: ExceptionRow[]; detail?: ExceptionDetail; action: ExceptionAction; onClose: () => void; onDone: () => void }) {
  const term = useTerm();
  const fmt = usePlanFormat();
  const actionLabel = useActionLabel(detail ? [detail] : rows);
  // What the action needs, as the server's option on each exception says.
  const needs = actionNeeds((detail ? [detail] : rows).map((r) => exceptionActionOption(r, action)));
  const tomorrow = useMemo(() => {
    const d = new Date(`${orgDayOf()}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
  }, []);
  const [date, setDate] = useState(action === 'REASSIGN' ? '' : tomorrow);
  const [user, setUser] = useState<{ id: string | null; name: string | null }>({ id: null, name: null });
  const [reasonCode, setReasonCode] = useState<string | null>(null);
  const [remark, setRemark] = useState('');
  const [preview, setPreview] = useState<ActionPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [results, setResults] = useState<{ id: string; ok: boolean; name: string; message: string | null }[] | null>(null);
  // A bulk call answered ALREADY_SAVED: processed by the first attempt, perhaps only in part (second review of eeab479).
  const [processed, setProcessed] = useState<string | null>(null);
  const key = useAttemptKey();
  const needsDate = needs.date;
  const needsUser = needs.user;
  const needsReason = needs.reason;
  const reason = reasonCode ?? (needsReason ? remark.trim() || null : null);
  const input: ExceptionActionInput = { action, date: date || undefined, userId: user.id ?? undefined, reason: reason ?? undefined, remark: remark.trim() || undefined };
  const missing = (needsDate && !date) || (needsUser && !user.id) || (needsReason && !reason);
  const single = rows.length === 1 && detail;
  const reset = () => setPreview(null);
  const doPreview = async () => {
    setBusy(true);
    setError(null);
    try {
      setPreview(await previewOf(detail!, input, user.name));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      if (single) {
        await exceptionsApi.act(detail.id, { ...input, version: detail.version }, key(`exception.${action}`, detail.id, input));
        toast.success(t('p8.exc.done'));
        onDone();
        onClose();
      } else {
        const body = { ...input, items: rows.map((r) => ({ id: r.id, version: r.version })) };
        const r = await exceptionsApi.bulk(body, key(`exception.bulk.${action}`, null, body));
        // Translated by error code, each with the {customer} and day it concerns (code review M4).
        const byId = new Map(rows.map((x) => [x.id, x]));
        setResults(
          r.map((x) => {
            const row = byId.get(x.id);
            const name = row ? `${row.customerName ?? row.userName ?? '—'} · ${fmt.date(row.date)}` : x.id;
            const message = x.error ? errorMessage(new ApiError({ code: x.error.code, message: x.error.message, status: 409, details: x.error.details })) : null;
            return { id: x.id, ok: x.ok, name, message };
          }),
        );
        onDone();
      }
    } catch (e) {
      const note = single ? null : bulkAlreadyProcessed(e);
      // P11-C48 review 2: the work moved on meanwhile — said, and the row is read again
      if (isWorkNotCurrent(e)) {
        setError(e);
        onDone();
      } else if (note) {
        setProcessed(note);
        onDone();
      } else setError(e);
    } finally {
      setBusy(false);
    }
  };
  const title = action === 'CANCEL' ? (rows.length > 1 ? tn('p8.exc.cancelN', rows.length) : t('p8.exc.cancelOne')) : actionLabel(action);
  const okCount = results?.filter((r) => r.ok).length ?? 0;
  return (
    <FormErrors error={error}>
    <Dialog
      open
      onClose={() => !busy && onClose()}
      title={rows.length > 1 && action !== 'CANCEL' ? t('p8.exc.bulkTitle', { action: title, n: rows.length }) : title}
      description={t(`p8.exc.actionHint.${action}` as MessageKey)}
      tone={action === 'CANCEL' ? 'danger' : 'default'}
      size="md"
      footer={
        results || processed ? (
          <Button variant="primary" onClick={onClose}>
            {t('common.close')}
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose} disabled={busy}>
              {action === 'CANCEL' ? t('p8.goBack') : t('common.cancel')}
            </Button>
            {single && !preview ? (
              <Button variant="primary" disabled={missing} loading={busy} onClick={() => void doPreview()} data-testid="p8-exc-preview">
                {t('p8.exc.preview')}
              </Button>
            ) : (
              <Button variant={action === 'CANCEL' ? 'danger' : 'primary'} disabled={missing} loading={busy} onClick={() => void run()} data-testid="p8-exc-confirm">
                {title}
              </Button>
            )}
          </>
        )
      }
    >
      <div className="space-y-3" data-testid="p8-exc-action">
        {processed ? (
          <Callout tone="info" data-testid="p8-exc-processed">
            {processed}
          </Callout>
        ) : results ? (
          <div data-testid="p8-exc-results">
            <Callout tone={okCount === results.length ? 'success' : 'warning'}>{t('p8.exc.bulkDone', { ok: okCount, n: results.length })}</Callout>
            <ul className="mt-2 space-y-1 text-[13px]">
              {results
                .filter((r) => !r.ok)
                .map((r) => (
                  <li key={r.id} className="text-red-700" data-testid="p8-exc-result-failed">
                    {t('p8.exc.bulkFailed', { name: r.name, error: r.message ?? '—' })}
                  </li>
                ))}
            </ul>
          </div>
        ) : (
          <>
            {needsDate || needsUser ? (
              <Field label={needsUser ? t('p8.exc.newDateOptional') : t('p8.exc.newDate')} required={needsDate} path={DATE_PATHS}>
                <Input
                  type="date"
                  min={orgDayOf()}
                  value={date}
                  onChange={(e) => {
                    setDate(e.target.value);
                    reset();
                  }}
                  data-testid="p8-exc-date"
                />
              </Field>
            ) : null}
            {(needsUser || action === 'CARRY_FORWARD') && (
              <PersonSelect
                label={needsUser ? t('p8.exc.newUser', { employee: term.employee }) : t('p8.exc.carryTo', { employee: term.employee })}
                value={user.id}
                name={user.name}
                onChange={(id, name) => {
                  setUser({ id, name });
                  reset();
                }}
                allowNone={!needsUser}
                noneLabel={t('p8.exc.samePerson')}
                testId="p8-exc-user-pick"
              />
            )}
            {action !== 'ESCALATE' && (
              <MasterSelect
                listKey="missed_reason"
                label={t('p8.exc.reasonCode')}
                required={needsReason && !remark.trim()}
                value={reasonCode}
                onChange={(v) => {
                  setReasonCode(v);
                  reset();
                }}
              />
            )}
            <Field label={t('p8.exc.remark')} hint={needsReason ? t('p8.exc.reasonOrRemark') : undefined}>
              <Textarea
                rows={2}
                maxLength={500}
                value={remark}
                onChange={(e) => {
                  setRemark(e.target.value);
                  reset();
                }}
                data-testid="p8-exc-remark"
              />
            </Field>
            {preview && <PreviewView preview={preview} />}
            {!single && (
              <section aria-label={t('p8.exc.selectedRows')}>
                <h3 className="mb-1 text-xs font-semibold text-ink-2">{t('p8.exc.selectedRows')}</h3>
                <ul className="max-h-32 overflow-y-auto rounded border border-line p-2 text-[13px] text-ink-2" tabIndex={0} data-testid="p8-exc-bulk-rows">
                  {rows.map((r) => (
                    <li key={r.id}>
                      {r.customerName ?? '—'} · {r.userName ?? '—'} · {fmt.date(r.date)}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {!single && <p className="text-xs text-ink-3">{t('p8.exc.bulkHint')}</p>}
            <ActionError error={error} />
          </>
        )}
      </div>
    </Dialog>
    </FormErrors>
  );
}

function PreviewView({ preview }: { preview: ActionPreview }) {
  const fmt = usePlanFormat();
  const over = preview.capacity && preview.capacity.planned > preview.capacity.max;
  return (
    <div className="rounded-lg border border-line p-3 text-[13px]" data-testid="p8-exc-impact">
      <h3 className="mb-1 font-semibold text-ink-1">
        <CalendarClock size={14} className="mr-1 inline" aria-hidden />
        {t('p8.exc.impactTitle')}
      </h3>
      <ul className="space-y-1 text-ink-2">
        {preview.creates && <li>{t('p8.exc.impactCreates', { name: preview.creates.name, date: fmt.date(preview.creates.date), user: preview.creates.user })}</li>}
        {preview.cancelsVisit && <li>{t('p8.exc.impactCancelsVisit')}</li>}
        {preview.capacity && (
          <li className={over ? 'text-red-700' : ''} data-testid="p8-exc-impact-capacity">
            {t('p8.exc.impactCapacity', { date: fmt.date(preview.creates?.date ?? ''), n: preview.capacity.planned, max: preview.capacity.max })}
          </li>
        )}
        {preview.nonWorking && <li className="text-amber-800">{t('p8.exc.impactNonWorking', { what: codeText('p8.blocked', preview.nonWorking) })}</li>}
        {preview.duplicate && (
          <li className="text-amber-800" data-testid="p8-exc-impact-duplicate">
            {t('p8.exc.dupWarn')}
          </li>
        )}
        {preview.noWeekPlan && <li className="text-amber-800">{t('p8.exc.impactNoWeek')}</li>}
        {preview.carryNumber !== null && (
          <li className={preview.escalateAfter > 0 && preview.carryNumber >= preview.escalateAfter - 1 ? 'font-medium text-amber-800' : ''} data-testid="p8-exc-impact-carry">
            {preview.escalateAfter > 0 ? t('p8.exc.autoEscalate', { n: preview.carryNumber, limit: preview.escalateAfter }) : t('p8.exc.impactCarryN', { n: preview.carryNumber })}
          </li>
        )}
        {preview.escalates && <li>{t('p8.exc.impactEscalatesUp')}</li>}
      </ul>
    </div>
  );
}
