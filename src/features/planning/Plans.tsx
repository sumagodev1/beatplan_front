/**
 * OA-13 Beat Plan List / MG-05 Plan Approval (PHASE8_CONTRACT §8; shapes §11.1) on the API: monthly, weekly and daily
 * plans filtered by period, node, person, status and text (server paging; the server orders by period, newest first),
 * a new-plan dialog (generated from beats, frequency, calendar and capacity, or empty), approve / reject with a reason
 * (on the approvals engine while it holds the request, else the plan transition), and change requests with their diff.
 */
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useP8Paths } from './paths';
import { CalendarCheck, Check, GitPullRequest, Plus, Route, X } from 'lucide-react';
import { t, tn, type MessageKey } from '@/i18n';
import { orgDayOf } from '@/lib/time';
import { useTerm } from '@/hooks';
import { Badge, Button, Checkbox, DataTable, Dialog, EmptyState, Field, FilterBar, Input, PageHeader, SearchInput, Select, Tabs, type Column } from '@/components/ui';
import { useAsync } from '@/auth/hooks';
import { ActionError, LoadingState, Pager, ReasonDialog, useAttemptKey, useDebounced, usePaged, useUrlPage } from '@/features/platform/ui';
import { ErrorState } from './states';
import { DeniedState } from '@/features/rbac/ui';
import { PersonSelect, TerritorySelect } from '@/features/orgcore/ui';
import { REPORTING_TREE } from '@/features/hierarchy/schemas';
import { toast } from '@/store/toast';
import { changeRequestsApi, plansApi } from './api';
import { DecisionDialog } from './decide';
import { madeByOwner, planState, waitsOnPlan, type ChangeRequest, type PlanKind, type PlanRow } from './schemas';
import { currentPeriod, OwnPlanBadge, PeriodPicker, StateBadge, usePeriods, usePlanFormat, usePlanStates, useP8, waitingStates } from './ui';
import { labelOf } from '@/features/studio/hooks';
import { Link, Navigate, useLocation } from 'react-router';
import { lookupMyPlanPath } from './LegacyRedirect';
import { DiffTable } from './DiffTable';
import { diffSize } from './diff';
import { planSubject, useMyId } from './who';

const KINDS: PlanKind[] = ['WEEK', 'MONTH', 'DAY'];

/** Employee portal `me-beat` (§11.0): my own plans, read-only, on the API (code review M7). */
export function MyPlansPage() {
  const p = useP8();
  const term = useTerm();
  const { search } = useLocation();
  const me = useMyId();
  const old = lookupMyPlanPath(search);
  if (old) return <Navigate to={old} replace />;
  if (!p.planView) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'plan.record.view' } }} />;
  return (
    <>
      <PageHeader icon={Route} title={t('p8.me.plans', { beatPlans: term.beatPlans })} description={t('p8.me.plansHint')} />
      {/* Without a signed-in identity there is no "mine": say so instead of waiting (never list everyone's plans). */}
      {me ? (
        <PlanList mine />
      ) : (
        <div data-testid="p8-me-no-user">
          <EmptyState icon={Route} title={t('p8.me.noUser')} description={t('p8.me.noUserHint')} />
        </div>
      )}
    </>
  );
}

export default function PlansPage() {
  const p = useP8();
  const paths = useP8Paths();
  const term = useTerm();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'changes' ? 'changes' : 'plans';
  const setTab = (v: string) => {
    const n = new URLSearchParams();
    if (v !== 'plans') n.set('tab', v);
    setParams(n, { replace: true });
  };
  if (!p.planView) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'plan.record.view' } }} />;
  return (
    <>
      <PageHeader
        icon={Route}
        title={term.beatPlans}
        description={t('p8.plans.subtitle')}
        actions={
          p.planPublish && (
            <Link
              to={paths.daily}
              className="inline-flex h-9 items-center gap-1 rounded-lg px-3 text-sm font-medium text-brand-700 ring-1 ring-line-strong ring-inset hover:bg-mint"
              data-testid="p8-plans-daily-link"
            >
              <CalendarCheck size={16} aria-hidden /> {t('p8.nav.daily')}
            </Link>
          )
        }
      />
      <Tabs
        className="mb-4"
        value={tab}
        onChange={setTab}
        items={[
          { key: 'plans', label: t('p8.plans.tab') },
          { key: 'changes', label: t('p8.changes.tab'), icon: GitPullRequest },
        ]}
      />
      {tab === 'plans' ? <PlanList /> : <ChangeRequestList />}
    </>
  );
}

