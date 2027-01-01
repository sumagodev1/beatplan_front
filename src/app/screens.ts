/* Generated route table — one lazily loaded module per screen. */
import type { ComponentType } from 'react';
import { lazyRetry } from '@/lib/lazyRetry';

export interface ScreenRoute {
  path: string; // relative to the portal base
  title: string;
  Component: ComponentType;
  /**
   * Organization portal (UI review H1): the menu item whose permissions / module gate this route — a deep link is
   * refused exactly when the menu hides the item. `open`: anybody with portal access (own profile); `navByPath`: the
   * item is found by path (configurable entity records). A route with neither is refused (fail closed).
   */
  navKey?: string;
  open?: boolean;
  navByPath?: boolean;
  /**
   * The screen works on the API in live mode (VITE_API_MODE=live). Other screens still read the browser sample data
   * and show a neutral "being connected" state in live mode instead (never sample records).
   */
  live?: boolean;
}

export const SA_ROUTES: ScreenRoute[] = [
  { path: '', title: 'route.sa.home', Component: lazyRetry(() => import('@/portals/sa/Dashboard')), live: true },
  { path: 'tenants', title: 'route.sa.tenants', Component: lazyRetry(() => import('@/portals/sa/Tenants')), live: true },
  { path: 'tenants/new', title: 'route.sa.tenants.new', Component: lazyRetry(() => import('@/portals/sa/TenantWizard')), live: true },
  { path: 'tenants/:tenantId', title: 'route.sa.tenants.tenantId', Component: lazyRetry(() => import('@/portals/sa/TenantDetail')), live: true },
  { path: 'quotas', title: 'route.sa.quotas', Component: lazyRetry(() => import('@/portals/sa/Quotas')), live: true },
  { path: 'subscriptions', title: 'route.sa.subscriptions', Component: lazyRetry(() => import('@/portals/sa/Subscriptions')), live: true },
  { path: 'usage', title: 'route.sa.usage', Component: lazyRetry(() => import('@/portals/sa/Usage')), live: true },
  { path: 'plans', title: 'route.sa.plans', Component: lazyRetry(() => import('@/portals/sa/Plans')), live: true },
  { path: 'blueprints', title: 'route.sa.blueprints', Component: lazyRetry(() => import('@/portals/sa/Blueprints')), live: true },
  { path: 'blueprints/:code', title: 'route.sa.blueprints.code', Component: lazyRetry(() => import('@/portals/sa/BlueprintDetail')), live: true },
  { path: 'branding', title: 'route.sa.branding', Component: lazyRetry(() => import('@/portals/sa/Branding')), live: true },
  { path: 'users', title: 'route.sa.users', Component: lazyRetry(() => import('@/portals/sa/Users')), live: true },
  { path: 'audit', title: 'route.sa.audit', Component: lazyRetry(() => import('@/portals/sa/Audit')), live: true },
  { path: 'settings', title: 'route.sa.settings', Component: lazyRetry(() => import('@/portals/sa/Settings')), live: true },
  { path: 'security', title: 'route.sa.security', Component: lazyRetry(() => import('@/portals/sa/Security')) },
  { path: 'banners', title: 'route.sa.banners', Component: lazyRetry(() => import('@/portals/sa/Banners')), live: true },
  { path: 'app-versions', title: 'route.sa.app.versions', Component: lazyRetry(() => import('@/portals/sa/AppVersions')), live: true },
  { path: 'support', title: 'route.sa.support', Component: lazyRetry(() => import('@/portals/sa/Support')), live: true },
  { path: 'jobs', title: 'route.sa.jobs', Component: lazyRetry(() => import('@/portals/sa/Jobs')), live: true },
];

