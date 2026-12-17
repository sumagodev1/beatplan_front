/* Generated route table — one lazily loaded module per screen. */
import { lazy } from 'react';
import type { ComponentType, LazyExoticComponent } from 'react';

export interface ScreenRoute {
  path: string; // relative to the portal base
  title: string;
  Component: LazyExoticComponent<ComponentType>;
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
  { path: '', title: 'Super Admin dashboard', Component: lazy(() => import('@/portals/sa/Dashboard')), live: true },
  { path: 'tenants', title: 'Organizations', Component: lazy(() => import('@/portals/sa/Tenants')), live: true },
  { path: 'tenants/new', title: 'Onboard tenant', Component: lazy(() => import('@/portals/sa/TenantWizard')), live: true },
  { path: 'tenants/:tenantId', title: 'Tenant details', Component: lazy(() => import('@/portals/sa/TenantDetail')), live: true },
  { path: 'quotas', title: 'Hierarchy & user quotas', Component: lazy(() => import('@/portals/sa/Quotas')), live: true },
  { path: 'subscriptions', title: 'Subscriptions', Component: lazy(() => import('@/portals/sa/Subscriptions')), live: true },
  { path: 'usage', title: 'Usage & licence report', Component: lazy(() => import('@/portals/sa/Usage')), live: true },
  { path: 'plans', title: 'Plan catalogue', Component: lazy(() => import('@/portals/sa/Plans')), live: true },
  { path: 'blueprints', title: 'Industry Blueprint Studio', Component: lazy(() => import('@/portals/sa/Blueprints')), live: true },
  { path: 'blueprints/:code', title: 'Blueprint', Component: lazy(() => import('@/portals/sa/BlueprintDetail')), live: true },
  { path: 'branding', title: 'White-label branding', Component: lazy(() => import('@/portals/sa/Branding')), live: true },
  { path: 'users', title: 'Platform users & roles', Component: lazy(() => import('@/portals/sa/Users')), live: true },
  { path: 'audit', title: 'Global audit logs', Component: lazy(() => import('@/portals/sa/Audit')), live: true },
  { path: 'settings', title: 'System settings', Component: lazy(() => import('@/portals/sa/Settings')), live: true },
  { path: 'security', title: 'Security & sessions', Component: lazy(() => import('@/portals/sa/Security')) },
  { path: 'banners', title: 'Maintenance banners', Component: lazy(() => import('@/portals/sa/Banners')), live: true },
  { path: 'app-versions', title: 'App versions & forced update', Component: lazy(() => import('@/portals/sa/AppVersions')), live: true },
  { path: 'support', title: 'Support access', Component: lazy(() => import('@/portals/sa/Support')), live: true },
  { path: 'jobs', title: 'Scheduled jobs', Component: lazy(() => import('@/portals/sa/Jobs')), live: true },
];