function PlanList({ mine = false }: { mine?: boolean }) {
  const paths = useP8Paths();
  const p = useP8();
  const term = useTerm();
  const fmt = usePlanFormat();
  const navigate = useNavigate();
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
  const kind = (KINDS.includes(f('kind') as PlanKind) ? f('kind') : 'WEEK') as PlanKind;
  const periods = usePeriods(kind);
  const periodId = f('period') || currentPeriod(periods.data, orgDayOf())?.id || '';
  const [q, setQ] = useState(f('q'));
  const dq = useDebounced(q.trim(), 300);
  const [ownerName, setOwnerName] = useState<string | null>(null);
  const [nodeName, setNodeName] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [deciding, setDeciding] = useState<{ row: PlanRow; decision: 'APPROVE' | 'REJECT' } | null>(null);
  const me = useMyId();
  const owner = mine ? (me ?? '') : f('owner');
  // §11.9 "waiting for a decision" (kept in the address): the workflow's submitted states (OPEN, not the initial one),
  // across every period, so a manager finds the plans people sent from the phone whatever their day.
  const states = usePlanStates();
  const waitingCodes = waitingStates(states);
  const waiting = !mine && f('waiting') === '1' && waitingCodes.length > 0;
  const list = usePaged(
    (periodId || waiting) && (!mine || owner)
      ? (pg) =>
          plansApi.list({
            kind,
            periodId: waiting ? undefined : periodId,
            status: waiting ? waitingCodes[0] : f('status') || undefined,
            ownerUserId: owner || undefined,
            nodeId: mine ? undefined : f('node') || undefined,
            q: dq || undefined,
            page: pg,
            pageSize: 25,
          })
      : null,
    [kind, periodId, params.toString(), dq, owner, waiting, waitingCodes[0]],
    [page, setPage],
  );
  // Status options: the published workflow's states (labels, never raw keys); else the states of the rows seen.
  const statusOptions = useMemo(() => {
    if (states.length) return states.map((x) => ({ value: x.code, label: labelOf(x.labels as never, x.code) }));
    const seen = new Map<string, string>();
    for (const r of list.data?.rows ?? []) seen.set(r.status, labelOf(r.statusLabels, r.status));
    if (f('status') && !seen.has(f('status'))) seen.set(f('status'), f('status'));
    return [...seen.entries()].map(([value, label]) => ({ value, label }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [states, list.data]);
  // A row waiting in the approvals engine for someone (code review H3): open the plan / inbox to decide it.
  // A plan waiting on the plan itself (§11.9.5: an own daily plan has no request by default) is decided here too.
  // §11.9.7: the server says whether I may decide now (approver of the waiting request's current step, or the plan's
  // approve transition); older servers without `canDecide`: the permission and state as before.
  const canDecide = (r: PlanRow) =>
    !mine && r.statusCategory === 'OPEN' && r.ownerUserId !== me && (r.canDecide ?? (p.planApprove && (r.pendingApproval || waitsOnPlan(r))));
  const cols: Column<PlanRow>[] = [
    {
      key: 'owner',
      header: kind === 'MONTH' ? t('p8.plan.node') : term.employee,
      cell: (r) => (
        <div>
          <p className="flex flex-wrap items-center gap-1.5 font-medium text-ink-1">
            {planSubject(r)}
            {madeByOwner(r) && <OwnPlanBadge name={planSubject(r)} />}
          </p>
          {kind !== 'MONTH' && r.nodeName && <p className="text-xs text-ink-3">{r.nodeName}</p>}
        </div>
      ),
    },
    { key: 'period', header: t('p8.plan.period'), cell: (r) => fmt.period(r.kind, r.periodStart, r.periodEnd) },
    { key: 'status', header: t('p8.plan.status'), cell: (r) => <StateBadge state={planState(r)} testId="p8-plan-status" /> },
    { key: 'items', header: t('p8.plan.items'), cell: (r) => r.itemCount, align: 'right' },
    {
      key: 'approval',
      header: t('p8.plan.approval'),
      hideBelow: 'md',
      cell: (r) =>
        r.pendingApproval ? (
          canDecide(r) ? (
            <span data-testid="p10-plan-awaiting">
              <Badge tone="amber">{t('p8.plan.awaitingYou')}</Badge>
            </span>
          ) : (
            <span className="text-[13px] text-ink-2" data-testid="p10-plan-waiting-manager">
              {t('p10.plan.awaitingManager')}
            </span>
          )
        ) : waitsOnPlan(r) ? (
          canDecide(r) ? (
            <span data-testid="p10-plan-awaiting">
              <Badge tone="amber">{t('p8.plan.awaitingYou')}</Badge>
            </span>
          ) : (
            <span className="text-[13px] text-ink-2">{t('p10.plan.awaitingManager')}</span>
          )
        ) : r.lockedReason ? (
          <span className="text-[13px] text-ink-3">{t(`p8.plan.lockedReason.${r.lockedReason}` as MessageKey)}</span>
        ) : (
          '—'
        ),
    },
    { key: 'updatedAt', header: t('p8.plan.updated'), hideBelow: 'lg', cell: (r) => fmt.dateTime(r.updatedAt) },
    {
      key: 'actions',
      header: <span className="sr-only">{t('p8.actions')}</span>,
      cell: (r) =>
        canDecide(r) ? (
          <div className="flex gap-1" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
            <Button
              size="xs"
              variant="success"
              icon={Check}
              onClick={() => setDeciding({ row: r, decision: 'APPROVE' })}
              data-testid="p8-plan-approve"
              aria-label={t('p8.decide.approveOf', { name: planSubject(r) })}
            >
              {t('p8.decide.approve')}
            </Button>
            <Button
              size="xs"
              variant="ghost"
              icon={X}
              onClick={() => setDeciding({ row: r, decision: 'REJECT' })}
              data-testid="p8-plan-reject"
              aria-label={t('p8.decide.rejectOf', { name: planSubject(r) })}
            >
              {t('p8.decide.reject')}
            </Button>
          </div>
        ) : null,
    },
  ];
  return (
    <>
      <FilterBar
        right={
          p.planCreate &&
          !mine && (
            <Button variant="primary" icon={Plus} onClick={() => setCreating(true)} data-testid="p8-plan-new">
              {t('p8.plan.new')}
            </Button>
          )
        }
      >
        <Select
          selectSize="sm"
          className="w-32"
          aria-label={t('p8.plan.kind')}
          value={kind}
          onChange={(v) => {
            const n = new URLSearchParams(params);
            n.set('kind', v);
            n.delete('period');
            n.delete('page');
            setParams(n, { replace: true });
          }}
          options={KINDS.map((k) => ({ value: k, label: t(`p8.kind.${k}` as MessageKey) }))}
        />
        {periods.data && !waiting && <PeriodPicker periods={periods.data} value={periodId} onChange={(v) => setF('period', v)} label={t('p8.plan.period')} testId="p8-plan-period" />}
        {!waiting && (
          <Select
            selectSize="sm"
            className="w-36"
            aria-label={t('p8.plan.status')}
            value={f('status')}
            onChange={(v) => setF('status', v)}
            placeholder={t('p8.allStatuses')}
            options={statusOptions}
            data-testid="p8-plan-status-filter"
          />
        )}
        {!mine && waitingCodes.length > 0 && (
          <Checkbox
            checked={waiting}
            onChange={(v) => setF('waiting', v ? '1' : '')}
            label={t('p10.plan.waitingOnly')}
            data-testid="p10-plan-waiting"
          />
        )}
        <SearchInput
          value={q}
          onChange={(v) => {
            setQ(v);
            setF('q', v);
          }}
          placeholder={t('p8.plan.search')}
          className="w-full sm:w-56"
        />
      </FilterBar>
      {!mine && (
        <div className="mb-3 grid gap-2 sm:grid-cols-2">
          <PersonSelect
            label={term.employee}
            value={f('owner') || null}
            name={ownerName}
            onChange={(id, n) => {
              setOwnerName(n);
              setF('owner', id ?? '');
            }}
            noneLabel={t('p8.everyone')}
            testId="p8-plan-owner"
          />
          <TerritorySelect
            label={t('p8.plan.node')}
            treeKey={REPORTING_TREE}
            value={f('node') || null}
            name={nodeName}
            onChange={(id, n) => {
              setNodeName(n);
              setF('node', id ?? '');
            }}
            noneLabel={t('p8.allLevels')}
            testId="p8-plan-node"
          />
        </div>
      )}
      {list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : periods.error && !periods.data ? (
        <ErrorState error={periods.error} onRetry={periods.reload} />
      ) : periods.data && !periodId && !waiting ? (
        <EmptyState icon={Route} title={t('p8.period.noneHere')} />
      ) : !list.data ? (
        <LoadingState />
      ) : list.data.rows.length === 0 ? (
        waiting ? (
          <EmptyState icon={Route} title={t('p10.plan.waitingNone')} description={t('p10.plan.waitingNoneHint')} />
        ) : (
          <EmptyState icon={Route} title={periodId ? t('p8.plan.empty') : t('p8.period.noneHere')} description={p.planCreate && !mine ? t('p8.plan.emptyHint') : undefined} />
        )
      ) : (
        <div data-testid="p8-plan-list">
          <DataTable
            rows={list.data.rows}
            columns={cols}
            rowKey={(r) => r.id}
            pageSize={100}
            sortMode="none"
            onRowClick={(r) => navigate(paths.plan(r.id))}
            rowLabel={(r) => t('p8.plan.open', { name: planSubject(r) })}
          />
          <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} />
        </div>
      )}
      {creating && <CreatePlanDialog kind={kind} periodId={periodId} onClose={() => setCreating(false)} onCreated={(id) => navigate(paths.plan(id))} />}
      {deciding && (
        <DecisionDialog
          approvalRequestId={deciding.row.pendingApproval ? deciding.row.approvalRequestId : null}
          direct={(comment) => plansApi.transition(deciding.row.id, { action: deciding.decision === 'APPROVE' ? 'approve' : 'reject', comment, version: deciding.row.version })}
          decision={deciding.decision}
          subject={`${planSubject(deciding.row)} · ${fmt.range(deciding.row.periodStart, deciding.row.periodEnd)}`}
          onClose={() => setDeciding(null)}
          onDone={list.reload}
        />
      )}
    </>
  );
}

/** New plan: kind, period, person (weekly / daily) or node (monthly), generated or empty (§11.1 POST /admin/plans). */
export function CreatePlanDialog({
  kind: initialKind,
  periodId: initialPeriod,
  ownerUserId,
  onClose,
  onCreated,
}: {
  kind: PlanKind;
  periodId: string;
  ownerUserId?: string;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const term = useTerm();
  const [kind, setKind] = useState<PlanKind>(initialKind);
  const periods = usePeriods(kind);
  const fmt = usePlanFormat();
  const [periodId, setPeriodId] = useState(initialPeriod);
  const [owner, setOwner] = useState<{ id: string | null; name: string | null }>({ id: ownerUserId ?? null, name: null });
  const [node, setNode] = useState<{ id: string | null; name: string | null }>({ id: null, name: null });
  const [generate, setGenerate] = useState(true);
  const [title, setTitle] = useState('');
  const key = useAttemptKey();
  const today = orgDayOf();
  const open = (periods.data ?? []).filter((x) => x.status === 'OPEN' && x.endDate >= today);
  const pid = open.some((x) => x.id === periodId) ? periodId : (open[0]?.id ?? '');
  const monthly = kind === 'MONTH';
  const missing = [!pid && t('p8.plan.period'), !monthly && !owner.id && term.employee, monthly && !node.id && t('p8.plan.node')].filter((x): x is string => Boolean(x));
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('p8.plan.new')}
      footer={
        <CreateFooter
          disabled={missing.length > 0}
          missing={missing}
          onCancel={onClose}
          onCreate={async () => {
            const body = {
              kind,
              periodId: pid,
              ...(monthly ? { nodeId: node.id! } : { ownerUserId: owner.id! }),
              ...(title.trim() ? { title: title.trim() } : {}),
              ...(kind === 'WEEK' && generate ? { generate: true } : {}),
            };
            const plan = await plansApi.create(body, key('plan.create', null, body));
            toast.success(t('p8.plan.created'));
            onCreated(plan.id);
          }}
        />
      }
    >
      <div className="space-y-3" data-testid="p8-plan-create">
        <Field label={t('p8.plan.kind')}>
          <Select value={kind} onChange={(v) => setKind(v as PlanKind)} options={KINDS.map((k) => ({ value: k, label: t(`p8.kind.${k}` as MessageKey) }))} data-testid="p8-create-kind" />
        </Field>
        <Field label={t('p8.plan.period')} required>
          <Select value={pid} onChange={setPeriodId} options={open.map((x) => ({ value: x.id, label: fmt.period(x.kind, x.startDate, x.endDate) }))} data-testid="p8-create-period" />
        </Field>
        {monthly ? (
          <TerritorySelect
            label={t('p8.plan.node')}
            treeKey={REPORTING_TREE}
            value={node.id}
            name={node.name}
            onChange={(id, name) => setNode({ id, name })}
            allowNone={false}
            testId="p8-create-node"
          />
        ) : (
          <>
            <PersonSelect label={term.employee} value={owner.id} name={owner.name} onChange={(id, name) => setOwner({ id, name })} allowNone={false} testId="p8-create-owner" />
            {kind === 'WEEK' && <Checkbox checked={generate} onChange={setGenerate} label={t('p8.plan.generate')} description={t('p8.plan.generateHint')} />}
          </>
        )}
        <Field label={t('p8.plan.title')} hint={t('p8.plan.titleHint')}>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} data-testid="p8-create-title" />
        </Field>
      </div>
    </Dialog>
  );
}