export const ORG_ROUTES: ScreenRoute[] = [
  { path: '', title: 'route.org.home', Component: lazyRetry(() => import('@/portals/org/Dashboard')), navKey: 'org-dash', live: true },
  { path: 'settings', title: 'route.org.settings', Component: lazyRetry(() => import('@/portals/org/Settings')), navKey: 'org-settings', live: true },
  { path: 'settings/modules', title: 'route.org.settings.modules', Component: lazyRetry(() => import('@/features/orgcore/Modules')), navKey: 'org-modules', live: true },
  { path: 'settings/calendars', title: 'route.org.settings.calendars', Component: lazyRetry(() => import('@/features/orgcore/CalendarsPage')), navKey: 'org-calendars', live: true },
  { path: 'subscription', title: 'route.org.subscription', Component: lazyRetry(() => import('@/portals/org/Subscription')), navKey: 'org-subscription', live: true },
  { path: 'users', title: 'route.org.users', Component: lazyRetry(() => import('@/portals/org/Users')), navKey: 'org-users', live: true },
  { path: 'users/:userId', title: 'route.org.users.userId', Component: lazyRetry(() => import('@/portals/org/UserDetail')), navKey: 'org-users', live: true },
  // Phase 7 (A2.7 OA-03 / OA-04 / OA-05): employees, teams and the shared import centre on the API.
  { path: 'employees', title: '{{term.employees}}', Component: lazyRetry(() => import('@/portals/org/Employees')), navKey: 'org-employees', live: true },
  { path: 'employees/import', title: 'route.org.employees.import', Component: lazyRetry(() => import('@/portals/org/BulkImport')), navKey: 'org-employees', live: true },
  { path: 'employees/:employeeId', title: '{{term.employee}}', Component: lazyRetry(() => import('@/portals/org/EmployeeDetail')), navKey: 'org-employees', live: true },
  { path: 'departments', title: 'route.org.departments', Component: lazyRetry(() => import('@/portals/org/Departments')), navKey: 'org-departments', live: true },
  { path: 'teams', title: 'route.org.teams', Component: lazyRetry(() => import('@/features/orgcore/Teams')), navKey: 'org-teams', live: true },
  { path: 'imports', title: 'route.org.imports', Component: lazyRetry(() => import('@/features/orgcore/ImportCentre')), navKey: 'org-imports', live: true },
  { path: 'roles', title: 'route.org.roles', Component: lazyRetry(() => import('@/portals/org/Roles')), navKey: 'org-roles', live: true },
  { path: 'roles/:roleId', title: 'route.org.roles.roleId', Component: lazyRetry(() => import('@/portals/org/RoleEditor')), navKey: 'org-roles', live: true },
  { path: 'permissions', title: 'route.org.permissions', Component: lazyRetry(() => import('@/portals/org/Permissions')), navKey: 'org-perms', live: true },
  { path: 'hierarchy', title: 'route.org.hierarchy', Component: lazyRetry(() => import('@/portals/org/HierarchyBuilder')), navKey: 'org-hierarchy', live: true },
  { path: 'hierarchy/assignments', title: 'route.org.hierarchy.assignments', Component: lazyRetry(() => import('@/portals/org/NodeAssignments')), navKey: 'org-assign', live: true },
  { path: 'hierarchy/restructure', title: 'route.org.hierarchy.restructure', Component: lazyRetry(() => import('@/portals/org/Restructure')), navKey: 'org-restructure', live: true },
  { path: 'studio/entities', title: 'route.org.studio.entities', Component: lazyRetry(() => import('@/portals/org/EntityBuilder')), navKey: 'org-entities', live: true },
  { path: 'studio/forms', title: 'route.org.studio.forms', Component: lazyRetry(() => import('@/portals/org/FormBuilder')), navKey: 'org-forms', live: true },
  { path: 'studio/submissions', title: 'route.org.studio.submissions', Component: lazyRetry(() => import('@/portals/org/FormSubmissions')), navKey: 'org-form-submissions', live: true },
  { path: 'studio/custom-fields', title: 'route.org.studio.custom.fields', Component: lazyRetry(() => import('@/portals/org/CustomFields')), navKey: 'org-custom-fields', live: true },
  { path: 'studio/workflows', title: 'route.org.studio.workflows', Component: lazyRetry(() => import('@/portals/org/WorkflowBuilder')), navKey: 'org-workflows', live: true },
  { path: 'studio/approval-rules', title: 'route.org.studio.approval.rules', Component: lazyRetry(() => import('@/portals/org/ApprovalRules')), navKey: 'org-rules', live: true },
  { path: 'studio/masters', title: 'route.org.studio.masters', Component: lazyRetry(() => import('@/portals/org/Masters')), navKey: 'org-masters', live: true },
  { path: 'studio/terminology', title: 'route.org.studio.terminology', Component: lazyRetry(() => import('@/portals/org/Terminology')), navKey: 'org-terminology', live: true },
  { path: 'territories', title: '{{term.territories}}', Component: lazyRetry(() => import('@/portals/org/Territories')), navKey: 'org-territories', live: true },
  { path: 'territories/map', title: 'route.org.territories.map', Component: lazyRetry(() => import('@/portals/org/TerritoryMap')), navKey: 'org-territory-map', live: true },
  { path: 'territories/geofences', title: 'route.org.territories.geofences', Component: lazyRetry(() => import('@/features/orgcore/Geofences')), navKey: 'org-geofences', live: true },
  // Phase 7 (A2.7 OA-10 / OA-11 / OA-12 / OA-13): customers, 360, verification and duplicate queues, beats.
  { path: 'customers', title: '{{term.customers}}', Component: lazyRetry(() => import('@/portals/org/Customers')), navKey: 'org-customers', live: true },
  { path: 'customers/verification', title: 'route.org.customers.verification', Component: lazyRetry(() => import('@/features/orgcore/CustomerQueues').then((m) => ({ default: m.VerificationQueuePage }))), navKey: 'org-customer-verification', live: true },
  { path: 'customers/duplicates', title: 'route.org.customers.duplicates', Component: lazyRetry(() => import('@/features/orgcore/CustomerQueues').then((m) => ({ default: m.DuplicateReviewPage }))), navKey: 'org-customer-duplicates', live: true },
  { path: 'customers/:customerId', title: 'route.org.customers.customerId', Component: lazyRetry(() => import('@/portals/org/Customer360')), navKey: 'org-customers', live: true },
  { path: 'beats', title: '{{term.beats}}', Component: lazyRetry(() => import('@/features/orgcore/Beats')), navKey: 'org-beats', live: true },
  { path: 'beats/:beatId', title: '{{term.beat}}', Component: lazyRetry(() => import('@/features/orgcore/Beats').then((m) => ({ default: m.BeatEditorPage }))), navKey: 'org-beats', live: true },
  { path: 'records/:entityKey', title: 'route.org.records.entityKey', Component: lazyRetry(() => import('@/portals/org/EntityRecords')), navByPath: true, live: true },
  // Phase 8 (PHASE8_CONTRACT §8): planning, targets, exceptions — live on the API.
  { path: 'beat-plans', title: '{{term.beatPlans}}', Component: lazyRetry(() => import('@/features/planning/Plans')), navKey: 'org-beat', live: true },
  { path: 'beat-plans/daily', title: 'route.org.beat.plans.daily', Component: lazyRetry(() => import('@/features/planning/DailyPublish')), navKey: 'org-daily', live: true },
  { path: 'week-closure', title: 'route.org.beat.plans.closure', Component: lazyRetry(() => import('@/features/planning/WeekClosure')), navKey: 'org-week-closure', live: true },
  { path: 'beat-plans/:planId', title: '{{term.beatPlan}}', Component: lazyRetry(() => import('@/features/planning/PlanBuilder')), navKey: 'org-beat', live: true },
  { path: 'targets', title: 'route.org.targets', Component: lazyRetry(() => import('@/features/planning/Targets')), navKey: 'org-targets', live: true },
  { path: 'exceptions', title: 'route.org.exceptions', Component: lazyRetry(() => import('@/features/planning/Exceptions')), navKey: 'org-exceptions', live: true },
  { path: 'exceptions/replanning', title: 'route.org.exceptions.replanning', Component: lazyRetry(() => import('@/features/planning/Replanning').then((m) => ({ default: m.ReplanningListPage }))), navKey: 'org-exceptions', live: true },
  { path: 'exceptions/replanning/:eventId', title: 'route.org.exceptions.replanning', Component: lazyRetry(() => import('@/features/planning/Replanning').then((m) => ({ default: m.ReplanningEventPage }))), navKey: 'org-exceptions', live: true },
  { path: 'issues', title: 'route.org.issues', Component: lazyRetry(() => import('@/features/planning/Issues').then((m) => ({ default: m.IssuesPage }))), navKey: 'org-issues', live: true },
  { path: 'issues/:issueId', title: 'route.org.issues.issueId', Component: lazyRetry(() => import('@/features/planning/Issues').then((m) => ({ default: m.IssuePage }))), navKey: 'org-issues', live: true },
  // Phase 9 (PHASE9_CONTRACT §10.9): field execution and monitoring on the API (sample screens retired).
  { path: 'tracking', title: 'route.org.tracking', Component: lazyRetry(() => import('@/features/fieldwork/pages').then((m) => ({ default: m.LiveTrackingPage }))), navKey: 'org-tracking', live: true },
  { path: 'tracking/compliance', title: 'p9.nav.compliance', Component: lazyRetry(() => import('@/features/fieldwork/pages').then((m) => ({ default: m.TrackingCompliancePage }))), navKey: 'org-tracking-compliance', live: true },
  { path: 'attendance', title: 'route.org.attendance', Component: lazyRetry(() => import('@/features/fieldwork/pages').then((m) => ({ default: m.AttendancePage }))), navKey: 'org-attendance', live: true },
  { path: 'leave', title: 'p9.nav.leave', Component: lazyRetry(() => import('@/features/fieldwork/pages').then((m) => ({ default: m.LeavePage }))), navKey: 'org-leave', live: true },
  { path: 'visits', title: 'route.org.visits', Component: lazyRetry(() => import('@/features/fieldwork/pages').then((m) => ({ default: m.VisitsPage }))), navKey: 'org-visits', live: true },
  { path: 'visits/:id', title: 'p9.vis.visit', Component: lazyRetry(() => import('@/features/fieldwork/pages').then((m) => ({ default: m.VisitDetailPage }))), navKey: 'org-visits', live: true },
  { path: 'tasks', title: 'route.org.tasks', Component: lazyRetry(() => import('@/features/fieldwork/pages').then((m) => ({ default: m.TeamTasksPage }))), navKey: 'org-tasks', live: true },
  { path: 'expenses', title: 'route.org.expenses', Component: lazyRetry(() => import('@/features/fieldwork/pages').then((m) => ({ default: m.ExpensesPage }))), navKey: 'org-expenses', live: true },
  { path: 'expenses/policies', title: 'p9.nav.expensePolicies', Component: lazyRetry(() => import('@/features/fieldwork/pages').then((m) => ({ default: m.ExpensePoliciesPage }))), navKey: 'org-expense-policies', live: true },
  { path: 'approvals', title: 'route.org.approvals', Component: lazyRetry(() => import('@/portals/org/Approvals')), navKey: 'org-approvals', live: true },
  { path: 'approvals/delegations', title: 'route.org.approvals.delegations', Component: lazyRetry(() => import('@/portals/org/ApprovalDelegations')), navKey: 'org-approval-delegations', live: true },
  // Phase 11 W5: the standard reports from the server (B6a)
  { path: 'reports', title: 'route.org.reports', Component: lazyRetry(() => import('@/features/insights/reports/pages').then((m) => ({ default: m.OrgReportsPage }))), navKey: 'org-reports', live: true },
  { path: 'reports/view/:reportCode', title: 'route.org.reports.view.reportCode', Component: lazyRetry(() => import('@/features/insights/reports/pages').then((m) => ({ default: m.OrgReportViewPage }))), navKey: 'org-reports', live: true },
  { path: 'reports/builder', title: 'route.org.reports.builder', Component: lazyRetry(() => import('@/features/insights/builder/BuilderPage')), navKey: 'org-builder', live: true },
  { path: 'reports/saved/:viewId', title: 'insights.views.one', Component: lazyRetry(() => import('@/features/insights/reports/pages').then((m) => ({ default: m.OrgSavedViewPage }))), navKey: 'org-reports', live: true },
  // Phase 11 §9 (v2.1): every menu entry the server sends has its route from the start, with its navKey; until its
  // module lands it shows NotAvailableYet in live and mock mode (`npm run check:release` fails while one is left).
  { path: 'reports/exports', title: 'insights.nav.exports', Component: lazyRetry(() => import('@/features/insights/exports/ExportsPage')), navKey: 'org-exports', live: true },
  { path: 'calendar', title: 'insights.nav.calendar', Component: lazyRetry(() => import('@/features/insights/calendar/CalendarPage').then((m) => ({ default: m.OrgCalendarPage }))), navKey: 'org-calendar-view', live: true },
  { path: 'map', title: 'insights.nav.map', Component: lazyRetry(() => import('@/features/insights/calendar/MapPage').then((m) => ({ default: m.OrgMapPage }))), navKey: 'org-map', live: true },
  { path: 'settings/dashboards', title: 'insights.nav.dashboards', Component: lazyRetry(() => import('@/features/insights/settings/DashboardSettings')), navKey: 'org-dashboards', live: true },
  { path: 'settings/kpis', title: 'insights.nav.kpis', Component: lazyRetry(() => import('@/features/insights/settings/KpiSettings')), navKey: 'org-kpis', live: true },
  { path: 'notifications', title: 'route.org.notifications', Component: lazyRetry(() => import('@/features/fieldwork/pages').then((m) => ({ default: m.NotificationCentrePage }))), navKey: 'org-notifications', live: true },
  { path: 'notifications/settings', title: 'p9.nav.notifySettings', Component: lazyRetry(() => import('@/features/fieldwork/pages').then((m) => ({ default: m.NotificationSettingsPage }))), navKey: 'org-notification-templates', live: true },
  { path: 'integrations', title: 'route.org.integrations', Component: lazyRetry(() => import('@/portals/org/Integrations')), navKey: 'org-integrations' },
  { path: 'devices', title: 'route.org.devices', Component: lazyRetry(() => import('@/portals/org/Devices')), navKey: 'org-devices', live: true },
  { path: 'audit', title: 'route.org.audit', Component: lazyRetry(() => import('@/portals/org/Audit')), navKey: 'org-audit', live: true },
  { path: 'config-history', title: 'route.org.config.history', Component: lazyRetry(() => import('@/portals/org/ConfigHistory')), navKey: 'org-config' },
  { path: 'profile', title: 'route.org.profile', Component: lazyRetry(() => import('@/portals/employee/Profile')), open: true, live: true },
];

