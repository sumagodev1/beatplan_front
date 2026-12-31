/**
 * Phase 11 W2 (§3.3): the period of a dashboard, kept in the URL (`period`, or `from` / `to`) so a link or a reload shows
 * the same figures. Default: this week. `days` are the dates the choice covers today on the organization's calendar,
 * for the widgets that still count in the browser.
 */
import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { orgDayOf } from '@/lib/time';
import { periodFromSearch, periodToSearch, presetDays } from '../period';
import type { Period, PeriodPreset } from '../types';
import { useInsightFormat } from '../useInsightFormat';

const DEFAULT_PERIOD: Period = { preset: 'THIS_WEEK' };

/** `preset`: the period a dashboard starts with (its layout says so), when the address names none. */
export function useDashboardPeriod(preset?: PeriodPreset) {
  const [search, setSearch] = useSearchParams();
  const fmt = useInsightFormat();
  const period = useMemo(() => periodFromSearch(search, preset ? { preset } : DEFAULT_PERIOD), [search, preset]);
  const setPeriod = useCallback((p: Period) => setSearch((s) => periodToSearch(p, new URLSearchParams(s)), { replace: true }), [setSearch]);
  const days = 'preset' in period ? presetDays(period.preset, orgDayOf(), fmt.weekStart) : 'from' in period ? { from: period.from, to: period.to } : presetDays('THIS_WEEK', orgDayOf(), fmt.weekStart);
  return { period, setPeriod, days };
}
