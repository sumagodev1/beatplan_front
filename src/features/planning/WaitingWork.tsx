/**
 * §11.10 — moved work never disappears: work reassigned / rescheduled / carried to someone with no live weekly plan
 * for that week is a carry-forward record still waiting (`GET /admin/carry-forwards?waiting=true`). It joins the
 * person's weekly plan when that plan is created (or by the daily job / on approval for a plan being prepared).
 *
 * - `WaitingForPlan`: the exceptions view "Waiting for a plan" — what waits, for whom, from whom; a planner creates the
 *   person's weekly plan for that week (the work is taken in at once), then can reassign it from the plan builder.
 * - `WaitingCallout`: in the builder of a weekly plan, work moved to its owner and still waiting for it.
 */
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { CalendarPlus, Hourglass, UserRoundCog } from 'lucide-react';
import { t, tn } from '@/i18n';
import { ApiError } from '@/api/errors';
import { useAsync } from '@/auth/hooks';
import { useTerm } from '@/hooks';
import { Badge, Button, Callout, DataTable, EmptyState, type Column } from '@/components/ui';
import { LoadingState, Pager, usePaged } from '@/features/platform/ui';
import { errorMessage } from '@/features/platform/errors';
import { PersonSelect } from '@/features/orgcore/ui';
import { toast } from '@/store/toast';
import { ReassignCarryDialog } from '@/features/fieldwork/ReassignCarry';
import { exceptionsApi, plansApi } from './api';
import { useP8Paths } from './paths';
import { ErrorState } from './states';
import type { CarryRecord, PlanDetailWeb } from './schemas';
import { codeText, usePlanFormat, useP8 } from './ui';

/** Moved-work decision in words (RESCHEDULE / REASSIGN / CARRY_FORWARD). */
export const decisionText = (d: string) => codeText('p8.waiting.decision', d);

