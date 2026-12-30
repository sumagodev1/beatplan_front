/**
 * Phase 11 W2: the `kpi_row` widgets of the seeded dashboard templates (PHASE11_CONTRACT §3.2), until B5 serves the
 * organization's own templates (`dashboard_templates` / `dashboard_widgets`). These are the seed's defaults — data
 * the organization will change — so they live here in one place and no screen types a KPI code itself.
 */
import type { MessageKey } from '@/i18n';

export type SeedRowKey =
  'ORG_ADMIN.visits' | 'ORG_ADMIN.business' | 'ORG_ADMIN.attendance' | 'MANAGER.visits' | 'MANAGER.attendance' | 'MANAGER.performance' | 'TEAM_LEADER.adherence' | 'EMPLOYEE.mine';

export const SEED_KPI_ROWS: Record<SeedRowKey, { title: MessageKey; codes: readonly string[] }> = {
  // ORG_ADMIN: kpi_row (planned, completed, pending, missed, carry-forward) … kpi_row (collection, sales, new customers)
  'ORG_ADMIN.visits': { title: 'insights.row.visits', codes: ['planned_visits', 'completed_visits', 'pending_visits', 'missed_visits', 'carry_forward_count'] },
  'ORG_ADMIN.business': { title: 'insights.row.business', codes: ['collection_value', 'sales_value', 'new_customers'] },
  // attendance_today stands for the attendance part until its own widget (GET /attendance) is in the templates
  'ORG_ADMIN.attendance': { title: 'insights.row.attendance', codes: ['attendance_pct'] },
  'MANAGER.attendance': { title: 'insights.row.attendance', codes: ['attendance_pct'] },
  // MANAGER: kpi_row (planned, completed, pending, missed, adherence, productive)
  'MANAGER.visits': { title: 'insights.row.visits', codes: ['planned_visits', 'completed_visits', 'pending_visits', 'missed_visits', 'visit_adherence_pct', 'productive_visit_pct'] },
  // Performance (W2): the people of the manager's node with the MANAGER row's figures and the distance (§2.8b)
  'MANAGER.performance': { title: 'insights.row.performance', codes: ['completed_visits', 'visit_adherence_pct', 'productive_visit_pct', 'distance_travelled'] },
  // TEAM_LEADER: kpi_row (adherence)
  'TEAM_LEADER.adherence': { title: 'insights.row.adherence', codes: ['visit_adherence_pct'] },
  // EMPLOYEE: my_kpis (sales, collection, adherence, coverage)
  'EMPLOYEE.mine': { title: 'insights.row.mine', codes: ['sales_value', 'collection_value', 'visit_adherence_pct', 'coverage_pct'] },
};

/** `visit_trend` (§3.3): planned, completed, missed per day; the colours follow this order. */
export const SEED_VISIT_TREND = { title: 'insights.trend.visits' as MessageKey, codes: ['planned_visits', 'completed_visits', 'missed_visits'] as const };
/** The trend's title for its step (per day up to 92 days, per week, per month). */
export const TREND_TITLES = {
  team: { DAY: 'insights.trend.visits', WEEK: 'insights.trend.visitsWeek', MONTH: 'insights.trend.visitsMonth' },
  mine: { DAY: 'insights.trend.mine', WEEK: 'insights.trend.mineWeek', MONTH: 'insights.trend.mineMonth' },
} as const satisfies Record<string, Record<'DAY' | 'WEEK' | 'MONTH', MessageKey>>;

/** `ranking` (§3.2): seeded with Visit adherence % for every role, first 5. */
export const SEED_RANKING = { title: 'insights.ranking.title' as MessageKey, code: 'visit_adherence_pct', length: 5 } as const;

/** `node_comparison` (§3.2 ORG_ADMIN: level 1 of the reporting tree) with up to 4 KPIs. */
export const SEED_NODE_COMPARISON = {
  title: 'insights.nodes.title' as MessageKey,
  tree: 'ORG_REPORTING' as const,
  codes: ['planned_visits', 'completed_visits', 'visit_adherence_pct', 'productive_visit_pct'] as const,
};
