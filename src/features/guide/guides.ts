/**
 * The clickable user guides of the web portals. A guide is data: an ordered list of steps, each pointing at
 * elements that already exist on a screen. A guide never saves, sends or deletes anything itself: `press` steps only
 * open a form or a tab, every save stays the person's own click.
 *
 * Every new screen or changed flow brings its guide along (README, "User guide"): add or change it here, its texts in
 * `src/i18n/en.guide.ts`, and walk it in `e2e/user-guide.spec.ts`. `guide.test.ts` fails when a part is gone.
 */
import type { LucideIcon } from 'lucide-react';
import {
  AlertTriangle,
  Building2,
  Calendar,
  CalendarCheck,
  CalendarOff,
  Clock3,
  Construction,
  Inbox,
  Layers,
  ListTodo,
  Map as MapIcon,
  Receipt,
  Route,
  Send,
  Settings2,
  ShieldCheck,
  Store,
  UserPlus,
} from 'lucide-react';
import type { MessageKey } from '@/i18n';
import type { PortalKey } from '@/store/session';
import { CALENDAR_LAYER_KEYS, MAP_LAYER_KEYS } from '@/features/insights/calendar/layerKeys';
import { PERMS9 } from '@/features/fieldwork/perms';
import { PERMS7 } from '@/features/orgcore/perms';
import { PERMS8 } from '@/features/planning/perms';

export type GuidePortal = Exclude<PortalKey, 'MOBILE'>;

export interface GuideStep {
  key: string;
  /** Path of the screen in the portal's routes (`src/app/screens.ts`), e.g. `beats/:beatId`. */
  screen: string;
  /** Opened when the step starts, unless that address is already open. Screens of one record have none. */
  to?: string;
  /** CSS selectors: the first visible element of each is highlighted, together. Empty = the text only. */
  targets: readonly string[];
  /** The step is done by pressing the highlighted element, which only opens something. */
  press?: boolean;
  /**
   * The page moves on by itself here: when the highlighted part goes away the guide follows to the step whose part
   * shows now. Between two such steps the card has no Next or Back; the form's own buttons lead.
   */
  follow?: boolean;
  /** Any of these permissions; without one the step is left out. */
  perm?: readonly string[];
  /** Labels of the screen used in the text, so the guide always names a button as the screen does. */
  labels?: Readonly<Record<string, MessageKey>>;
}

export interface Guide {
  id: string;
  icon: LucideIcon;
  /** Any of these permissions, on top of what the first screen itself asks for. */
  perm: readonly string[];
  /** A permission of `perm` counts only while this module is on (a page whose parts each need a key and a module). */
  modules?: Readonly<Record<string, string | null>>;
  steps: readonly GuideStep[];
}

const id = (testId: string) => `[data-testid="${testId}"]`;
const tab = (key: string) => `[role="tab"][data-tab="${key}"]`;

/** Planning is the same page in the Organization and the Manager portal. */
const planGuide = (base: string, screen: string): Guide => ({
  id: 'plan',
  icon: CalendarCheck,
  perm: PERMS8.planCreate,
  steps: [
    { key: 'open', screen, to: `${base}/${screen}`, targets: [id('p8-plan-new')], press: true, labels: { add: 'p8.plan.new' } },
    { key: 'kind', screen, targets: [id('p8-create-kind'), id('p8-create-period')], labels: { month: 'p8.kind.MONTH', week: 'p8.kind.WEEK' } },
    { key: 'who', screen, targets: [id('p8-create-owner'), id('p8-create-node')], labels: { fill: 'p8.plan.generate' } },
    { key: 'create', screen, targets: [id('p8-create-confirm')], labels: { create: 'p8.plan.create' } },
    { key: 'days', screen: `${screen}/:planId`, targets: [id('p8-builder-calendar'), id('p8-commitments')] },
    { key: 'fill', screen: `${screen}/:planId`, targets: [id('p8-candidates'), id('p8-activities')] },
    { key: 'save', screen: `${screen}/:planId`, targets: [id('p8-builder-save')], labels: { save: 'p8.builder.save' } },
    { key: 'submit', screen: `${screen}/:planId`, targets: [id('p8-builder-submit')] },
  ],
});

/**
 * Phase 11 W7: the calendar and the map read the same pages in the Organization and the Manager portal; the own calendar
 * of a person has no choice of whom. Both only look, so viewing is enough — the key of a layer with its module on (§B9),
 * so that the page has something to show for every step.
 */