export const MANAGER_ROUTES: ScreenRoute[] = [
  { path: '', title: 'route.mgr.home', Component: lazyRetry(() => import('@/portals/manager/Dashboard')), live: true },
  { path: 'team', title: 'route.mgr.team', Component: lazyRetry(() => import('@/features/fieldwork/pages').then((m) => ({ default: m.TeamLivePage }))), navKey: 'mgr-team', live: true },
  { path: 'location', title: 'route.mgr.location', Component: lazyRetry(() => import('@/features/fieldwork/pages').then((m) => ({ default: m.LiveTrackingPage }))), navKey: 'mgr-location', live: true },
  { path: 'attendance', title: 'route.mgr.attendance', Component: lazyRetry(() => import('@/features/fieldwork/pages').then((m) => ({ default: m.AttendancePage }))), navKey: 'mgr-attendance', live: true },
  { path: 'leave', title: 'p9.nav.leave', Component: lazyRetry(() => import('@/features/fieldwork/pages').then((m) => ({ default: m.LeavePage }))), navKey: 'mgr-leave', live: true },
  // Retired Phase 4 approval screen (code review M7): redirects to the live plan builder.
  { path: 'beat-plans', title: 'route.mgr.beat.plans', Component: lazyRetry(() => import('@/features/planning/LegacyRedirect')), navKey: 'mgr-plan-builder', live: true },
  // Phase 8 (PHASE8_CONTRACT §11.0 navigation seed): the same planning screens as the Organization portal.
  { path: 'plan-builder', title: '{{term.beatPlans}}', Component: lazyRetry(() => import('@/features/planning/Plans')), navKey: 'mgr-plan-builder', live: true },
  { path: 'plan-builder/:planId', title: '{{term.beatPlan}}', Component: lazyRetry(() => import('@/features/planning/PlanBuilder')), navKey: 'mgr-plan-builder', live: true },
  { path: 'daily-plans', title: 'route.org.beat.plans.daily', Component: lazyRetry(() => import('@/features/planning/DailyPublish')), navKey: 'mgr-daily-publish', live: true },
  { path: 'targets', title: 'route.org.targets', Component: lazyRetry(() => import('@/features/planning/Targets')), navKey: 'mgr-targets', live: true },
  { path: 'exceptions', title: 'route.org.exceptions', Component: lazyRetry(() => import('@/features/planning/Exceptions')), navKey: 'mgr-exceptions', live: true },
  { path: 'replanning', title: 'route.org.exceptions.replanning', Component: lazyRetry(() => import('@/features/planning/Replanning').then((m) => ({ default: m.ReplanningListPage }))), navKey: 'mgr-replanning', live: true },
  { path: 'replanning/:eventId', title: 'route.org.exceptions.replanning', Component: lazyRetry(() => import('@/features/planning/Replanning').then((m) => ({ default: m.ReplanningEventPage }))), navKey: 'mgr-replanning', live: true },
  { path: 'issues', title: 'route.org.issues', Component: lazyRetry(() => import('@/features/planning/Issues').then((m) => ({ default: m.IssuesPage }))), navKey: 'mgr-issues', live: true },
  { path: 'issues/:issueId', title: 'route.org.issues.issueId', Component: lazyRetry(() => import('@/features/planning/Issues').then((m) => ({ default: m.IssuePage }))), navKey: 'mgr-issues', live: true },
  { path: 'week-closure', title: 'route.org.beat.plans.closure', Component: lazyRetry(() => import('@/features/planning/WeekClosure')), navKey: 'mgr-week-closure', live: true },
  { path: 'visits', title: 'route.mgr.visits', Component: lazyRetry(() => import('@/features/fieldwork/pages').then((m) => ({ default: m.VisitsPage }))), navKey: 'mgr-visits', live: true },
  { path: 'visits/:id', title: 'p9.vis.visit', Component: lazyRetry(() => import('@/features/fieldwork/pages').then((m) => ({ default: m.VisitDetailPage }))), navKey: 'mgr-visits', live: true },
  { path: 'tasks', title: 'route.mgr.tasks', Component: lazyRetry(() => import('@/features/fieldwork/pages').then((m) => ({ default: m.TeamTasksPage }))), navKey: 'mgr-tasks', live: true },
  { path: 'expenses', title: 'p9.nav.claims', Component: lazyRetry(() => import('@/features/fieldwork/pages').then((m) => ({ default: m.ExpensesPage }))), navKey: 'mgr-expenses', live: true },
  // Phase 10 §11.8 (web review H5): records of studio entities the manager may view (server menu item mgr-records).
  { path: 'records', title: 'route.mgr.records', Component: lazyRetry(() => import('@/portals/manager/Records')), navKey: 'mgr-records', live: true },
  { path: 'records/:entityKey', title: 'route.mgr.records', Component: lazyRetry(() => import('@/portals/org/EntityRecords')), navKey: 'mgr-records', live: true },
  { path: 'notifications', title: 'route.org.notifications', Component: lazyRetry(() => import('@/features/fieldwork/pages').then((m) => ({ default: m.NotificationCentrePage }))), open: true, live: true },
  { path: 'performance', title: 'route.mgr.performance', Component: lazyRetry(() => import('@/portals/manager/Performance')), live: true },
  { path: 'approvals', title: 'route.mgr.approvals', Component: lazyRetry(() => import('@/portals/manager/Approvals')), live: true },
  { path: 'reports', title: 'route.mgr.reports', Component: lazyRetry(() => import('@/features/insights/reports/pages').then((m) => ({ default: m.TeamReportsPage }))), live: true },
  { path: 'reports/view/:reportCode', title: 'route.org.reports.view.reportCode', Component: lazyRetry(() => import('@/features/insights/reports/pages').then((m) => ({ default: m.TeamReportViewPage }))), live: true },
  { path: 'reports/saved/:viewId', title: 'insights.views.one', Component: lazyRetry(() => import('@/features/insights/reports/pages').then((m) => ({ default: m.TeamSavedViewPage }))), live: true },
  // no menu entry of its own: reached from a report and from the notice that a file is ready
  { path: 'reports/exports', title: 'insights.nav.exports', Component: lazyRetry(() => import('@/features/insights/exports/ExportsPage')), live: true },
  { path: 'calendar', title: 'insights.nav.teamCalendar', Component: lazyRetry(() => import('@/features/insights/calendar/CalendarPage').then((m) => ({ default: m.TeamCalendarPage }))), navKey: 'mgr-calendar', live: true },
  { path: 'map', title: 'insights.nav.teamMap', Component: lazyRetry(() => import('@/features/insights/calendar/MapPage').then((m) => ({ default: m.TeamMapPage }))), navKey: 'mgr-map', live: true },
  { path: 'profile', title: 'route.mgr.profile', Component: lazyRetry(() => import('@/portals/employee/Profile')), live: true },
];

