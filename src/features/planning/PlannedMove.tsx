/**
 * Planned moves (PHASE8_CONTRACT §11.9 P8-B4): a manager reassigns or reschedules still-PLANNED visits of a weekly /
 * daily plan — one {visit}, or every remaining one from today — with a reason, after a preview of what happens on the
 * receiving days (capacity, working day, open visits cancelled). `POST /admin/plans/:id/items/move` records each move
 * as a PLANNED_MOVE exception (history, carry-forward record, origin link); when an organization rule asks for
 * approval the exception stays OPEN with `approvalRequestId` and the move waits in the approvals inbox.
 */
import { useMemo, useState } from 'react';
import { t, tn } from '@/i18n';
import { useTerm } from '@/hooks';
import { useAsync } from '@/auth/hooks';
import { Callout, Dialog, Button, Field, Input, Select, Textarea } from '@/components/ui';
import { ActionError, FormErrors, useAttemptKey } from '@/features/platform/ui';

/** §13.B0: the new day is the request's `date`; the impact preview reads that day's week with query `from` / `to`. */
const DATE_PATHS = ['date', 'from', 'to'] as const;
import { MasterSelect, PersonSelect } from '@/features/orgcore/ui';
import { toast } from '@/store/toast';
import { orgDayOf } from '@/lib/time';
import { exceptionsApi, plansApi } from './api';
import { codeText, usePlanFormat } from './ui';
import { PLANNED_MOVE_ACTIONS, type PlanDetailWeb, type PlanItem, type PlanItemsMoveResult, type PlannedMoveAction } from './schemas';

/** Items whose move waits for approval: OPEN PLANNED_MOVE exceptions with an approval request (daily items by their weekly item). */
export function pendingMoveIds(plan: Pick<PlanDetailWeb, 'items'>, rows: readonly { planItemId: string | null; status: string; approvalRequestId: string | null }[]): Set<string> {
  const waiting = new Set(rows.filter((r) => r.status === 'OPEN' && r.approvalRequestId && r.planItemId).map((r) => r.planItemId!));
  return new Set(plan.items.filter((i) => waiting.has(i.id) || (i.sourceItemId !== null && waiting.has(i.sourceItemId))).map((i) => i.id));
}
/** What the server lets move: a VISIT still PLANNED, from today on, with no move waiting for approval. */
export function isMovable(i: Pick<PlanItem, 'itemType' | 'state' | 'date'>, today: string, pending: ReadonlySet<string> = new Set(), id?: string): boolean {
  return i.itemType === 'VISIT' && i.state === 'PLANNED' && i.date !== null && i.date >= today && !(id && pending.has(id));
}
/** The pending planned moves of a plan's owner in the plan's period (needs exception.record.view). */
export function usePendingMoves(plan: PlanDetailWeb, enabled: boolean) {
  const res = useAsync(
    enabled && plan.kind !== 'MONTH' && plan.ownerUserId
      ? () => exceptionsApi.list({ kind: 'PLANNED_MOVE', status: 'OPEN', userId: plan.ownerUserId!, from: plan.periodStart, to: plan.periodEnd, pageSize: 200 })
      : null,
    [plan.id, plan.version, enabled],
  );
  return useMemo(() => pendingMoveIds(plan, res.data?.rows ?? []), [plan, res.data]);
}

/** The day each item lands on (§11.9: RESCHEDULE → the date; REASSIGN → the date, else the item's day, today when past). */
export function landingDay(action: PlannedMoveAction, item: { date: string | null }, date: string, today: string): string {
  if (date) return date;
  if (action === 'RESCHEDULE') return '';
  return item.date && item.date >= today ? item.date : today;
}

type DayImpact = { date: string; adding: number; planned: number | null; max: number | null; working: boolean; reason: string | null; noPlan: boolean };
export type MovePreview = { days: DayImpact[]; visitsCancelled: number; laterWeek: boolean };
/**
 * Preview of the receiving days, read from the receiving person's weekly plan (§11.2 impact) — the server re-checks
 * everything. Items already on that day for the same person do not count twice.
 */
