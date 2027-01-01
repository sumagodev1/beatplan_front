// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { en, type MessageKey } from '@/i18n/en';
import { enGuide } from '@/i18n/en.guide';
import { t } from '@/i18n';
import { filterNav, PORTAL_NAV } from '@/app/nav';
import { DEFAULT_TERMINOLOGY } from '@/lib/terminology';
import { GUIDES, guideAboutKey, guideTitleKey, stepBodyKey, stepTitleKey, type GuidePortal } from './guides';
import { boxOf, canGoBack, findTargets, followTo, GUIDE_ROUTES, guidesFor, isAt, loadDone, movesOn, openDialog, placeCard, saveDone, screenOf, unionBox } from './logic';

const portals = Object.keys(GUIDES) as GuidePortal[];
const guides = portals.flatMap((portal) => GUIDES[portal].map((guide) => ({ portal, guide })));
const steps = guides.flatMap(({ portal, guide }) => guide.steps.map((step) => ({ portal, guide, step, name: `${portal} ${guide.id}.${step.key}` })));
const all = () => true;
const menuOf = (portal: GuidePortal, has: (p: string) => boolean = all, moduleOn: (m: string) => boolean = all) => new Set(filterNav(PORTAL_NAV[portal], has, moduleOn).flatMap((g) => g.items.map((i) => i.to)));
const offered = (portal: GuidePortal, has: (p: string) => boolean = all, moduleOn: (m: string) => boolean = all) => guidesFor(portal, has, menuOf(portal, has, moduleOn), moduleOn).map((g) => g.id);

