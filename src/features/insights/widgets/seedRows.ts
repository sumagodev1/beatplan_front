/**
 * Phase 11 W2: the `kpi_row` widgets of the seeded dashboard templates (PHASE11_CONTRACT §3.2), until B5 serves the
 * organization's own templates (`dashboard_templates` / `dashboard_widgets`). These are the seed's defaults — data
 * the organization will change — so they live here in one place and no screen types a KPI code itself.
 */
import type { MessageKey } from '@/i18n';

export type SeedRowKey = 'ORG_ADMIN.visits' | 'ORG_ADMIN.business' | 'MANAGER.visits' | 'MANAGER.performance' | 'TEAM_LEADER.adherence' | 'EMPLOYEE.mine';

export const SEED_KPI_ROWS: Record<SeedRowKey, { title: MessageKey; codes: readonly string[] }> = {
  // ORG_ADMIN: kpi_row (planned, completed, pending, missed, carry-forward) … kpi_row (collection, sales, new customers)
  'ORG_ADMIN.visits': { title: 'insights.row.visits', codes: ['planned_visits', 'completed_visits', 'pending_visits', 'missed_visits', 'carry_forward_count'] },
  'ORG_ADMIN.business': { title: 'insights.row.business', codes: ['collection_value', 'sales_value', 'new_customers'] },
  // MANAGER: kpi_row (planned, completed, pending, missed, adherence, productive)
  'MANAGER.visits': { title: 'insights.row.visits', codes: ['planned_visits', 'completed_visits', 'pending_visits', 'missed_visits', 'visit_adherence_pct', 'productive_visit_pct'] },
  // Performance (W2): the people of the manager's node with the MANAGER row's figures and the distance (§2.8b)
  'MANAGER.performance': { title: 'insights.row.performance', codes: ['completed_visits', 'visit_adherence_pct', 'productive_visit_pct', 'distance_travelled'] },
  // TEAM_LEADER: kpi_row (adherence)
  'TEAM_LEADER.adherence': { title: 'insights.row.adherence', codes: ['visit_adherence_pct'] },
  // EMPLOYEE: my_kpis (sales, collection, adherence, coverage)
  'EMPLOYEE.mine': { title: 'insights.row.mine', codes: ['sales_value', 'collection_value', 'visit_adherence_pct', 'coverage_pct'] },
};
