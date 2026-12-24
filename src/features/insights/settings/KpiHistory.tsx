/** Phase 11 §13.B3a: every version of a KPI, newest first — in force, planned or earlier, with who and why. */
import { History } from 'lucide-react';
import { t } from '@/i18n';
import { Badge, Drawer, EmptyState } from '@/components/ui';
import { useAsync } from '@/auth/hooks';
import { ErrorState, LoadingState } from '@/features/platform/ui';
import { kpiDefinitionsApi } from './api';
import type { KpiDefinition } from './schemas';
import { formulaWords, thresholdWords } from './kpiModel';
import type { KpiNames } from './kpiErrors';

export function KpiHistory({ row, names, today, dateTime, onClose }: { row: KpiDefinition; names: KpiNames; today: string; dateTime: (iso: string) => string; onClose: () => void }) {
  const res = useAsync(() => kpiDefinitionsApi.versions(row.code), [row.code, row.version]);
  const suffix = row.unit === 'PERCENT' ? t('insights.kpi.percentSuffix') : '';
  return (
    <Drawer open width="lg" onClose={onClose} title={t('insights.kpi.historyOf', { name: names.kpi(row.code) })} description={row.code}>
      {res.error && !res.data ? (
        <ErrorState error={res.error} onRetry={res.reload} compact />
      ) : !res.data ? (
        <LoadingState />
      ) : res.data.length === 0 ? (
        <EmptyState compact icon={History} title={t('insights.kpi.h.empty')} />
      ) : (
        <ol className="space-y-3" data-testid="kpi-history">
          {res.data.map((v) => {
            const state = v.inForce ? 'inForce' : v.effectiveFrom && v.effectiveFrom > today ? 'planned' : 'replaced';
            return (
              <li key={v.version} className="rounded-xl border border-line p-3" data-testid={`kpi-version-${v.version}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-ink-1">{t('insights.kpi.h.version', { version: v.version })}</span>
                  <span className="text-[13px] text-ink-3">{v.effectiveFrom ? t('insights.kpi.h.from', { date: names.date(v.effectiveFrom) }) : t('insights.kpi.h.noDate')}</span>
                  <Badge tone={state === 'inForce' ? 'green' : state === 'planned' ? 'blue' : 'neutral'}>{t(`insights.kpi.h.${state}`)}</Badge>
                  {v.release && <Badge tone="amber">{t('insights.kpi.h.byUpdate')}</Badge>}
                </div>
                <p className="mt-1 text-[13px] text-ink-2">{formulaWords(v.formula, row.unit, names.measure, names.kpi)}</p>
                <p className="text-xs text-ink-3">
                  {t('insights.kpi.h.judge', { direction: t(`insights.kpi.direction.${v.direction}`), thresholds: thresholdWords(v.thresholds, v.direction, suffix) })}
                </p>
                {v.changeNote && <p className="text-xs text-ink-3">{t('insights.kpi.h.note', { note: v.changeNote })}</p>}
                <p className="text-xs text-ink-4">
                  {v.actor ? t('insights.kpi.h.by', { name: v.actor.name, time: dateTime(v.createdAt) }) : t('insights.kpi.h.bySystem', { time: dateTime(v.createdAt) })}
                </p>
              </li>
            );
          })}
        </ol>
      )}
    </Drawer>
  );
}
