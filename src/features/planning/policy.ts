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

/**
 * The colours of an achievement, by the rule of the server (`judgeOf`, P11-B220): the limits of the KPI "Target
 * achievement", the direction of the KPI the target is set for. Where lower is better the target is the most that is
 * allowed: the limits count from the other side of 100 (60 becomes 140; limits saved for that direction stay as they are),
 * and above 100 it is missed, so never green.
 */
export function achievementRule(kpis: readonly KpiLimits[] | undefined, kpiKey: string | null | undefined): AchievementRule {
  const own = kpis?.find((k) => k.code === ACHIEVEMENT_KPI);
  const limits = own ? own.thresholds : LIMITS_UNKNOWN;
  const maximum = !!kpiKey && kpis?.find((k) => k.code === kpiKey)?.direction === 'DOWN';
  const lowerIsBetter = maximum || own?.direction === 'DOWN';
  if (!limits || own?.direction === 'NONE') return { limits: null, lowerIsBetter };
  if (!maximum) return { limits, lowerIsBetter };
  // to four places, as the server compares: 200 - 66.67 is 133.33, not a little less
  const turned = (x: number) => (own?.direction === 'DOWN' ? x : Math.round((200 - x) * 1e4) / 1e4);
  return { limits: { good: Math.min(100, turned(limits.good)), warn: turned(limits.warn) }, lowerIsBetter };
}
/** From `good` on green, from `warn` on amber, else red. */
export function achievementTone(pct: number, rule: AchievementRule = achievementRule(undefined, null)): Tone {
  if (!rule.limits) return 'neutral';
  const reached = (limit: number) => (rule.lowerIsBetter ? pct <= limit : pct >= limit);
  return reached(rule.limits.good) ? 'green' : reached(rule.limits.warn) ? 'amber' : 'red';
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