export async function previewMove(plan: PlanDetailWeb, items: readonly PlanItem[], input: { action: PlannedMoveAction; date: string; userId: string | null }, today: string): Promise<MovePreview> {
  const who = input.action === 'REASSIGN' ? input.userId : plan.ownerUserId;
  const byDay = new Map<string, number>();
  for (const i of items) {
    const d = landingDay(input.action, i, input.date, today);
    if (!d || (who === plan.ownerUserId && d === i.date)) continue;
    byDay.set(d, (byDay.get(d) ?? 0) + 1);
  }
  const days: DayImpact[] = [];
  const impacts = new Map<string, Awaited<ReturnType<typeof plansApi.impact>> | null>();
  for (const [date, adding] of [...byDay].sort(([a], [b]) => a.localeCompare(b))) {
    let impact: Awaited<ReturnType<typeof plansApi.impact>> | null = null;
    if (who) {
      const week = (await plansApi.list({ kind: 'WEEK', ownerUserId: who, from: date, to: date, pageSize: 5 })).rows.find((r) => r.statusCategory !== 'CANCELLED');
      if (week) {
        if (!impacts.has(week.id)) impacts.set(week.id, await plansApi.impact(week.id));
        impact = impacts.get(week.id) ?? null;
      }
    }
    const d = impact?.days.find((x) => x.date === date);
    days.push({ date, adding, planned: d ? d.planned + adding : null, max: d?.capacity ?? null, working: d ? d.working : true, reason: d?.reason ?? null, noPlan: !impact });
  }
  return {
    days,
    visitsCancelled: items.filter((i) => i.visitId && i.visitStatus !== null).length,
    laterWeek: [...byDay.keys()].some((d) => d > plan.periodEnd),
  };
}