/** Creates the receiver's weekly plan for the waiting work's week (the server takes the waiting work in at creation). */
export function useCreateWeekFor() {
  const navigate = useNavigate();
  const paths = useP8Paths();
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (r: CarryRecord, onDone?: () => void) => {
    setBusy(r.id);
    try {
      const plan = await plansApi.create({ kind: 'WEEK', date: r.newDate, ownerUserId: r.newUserId });
      toast.success(t('p8.waiting.created', { name: r.newUserName ?? '—' }));
      onDone?.();
      navigate(paths.plan(plan.id));
    } catch (e) {
      // A plan of that week exists (still being prepared / waiting for approval): the work joins it — open it.
      const existing = e instanceof ApiError && e.code === 'DUPLICATE' ? (e.details as { existingId?: string } | undefined)?.existingId : undefined;
      if (existing) navigate(paths.plan(existing));
      else toast.failed(e, errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  return { busy, run };
}

export function WaitingForPlan() {
  const p = useP8();
  const term = useTerm();
  const fmt = usePlanFormat();
  const [user, setUser] = useState<{ id: string | null; name: string | null }>({ id: null, name: null });
  const list = usePaged((pg) => exceptionsApi.carryForwards({ waiting: true, userId: user.id ?? undefined, page: pg, pageSize: 25 }), [user.id]);
  const create = useCreateWeekFor();
  const [moving, setMoving] = useState<CarryRecord | null>(null);
  const cols: Column<CarryRecord>[] = [
    { key: 'due', header: t('p8.waiting.due'), cell: (r) => fmt.date(r.newDate) },
    { key: 'for', header: t('p8.waiting.for', { employee: term.employee }), cell: (r) => r.newUserName ?? '—' },
    { key: 'customer', header: term.customer, cell: (r) => r.customerName ?? '—' },
    {
      key: 'from',
      header: t('p8.waiting.from'),
      hideBelow: 'md',
      cell: (r) => t('p8.waiting.fromCell', { name: r.originalUserName ?? '—', date: fmt.date(r.originalDate) }),
    },
    { key: 'how', header: t('p8.waiting.how'), hideBelow: 'md', cell: (r) => <Badge tone="violet">{decisionText(r.decision)}</Badge> },
    {
      key: 'act',
      header: <span className="sr-only">{t('p8.waiting.actions')}</span>,
      align: 'right',
      cell: (r) => (
        <span className="flex justify-end gap-1">
          {r.pendingRequestId && (
            <span className="self-center text-xs font-medium text-amber-800" data-testid="p9-carry-pending">
              {r.pendingAction?.date ? t('p9.carry.awaitingOn', { date: fmt.date(r.pendingAction.date) }) : t('p9.carry.awaiting')}
            </span>
          )}
          {p.exceptionAction && !r.pendingRequestId && (
            <Button
              size="sm"
              variant="ghost"
              icon={UserRoundCog}
              disabled={create.busy !== null}
              onClick={(e) => {
                e.stopPropagation();
                setMoving(r);
              }}
              aria-label={t('p9.carry.reassignFor', { name: r.newUserName ?? '—', customer: r.customerName ?? '—' })}
              data-testid="p9-carry-reassign"
            >
              {t('p9.carry.reassign')}
            </Button>
          )}
          {p.planCreate && (
          <Button
            size="sm"
            variant="secondary"
            icon={CalendarPlus}
            loading={create.busy === r.id}
            disabled={create.busy !== null}
            onClick={(e) => {
              e.stopPropagation();
              void create.run(r, list.reload);
            }}
            aria-label={t('p8.waiting.createFor', { name: r.newUserName ?? '—' })}
            data-testid="p8-waiting-create"
          >
            {t('p8.waiting.create')}
          </Button>
          )}
        </span>
      ),
    },
  ];
  return (
    <div data-testid="p8-waiting">
      <Callout tone="info" className="mb-3">
        {t('p8.waiting.hint')}
      </Callout>
      <div className="mb-3 max-w-xl">
        <PersonSelect label={term.employee} value={user.id} name={user.name} onChange={(id, name) => setUser({ id, name })} noneLabel={t('p8.everyone')} testId="p8-waiting-user" />
      </div>
      {list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : list.data.rows.length === 0 ? (
        <EmptyState icon={Hourglass} title={t('p8.waiting.empty')} description={t('p8.waiting.emptyHint')} />
      ) : (
        <>
          <DataTable rows={list.data.rows} columns={cols} rowKey={(r) => r.id} pageSize={100} sortMode="none" />
          <Pager page={list.page} pageSize={list.data.pageSize} total={list.data.total} hasMore={list.data.hasMore} onPage={list.setPage} />
        </>
      )}
      {moving && (
        <ReassignCarryDialog
          record={moving}
          onClose={() => setMoving(null)}
          onDone={() => {
            setMoving(null);
            list.reload();
          }}
        />
      )}
    </div>
  );
}

/** Work moved to this weekly plan's owner and still waiting for a plan of this week (or earlier, rolled forward). */
export function waitingForPlan(plan: Pick<PlanDetailWeb, 'kind' | 'ownerUserId' | 'periodEnd'>, rows: readonly CarryRecord[]): CarryRecord[] {
  if (plan.kind !== 'WEEK' || !plan.ownerUserId) return [];
  return rows.filter((r) => r.toItemId === null && r.newUserId === plan.ownerUserId && r.newDate <= plan.periodEnd);
}

export function WaitingCallout({ plan }: { plan: PlanDetailWeb }) {
  const p = useP8();
  const fmt = usePlanFormat();
  const paths = useP8Paths();
  const enabled = plan.kind === 'WEEK' && Boolean(plan.ownerUserId) && (p.exceptionView || p.planView);
  const res = useAsync(enabled ? () => exceptionsApi.carryForwards({ waiting: true, userId: plan.ownerUserId!, page: 1, pageSize: 100 }) : null, [plan.id, plan.version, enabled]);
  const rows = waitingForPlan(plan, res.data?.rows ?? []);
  if (!rows.length) return null;
  return (
    <Callout tone="warning" className="mb-3" title={tn('p8.waiting.builderTitle', rows.length, { name: plan.ownerName ?? '—' })}>
      <div data-testid="p8-builder-waiting">
        <ul className="list-disc space-y-0.5 pl-5 text-[13px]">
          {rows.slice(0, 5).map((r) => (
            <li key={r.id}>{t('p8.waiting.builderRow', { customer: r.customerName ?? '—', date: fmt.date(r.newDate), from: r.originalUserName ?? '—', how: decisionText(r.decision) })}</li>
          ))}
        </ul>
        <p className="mt-1 text-[13px]">
          {t('p8.waiting.builderHint')}{' '}
          {p.exceptionView && (
            <Link to={`${paths.exceptions}?view=waiting`} className="font-medium text-brand-700 hover:underline" data-testid="p8-builder-waiting-link">
              {t('p8.waiting.viewAll')}
            </Link>
          )}
        </p>
      </div>
    </Callout>
  );
}