const files = import.meta.glob(['/src/**/*.tsx', '!/src/**/*.test.tsx', '!/src/features/guide/**'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const source = (name: string): string => {
  const code = files[`/src/${name}.tsx`];
  if (code === undefined) throw new Error(`No file src/${name}.tsx`);
  return code;
};
/** Where the parts of a screen are written. A marker with the same name elsewhere does not help the guide. */
const SCREEN_FILES: Record<string, string[]> = {
  tenants: ['portals/sa/Tenants'],
  'tenants/new': ['portals/sa/TenantWizard'],
  'tenants/:tenantId': [],
  plans: ['portals/sa/Plans'],
  users: ['portals/sa/Users'],
  banners: ['portals/sa/Banners'],
  // the same address in two portals: settings of an organization, and the platform's map keys
  'studio/terminology': ['features/studio/Terminology'],
  settings: ['portals/org/Settings', 'features/orgcore/SettingsTabs', 'features/maps/MapSettings'],
  employees: ['features/orgcore/Employees'],
  'employees/:employeeId': [],
  roles: ['portals/org/Roles'],
  'roles/:roleId': ['portals/org/RoleEditor'],
  customers: ['features/orgcore/Customers'],
  'customers/:customerId': [],
  beats: ['features/orgcore/Beats'],
  'beats/:beatId': ['features/orgcore/Beats'],
  'beat-plans': ['features/planning/Plans'],
  'beat-plans/:planId': ['features/planning/PlanBuilder', 'features/planning/MonthlyCommitments'],
  'plan-builder': ['features/planning/Plans'],
  'plan-builder/:planId': ['features/planning/PlanBuilder', 'features/planning/MonthlyCommitments'],
  'beat-plan': ['features/planning/Plans'],
  'beat-plan/:planId': ['features/planning/PlanBuilder', 'features/planning/MonthlyCommitments'],
  approvals: ['features/approvals/Inbox'],
  'daily-plans': ['features/planning/DailyPublish'],
  exceptions: ['features/planning/Exceptions'],
  tasks: ['features/fieldwork/Tasks'],
  attendance: ['features/fieldwork/Attendance'],
  leave: ['features/fieldwork/Leave'],
  expenses: ['features/fieldwork/Expenses'],
  calendar: ['features/insights/calendar/CalendarPage'],
  map: ['features/insights/calendar/MapPage'],
  '': ['features/insights/dashboards/DashboardView'],
  visits: ['features/fieldwork/Visits'],
  'visits/:id': ['features/fieldwork/Visits'],
  targets: ['features/planning/Targets'],
  'week-closure': ['features/planning/WeekClosure'],
  reports: ['features/insights/reports/ReportsCatalogue'],
  'reports/view/:reportCode': ['features/insights/reports/ReportPage'],
  'reports/builder': ['features/insights/builder/BuilderPage'],
  'reports/exports': ['features/insights/exports/ExportsPage'],
  'settings/dashboards': ['features/insights/settings/DashboardSettings'],
  'settings/kpis': ['features/insights/settings/KpiSettings', 'features/insights/settings/KpiEditor'],
  performance: ['portals/manager/Performance', 'features/insights/PeriodPicker'],
};
const SCREEN_CODE = Object.fromEntries(Object.entries(SCREEN_FILES).map(([screen, names]) => [screen, names.map(source).join('\n')]));

/** In how many places of the code the part of a step is written. */
function places(selector: string, code: string): number {
  const count = (text: string, inside = code) => inside.split(text).length - 1;
  const prefix = /^\[data-testid\^="(.+)"\]$/.exec(selector)?.[1];
  if (prefix) return count(`data-testid={\`${prefix}\${`);
  const form = /^\[data-testid="wizard-card"\]\[data-step="(.+)"\]$/.exec(selector)?.[1];
  if (form) return count('data-testid="wizard-card" data-step={current}') && count(`{current === '${form}' && (`);
  const tab = /\[data-tab="(.+)"\]$/.exec(selector)?.[1];
  // The approval inbox makes its tabs from a list of boxes.
  if (tab) return count('<Tabs') && count(`key: '${tab}'`) + count(`InboxBox[] = canView ? ['${tab}'`);
  if (selector.startsWith('#')) return count(` id="${selector.slice(1)}"`);
  const id = /^\[data-testid="(.+)"\]$/.exec(selector)![1];
  // The form that asks for a reason is shared; a screen may open several, one at a time.
  if (id === 'reason-confirm') return count('<ReasonDialog') && count('data-testid="reason-confirm"', source('features/platform/ui'));
  // Ids built from a part: `p7-localisation-save`, `p7-idgen-employeeId`.
  if (id === 'p7-localisation-save') return count('data-testid={`${testId}-save`}') && count('testId="p7-localisation"');
  const kind = /^p7-idgen-(\w+)$/.exec(id)?.[1];
  if (kind) return count('data-testid={`p7-idgen-${kind}`}') && count(`<IdPatternSection kind="${kind}"`);
  return count(`data-testid="${id}"`) + count(`testId="${id}"`);
}

describe('guide definitions', () => {
  it('has a text for every guide and step, and no text without a step', () => {
    // One text may serve two portals (the same planning page).
    const used = new Set<string>([
      ...guides.flatMap(({ guide: g }) => [guideTitleKey(g.id), guideAboutKey(g.id)]),
      ...steps.flatMap(({ guide, step }) => [stepTitleKey(guide.id, step.key), stepBodyKey(guide.id, step.key)]),
    ]);
    const own = Object.keys(enGuide).filter((k) => !/^guide\.(button$|panel\.|card\.)/.test(k));
    expect([...used].sort()).toEqual(own.sort());
  });

  it.each(steps)('$name: every placeholder of the text is a screen label or a term', ({ guide, step }) => {
    const vars = Object.fromEntries(Object.entries(step.labels ?? {}).map(([k, key]) => [k, t(key)]));
    for (const key of [stepTitleKey(guide.id, step.key), stepBodyKey(guide.id, step.key)]) expect(t(key, vars)).not.toMatch(/[{}]/);
    const body = en[stepBodyKey(guide.id, step.key) as MessageKey] as string;
    for (const k of Object.keys(step.labels ?? {})) expect(body).toContain(`{${k}}`);
  });

  it.each(steps)('$name: its screen exists and works on the API, and its address opens that screen', ({ portal, step }) => {
    const route = GUIDE_ROUTES[portal].routes.find((r) => r.path === step.screen);
    expect(route?.live).toBe(true);
    if (step.to) expect(screenOf(portal, step.to.split('?')[0])).toBe(step.screen);
    // A screen of one record (":id") cannot be opened by the guide itself.
    if (step.screen.includes(':')) expect(step.to).toBeUndefined();
  });

  it('starts every guide with a page of the menu', () => {
    for (const { portal, guide } of guides) expect(menuOf(portal)).toContain(guide.steps[0].to?.split('?')[0]);
  });

  it('names a guide and a step once per portal', () => {
    for (const p of portals) expect(new Set(GUIDES[p].map((g) => g.id)).size).toBe(GUIDES[p].length);
    for (const { guide } of guides) expect(new Set(guide.steps.map((s) => s.key)).size).toBe(guide.steps.length);
  });

  it('never presses a button that saves, sends or decides', () => {
    for (const { step } of steps.filter((s) => s.step.press)) expect(step.targets.join()).not.toMatch(/save|confirm|submit|create|delete|approve/i);
  });

  it('uses the word of the organization for everything it can rename', () => {
    // Here "order" is a sequence and "visit" is what a person does, not the renamed things.
    const plain: Record<string, string> = {
      'guide.beat.about': 'order',
      'guide.beat.order.title': 'order',
      'guide.beat.assignTab.body': 'order',
      'guide.customer.about': 'visit',
      'guide.customer.frequency.title': 'visit',
      'guide.myPlan.about': 'visit',
    };
    const words = new RegExp(`\\b(?:${Object.values(DEFAULT_TERMINOLOGY).join('|')})\\b`, 'gi');
    const fixed = Object.entries(enGuide).flatMap(([key, text]) => (text.replace(/\{\w+\}/g, '').match(words) ?? []).filter((w) => w !== plain[key]).map((w) => `${key}: ${w}`));
    expect(fixed).toEqual([]);
  });

  it.each(steps)('$name: its parts are in the code of its own screen, each once', ({ step }) => {
    expect(SCREEN_CODE[step.screen], `add the files of "${step.screen}" to SCREEN_FILES`).toBeDefined();
    expect(step.targets.filter((s) => places(s, SCREEN_CODE[step.screen]) !== 1)).toEqual([]);
  });

  it('can point at a tab', () => {
    expect(source('components/ui/Tabs')).toContain('data-tab={it.key}');
  });
});

describe('who gets which guide', () => {
  it('offers all of a portal to someone who may do everything, and none without permissions', () => {
    expect(offered('SUPER_ADMIN')).toEqual(['tenant', 'saPlan', 'platformUser', 'maintenance', 'mapKeys']);
    expect(offered('ORG')).toEqual(['orgSetup', 'employee', 'role', 'customer', 'beat', 'plan', 'calendar', 'map', 'board', 'visit', 'achievement', 'weekClose', 'report', 'builder', 'dashboards', 'kpis']);
    expect(offered('MANAGER')).toEqual(['approval', 'plan', 'daily', 'missed', 'task', 'calendar', 'map', 'board', 'visit', 'achievement', 'weekClose', 'performance', 'report']);
    expect(offered('EMPLOYEE')).toEqual(['myPlan', 'myTask', 'correction', 'leave', 'claim', 'myCalendar', 'board', 'myTargets', 'phone']);
    for (const p of portals) expect(offered(p, () => false)).toEqual([]);
  });

  it('hides a guide when only viewing is allowed, except the guides that only read (calendar, map)', () => {
    const view = new Set(['employee.record.view', 'role.record.view']);
    expect(offered('ORG', (p) => view.has(p))).toEqual([]);
    view.add('employee.record.create');
    expect(offered('ORG', (p) => view.has(p))).toEqual(['employee']);
    view.add('customer.record.view');
    expect(offered('ORG', (p) => view.has(p))).toEqual(['employee', 'map']);
    expect(offered('MANAGER', (p) => ['approval.inbox.view', 'exception.record.view'].includes(p))).toEqual([]);
    expect(offered('MANAGER', (p) => ['approval.inbox.view', 'task.record.view', 'exception.record.view'].includes(p))).toEqual(['calendar']);
  });

  it('asks the own calendar for no choice of whom, and the team calendar for it', () => {
    const keys = (portal: GuidePortal, id: string) => GUIDES[portal].find((g) => g.id === id)!.steps.map((s) => s.key);
    expect(keys('EMPLOYEE', 'myCalendar')).toEqual(['view', 'layers', 'day']);
    expect(keys('MANAGER', 'calendar')).toEqual(['view', 'who', 'layers', 'day']);
    expect(offered('EMPLOYEE', (p) => p === 'leave.request.create')).toEqual(['leave', 'myCalendar', 'board']);
    // only the phone marks attendance: its messages are explained, on a screen this person can open
    expect(offered('EMPLOYEE', (p) => p === 'att.record.mark')).toContain('phone');
  });

  it('offers the map and the calendar only for a layer the person may see: its key with its module on', () => {
    const only = (key: string) => (p: string) => p === key;
    expect(offered('ORG', only('territory.node.view'))).toEqual(['map']);
    expect(offered('ORG', only('gps.live.view'))).toEqual([]);
    expect(offered('ORG', only('beat.record.view'), (m) => m !== 'beat_planning')).toEqual([]);
    expect(offered('MANAGER', only('task.record.view'), (m) => m !== 'tasks')).toEqual([]);
    expect(offered('MANAGER', only('task.record.view'))).toEqual(['calendar']);
  });

  it('hides the guides of a screen that is not in the menu', () => {
    const off = (m: string) => m !== 'beat_planning';
    expect(offered('ORG', all, off)).toEqual(['orgSetup', 'employee', 'role', 'customer', 'calendar', 'map', 'board', 'visit', 'achievement', 'report', 'builder', 'dashboards', 'kpis']);
    expect(offered('MANAGER', all, off)).toEqual(['approval', 'task', 'calendar', 'map', 'board', 'visit', 'achievement', 'performance', 'report']);
    expect(guidesFor('ORG', all, new Set())).toEqual([]);
  });

  it('leaves out single steps the person may not do', () => {
    const beat = guidesFor('ORG', (p) => p !== 'beat.assignment.manage', menuOf('ORG')).find((g) => g.id === 'beat')!;
    expect(beat.steps.map((s) => s.key)).not.toContain('assign');
  });
});

describe('where a step belongs', () => {
  it('knows the daily plans page from the page of one plan', () => {
    expect(screenOf('ORG', '/org/beat-plans/daily')).toBe('beat-plans/daily');
    expect(screenOf('ORG', '/org/beat-plans/abc')).toBe('beat-plans/:planId');
    expect(screenOf('ORG', '/org/nothing-here')).toBeNull();
    expect(screenOf('SUPER_ADMIN', '/sa/tenants/new')).toBe('tenants/new');
    expect(screenOf('MANAGER', '/mgr')).toBe('');
  });

  it('compares only the parameters the step asks for', () => {
    expect(isAt('/org/settings?tab=planning', '/org/settings', '?tab=planning&x=1')).toBe(true);
    expect(isAt('/org/settings?tab=planning', '/org/settings', '')).toBe(false);
    expect(isAt('/org/beats', '/org/beats', '?q=a')).toBe(true);
    expect(isAt('/org/beats', '/org/beats/1', '')).toBe(false);
  });

  it('goes on by itself only when the next record opened', () => {
    const beat = GUIDES.ORG.find((g) => g.id === 'beat')!.steps;
    const save = beat.findIndex((s) => s.key === 'save');
    expect(movesOn(beat[save], beat[save + 1], 'beats/:beatId', true)).toBe(true);
    expect(movesOn(beat[save], beat[save + 1], 'beats/:beatId', false)).toBe(false);
    expect(movesOn(beat[save], beat[save + 1], 'beats', true)).toBe(false);
    expect(movesOn(beat[0], beat[1], 'beats', true)).toBe(false);
    expect(movesOn(beat[save], undefined, 'beats', true)).toBe(false);
  });

  it('follows a form with its own steps forward, back and to an edited part', () => {
    const form = GUIDES.SUPER_ADMIN.find((g) => g.id === 'tenant')!.steps;
    const at = (key: string) => form.findIndex((s) => s.key === key);
    const to = (from: string, shown: string | null) => followTo(form, at(from), (s) => s.key === shown);
    expect(to('company', 'subscription')).toBe(at('subscription'));
    expect(to('modules', 'subscription')).toBe(at('subscription'));
    expect(to('review', 'company')).toBe(at('company'));
    expect(to('review', null)).toBeNull();
  });

  it('stays on a list that is empty for a moment', () => {
    const lists = guides.flatMap(({ guide }) => guide.steps.flatMap((s, i) => (s.key === 'pick' && s.follow ? [{ guide, i }] : [])));
    expect(lists.length).toBeGreaterThan(2);
    for (const { guide, i } of lists) {
      expect(followTo(guide.steps, i, (s) => s === guide.steps[i - 1])).toBeNull();
      expect(followTo(guide.steps, i, (s) => s === guide.steps[i + 1])).toBe(i + 1);
    }
  });

  it('has no way back to the form that made the record', () => {
    const at = (guide: string, key: string) => {
      const list = guides.find((g) => g.guide.id === guide)!.guide.steps;
      const i = list.findIndex((s) => s.key === key);
      return canGoBack(list[i], list[i - 1]);
    };
    expect(at('beat', 'open')).toBe(false);
    expect(at('beat', 'basics')).toBe(true);
    expect(at('beat', 'customers')).toBe(false);
    expect(at('beat', 'order')).toBe(true);
    expect(at('plan', 'days')).toBe(false);
    expect(at('tenant', 'company')).toBe(true);
    expect(at('tenant', 'done')).toBe(false);
  });
});

describe('highlight and card', () => {
  const view = { width: 1280, height: 800 };
  const card = { width: 340, height: 200 };

  it('joins the boxes of several fields', () => {
    expect(unionBox([])).toBeNull();
    expect(unionBox([{ top: 10, left: 10, width: 20, height: 10 }, { top: 40, left: 5, width: 10, height: 10 }])).toEqual({ top: 10, left: 5, width: 25, height: 40 });
  });

  it.each([
    ['top right button', { top: 80, left: 1150, width: 110, height: 36 }],
    ['bottom button', { top: 750, left: 900, width: 110, height: 36 }],
    ['tall panel on the left', { top: 60, left: 20, width: 600, height: 700 }],
    ['tall panel on the right', { top: 60, left: 660, width: 600, height: 700 }],
    ['whole page', { top: 0, left: 0, width: 1280, height: 2000 }],
    ['scrolled out above', { top: -900, left: 0, width: 200, height: 40 }],
    ['nothing', null],
  ])('keeps the card on the screen: %s', (_, box) => {
    const p = placeCard(box, card, view);
    expect(p.top).toBeGreaterThanOrEqual(12);
    expect(p.left).toBeGreaterThanOrEqual(12);
    expect(p.top + card.height).toBeLessThanOrEqual(view.height - 12);
    expect(p.left + card.width).toBeLessThanOrEqual(view.width - 12);
  });

  it('does not cover a part that leaves room for it', () => {
    const box = { top: 80, left: 1150, width: 110, height: 36 };
    expect(placeCard(box, card, view).top).toBeGreaterThan(box.top + box.height);
  });

  it('leaves buttons and open lists free, and stays where it is when nothing is better', () => {
    const tall = { top: 60, left: 20, width: 1240, height: 900 };
    const save = { top: 740, left: 1100, width: 120, height: 40 };
    const hits = (p: { top: number; left: number }, c: typeof save) => p.left < c.left + c.width && c.left < p.left + card.width && p.top < c.top + c.height && c.top < p.top + card.height;
    expect(hits(placeCard(tall, card, view), save)).toBe(true);
    expect(hits(placeCard(tall, card, view, [save]), save)).toBe(false);
    const field = { top: 100, left: 100, width: 300, height: 40 };
    const option = { top: 160, left: 120, width: 200, height: 30 };
    const first = placeCard(field, card, view);
    expect(hits(first, option)).toBe(true);
    const moved = placeCard(field, card, view, [option], first);
    expect(hits(moved, option)).toBe(false);
    expect(placeCard(field, card, view, [], moved)).toEqual(moved);
  });

  describe('in the page', () => {
    beforeEach(() => {
      vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
        return (this.hidden ? [] : [{}]) as unknown as DOMRectList;
      });
    });
    afterEach(() => (document.body.innerHTML = ''));

    it('takes the first visible element of each selector', () => {
      document.body.innerHTML = '<i class="a" hidden></i><i class="a" id="x"></i><i class="a"></i><i class="b" id="y"></i>';
      expect(findTargets(['.a', '.b', '.c']).map((e) => e.id)).toEqual(['x', 'y']);
    });

    it('includes the label of a form field', () => {
      document.body.innerHTML = '<label for="f">Name</label><input id="f">';
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        return { top: this.tagName === 'LABEL' ? 0 : 20, left: 0, width: 100, height: this.tagName === 'LABEL' ? 16 : 36 } as DOMRect;
      });
      expect(boxOf(document.getElementById('f')!)).toEqual({ top: 0, left: 0, width: 100, height: 56 });
    });

    it('ignores what an open dialog covers', () => {
      document.body.innerHTML = '<i class="a"></i><div role="dialog" aria-modal="true"><i class="b" id="y"></i></div>';
      expect(findTargets(['.a', '.b']).map((e) => e.id)).toEqual(['y']);
      expect(openDialog()?.contains(document.getElementById('y'))).toBe(true);
    });
  });
});

describe('finished guides', () => {
  afterEach(() => localStorage.clear());
  it('are kept per person and organization', () => {
    saveDone('t1', 'u1', 'beat');
    saveDone('t1', 'u1', 'beat');
    saveDone('t1', 'u1', 'plan');
    expect(loadDone('t1', 'u1')).toEqual(['beat', 'plan']);
    expect(loadDone('t1', 'u2')).toEqual([]);
    expect(loadDone('t2', 'u1')).toEqual([]);
  });
});