export const ORG_ROUTES: ScreenRoute[] = [
  { path: '', title: 'Organization dashboard', Component: lazy(() => import('@/portals/org/Dashboard')), navKey: 'org-dash' },
  { path: 'settings', title: 'Organization settings', Component: lazy(() => import('@/portals/org/Settings')), navKey: 'org-settings', live: true },
  { path: 'settings/modules', title: 'Module settings', Component: lazy(() => import('@/features/orgcore/Modules')), navKey: 'org-modules', live: true },
  { path: 'settings/calendars', title: 'Calendars, shifts & holidays', Component: lazy(() => import('@/features/orgcore/CalendarsPage')), navKey: 'org-calendars', live: true },
  { path: 'subscription', title: 'Subscription & usage', Component: lazy(() => import('@/portals/org/Subscription')), navKey: 'org-subscription', live: true },
  { path: 'users', title: 'Users & licences', Component: lazy(() => import('@/portals/org/Users')), navKey: 'org-users', live: true },
  { path: 'users/:userId', title: 'User access', Component: lazy(() => import('@/portals/org/UserDetail')), navKey: 'org-users', live: true },
  // Phase 7 (A2.7 OA-03 / OA-04 / OA-05): employees, teams and the shared import centre on the API.
  { path: 'employees', title: '{{term.employees}}', Component: lazy(() => import('@/portals/org/Employees')), navKey: 'org-employees', live: true },
  { path: 'employees/import', title: 'Bulk employee import', Component: lazy(() => import('@/portals/org/BulkImport')), navKey: 'org-employees', live: true },
  { path: 'employees/:employeeId', title: '{{term.employee}}', Component: lazy(() => import('@/portals/org/EmployeeDetail')), navKey: 'org-employees', live: true },
  { path: 'departments', title: 'Departments & designations', Component: lazy(() => import('@/portals/org/Departments')), navKey: 'org-departments', live: true },
  { path: 'teams', title: 'Teams', Component: lazy(() => import('@/features/orgcore/Teams')), navKey: 'org-teams', live: true },
  { path: 'imports', title: 'Bulk import', Component: lazy(() => import('@/features/orgcore/ImportCentre')), navKey: 'org-imports', live: true },
  { path: 'roles', title: 'Roles', Component: lazy(() => import('@/portals/org/Roles')), navKey: 'org-roles', live: true },
  { path: 'roles/:roleId', title: 'Role editor', Component: lazy(() => import('@/portals/org/RoleEditor')), navKey: 'org-roles', live: true },
  { path: 'permissions', title: 'Access matrix', Component: lazy(() => import('@/portals/org/Permissions')), navKey: 'org-perms', live: true },
  { path: 'hierarchy', title: 'Hierarchy builder', Component: lazy(() => import('@/portals/org/HierarchyBuilder')), navKey: 'org-hierarchy', live: true },
  { path: 'hierarchy/assignments', title: 'Node assignments', Component: lazy(() => import('@/portals/org/NodeAssignments')), navKey: 'org-assign', live: true },
  { path: 'hierarchy/restructure', title: 'Hierarchy restructuring', Component: lazy(() => import('@/portals/org/Restructure')), navKey: 'org-restructure', live: true },
  { path: 'studio/entities', title: 'Entity builder', Component: lazy(() => import('@/portals/org/EntityBuilder')), navKey: 'org-entities', live: true },
  { path: 'studio/forms', title: 'Form builder', Component: lazy(() => import('@/portals/org/FormBuilder')), navKey: 'org-forms', live: true },
  { path: 'studio/submissions', title: 'Form submissions', Component: lazy(() => import('@/portals/org/FormSubmissions')), navKey: 'org-form-submissions', live: true },
  { path: 'studio/custom-fields', title: 'Custom fields', Component: lazy(() => import('@/portals/org/CustomFields')), navKey: 'org-custom-fields', live: true },
  { path: 'studio/workflows', title: 'Workflow builder', Component: lazy(() => import('@/portals/org/WorkflowBuilder')), navKey: 'org-workflows', live: true },
  { path: 'studio/approval-rules', title: 'Approval rules', Component: lazy(() => import('@/portals/org/ApprovalRules')), navKey: 'org-rules', live: true },
  { path: 'studio/masters', title: 'Master lists', Component: lazy(() => import('@/portals/org/Masters')), navKey: 'org-masters', live: true },
  { path: 'studio/terminology', title: 'Terminology', Component: lazy(() => import('@/portals/org/Terminology')), navKey: 'org-terminology', live: true },
  { path: 'territories', title: '{{term.territories}}', Component: lazy(() => import('@/portals/org/Territories')), navKey: 'org-territories', live: true },
  { path: 'territories/map', title: '{{term.territory}} map', Component: lazy(() => import('@/portals/org/TerritoryMap')), navKey: 'org-territory-map', live: true },
  { path: 'territories/geofences', title: 'Geofences', Component: lazy(() => import('@/features/orgcore/Geofences')), navKey: 'org-geofences', live: true },
  // Phase 7 (A2.7 OA-10 / OA-11 / OA-12 / OA-13): customers, 360, verification and duplicate queues, beats.
  { path: 'customers', title: '{{term.customers}}', Component: lazy(() => import('@/portals/org/Customers')), navKey: 'org-customers', live: true },
  { path: 'customers/verification', title: '{{term.customer}} verification', Component: lazy(() => import('@/features/orgcore/CustomerQueues').then((m) => ({ default: m.VerificationQueuePage }))), navKey: 'org-customer-verification', live: true },
  { path: 'customers/duplicates', title: 'Duplicate review', Component: lazy(() => import('@/features/orgcore/CustomerQueues').then((m) => ({ default: m.DuplicateReviewPage }))), navKey: 'org-customer-duplicates', live: true },
  { path: 'customers/:customerId', title: '{{term.customer}} 360', Component: lazy(() => import('@/portals/org/Customer360')), navKey: 'org-customers', live: true },
  { path: 'beats', title: '{{term.beats}}', Component: lazy(() => import('@/features/orgcore/Beats')), navKey: 'org-beats', live: true },
  { path: 'beats/:beatId', title: '{{term.beat}}', Component: lazy(() => import('@/features/orgcore/Beats').then((m) => ({ default: m.BeatEditorPage }))), navKey: 'org-beats', live: true },
  { path: 'records/:entityKey', title: 'Records', Component: lazy(() => import('@/portals/org/EntityRecords')), navByPath: true, live: true },
  { path: 'beat-plans', title: 'Beat plans', Component: lazy(() => import('@/portals/org/BeatPlans')), navKey: 'org-beat' },
  { path: 'beat-plans/:planId', title: 'Beat plan', Component: lazy(() => import('@/portals/org/BeatPlanEditor')), navKey: 'org-beat' },
  { path: 'tracking', title: 'Live tracking', Component: lazy(() => import('@/portals/org/Tracking')), navKey: 'org-tracking' },
  { path: 'attendance', title: 'Attendance & leave', Component: lazy(() => import('@/portals/org/Attendance')), navKey: 'org-attendance' },
  { path: 'visits', title: 'Visits', Component: lazy(() => import('@/portals/org/Visits')), navKey: 'org-visits' },
  { path: 'tasks', title: 'Tasks', Component: lazy(() => import('@/portals/org/Tasks')), navKey: 'org-tasks' },
  { path: 'expenses', title: 'Expenses & claims', Component: lazy(() => import('@/portals/org/Expenses')), navKey: 'org-expenses' },
  { path: 'approvals', title: 'Approvals', Component: lazy(() => import('@/portals/org/Approvals')), navKey: 'org-approvals', live: true },
  { path: 'approvals/delegations', title: 'Approval delegations', Component: lazy(() => import('@/portals/org/ApprovalDelegations')), navKey: 'org-approval-delegations', live: true },
  { path: 'reports', title: 'Reports & analytics', Component: lazy(() => import('@/portals/org/Reports')), navKey: 'org-reports' },
  { path: 'reports/view/:reportCode', title: 'Report', Component: lazy(() => import('@/portals/org/ReportView')), navKey: 'org-reports' },
  { path: 'reports/builder', title: 'Report builder', Component: lazy(() => import('@/portals/org/ReportBuilder')), navKey: 'org-builder' },
  { path: 'notifications', title: 'Notifications & alerts', Component: lazy(() => import('@/portals/org/Notifications')), navKey: 'org-notifications' },
  { path: 'integrations', title: 'Webhooks & API', Component: lazy(() => import('@/portals/org/Integrations')), navKey: 'org-integrations' },
  { path: 'devices', title: 'Devices', Component: lazy(() => import('@/portals/org/Devices')), navKey: 'org-devices', live: true },
  { path: 'audit', title: 'Audit logs', Component: lazy(() => import('@/portals/org/Audit')), navKey: 'org-audit', live: true },
  { path: 'config-history', title: 'Configuration history', Component: lazy(() => import('@/portals/org/ConfigHistory')), navKey: 'org-config' },
  { path: 'profile', title: 'My profile', Component: lazy(() => import('@/portals/employee/Profile')), open: true, live: true },
];

