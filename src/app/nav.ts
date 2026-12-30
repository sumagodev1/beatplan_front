/**
 * Portal navigation. Every item declares the permission(s) that make it visible, so the menu is
 * generated from the user's effective permissions (RBAC engine). Labels may use tenant terminology.
 */
import type { LucideIcon } from 'lucide-react';
import {
  Activity, BarChart3, BookA, ListChecks, Bell, Boxes, Building2, CalendarCheck, CalendarDays, ClipboardCheck, Cpu, Database, FileBarChart,
  FileClock, FormInput, GitBranch, GitFork, Inbox, KeyRound, LayoutDashboard, LifeBuoy, ListTodo, Map, MapPin,
  Megaphone, Network, Package, Palette, Plug, Receipt, Route, ScrollText, Settings, ShieldCheck, SlidersHorizontal, Smartphone, Sparkles,
  Store, TrendingUp, UserCheck, UserCog, UserRound, Users, Workflow, Waypoints, Layers, Timer, Gauge, UserPlus,
  BadgeCheck, Briefcase, ToggleRight, CircleDot, Copy, Upload, UsersRound, AlertTriangle, UserX, MessageSquareWarning, CalendarOff, Settings2,
  Download, Calendar, LayoutTemplate, Sigma,
} from 'lucide-react';
import type { Terminology } from '@/types';
import type { PortalKey } from '@/store/session';
import { hasMessage, t } from '@/i18n';
import { portalAccessKey } from '@/features/rbac/surfaces';
import { PERMS8 } from '@/features/planning/perms';
import { PERMS9 } from '@/features/fieldwork/perms';

/** Phase 11 §13.B1: any of these opens the calendar entries (each layer still checks its own key). */
export const CALENDAR_KEYS = ['plan.record.view', 'visit.record.view', 'task.record.view', 'att.record.view'];
/** Phase 11 §13.B1: any of these opens the map entries (each layer still checks its own key). */
export const MAP_KEYS = ['customer.record.view', 'visit.record.view', 'plan.record.view', 'territory.node.view', 'beat.record.view', 'geofence.record.view', 'gps.live.view'];

