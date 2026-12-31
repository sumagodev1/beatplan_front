/**
 * Phase 11 W1: one KPI tile with every state of §8.2a (v2.1). The tile shows what the server sent and calculates
 * nothing; it only shortens the figure by §2.2a.
 *
 * - value: label, figure (tile rule), base "12 of 19", level (GOOD / WARN / LOW from the server, icon + word, never
 *   colour alone), change to the period before (points for PERCENT, % otherwise; coloured by `direction`), "Before: …";
 * - no base / retention / building: "—" and the reason in words, no arrow;
 * - omitted (PERMISSION, MODULE, SCOPE, …): the tile is left out without a message (§8.2a);
 * - calculating: a skeleton of the same size while the answer is on its way;
 * - changed after closure: the closed figure, and "Now … after late data" (v2.3: `current` without
 *   `changedSinceClosure`, e.g. pending visits, adds no line); a week closed before closed figures were kept
 *   (`closedValueAvailable: false`) says the figure is today's;
 * - a score without a value (v2.3) names the parts that are missing (`missingComponents`, labels from the server);
 * - definition changed: which definition the whole period was counted with;
 * - (v2.5, §2.8b) `SCOPE`: "—" and "only people you can't see here had a value"; `PARTIAL` (target of a node): "—",
 *   no level or arrow, the actual and the target as sent; `hiddenPeople`: the people left out are said beside the
 *   value; a reason this web does not know: "not available" (never a broken tile).
 * `restated` and `building` of the answer are said once above the tiles (InsightNotes), not on every tile.
 */
import { ArrowDownRight, ArrowUpRight, CircleAlert, CircleCheck, CircleMinus } from 'lucide-react';
import type { ReactNode } from 'react';
import { t } from '@/i18n';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui';
import { changeView, formatBase, formatFull, formatTile, reasonText } from './kpiFormat';
import type { KpiLevel, KpiValue, OmitReason } from './types';
import { useInsightFormat } from './useInsightFormat';

const LEVEL: Record<KpiLevel, { tone: 'green' | 'amber' | 'red'; icon: ReactNode; key: 'insights.level.GOOD' | 'insights.level.WARN' | 'insights.level.LOW' }> = {
  GOOD: { tone: 'green', icon: <CircleCheck size={12} aria-hidden />, key: 'insights.level.GOOD' },
  WARN: { tone: 'amber', icon: <CircleMinus size={12} aria-hidden />, key: 'insights.level.WARN' },
  LOW: { tone: 'red', icon: <CircleAlert size={12} aria-hidden />, key: 'insights.level.LOW' },
};

export interface KpiTileProps {
  /** The figure; undefined while it is being calculated (with `loading`). */
  value?: KpiValue;
  /** The KPI is in `omitted` of the answer: the tile is left out. */
  omitted?: OmitReason;
  loading?: boolean;
  /** The answer's currency (`KpiValues.currency`). */
  currency?: string;
  className?: string;
}

export function KpiTile({ value: kv, omitted, loading, currency, className }: KpiTileProps) {
  const fmt = useInsightFormat();
  if (omitted) return null;
  if (loading || !kv) {
    return (
      <div data-testid="kpi-tile-loading" aria-busy="true" className={cn('flex min-w-0 flex-col gap-2 rounded-2xl bg-mint p-4 ring-1 ring-mint-strong ring-inset', className)}>
        <span className="sr-only">{t('insights.calculating')}</span>
        <span className="h-3.5 w-24 animate-pulse rounded bg-mint-strong" aria-hidden />
        <span className="h-7 w-20 animate-pulse rounded bg-mint-strong" aria-hidden />
        <span className="h-3 w-28 animate-pulse rounded bg-mint-strong" aria-hidden />
      </div>
    );
  }
  const missing = kv.value === null;
  const change = missing ? null : changeView(kv, currency);
  // v2.5 PARTIAL (target of a node with people the caller can't see): actual and target are shown, never a percentage
  // made from them here; every other missing value shows no base.
  const base = !missing || kv.reason === 'PARTIAL' ? formatBase(kv.numerator, kv.denominator) : null;
  const level = !missing && kv.level ? LEVEL[kv.level] : null;
  return (
    <div data-testid={`kpi-tile-${kv.code}`} data-state={missing ? kv.reason : 'VALUE'} className={cn('flex min-w-0 flex-col rounded-2xl bg-mint p-4 ring-1 ring-mint-strong ring-inset', className)}>
      <div className="flex items-start justify-between gap-2">
        <span className="min-w-0 text-[13px] font-medium text-ink-2">{kv.label}</span>
        {level && (
          <Badge tone={level.tone} icon={level.icon} className="shrink-0">
            {t(level.key)}
          </Badge>
        )}
      </div>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
        {/* proportional figures on a standalone value (dataviz); the full figure for screen readers */}
        <span className="text-2xl leading-8 font-semibold tracking-tight text-ink" aria-hidden>
          {formatTile(kv.value, kv.unit, currency)}
        </span>
        <span className="sr-only" data-testid="kpi-tile-full">
          {missing ? reasonText(kv) : formatFull(kv.value, kv.unit, currency)}
        </span>
        {change?.text && (
          <span
            data-testid="kpi-tile-change"
            className={cn('inline-flex items-center text-xs font-medium', change.tone === 'good' ? 'text-emerald-700' : change.tone === 'bad' ? 'text-red-700' : 'text-ink-2')}
          >
            {change.arrow === 'up' ? <ArrowUpRight size={13} aria-hidden /> : change.arrow === 'down' ? <ArrowDownRight size={13} aria-hidden /> : null}
            {change.text}
          </span>
        )}
      </div>
      {missing ? (
        <>
          <p data-testid="kpi-tile-reason" className="mt-0.5 text-xs text-ink-2" aria-hidden>
            {reasonText(kv)}
          </p>
          {base && (
            <p data-testid="kpi-tile-base" className="mt-0.5 text-xs text-ink-2">
              {base}
            </p>
          )}
        </>
      ) : (
        <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-ink-2">
          {base && <span data-testid="kpi-tile-base">{base}</span>}
          {/* no figure before: the server's reason in words instead of "Before: —" (B5 previousReason) */}
          {kv.previous === null && kv.previousReason && kv.previousReason !== 'WEB_ONLY' ? (
            <span data-testid="kpi-tile-no-previous">{t('insights.noPrevious', { why: reasonText({ reason: kv.previousReason }) })}</span>
          ) : (
            change?.previous && <span data-testid="kpi-tile-previous">{change.previous}</span>
          )}
        </div>
      )}
      {kv.hiddenPeople && (
        <p data-testid="kpi-tile-hidden-people" className="mt-1 text-xs text-ink-3">
          {t('insights.hiddenPeopleGps')}
        </p>
      )}
      {kv.changedSinceClosure && kv.current !== undefined && (
        <p data-testid="kpi-tile-after-closure" className="mt-1 text-xs text-ink-2">
          {t('insights.changedAfterClosure', { value: formatTile(kv.current, kv.unit, currency) })}
        </p>
      )}
      {kv.closedValueAvailable === false && (
        <p data-testid="kpi-tile-live-only" className="mt-1 text-xs text-ink-3">
          {t('insights.closedNotKept')}
        </p>
      )}
      {kv.definitionChanged && (
        <p data-testid="kpi-tile-definition" className="mt-1 text-xs text-ink-3">
          {t('insights.definitionChanged', { date: fmt.date(kv.definitionChanged.from), version: String(kv.definitionChanged.version) })}
        </p>
      )}
    </div>
  );
}