const keysOf = (table: Record<string, { key: string; module: string | null }>) => Object.fromEntries(Object.values(table).map((x) => [x.key, x.module]));
const CALENDAR_NEEDS = keysOf(CALENDAR_LAYER_KEYS);
const MAP_NEEDS = keysOf(MAP_LAYER_KEYS);
const calendarGuide = (base: string, own = false): Guide => ({
  // the own calendar has its own words (mine, not the team's)
  id: own ? 'myCalendar' : 'calendar',
  icon: Calendar,
  // the own calendar needs no key (§13.B1): any of the person's own work opens it
  perm: own ? [...Object.keys(CALENDAR_NEEDS), ...PERMS9.leaveRequest] : Object.keys(CALENDAR_NEEDS),
  modules: CALENDAR_NEEDS,
  steps: [
    { key: 'view', screen: 'calendar', to: `${base}/calendar?view=month`, targets: [id('cal-view'), id('cal-month')], labels: { today: 'insights.cal.today' } },
    ...(own ? [] : [{ key: 'who', screen: 'calendar', targets: [id('cal-subject')] }]),
    { key: 'layers', screen: 'calendar', targets: [id('cal-layers')] },
    { key: 'day', screen: 'calendar', targets: [id('cal-grid')] },
  ],
});
const mapGuide = (base: string): Guide => ({
  id: 'map',
  icon: MapIcon,
  perm: Object.keys(MAP_NEEDS),
  modules: MAP_NEEDS,
  steps: [
    { key: 'day', screen: 'map', to: `${base}/map`, targets: [id('map-date'), id('map-subject')] },
    { key: 'layers', screen: 'map', targets: [id('map-layers')] },
    { key: 'area', screen: 'map', targets: [id('map-area')], labels: { area: 'insights.map.thisArea' } },
    { key: 'list', screen: 'map', targets: [id('map-list')] },
  ],
});