function CreateFooter({ disabled, missing, onCancel, onCreate }: { disabled: boolean; missing: string[]; onCancel: () => void; onCreate: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <div className="flex w-full flex-col items-end gap-2">
      <ActionError error={error} />
      {disabled && missing.length > 0 && <p className="text-xs text-ink-3">{t('p8.plan.missing', { fields: missing.join(', ') })}</p>}
      <div className="flex gap-2">
        <Button variant="ghost" onClick={onCancel} disabled={busy}>
          {t('common.cancel')}
        </Button>
        <Button
          variant="primary"
          loading={busy}
          disabled={disabled}
          data-testid="p8-create-confirm"
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              await onCreate();
            } catch (e) {
              setError(e);
            } finally {
              setBusy(false);
            }
          }}
        >
          {t('p8.plan.create')}
        </Button>
      </div>
    </div>
  );
}

function ChangeRequestList() {
  const p = useP8();
  const fmt = usePlanFormat();
  const me = useMyId();
  const [params, setParams] = useSearchParams();
  const [page, setPage] = useUrlPage();
  const status = params.get('crStatus') ?? 'PENDING';
  const list = usePaged((pg) => changeRequestsApi.list({ status: status || undefined, page: pg, pageSize: 25 }), [status], [page, setPage]);
  const [open, setOpen] = useState<ChangeRequest | null>(null);
  const [deciding, setDeciding] = useState<{ row: ChangeRequest; decision: 'APPROVE' | 'REJECT' } | null>(null);
  const [cancelling, setCancelling] = useState<ChangeRequest | null>(null);
  const key = useAttemptKey();
  const cols: Column<ChangeRequest>[] = useMemo(
    () => [
      { key: 'plan', header: t('p8.changes.plan'), cell: (r) => <span className="font-medium text-ink-1">{r.planTitle}</span> },
      { key: 'by', header: t('p8.changes.by'), cell: (r) => r.requestedByName ?? '—', hideBelow: 'md' },
      { key: 'reason', header: t('p8.changes.reason'), cell: (r) => r.reason },
      { key: 'diff', header: t('p8.changes.changes'), cell: (r) => tn('p8.changes.count', diffSize(r.diff)) },
      {
        key: 'status',
        header: t('p8.plan.status'),
        cell: (r) => (
          <Badge tone={r.status === 'APPROVED' ? 'green' : r.status === 'REJECTED' ? 'red' : r.status === 'PENDING' ? 'amber' : 'neutral'}>{t(`p8.crStatus.${r.status}` as MessageKey)}</Badge>
        ),
      },
      { key: 'at', header: t('p8.changes.at'), cell: (r) => fmt.dateTime(r.createdAt), hideBelow: 'lg' },
    ],
    [fmt],
  );
  const canDecide = (r: ChangeRequest) => p.changeApprove && r.status === 'PENDING' && r.requestedBy !== me && r.ownerUserId !== me;
  return (
    <>
      <FilterBar>
        <Select
          selectSize="sm"
          className="w-40"
          aria-label={t('p8.plan.status')}
          value={status}
          onChange={(v) => {
            const n = new URLSearchParams(params);
            n.set('crStatus', v);
            n.delete('page');
            setParams(n, { replace: true });
          }}
          placeholder={t('p8.allStatuses')}
          options={['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'].map((k) => ({ value: k, label: t(`p8.crStatus.${k}` as MessageKey) }))}
        />
      </FilterBar>
      {list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : list.data.rows.length === 0 ? (
        <EmptyState icon={GitPullRequest} title={t('p8.changes.empty')} description={t('p8.changes.emptyHint')} />
      ) : (
        <>
          <DataTable rows={list.data.rows} columns={cols} rowKey={(r) => r.id} pageSize={100} sortMode="none" onRowClick={setOpen} rowLabel={(r) => t('p8.changes.open', { name: r.planTitle })} />
          <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} />
        </>
      )}
      {open && (
        <ChangeDialog
          change={open}
          onClose={() => setOpen(null)}
          onDecide={
            canDecide(open)
              ? (decision) => {
                  setDeciding({ row: open, decision });
                  setOpen(null);
                }
              : undefined
          }
          onCancel={
            open.status === 'PENDING' && open.requestedBy === me
              ? () => {
                  setCancelling(open);
                  setOpen(null);
                }
              : undefined
          }
        />
      )}
      {deciding && (
        <DecisionDialog
          approvalRequestId={deciding.row.approvalRequestId}
          direct={(comment) => {
            const b = { decision: deciding.decision, version: deciding.row.version, ...(comment ? { comment } : {}) };
            return changeRequestsApi.decide(deciding.row.id, b, key('changeRequest.decide', deciding.row.id, b));
          }}
          decision={deciding.decision}
          subject={deciding.row.planTitle}
          onClose={() => setDeciding(null)}
          onDone={list.reload}
        />
      )}
      {cancelling && (
        <ReasonDialog
          open
          title={t('p8.changes.cancelTitle')}
          confirmLabel={t('p8.changes.cancel')}
          cancelLabel={t('p8.goBack')}
          tone="danger"
          minReason={0}
          onClose={() => setCancelling(null)}
          onConfirm={async (comment) => {
            const b = { version: cancelling.version, ...(comment ? { comment } : {}) };
            await changeRequestsApi.cancel(cancelling.id, b, key('changeRequest.cancel', cancelling.id, b));
            toast.success(t('p8.changes.cancelled'));
            setCancelling(null);
            list.reload();
          }}
        >
          <p className="text-sm text-ink-2">{t('p8.changes.cancelBody', { name: cancelling.planTitle })}</p>
        </ReasonDialog>
      )}
    </>
  );
}

