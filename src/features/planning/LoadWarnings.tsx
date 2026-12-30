/**
 * P11-C50: what a submitted plan goes beyond only because of work others put into it (hand-over, reassignment) — never
 * a refusal; the approver sees it above the decision buttons and everyone in the plan's history. CAPACITY_EXCEEDED:
 * the day's visits, the limit and the visits others gave; DUPLICATE_VISIT: the customers planned more than once; a code
 * this web does not know yet gets a general sentence. EXCEEDS_PARENT (P11-C75): a month above its approved commitment
 * that the plan or change did not make worse (a refused change is a 409 instead).
 */
import { z } from 'zod';
import { AlertTriangle } from 'lucide-react';
import { getLocale, t, tn } from '@/i18n';
import { Callout } from '@/components/ui';
import { planLoadWarningSchema, type PlanLoadWarning } from './schemas';
import { usePlanFormat, type PlanFormat } from './ui';

/** Customers named one by one up to this many; more as "and {n} more". */
export const WARN_NAMES_LISTED = 5;

const names = (w: PlanLoadWarning) => {
  const all = w.customers.map((c) => c.name || t('p11.planWarn.unnamed'));
  const shown = all.slice(0, WARN_NAMES_LISTED).join(', ');
  return all.length > WARN_NAMES_LISTED ? t('p11.planWarn.more', { names: shown, n: all.length - WARN_NAMES_LISTED }) : shown;
};

const monthName = (first: string, fmt: Pick<PlanFormat, 'date'>) => {
  try {
    return new Intl.DateTimeFormat(getLocale(), { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${first}T00:00:00Z`));
  } catch {
    return fmt.date(first);
  }
};

/** One line per warning, in the order the server sent them (by day). */
export function planWarningLines(ws: readonly PlanLoadWarning[], fmt: Pick<PlanFormat, 'date' | 'num'>): string[] {
  return ws.map((w) => {
    const date = w.date ? fmt.date(w.date) : '';
    if (w.code === 'CAPACITY_EXCEEDED' && w.planned !== null && w.max !== null)
      return w.customers.length
        ? tn('p11.planWarn.CAPACITY_EXCEEDED', w.customers.length, { date, planned: fmt.num(w.planned), max: fmt.num(w.max), names: names(w) })
        : t('p11.planWarn.CAPACITY_EXCEEDED.none', { date, planned: fmt.num(w.planned), max: fmt.num(w.max) });
    if (w.code === 'DUPLICATE_VISIT' && w.customers.length) return t('p11.planWarn.DUPLICATE_VISIT', { date, names: names(w) });
    // P11-C75: a month beyond its approved commitment that this plan or change did not make worse; `date` = its first day
    if (w.code === 'EXCEEDS_PARENT' && w.date && w.planned !== null && w.max !== null) {
      const month = monthName(w.date, fmt);
      return w.customers.length
        ? tn('p11.planWarn.EXCEEDS_PARENT', w.customers.length, { month, planned: fmt.num(w.planned), max: fmt.num(w.max), names: names(w) })
        : t('p11.planWarn.EXCEEDS_PARENT.none', { month, planned: fmt.num(w.planned), max: fmt.num(w.max) });
    }
    return date ? t('p11.planWarn.unknown', { date, code: w.code }) : t('p11.planWarn.unknownNoDate', { code: w.code });
  });
}

/** `record.data.warnings` of a plan approval request, when it is there and readable. */
export function loadWarningsOf(data: unknown): PlanLoadWarning[] {
  const raw = data && typeof data === 'object' ? (data as { warnings?: unknown }).warnings : undefined;
  const r = z.array(planLoadWarningSchema).safeParse(raw);
  return r.success ? r.data : [];
}

/** The approver's view: a warning callout, nothing when there are no warnings. */
export function PlanLoadWarnings({ warnings, testId = 'plan-load-warnings' }: { warnings: readonly PlanLoadWarning[]; testId?: string }) {
  const fmt = usePlanFormat();
  if (!warnings.length) return null;
  return (
    <Callout tone="warning" icon={AlertTriangle} title={t('p11.planWarn.title')}>
      <p className="mb-1 text-xs">{t('p11.planWarn.hint')}</p>
      <ul className="list-disc space-y-0.5 pl-5" data-testid={testId}>
        {planWarningLines(warnings, fmt).map((line, i) => (
          <li key={i}>{line}</li>
        ))}
      </ul>
    </Callout>
  );
}