const ORG_GUIDES: readonly Guide[] = [
  {
    id: 'orgSetup',
    icon: Settings2,
    perm: PERMS7.settingsManage,
    steps: [
      { key: 'profile', screen: 'settings', to: '/org/settings?tab=profile', targets: [tab('profile')] },
      { key: 'formats', screen: 'settings', to: '/org/settings?tab=localization', targets: [id('p7-loc-timezone'), id('p7-loc-currency'), id('p7-loc-date')] },
      { key: 'workingDays', screen: 'settings', to: '/org/settings?tab=localization', targets: [id('p7-loc-working-days')] },
      { key: 'saveFormats', screen: 'settings', to: '/org/settings?tab=localization', targets: [id('p7-localisation-save')], labels: { save: 'p7.save' } },
      { key: 'planning', screen: 'settings', to: '/org/settings?tab=planning', targets: [id('p7-plan-lock'), id('p7-plan-sameday')] },
      { key: 'numbering', screen: 'settings', to: '/org/settings?tab=planning', targets: [id('p7-idgen-employeeId')], labels: { save: 'p7.save' } },
      { key: 'calendar', screen: 'settings', to: '/org/settings?tab=calendar', targets: [id('p7-cal-add')], perm: PERMS7.calendarManage },
      { key: 'modules', screen: 'settings', to: '/org/settings?tab=modules', targets: [tab('modules')], perm: PERMS7.moduleManage },
    ],
  },
  {
    id: 'employee',
    icon: UserPlus,
    perm: PERMS7.employeeCreate,
    steps: [
      { key: 'open', screen: 'employees', to: '/org/employees', targets: [id('p7-emp-add')], press: true, labels: { add: 'p7.emp.add' } },
      { key: 'person', screen: 'employees', targets: [id('p7-emp-code'), id('p7-emp-name'), id('p7-emp-mobile'), id('p7-emp-email')] },
      { key: 'job', screen: 'employees', targets: [id('p7-emp-dept'), id('p7-emp-desig')] },
      { key: 'access', screen: 'employees', targets: [id('p7-emp-access')] },
      { key: 'save', screen: 'employees', targets: [id('p7-emp-save')], labels: { save: 'p7.save' } },
      { key: 'done', screen: 'employees/:employeeId', targets: [] },
    ],
  },
  {
    id: 'role',
    icon: ShieldCheck,
    perm: ['role.record.manage'],
    steps: [
      { key: 'open', screen: 'roles', to: '/org/roles', targets: [id('roles-new')], press: true, labels: { add: 'rbac.roles.new' } },
      { key: 'start', screen: 'roles', targets: [id('role-create-start')], labels: { template: 'rbac.create.fromTemplate', blank: 'rbac.create.blank' } },
      { key: 'name', screen: 'roles', targets: ['#role-name', '#role-key'] },
      { key: 'save', screen: 'roles', targets: [id('reason-confirm')], labels: { save: 'rbac.create.submit' } },
      { key: 'permissions', screen: 'roles/:roleId', targets: ['[data-testid^="perm-group-"]'] },
      { key: 'savePermissions', screen: 'roles/:roleId', targets: [id('perm-save'), id('perm-savebar')], labels: { save: 'rbac.matrix.save' } },
      { key: 'channel', screen: 'roles/:roleId', targets: [id('calculated-channel'), id('confirmed-channel')], labels: { confirm: 'rbac.confirm.button' } },
      { key: 'people', screen: 'roles/:roleId', targets: [tab('holders')] },
    ],
  },
  {
    id: 'customer',
    icon: Store,
    perm: PERMS7.customerCreate,
    steps: [
      { key: 'open', screen: 'customers', to: '/org/customers', targets: [id('p7-cust-add')], press: true, labels: { add: 'p7.cust.add' } },
      { key: 'basics', screen: 'customers', targets: [id('p7-cust-code'), id('p7-cust-name'), id('p7-cust-type')] },
      { key: 'frequency', screen: 'customers', targets: [id('p7-cust-class'), id('p7-cust-frequency')] },
      { key: 'owner', screen: 'customers', targets: [id('p7-cust-form-node'), id('p7-cust-form-user')] },
      { key: 'location', screen: 'customers', targets: [id('p7-cust-map')] },
      { key: 'save', screen: 'customers', targets: [id('p7-cust-save')], labels: { save: 'p7.save' } },
      { key: 'done', screen: 'customers/:customerId', targets: [] },
    ],
  },
  {
    id: 'beat',
    icon: Route,
    perm: PERMS7.beatManage,
    steps: [
      { key: 'open', screen: 'beats', to: '/org/beats', targets: [id('p7-beat-add')], press: true, labels: { add: 'p7.beat.add' } },
      { key: 'basics', screen: 'beats', targets: [id('p7-beat-name'), id('p7-beat-frequency')] },
      { key: 'days', screen: 'beats', targets: [id('p7-beat-form-node'), id('p7-beat-days')] },
      { key: 'save', screen: 'beats', targets: [id('reason-confirm')], labels: { save: 'p7.save' } },
      { key: 'customers', screen: 'beats/:beatId', targets: [id('p7-beat-add-customers')] },
      { key: 'order', screen: 'beats/:beatId', targets: [id('p7-beat-customers')], labels: { save: 'p7.beat.saveSequence' } },
      { key: 'assignTab', screen: 'beats/:beatId', targets: [tab('assignments')], press: true, perm: PERMS7.beatAssign, labels: { tab: 'p7.beat.assignments' } },
      { key: 'assign', screen: 'beats/:beatId', targets: [id('p7-beat-assign-form')], perm: PERMS7.beatAssign, labels: { assign: 'p7.beat.assign' } },
    ],
  },
  planGuide('/org', 'beat-plans'),
  calendarGuide('/org'),
  mapGuide('/org'),
];

/** Stands for the platform roles that may change things (`canWritePlatform`); the others get no guides. */
const PLATFORM_WRITE = ['platform.write'];
const wizard = (step: string) => `[data-testid="wizard-card"][data-step="${step}"]`;