export function PlannedMoveDialog({
  plan,
  items,
  onClose,
  onDone,
}: {
  plan: PlanDetailWeb;
  /** The {visits} to move; null = every remaining PLANNED visit from today (the server picks them). */
  items: PlanItem[] | null;
  onClose: () => void;
  onDone: (r: PlanItemsMoveResult) => void;
}) {
  const term = useTerm();
  const fmt = usePlanFormat();
  const today = orgDayOf();
  const moving = useMemo(() => items ?? plan.items.filter((i) => isMovable(i, today)), [items, plan.items, today]);
  const [action, setAction] = useState<PlannedMoveAction>('RESCHEDULE');
  const [date, setDate] = useState('');
  const [user, setUser] = useState<{ id: string | null; name: string | null }>({ id: null, name: null });
  const [reasonCode, setReasonCode] = useState<string | null>(null);
  const [remark, setRemark] = useState('');
  const [preview, setPreview] = useState<MovePreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [checked, setChecked] = useState(false);
  const key = useAttemptKey();
  const reason = reasonCode ?? (remark.trim() || null);
  const problems = {
    date: action === 'RESCHEDULE' && !date ? t('err.field.REQUIRED.move.date') : date && date < today ? t('err.field.PAST_DAY') : null,
    userId: action === 'REASSIGN' && !user.id ? t('err.field.REQUIRED.move.userId', { employee: term.employee }) : null,
    reason: !reason ? t('err.field.REQUIRED.move.reason') : null,
  };
  const invalid = Boolean(problems.date || problems.userId || problems.reason);
  const changed = () => setPreview(null);
  const doPreview = async () => {
    if (invalid) return setChecked(true);
    setBusy(true);
    setError(null);
    try {
      setPreview(await previewMove(plan, moving, { action, date, userId: user.id }, today));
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
      const body = {
        version: plan.version,
        action,
        ...(items ? { itemIds: items.map((i) => i.id) } : {}),
        ...(date ? { date } : {}),
        ...(action === 'REASSIGN' && user.id ? { userId: user.id } : {}),
        reason: reason!,
        ...(remark.trim() && reasonCode ? { remark: remark.trim() } : {}),
      };
      const r = await plansApi.moveItems(plan.id, body, key('plan.moveItems', plan.id, body));
      const waiting = r.moved.filter((x) => x.status === 'OPEN' && x.approvalRequestId).length;
      if (waiting) toast.info(tn('p8.move.waiting', waiting));
      else toast.success(tn('p8.move.done', r.moved.length));
      onDone(r);
      onClose();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const whole = items === null;
  const title = whole ? t('p8.move.titleAll') : items.length === 1 ? t('p8.move.titleOne', { name: items[0].customerName ?? items[0].title ?? '—' }) : tn('p8.move.titleN', items.length);
  return (
    <FormErrors error={error}>
    <Dialog
      open
      size="md"
      onClose={() => !busy && onClose()}
      title={title}
      description={t('p8.move.hint')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          {!preview ? (
            <Button variant="primary" loading={busy} onClick={() => void doPreview()} data-testid="p8-move-preview">
              {t('p8.exc.preview')}
            </Button>
          ) : (
            <Button variant="primary" loading={busy} onClick={() => void run()} data-testid="p8-move-confirm">
              {codeText('p8.move.action', action)}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-3" data-testid="p8-move-planned">
        <p className="text-[13px] text-ink-2" data-testid="p8-move-count">
          {whole ? tn('p8.move.remaining', moving.length, { from: fmt.date(today) }) : tn('p8.move.selected', moving.length)}
        </p>
        {moving.length > 1 && (
          <ul className="max-h-28 overflow-y-auto rounded border border-line p-2 text-[13px] text-ink-2" tabIndex={0} aria-label={t('p8.move.list')}>
            {moving.map((i) => (
              <li key={i.id}>
                {i.customerName ?? i.title ?? '—'} · {i.date ? fmt.date(i.date) : '—'}
              </li>
            ))}
          </ul>
        )}
        <Field label={t('p8.move.how')} required>
          <Select
            value={action}
            onChange={(v) => {
              setAction(v as PlannedMoveAction);
              changed();
            }}
            options={PLANNED_MOVE_ACTIONS.map((a) => ({ value: a, label: codeText('p8.move.action', a) }))}
            data-testid="p8-move-action"
          />
        </Field>
        {action === 'REASSIGN' && (
          <PersonSelect
            label={t('p8.exc.newUser', { employee: term.employee })}
            value={user.id}
            name={user.name}
            exclude={plan.ownerUserId ? [plan.ownerUserId] : []}
            allowNone={false}
            error={checked ? problems.userId : null}
            onChange={(id, name) => {
              setUser({ id, name });
              changed();
            }}
            testId="p8-move-user"
          />
        )}
        <Field label={action === 'REASSIGN' ? t('p8.exc.newDateOptional') : t('p8.exc.newDate')} required={action === 'RESCHEDULE'} error={checked ? problems.date : null} path={DATE_PATHS}>
          <Input
            type="date"
            min={today}
            value={date}
            invalid={checked && Boolean(problems.date)}
            onChange={(e) => {
              setDate(e.target.value);
              changed();
            }}
            data-testid="p8-move-date"
          />
        </Field>
        <MasterSelect
          listKey="missed_reason"
          label={t('p8.exc.reasonCode')}
          required={!remark.trim()}
          value={reasonCode}
          error={checked ? problems.reason : null}
          onChange={(v) => {
            setReasonCode(v);
            changed();
          }}
        />
        <Field label={t('p8.exc.remark')} hint={t('p8.exc.reasonOrRemark')}>
          <Textarea
            rows={2}
            maxLength={500}
            value={remark}
            onChange={(e) => {
              setRemark(e.target.value);
              changed();
            }}
            data-testid="p8-move-remark"
          />
        </Field>
        {preview && <MovePreviewView preview={preview} who={action === 'REASSIGN' ? (user.name ?? '—') : (plan.ownerName ?? '—')} />}
        <ActionError error={error} />
      </div>
    </Dialog>
    </FormErrors>
  );
}

function MovePreviewView({ preview, who }: { preview: MovePreview; who: string }) {
  const fmt = usePlanFormat();
  return (
    <div className="rounded-lg border border-line p-3 text-[13px]" data-testid="p8-move-impact">
      <h3 className="mb-1 font-semibold text-ink-1">{t('p8.exc.impactTitle')}</h3>
      <ul className="list-disc space-y-1 pl-5">
        {preview.days.length === 0 && <li>{t('p8.move.sameDays')}</li>}
        {preview.days.map((d) => {
          const over = d.planned !== null && d.max !== null && d.planned > d.max;
          return (
            <li key={d.date} className={over ? 'text-red-700' : !d.working ? 'text-amber-800' : ''} data-testid="p8-move-impact-day">
              {tn('p8.move.impactDay', d.adding, { date: fmt.date(d.date), who })}
              {d.planned !== null && d.max !== null && ` ${t('p8.move.impactLoad', { n: d.planned, max: d.max })}`}
              {!d.working && ` ${t('p8.exc.impactNonWorking', { what: codeText('p8.blocked', d.reason ?? 'NOT_WORKING_DAY') })}`}
              {d.noPlan && ` ${t('p8.exc.impactNoWeek')}`}
            </li>
          );
        })}
        {preview.visitsCancelled > 0 && <li>{tn('p8.move.impactCancels', preview.visitsCancelled)}</li>}
      </ul>
      <Callout tone="info" className="mt-2">
        <span data-testid="p8-move-approval-note">{preview.laterWeek ? t('p8.move.approvalLater') : t('p8.move.approvalMaybe')}</span>
      </Callout>
    </div>
  );
}