export const EMPLOYEE_ROUTES: ScreenRoute[] = [
  { path: '', title: 'route.me.home', Component: lazyRetry(() => import('@/portals/employee/Dashboard')), live: true },
  // Phase 8 (§11.0 `me-beat`, `me-targets`; code review M7): my plans and my targets, live on the API.
  { path: 'beat-plan', title: 'route.me.beat.plan', Component: lazyRetry(() => import('@/features/planning/Plans').then((m) => ({ default: m.MyPlansPage }))), navKey: 'me-beat', live: true },
  { path: 'beat-plan/:planId', title: '{{term.beatPlan}}', Component: lazyRetry(() => import('@/features/planning/PlanBuilder')), navKey: 'me-beat', live: true },
  { path: 'targets', title: 'p8.me.targets', Component: lazyRetry(() => import('@/features/planning/Targets').then((m) => ({ default: m.MyTargetsPage }))), navKey: 'me-targets', live: true },
  // Phase 9 (EW-03/04/05): my field work on the API; marking attendance stays on the phone (no web punch).
  { path: 'visits', title: 'route.me.visits', Component: lazyRetry(() => import('@/features/fieldwork/pages').then((m) => ({ default: m.MyVisitsPage }))), navKey: 'me-visits', live: true },
  { path: 'visits/:id', title: 'p9.vis.visit', Component: lazyRetry(() => import('@/features/fieldwork/pages').then((m) => ({ default: m.VisitDetailPage }))), navKey: 'me-visits', live: true },
  { path: 'tasks', title: 'route.me.tasks', Component: lazyRetry(() => import('@/features/fieldwork/pages').then((m) => ({ default: m.MyTasksPage }))), navKey: 'me-tasks', live: true },
  { path: 'attendance', title: 'route.me.attendance', Component: lazyRetry(() => import('@/features/fieldwork/pages').then((m) => ({ default: m.MyAttendancePage }))), navKey: 'me-attendance', live: true },
  { path: 'leave', title: 'route.me.leave', Component: lazyRetry(() => import('@/features/fieldwork/pages').then((m) => ({ default: m.MyLeavePage }))), navKey: 'me-leave', live: true },
  { path: 'expenses', title: 'route.me.expenses', Component: lazyRetry(() => import('@/features/fieldwork/pages').then((m) => ({ default: m.MyExpensesPage }))), navKey: 'me-expenses', live: true },
  { path: 'calendar', title: 'insights.nav.myCalendar', Component: lazyRetry(() => import('@/features/insights/calendar/CalendarPage').then((m) => ({ default: m.MyCalendarPage }))), navKey: 'me-calendar', live: true },
  { path: 'notifications', title: 'route.org.notifications', Component: lazyRetry(() => import('@/features/fieldwork/pages').then((m) => ({ default: m.NotificationCentrePage }))), open: true, live: true },
  { path: 'profile', title: 'route.me.profile', Component: lazyRetry(() => import('@/portals/employee/Profile')), live: true },
];