const SA_GUIDES: readonly Guide[] = [
  {
    id: 'tenant',
    icon: Building2,
    perm: PLATFORM_WRITE,
    steps: [
      { key: 'open', screen: 'tenants', to: '/sa/tenants', targets: [id('tenants-onboard')], press: true, labels: { add: 'sa.tenants.onboard' } },
      { key: 'company', screen: 'tenants/new', targets: [wizard('company')], follow: true, labels: { next: 'p.next' } },
      { key: 'subscription', screen: 'tenants/new', targets: [wizard('subscription')], follow: true, labels: { next: 'p.next' } },
      { key: 'modules', screen: 'tenants/new', targets: [wizard('modules')], follow: true, labels: { next: 'p.next' } },
      { key: 'branding', screen: 'tenants/new', targets: [wizard('branding')], follow: true, labels: { next: 'p.next' } },
      { key: 'admin', screen: 'tenants/new', targets: [wizard('admin')], follow: true, labels: { next: 'p.next' } },
      { key: 'review', screen: 'tenants/new', targets: [wizard('review')], follow: true, labels: { create: 'sa.wiz.create' } },
      { key: 'done', screen: 'tenants/:tenantId', targets: [] },
    ],
  },
  {
    id: 'saPlan',
    icon: Layers,
    perm: PLATFORM_WRITE,
    steps: [
      { key: 'open', screen: 'plans', to: '/sa/plans', targets: [id('plan-new')], press: true, labels: { add: 'sa.plans.new' } },
      { key: 'basics', screen: 'plans', targets: [id('plan-basics')] },
      { key: 'includes', screen: 'plans', targets: [id('plan-entitlements')], labels: { unlimited: 'p.unlimited' } },
      { key: 'prices', screen: 'plans', targets: [id('plan-prices')], labels: { add: 'sa.plans.addPrice' } },
      { key: 'save', screen: 'plans', targets: [id('reason-confirm')], labels: { save: 'p.save' } },
    ],
  },
  {
    id: 'platformUser',
    icon: UserPlus,
    perm: PLATFORM_WRITE,
    steps: [
      { key: 'open', screen: 'users', to: '/sa/users', targets: [id('pu-invite')], press: true, labels: { add: 'sa.pu.invite' } },
      { key: 'person', screen: 'users', targets: ['#pu-name', '#pu-email'] },
      { key: 'roles', screen: 'users', targets: [id('pu-role-checks')] },
      { key: 'send', screen: 'users', targets: [id('reason-confirm')], labels: { send: 'sa.pu.sendInvite' } },
    ],
  },
  {
    id: 'maintenance',
    icon: Construction,
    perm: PLATFORM_WRITE,
    steps: [
      { key: 'open', screen: 'banners', to: '/sa/banners', targets: [id('mnt-start')], press: true, labels: { add: 'sa.mnt.enable' } },
      { key: 'when', screen: 'banners', targets: [id('mnt-when')] },
      { key: 'message', screen: 'banners', targets: [id('mnt-message')], labels: { signIn: 'sa.mnt.allowLogin' } },
      { key: 'start', screen: 'banners', targets: [id('reason-confirm')], labels: { start: 'sa.mnt.enable' } },
    ],
  },
];

const MANAGER_GUIDES: readonly Guide[] = [
  {
    id: 'approval',
    icon: Inbox,
    perm: ['approval.request.act'],
    steps: [
      { key: 'inbox', screen: 'approvals', to: '/mgr/approvals', targets: [tab('mine')], labels: { mine: 'ai.box.mine' } },
      { key: 'pick', screen: 'approvals', targets: [id('ai-list')], follow: true },
      { key: 'check', screen: 'approvals', targets: [id('ai-detail')] },
      { key: 'decide', screen: 'approvals', targets: [id('ai-actions')], labels: { approve: 'ai.approve', reject: 'ai.reject', back: 'ai.return' } },
    ],
  },
  planGuide('/mgr', 'plan-builder'),
  {
    id: 'daily',
    icon: Send,
    perm: PERMS8.planPublish,
    steps: [
      { key: 'date', screen: 'daily-plans', to: '/mgr/daily-plans', targets: [id('p8-daily-date')] },
      { key: 'prepare', screen: 'daily-plans', targets: [id('p8-daily-generate')], perm: PERMS8.planCreate, labels: { prepare: 'p8.daily.generate' } },
      { key: 'publish', screen: 'daily-plans', targets: [id('p8-daily-publish'), id('p8-daily-publish-all')], labels: { all: 'p8.daily.publishAllReady' } },
    ],
  },
  {
    id: 'missed',
    icon: AlertTriangle,
    perm: PERMS8.exceptionAction,
    steps: [
      { key: 'kinds', screen: 'exceptions', to: '/mgr/exceptions', targets: [tab('ALL'), tab('WAITING')], labels: { waiting: 'p8.exc.waitingTab' } },
      { key: 'pick', screen: 'exceptions', targets: [id('p8-exc-list')], follow: true },
      { key: 'look', screen: 'exceptions', targets: [id('p8-exc-detail')] },
      { key: 'act', screen: 'exceptions', targets: [id('p8-exc-actions')], labels: { move: 'p8.exc.action.RESCHEDULE', give: 'p8.exc.action.REASSIGN' } },
    ],
  },
  {
    id: 'task',
    icon: ListTodo,
    perm: PERMS9.taskCreate,
    steps: [
      { key: 'open', screen: 'tasks', to: '/mgr/tasks', targets: [id('p9-task-new')], press: true, labels: { add: 'p9.task.new' } },
      { key: 'what', screen: 'tasks', targets: ['#p9-task-title', id('p9-task-category'), '#p9-task-due'] },
      { key: 'who', screen: 'tasks', targets: [id('p9-task-person')], labels: { to: 'p9.task.assignTo' } },
      { key: 'assign', screen: 'tasks', targets: [id('p9-task-create')], follow: true, labels: { assign: 'p9.task.assign' } },
      { key: 'track', screen: 'tasks', targets: [tab('created')], labels: { mine: 'p9.task.createdByMe' } },
    ],
  },
  calendarGuide('/mgr'),
  mapGuide('/mgr'),
];