export const MANAGER_ROUTES: ScreenRoute[] = [
  { path: '', title: 'Manager dashboard', Component: lazy(() => import('@/portals/manager/Dashboard')) },
  { path: 'team', title: 'Team live status', Component: lazy(() => import('@/portals/manager/TeamStatus')) },
  { path: 'location', title: 'Team live location', Component: lazy(() => import('@/portals/manager/TeamLocation')) },
  { path: 'attendance', title: 'Attendance monitoring', Component: lazy(() => import('@/portals/manager/Attendance')) },
  { path: 'beat-plans', title: 'Beat plan approval', Component: lazy(() => import('@/portals/manager/BeatPlanApproval')) },
  { path: 'visits', title: 'Visit monitoring', Component: lazy(() => import('@/portals/manager/Visits')) },
  { path: 'tasks', title: 'Task assignment', Component: lazy(() => import('@/portals/manager/Tasks')) },
  { path: 'performance', title: 'Employee performance', Component: lazy(() => import('@/portals/manager/Performance')) },
  { path: 'approvals', title: 'Approvals inbox', Component: lazy(() => import('@/portals/manager/Approvals')), live: true },
  { path: 'reports', title: 'Team reports', Component: lazy(() => import('@/portals/manager/Reports')) },
  { path: 'profile', title: 'My profile', Component: lazy(() => import('@/portals/employee/Profile')), live: true },
];

export const EMPLOYEE_ROUTES: ScreenRoute[] = [
  { path: '', title: 'My dashboard', Component: lazy(() => import('@/portals/employee/Dashboard')) },
  { path: 'beat-plan', title: 'My beat plan', Component: lazy(() => import('@/portals/employee/BeatPlan')) },
  { path: 'visits', title: 'My visits', Component: lazy(() => import('@/portals/employee/Visits')) },
  { path: 'tasks', title: 'My tasks', Component: lazy(() => import('@/portals/employee/Tasks')) },
  { path: 'attendance', title: 'My attendance', Component: lazy(() => import('@/portals/employee/Attendance')) },
  { path: 'leave', title: 'Leave', Component: lazy(() => import('@/portals/employee/Leave')) },
  { path: 'expenses', title: 'My expenses', Component: lazy(() => import('@/portals/employee/Expenses')) },
  { path: 'profile', title: 'My profile', Component: lazy(() => import('@/portals/employee/Profile')), live: true },
];
