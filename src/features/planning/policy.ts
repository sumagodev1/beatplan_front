/**
 * Display and preview rules of the Phase 8 screens that must match the server and the mobile app (code review H1,
 * M1, M9). Business rules stay on the server: these values only decide how the web previews and colours, and every
 * one of them is overridden by what the server sends (impact `policy`, exception `policy`, KPI metadata).
 */
import type { Tone } from '@/types';

/** Of a KPI as `GET /kpis` sends it: its direction and colour limits; `thresholds` null = the organization shows no colours. */
export type KpiLimits = { code: string; direction: 'UP' | 'DOWN' | 'NONE'; thresholds: { good: number; warn: number } | null };
export type AchievementRule = { limits: KpiLimits['thresholds']; lowerIsBetter: boolean };
/** Only while the server has sent no limits (the KPI is switched off, or the list has not arrived); the seed has the same. */
const LIMITS_UNKNOWN = { good: 100, warn: 75 } as const;
const ACHIEVEMENT_KPI = 'target_achievement_pct';

/** The colours of an achievement: the limits of the KPI "Target achievement", the direction of the KPI the target is set for. */
export function achievementRule(kpis: readonly KpiLimits[] | undefined, kpiKey: string | null | undefined): AchievementRule {
  const achievement = kpis?.find((k) => k.code === ACHIEVEMENT_KPI);
  return { limits: achievement ? achievement.thresholds : LIMITS_UNKNOWN, lowerIsBetter: !!kpiKey && kpis?.find((k) => k.code === kpiKey)?.direction === 'DOWN' };
}
/**
 * At or above `good` green, at or above `warn` amber, else red. Where lower is better 100 % is the most that is allowed,
 * so the limits count from the other side: 75 becomes 125. But above 100 the target is missed, so never green there
 * (the server's `judgeOf`, P11-B220).
 */
export function achievementTone(pct: number, rule: AchievementRule = achievementRule(undefined, null)): Tone {
  if (!rule.limits) return 'neutral';
  const reached = (limit: number) => (rule.lowerIsBetter ? pct <= 200 - limit : pct >= limit);
  const kept = !rule.lowerIsBetter || pct <= 100;
  return kept && reached(rule.limits.good) ? 'green' : reached(rule.limits.warn) ? 'amber' : 'red';
}

/** The server's own judgement, where an answer has one (`direction`, `level`, P11-B220); without limits it has no level. */
export type Judged = { direction?: 'UP' | 'DOWN' | 'NONE'; level?: 'GOOD' | 'WARN' | 'LOW' };
const LEVEL_TONE = { GOOD: 'green', WARN: 'amber', LOW: 'red' } as const;
/** The server's judgement first; an answer without one is coloured by the limits of the KPI settings. */
export const judgedTone = (pct: number, judged: Judged, rule: AchievementRule): Tone =>
  judged.direction ? (judged.level ? LEVEL_TONE[judged.level] : 'neutral') : achievementTone(pct, rule);

/**
 * Plan item states the server counts for capacity and duplicates (beatplan_back `LIVE_ITEM_STATES`, plans.service.ts).
 * Items carried forward, rescheduled, reassigned or cancelled have left the day: they are history, not load.
 */
export const LIVE_ITEM_STATES: readonly string[] = ['PLANNED', 'EXECUTED', 'MISSED', 'PENDING'];
/** A draft line counts as load: new (no state yet) or in a live state. */
export const countsAsLoad = (state: string | null | undefined) => state === null || state === undefined || LIVE_ITEM_STATES.includes(state);

/**
 * Workflow state categories of the engine (fixed vocabulary; the states themselves are organization data). A plan in
 * a DONE or CANCELLED state is finished: no change request, nothing to publish.
 */
export const FINISHED_CATEGORIES: readonly string[] = ['DONE', 'CANCELLED'];
export const isFinishedCategory = (category: string | null | undefined) => Boolean(category && FINISHED_CATEGORIES.includes(category));
/** Lock reasons after which a plan never changes again (mobile `CLOSED_LOCK_REASONS`). */
export const CLOSED_LOCK_REASONS: readonly string[] = ['COMPLETED', 'CANCELLED', 'PERIOD_ENDED'];

/**
 * Server policy defaults (beatplan_back plan-store.ts) — used only to word a preview until the server's own value is
 * read; the server decides every write.
 */
export const PREVIEW_POLICY_DEFAULTS = { carryForwardEscalateAfter: 3 } as const;