/** One change request: reason, decision, and the diff named against the plan's items. */
export function ChangeDialog({ change, onClose, onDecide, onCancel }: { change: ChangeRequest; onClose: () => void; onDecide?: (d: 'APPROVE' | 'REJECT') => void; onCancel?: () => void }) {
  const plan = useAsync(() => plansApi.get(change.planId), [change.planId]);
  return (
    <Dialog
      open
      size="lg"
      onClose={onClose}
      title={t('p8.changes.title')}
      description={`${change.planTitle} · ${change.requestedByName ?? '—'}`}
      footer={
        <>
          {onCancel && (
            <Button variant="ghost" onClick={onCancel} data-testid="p8-cr-cancel">
              {t('p8.changes.cancel')}
            </Button>
          )}
          {onDecide ? (
            <>
              <Button variant="ghost" icon={X} onClick={() => onDecide('REJECT')} data-testid="p8-cr-reject">
                {t('p8.decide.reject')}
              </Button>
              <Button variant="primary" icon={Check} onClick={() => onDecide('APPROVE')} data-testid="p8-cr-approve">
                {t('p8.decide.approve')}
              </Button>
            </>
          ) : (
            <Button onClick={onClose}>{t('common.close')}</Button>
          )}
        </>
      }
    >
      <p className="mb-3 text-sm text-ink-2">
        {t('p8.changes.reason')}: {change.reason}
      </p>
      {change.decisionComment && <p className="mb-3 text-sm text-ink-2">{t('p8.changes.decisionComment', { text: change.decisionComment })}</p>}
      {change.approvalRequestId && change.status === 'PENDING' && <p className="mb-3 text-xs text-ink-3">{t('p8.plan.inInbox')}</p>}
      <DiffTable diff={change.diff} items={plan.data?.items} />
    </Dialog>
  );
}