export interface NavItem {
  key: string;
  label: string | ((t: Terminology) => string);
  to: string;
  icon: LucideIcon;
  /** Visible if the user has ANY of these permissions. Omit = always visible inside the portal. */
  perm?: string | string[];
  end?: boolean;
  /**
   * Entitlement module key (backend feature catalogue) the screen belongs to. When the organization does not have
   * the module enabled the item is hidden and the route shows "module not enabled" (the API enforces it as well).
   */
  module?: string;
  /**
   * Shown only when the caller holds this permission with organization-wide scope (whole-tree actions such as a
   * restructure; narrower holders would only reach a denied page — the route keeps that page for deep links).
   */
  orgScope?: string;
  /** Badge counter key resolved by the shell. */
  badge?: 'approvals' | 'notifications' | 'pendingCustomers' | 'tasks';
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

/** Super Admin menu: labels are i18n keys (resolved at render, so they follow the language). */
export const SA_NAV: NavGroup[] = [
  {
    label: 'nav.sa.overview',
    items: [{ key: 'sa-dash', label: () => t('nav.sa.dashboard'), to: '/sa', icon: LayoutDashboard, end: true }],
  },
  {
    label: 'nav.sa.tenantsGroup',
    items: [
      { key: 'sa-tenants', label: () => t('nav.sa.tenants'), to: '/sa/tenants', icon: Building2 },
      { key: 'sa-onboard', label: () => t('nav.sa.onboard'), to: '/sa/tenants/new', icon: Sparkles },
      { key: 'sa-quotas', label: () => t('nav.sa.quotas'), to: '/sa/quotas', icon: Network },
      { key: 'sa-subs', label: () => t('nav.sa.subscriptions'), to: '/sa/subscriptions', icon: Receipt },
      { key: 'sa-usage', label: () => t('nav.sa.usage'), to: '/sa/usage', icon: BarChart3 },
      { key: 'sa-plans', label: () => t('nav.sa.plans'), to: '/sa/plans', icon: Package },
    ],
  },
  {
    label: 'nav.sa.configuration',
    items: [
      { key: 'sa-blueprints', label: () => t('nav.sa.blueprints'), to: '/sa/blueprints', icon: Layers },
      { key: 'sa-branding', label: () => t('nav.sa.branding'), to: '/sa/branding', icon: Palette },
    ],
  },
  {
    label: 'nav.sa.operations',
    items: [
      { key: 'sa-users', label: () => t('nav.sa.users'), to: '/sa/users', icon: Users },
      { key: 'sa-audit', label: () => t('nav.sa.audit'), to: '/sa/audit', icon: ScrollText },
      { key: 'sa-banners', label: () => t('nav.sa.banners'), to: '/sa/banners', icon: Megaphone },
      { key: 'sa-jobs', label: () => t('nav.sa.jobs'), to: '/sa/jobs', icon: Timer },
      { key: 'sa-versions', label: () => t('nav.sa.versions'), to: '/sa/app-versions', icon: Smartphone },
      { key: 'sa-support', label: () => t('nav.sa.support'), to: '/sa/support', icon: LifeBuoy },
      { key: 'sa-settings', label: () => t('nav.sa.settings'), to: '/sa/settings', icon: Settings },
      { key: 'sa-security', label: () => t('nav.sa.security'), to: '/sa/security', icon: ShieldCheck },
    ],
  },
];

export const ORG_NAV: NavGroup[] = [
  {
    label: 'Overview',
    items: [
      { key: 'org-dash', label: 'Dashboard', to: '/org', icon: LayoutDashboard, end: true, perm: 'dashboard.org.view' },
      { key: 'org-approvals', label: 'Approvals', to: '/org/approvals', icon: Inbox, perm: ['approval.inbox.view', 'approval.request.act'], badge: 'approvals', module: 'approvals' },
      { key: 'org-approval-delegations', label: 'Approval delegations', to: '/org/approvals/delegations', icon: UserCheck, perm: 'approval.delegation.manage', module: 'approvals' },
      { key: 'org-notifications', label: 'Notifications', to: '/org/notifications', icon: Bell, perm: ['notify.center.view', 'notify.template.manage', 'notify.channel.manage'], badge: 'notifications', module: 'notifications' },
      // Phase 9 (PHASE9_CONTRACT §10.5): events, templates, channels and the delivery log (OA-27).
      { key: 'org-notification-templates', label: () => t('p9.nav.notifySettings'), to: '/org/notifications/settings', icon: Settings2, perm: [...PERMS9.notifyAdmin], module: 'notifications' },
    ],
  },
  {
    label: 'Field operations',
    items: [
      // Phase 8 (PHASE8_CONTRACT §11.0 navigation seed). Daily publish and absence replanning open from Plans / Exceptions.
      { key: 'org-beat', label: (t) => t.beatPlans, to: '/org/beat-plans', icon: Route, perm: [...PERMS8.planView], module: 'beat_planning' },
      { key: 'org-targets', label: () => t('p8.nav.targets'), to: '/org/targets', icon: TrendingUp, perm: [...PERMS8.targetView, ...PERMS8.targetEdit], module: 'targets' },
      { key: 'org-exceptions', label: () => t('p8.nav.exceptions'), to: '/org/exceptions', icon: AlertTriangle, perm: [...PERMS8.exceptionView, ...PERMS8.exceptionAction], module: 'beat_planning' },
      { key: 'org-issues', label: () => t('p8.nav.issues'), to: '/org/issues', icon: MessageSquareWarning, perm: [...PERMS8.issueView], module: 'beat_planning' },
      { key: 'org-daily', label: () => t('p8.nav.daily'), to: '/org/beat-plans/daily', icon: CalendarCheck, perm: [...PERMS8.planPublish], module: 'beat_planning' },
      // Readable by plan and exception viewers too (UI review H5): the screen shows the close button only with period.week.close.
      { key: 'org-week-closure', label: () => t('p8.nav.closure'), to: '/org/week-closure', icon: CalendarDays, perm: [...PERMS8.planView, ...PERMS8.periodClose, ...PERMS8.exceptionView], module: 'beat_planning' },
      { key: 'org-tracking', label: () => t('p9.nav.tracking'), to: '/org/tracking', icon: MapPin, perm: ['gps.live.view', 'gps.timeline.view'], module: 'gps_tracking' },
      { key: 'org-tracking-compliance', label: () => t('p9.nav.compliance'), to: '/org/tracking/compliance', icon: ShieldCheck, perm: [...PERMS9.gpsCompliance, ...PERMS9.auditView], module: 'gps_tracking' },
      { key: 'org-attendance', label: () => t('p9.nav.attendance'), to: '/org/attendance', icon: CalendarCheck, perm: [...PERMS9.attView, ...PERMS9.corrApprove], module: 'attendance' },
      { key: 'org-leave', label: () => t('p9.nav.leave'), to: '/org/leave', icon: CalendarOff, perm: [...PERMS9.leaveApprove, ...PERMS9.leaveBalanceManage], module: 'attendance' },
      { key: 'org-visits', label: (t) => t.visits, to: '/org/visits', icon: ClipboardCheck, perm: 'visit.record.view', module: 'visits' },
      { key: 'org-tasks', label: (t) => t.tasks, to: '/org/tasks', icon: ListTodo, perm: 'task.record.view', module: 'tasks' },
      { key: 'org-expenses', label: () => t('p9.nav.expenses'), to: '/org/expenses', icon: Receipt, perm: 'exp.claim.view', module: 'expenses' },
      { key: 'org-expense-policies', label: () => t('p9.nav.expensePolicies'), to: '/org/expenses/policies', icon: ShieldCheck, perm: [...PERMS9.policyManage], module: 'expenses' },
    ],
  },
  {
    label: 'Customers & territory',
    items: [
      { key: 'org-customers', label: (t) => t.customers, to: '/org/customers', icon: Store, perm: 'customer.record.view', badge: 'pendingCustomers', module: 'customers' },
      // Either permission opens it (PHASE5_CONTRACT §11.1 navigation seed: hierarchy.node.view OR territory.node.view).
      { key: 'org-territories', label: (t) => t.territories, to: '/org/territories', icon: Waypoints, perm: ['hierarchy.node.view', 'territory.node.view'], end: true },
      { key: 'org-territory-map', label: (t) => `${t.territory} map`, to: '/org/territories/map', icon: Map, perm: 'territory.node.view' },
      // Phase 7 (PHASE7_CONTRACT §11.1 navigation; fallbacks until the vendored catalogue carries the new keys).
      { key: 'org-geofences', label: () => t('p7.nav.geofences'), to: '/org/territories/geofences', icon: CircleDot, perm: ['geofence.record.view', 'geofence.record.manage', 'territory.node.view'] },
      { key: 'org-customer-verification', label: (tm) => t('p7.nav.verification', { Customer: tm.customer }), to: '/org/customers/verification', icon: BadgeCheck, perm: 'customer.record.verify', module: 'customers' },
      { key: 'org-customer-duplicates', label: (tm) => t('p7.nav.duplicates', { Customer: tm.customer }), to: '/org/customers/duplicates', icon: Copy, perm: ['customer.duplicate.review', 'customer.record.verify'], module: 'customers' },
      { key: 'org-beats', label: (tm) => tm.beats, to: '/org/beats', icon: Route, perm: ['beat.record.view', 'beat.record.manage', 'plan.record.view'], module: 'beat_planning' },
    ],
  },
  {
    label: 'People & hierarchy',
    items: [
      { key: 'org-employees', label: (t) => t.employees, to: '/org/employees', icon: Users, perm: 'employee.record.view' },
      { key: 'org-teams', label: () => t('p7.teams.title'), to: '/org/teams', icon: UsersRound, perm: ['team.record.view', 'team.record.manage', 'employee.record.view'] },
      // P7-S4 (OA-08): departments, designations and grades are master lists; this entry opens just those.
      { key: 'org-departments', label: () => t('p7.depts.title'), to: '/org/departments', icon: Briefcase, perm: ['masters.list.view', 'masters.list.manage'] },
      { key: 'org-imports', label: () => t('p7.import.title'), to: '/org/imports', icon: Upload, perm: ['employee.record.import', 'customer.record.import', 'org.calendar.manage', 'beat.record.manage', 'customer.record.create'] },
      { key: 'org-hierarchy', label: () => t('nav.org.hierarchy'), to: '/org/hierarchy', icon: Network, perm: 'hierarchy.node.view', end: true },
      { key: 'org-assign', label: () => t('nav.org.assign'), to: '/org/hierarchy/assignments', icon: UserCog, perm: ['hierarchy.assignment.manage', 'hierarchy.node.view'] },
      { key: 'org-restructure', label: () => t('nav.org.restructure'), to: '/org/hierarchy/restructure', icon: GitFork, perm: 'hierarchy.restructure.execute', orgScope: 'hierarchy.restructure.execute' },
      { key: 'org-roles', label: 'Roles', to: '/org/roles', icon: ShieldCheck, perm: 'role.record.view' },
      { key: 'org-perms', label: 'Access matrix', to: '/org/permissions', icon: KeyRound, perm: 'role.record.view' },
      { key: 'org-devices', label: 'Devices', to: '/org/devices', icon: Cpu, perm: 'device.record.view' },
    ],
  },
  {
    label: 'Metadata studio',
    items: [
      { key: 'org-entities', label: 'Entity builder', to: '/org/studio/entities', icon: Database, perm: 'studio.entity.manage', module: 'dynamic_entities' },
      { key: 'org-forms', label: 'Form builder', to: '/org/studio/forms', icon: FormInput, perm: 'studio.form.manage', module: 'dynamic_entities' },
      { key: 'org-form-submissions', label: 'Form submissions', to: '/org/studio/submissions', icon: ClipboardCheck, perm: ['form.submission.view', 'form.submission.create'], module: 'dynamic_entities' },
      { key: 'org-custom-fields', label: 'Custom fields', to: '/org/studio/custom-fields', icon: SlidersHorizontal, perm: 'org.custom_field.manage' },
      { key: 'org-workflows', label: 'Workflow builder', to: '/org/studio/workflows', icon: Workflow, perm: 'studio.workflow.manage', module: 'dynamic_entities' },
      { key: 'org-rules', label: 'Approval rules', to: '/org/studio/approval-rules', icon: GitBranch, perm: 'approval.rule.manage', module: 'approvals' },
      { key: 'org-masters', label: 'Master lists', to: '/org/studio/masters', icon: ListChecks, perm: ['masters.list.view', 'masters.list.manage'] },
      { key: 'org-terminology', label: 'Terminology', to: '/org/studio/terminology', icon: BookA, perm: 'terminology.term.manage' },
    ],
  },
  {
    label: 'Insights',
    items: [
      // §13.B1: opens with report.standard.view only (dashboard.org.view alone led to an empty page)
      { key: 'org-reports', label: 'Reports & analytics', to: '/org/reports', icon: FileBarChart, perm: 'report.standard.view', end: true, module: 'reports' },
      { key: 'org-builder', label: 'Report builder', to: '/org/reports/builder', icon: BarChart3, perm: 'report.builder.use', module: 'report_builder' },
      { key: 'org-exports', label: () => t('insights.nav.exports'), to: '/org/reports/exports', icon: Download, perm: 'report.export.run', module: 'reports' },
      { key: 'org-calendar-view', label: () => t('insights.nav.calendar'), to: '/org/calendar', icon: Calendar, perm: CALENDAR_KEYS },
      { key: 'org-map', label: () => t('insights.nav.map'), to: '/org/map', icon: Map, perm: MAP_KEYS },
    ],
  },
  {
    label: 'Administration',
    items: [
      { key: 'org-subscription', label: 'Subscription & usage', to: '/org/subscription', icon: Gauge, perm: ['org.profile.view', 'org.profile.manage'] },
      { key: 'org-users', label: 'Users & licences', to: '/org/users', icon: UserPlus, perm: 'employee.record.view' },
      { key: 'org-calendars', label: () => t('p7.nav.calendars'), to: '/org/settings/calendars', icon: CalendarDays, perm: ['org.calendar.view', 'org.calendar.manage'] },
      { key: 'org-dashboards', label: () => t('insights.nav.dashboards'), to: '/org/settings/dashboards', icon: LayoutTemplate, perm: 'dashboard.template.manage' },
      { key: 'org-kpis', label: () => t('insights.nav.kpis'), to: '/org/settings/kpis', icon: Sigma, perm: 'kpi.definition.manage', module: 'reports' },
      { key: 'org-modules', label: () => t('p7.mod.title'), to: '/org/settings/modules', icon: ToggleRight, perm: 'org.module.manage' },
      { key: 'org-settings', label: 'Organization settings', to: '/org/settings', icon: Settings, perm: ['org.profile.view', 'org.profile.manage', 'org.policy.manage'] },
      { key: 'org-integrations', label: 'Webhooks & API', to: '/org/integrations', icon: Plug, perm: ['integration.webhook.manage', 'integration.apikey.manage'], module: 'integrations' },
      { key: 'org-audit', label: 'Audit logs', to: '/org/audit', icon: ScrollText, perm: 'audit.log.view' },
      { key: 'org-config', label: 'Config history', to: '/org/config-history', icon: FileClock, perm: 'config.version.view' },
    ],
  },
];

/** Dynamic entities appear as menu items automatically (metadata-driven navigation). */
/**
 * Gate of a studio entity's records page (/org/records/:key): the item the server menu generates for an active entity
 * (beatplan_back NavigationService.entityRows) — permission entity.<key>.view, module dynamic_entities.
 */
export function recordsGateGroup(pathname: string): NavGroup[] {
  const m = /^\/org\/records\/([a-z][a-z0-9_]{1,63})\/?$/.exec(pathname);
  if (!m) return [];
  return [{ label: 'Records', items: [{ key: `org-records-${m[1]}`, label: m[1], to: `/org/records/${m[1]}`, icon: Boxes, perm: `entity.${m[1]}.view`, module: 'dynamic_entities' }] }];
}

export const MGR_NAV: NavGroup[] = [
  {
    label: 'My team',
    items: [
      { key: 'mgr-dash', label: 'Dashboard', to: '/mgr', icon: LayoutDashboard, end: true, perm: ['dashboard.team.view', 'portal.manager.access'] },
      { key: 'mgr-team', label: () => t('p9.nav.teamLive'), to: '/mgr/team', icon: Activity, perm: [...PERMS9.teamLive], module: 'gps_tracking' },
      { key: 'mgr-location', label: () => t('p9.nav.teamLocation'), to: '/mgr/location', icon: MapPin, perm: ['gps.live.view', 'gps.timeline.view'], module: 'gps_tracking' },
      { key: 'mgr-attendance', label: () => t('p9.nav.attendance'), to: '/mgr/attendance', icon: CalendarCheck, perm: [...PERMS9.attView, ...PERMS9.corrApprove], module: 'attendance' },
      { key: 'mgr-leave', label: () => t('p9.nav.leave'), to: '/mgr/leave', icon: CalendarOff, perm: [...PERMS9.leaveApprove], module: 'attendance' },
    ],
  },
  {
    label: 'Work',
    items: [
      { key: 'mgr-approvals', label: 'Approvals inbox', to: '/mgr/approvals', icon: Inbox, perm: ['approval.inbox.view', 'approval.request.act'], badge: 'approvals', module: 'approvals' },
      { key: 'mgr-plan-builder', label: () => t('p8.nav.builder'), to: '/mgr/plan-builder', icon: CalendarDays, perm: [...PERMS8.planCreate, ...PERMS8.planEdit], module: 'beat_planning' },
      { key: 'mgr-daily-publish', label: () => t('p8.nav.daily'), to: '/mgr/daily-plans', icon: CalendarCheck, perm: [...PERMS8.planPublish], module: 'beat_planning' },
      { key: 'mgr-targets', label: () => t('p8.nav.teamTargets'), to: '/mgr/targets', icon: TrendingUp, perm: [...PERMS8.targetView, ...PERMS8.targetAllocate], module: 'targets' },
      { key: 'mgr-exceptions', label: () => t('p8.nav.exceptions'), to: '/mgr/exceptions', icon: AlertTriangle, perm: [...PERMS8.exceptionView, ...PERMS8.exceptionAction], module: 'beat_planning' },
      { key: 'mgr-replanning', label: () => t('p8.nav.replanning'), to: '/mgr/replanning', icon: UserX, perm: [...PERMS8.replanManage], module: 'beat_planning' },
      { key: 'mgr-issues', label: () => t('p8.nav.issues'), to: '/mgr/issues', icon: MessageSquareWarning, perm: [...PERMS8.issueView, ...PERMS8.issueRespond], module: 'beat_planning' },
      { key: 'mgr-week-closure', label: () => t('p8.nav.closure'), to: '/mgr/week-closure', icon: CalendarDays, perm: [...PERMS8.planView, ...PERMS8.periodClose, ...PERMS8.exceptionView], module: 'beat_planning' },
      { key: 'mgr-visits', label: (t) => `${t.visit} monitoring`, to: '/mgr/visits', icon: ClipboardCheck, perm: 'visit.record.view', module: 'visits' },
      { key: 'mgr-tasks', label: (t) => `${t.task} assignment`, to: '/mgr/tasks', icon: ListTodo, perm: ['task.record.create', 'task.record.view'], module: 'tasks' },
      { key: 'mgr-expenses', label: () => t('p9.nav.claims'), to: '/mgr/expenses', icon: Receipt, perm: [...PERMS9.claimView, ...PERMS9.claimApprove], module: 'expenses' },
      { key: 'mgr-records', label: () => t('p10.mgrRec.nav'), to: '/mgr/records', icon: Database, perm: 'entity.*.view', module: 'dynamic_entities' },
    ],
  },
  {
    label: 'Performance',
    items: [
      { key: 'mgr-perf', label: () => t('p10.term.perfTitle'), to: '/mgr/performance', icon: TrendingUp, perm: ['dashboard.team.view', 'report.standard.view'] },
      { key: 'mgr-reports', label: 'Team reports', to: '/mgr/reports', icon: FileBarChart, perm: 'report.standard.view', module: 'reports' },
      { key: 'mgr-calendar', label: () => t('insights.nav.teamCalendar'), to: '/mgr/calendar', icon: Calendar, perm: CALENDAR_KEYS },
      { key: 'mgr-map', label: () => t('insights.nav.teamMap'), to: '/mgr/map', icon: Map, perm: MAP_KEYS },
    ],
  },
];

export const EMP_NAV: NavGroup[] = [
  {
    label: 'My work',
    items: [
      { key: 'me-dash', label: 'My dashboard', to: '/me', icon: LayoutDashboard, end: true },
      { key: 'me-beat', label: (t) => `My ${t.beatPlan.toLowerCase()}`, to: '/me/beat-plan', icon: Route, perm: [...PERMS8.planView], module: 'beat_planning' },
      { key: 'me-targets', label: () => t('p8.me.targets'), to: '/me/targets', icon: TrendingUp, perm: [...PERMS8.targetView], module: 'targets' },
      { key: 'me-visits', label: (t) => `My ${t.visits.toLowerCase()}`, to: '/me/visits', icon: ClipboardCheck, perm: 'visit.record.view', module: 'visits' },
      { key: 'me-tasks', label: (t) => `My ${t.tasks.toLowerCase()}`, to: '/me/tasks', icon: ListTodo, perm: 'task.record.view', badge: 'tasks', module: 'tasks' },
      // §13.B1: the own calendar needs no key
      { key: 'me-calendar', label: () => t('insights.nav.myCalendar'), to: '/me/calendar', icon: Calendar },
    ],
  },
  {
    label: 'Me',
    items: [
      { key: 'me-attendance', label: 'My attendance', to: '/me/attendance', icon: CalendarCheck, perm: ['att.record.view', 'att.record.mark', 'att.correction.request'], module: 'attendance' },
      { key: 'me-leave', label: 'Leave', to: '/me/leave', icon: CalendarDays, perm: 'leave.request.create', module: 'attendance' },
      { key: 'me-expenses', label: 'My expenses', to: '/me/expenses', icon: Receipt, perm: 'exp.claim.submit', module: 'expenses' },
      { key: 'me-profile', label: 'My profile', to: '/me/profile', icon: UserRound },
    ],
  },
];

export const PORTAL_NAV: Record<Exclude<PortalKey, 'MOBILE'>, NavGroup[]> = {
  SUPER_ADMIN: SA_NAV,
  ORG: ORG_NAV,
  MANAGER: MGR_NAV,
  EMPLOYEE: EMP_NAV,
};

/** The permission each portal needs: the access key of its navigation surface (platform data). */
export const PORTAL_ACCESS_PERM: Record<Exclude<PortalKey, 'SUPER_ADMIN'>, string> = {
  ORG: portalAccessKey('ORG'),
  MANAGER: portalAccessKey('MANAGER'),
  EMPLOYEE: portalAccessKey('EMPLOYEE'),
  MOBILE: portalAccessKey('MOBILE'),
};

export function navLabel(item: NavItem, term: Terminology): string {
  return typeof item.label === 'function' ? item.label(term) : item.label;
}

/** Group title: an i18n key when it is one, else the literal label. */
export function navGroupLabel(g: NavGroup): string {
  return hasMessage(g.label) ? t(g.label as Parameters<typeof t>[0]) : g.label;
}

/** Filter a nav tree by a permission predicate (used by the shell and the Permission "menu preview"). */
export function filterNav(groups: NavGroup[], has: (perm: string) => boolean, moduleOn: (module: string) => boolean = () => true): NavGroup[] {
  return groups
    .map((g) => ({ ...g, items: g.items.filter((i) => (!i.perm || (Array.isArray(i.perm) ? i.perm.some(has) : has(i.perm))) && (!i.module || moduleOn(i.module))) }))
    .filter((g) => g.items.length > 0);
}

/** Find the nav item that owns a path (longest prefix) — used for route-level permission guards. */
export function navItemForPath(groups: NavGroup[], path: string): NavItem | undefined {
  let best: NavItem | undefined;
  for (const g of groups)
    for (const i of g.items) {
      const match = i.end ? path === i.to : path === i.to || path.startsWith(i.to + '/');
      if (match && (!best || i.to.length > best.to.length)) best = i;
    }
  return best;
}

