/**
 * Review of 83b947a M3: a leave request decided in the approvals inbox (rule `leave_manager`) has no form; the approver
 * sees the request's snapshot (server LeaveService.request → record.data): type, days, the balance available and after
 * this request, the parts of a balance that counts days not posted yet, the planned visits on those days — all as at
 * the time of the request.
 */
import { z } from 'zod';
import { t, tn } from '@/i18n';
import { useMaster } from '@/features/orgcore/ui';
import { ExpectedParts } from './Leave';
import { leaveBalancePartSchema } from './schemas';
import { useFieldFormat } from './ui';

const num = z
  .number()
  .nullish()
  .transform((v) => v ?? null);
const leaveSnapshotSchema = z
  .object({
    typeCode: z.string().nullish(),
    fromDate: z.string().nullish(),
    toDate: z.string().nullish(),
    days: num,
    balanceAvailable: num,
    balanceAfter: num,
    balanceExpected: z.boolean().nullish(),
    balanceParts: z.array(leaveBalancePartSchema).nullish(),
    /** §13.L1 (server 82ebd02): absent from older snapshots. */
    yearStartMonth: z.number().int().min(1).max(12).nullish(),
    plannedVisits: num,
  })
  .loose();

export function LeaveRequestSnapshot({ data }: { data: Record<string, unknown> }) {
  const fmt = useFieldFormat();
  const types = useMaster('leave_type');
  const r = leaveSnapshotSchema.safeParse(data);
  if (!r.success) return <p className="text-sm text-ink-3">{t('ai.noForm')}</p>;
  const d = r.data;
  return (
    <div className="space-y-1.5 text-sm" data-testid="ai-leave-snapshot">
      <p className="text-xs text-ink-3">{t('p11.leaveSnap.asOf')}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {d.typeCode && (
          <>
            <dt className="text-ink-3">{t('p9.leave.type')}</dt>
            <dd>{types.label(d.typeCode)}</dd>
          </>
        )}
        {d.fromDate && d.toDate && (
          <>
            <dt className="text-ink-3">{t('p11.leaveSnap.when')}</dt>
            <dd>
              {fmt.range(d.fromDate, d.toDate)}
              {d.days !== null && ` · ${tn('p9.leave.daysN', d.days, { n: fmt.num(d.days) })}`}
            </dd>
          </>
        )}
        {d.balanceAvailable !== null && (
          <>
            <dt className="text-ink-3">{t('p9.leave.available')}</dt>
            <dd data-testid="ai-leave-available">{fmt.num(d.balanceAvailable)}</dd>
          </>
        )}
        {d.balanceAfter !== null && (
          <>
            <dt className="text-ink-3">{t('p11.leaveSnap.after')}</dt>
            <dd data-testid="ai-leave-after" className={d.balanceAfter < 0 ? 'font-medium text-red-700' : undefined}>
              {fmt.num(d.balanceAfter)}
            </dd>
          </>
        )}
      </dl>
      <ExpectedParts parts={d.balanceParts} expected={d.balanceExpected === true} typeCode={d.typeCode} startMonth={d.yearStartMonth} testId="ai-leave-expected" after />
      {d.plannedVisits ? <p className="text-amber-900">{tn('p9.leave.impactHint', d.plannedVisits)}</p> : null}
    </div>
  );
}