const EMPLOYEE_GUIDES: readonly Guide[] = [
  {
    id: 'myPlan',
    icon: Route,
    perm: PERMS8.planView,
    steps: [
      { key: 'period', screen: 'beat-plan', to: '/me/beat-plan', targets: [id('p8-plan-period'), id('p8-plan-status-filter')] },
      { key: 'pick', screen: 'beat-plan', targets: [id('p8-plan-list')] },
      { key: 'days', screen: 'beat-plan/:planId', targets: [id('p8-builder-calendar'), id('p8-commitments')] },
    ],
  },
  {
    id: 'myTask',
    icon: ListTodo,
    perm: PERMS9.taskView,
    steps: [
      { key: 'pick', screen: 'tasks', to: '/me/tasks', targets: [id('p9-tasks')], follow: true },
      { key: 'look', screen: 'tasks', targets: [id('p9-task-detail')] },
      { key: 'act', screen: 'tasks', targets: ['[data-testid^="p9-task-act-"]'] },
      { key: 'comment', screen: 'tasks', targets: ['#p9-task-comment'], labels: { send: 'p9.task.comment' } },
    ],
  },
  {
    id: 'correction',
    icon: Clock3,
    perm: PERMS9.corrRequest,
    steps: [
      { key: 'month', screen: 'attendance', to: '/me/attendance', targets: [id('p9-my-att-month')] },
      { key: 'open', screen: 'attendance', targets: [id('p9-my-corr')], press: true, labels: { add: 'p9.att.corrRequest', day: 'p9.att.correctDay' } },
      { key: 'what', screen: 'attendance', targets: ['#p9-corr-date', id('p9-corr-kind')] },
      { key: 'reason', screen: 'attendance', targets: [id('p9-corr-reason'), '#p9-corr-remark'] },
      { key: 'send', screen: 'attendance', targets: [id('p9-corr-send')], follow: true, labels: { send: 'p9.att.corrSend' } },
      { key: 'track', screen: 'attendance', targets: [id('p9-corrections')] },
    ],
  },
  {
    id: 'leave',
    icon: CalendarOff,
    perm: PERMS9.leaveRequest,
    steps: [
      { key: 'balance', screen: 'leave', to: '/me/leave', targets: [id('p9-my-leave-balances')] },
      { key: 'open', screen: 'leave', targets: [id('p9-leave-apply')], press: true, labels: { add: 'p9.leave.apply' } },
      { key: 'days', screen: 'leave', targets: [id('p9-leave-type'), '#p9-leave-from', '#p9-leave-to'] },
      { key: 'reason', screen: 'leave', targets: [id('p9-leave-reason')] },
      { key: 'send', screen: 'leave', targets: [id('p9-leave-send')], follow: true, labels: { send: 'p9.leave.send' } },
      { key: 'track', screen: 'leave', targets: [id('p9-leave-requests')] },
    ],
  },
  {
    id: 'claim',
    icon: Receipt,
    perm: PERMS9.claimSubmit,
    steps: [
      { key: 'pick', screen: 'expenses', to: '/me/expenses', targets: [id('p9-claims')], follow: true },
      { key: 'look', screen: 'expenses', targets: [id('p9-claim-detail')] },
    ],
  },
  calendarGuide('/me', true),
];

export const GUIDES: Record<GuidePortal, readonly Guide[]> = {
  SUPER_ADMIN: SA_GUIDES,
  ORG: ORG_GUIDES,
  MANAGER: MANAGER_GUIDES,
  EMPLOYEE: EMPLOYEE_GUIDES,
};

export const stepTitleKey = (guide: string, step: string) => `guide.${guide}.${step}.title` as MessageKey;
export const stepBodyKey = (guide: string, step: string) => `guide.${guide}.${step}.body` as MessageKey;
export const guideTitleKey = (guide: string) => `guide.${guide}.title` as MessageKey;
export const guideAboutKey = (guide: string) => `guide.${guide}.about` as MessageKey;
