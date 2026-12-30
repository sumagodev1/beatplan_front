// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { en, type MessageKey } from '@/i18n/en';
import { enGuide } from '@/i18n/en.guide';
import { t } from '@/i18n';
import { filterNav, PORTAL_NAV } from '@/app/nav';
import { GUIDES, guideAboutKey, guideTitleKey, stepBodyKey, stepTitleKey, type GuidePortal } from './guides';
import { boxOf, findTargets, followTo, GUIDE_ROUTES, guidesFor, isAt, loadDone, movesOn, placeCard, saveDone, screenOf, unionBox } from './logic';

const portals = Object.keys(GUIDES) as GuidePortal[];
const guides = portals.flatMap((portal) => GUIDES[portal].map((guide) => ({ portal, guide })));
const steps = guides.flatMap(({ portal, guide }) => guide.steps.map((step) => ({ portal, guide, step, name: `${portal} ${guide.id}.${step.key}` })));
const all = () => true;
const menuOf = (portal: GuidePortal, has: (p: string) => boolean = all, moduleOn: (m: string) => boolean = all) => new Set(filterNav(PORTAL_NAV[portal], has, moduleOn).flatMap((g) => g.items.map((i) => i.to)));
const offered = (portal: GuidePortal, has: (p: string) => boolean = all, moduleOn: (m: string) => boolean = all) => guidesFor(portal, has, menuOf(portal, has, moduleOn)).map((g) => g.id);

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

  it('points only at elements that are still in the code of the screens', () => {
    const files = import.meta.glob(['/src/**/*.tsx', '!/src/**/*.test.tsx', '!/src/features/guide/**'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    const code = Object.values(files).join('\n');
    const inCode = (selector: string): boolean => {
      const prefix = /^\[data-testid\^="(.+)"\]$/.exec(selector)?.[1];
      if (prefix) return code.includes(`data-testid={\`${prefix}\${`);
      const form = /^\[data-testid="wizard-card"\]\[data-step="(.+)"\]$/.exec(selector)?.[1];
      if (form) return code.includes('data-testid="wizard-card" data-step={current}') && code.includes(`current === '${form}'`);
      const tab = /\[data-tab="(.+)"\]$/.exec(selector)?.[1];
      if (tab) return code.includes(`key: '${tab}'`);
      if (selector.startsWith('#')) return code.includes(`id="${selector.slice(1)}"`);
      const id = /^\[data-testid="(.+)"\]$/.exec(selector)![1];
      if (code.includes(`"${id}"`)) return true;
      // Ids built from a part: `p7-localisation-save`, `p7-idgen-employeeId`.
      if (id.endsWith('-save') && code.includes('data-testid={`${testId}-save`}')) return code.includes(`testId="${id.slice(0, -5)}"`);
      const kind = /^p7-idgen-(\w+)$/.exec(id)?.[1];
      return Boolean(kind) && code.includes('data-testid={`p7-idgen-${kind}`}') && code.includes(`kind="${kind}"`);
    };
    const gone = steps.flatMap(({ name, step }) => step.targets.filter((s) => !inCode(s)).map((s) => `${name} → ${s}`));
    expect(gone).toEqual([]);
  });
});

describe('who gets which guide', () => {
  it('offers all of a portal to someone who may do everything, and none without permissions', () => {
    expect(offered('SUPER_ADMIN')).toEqual(['tenant', 'saPlan', 'platformUser', 'maintenance']);
    expect(offered('ORG')).toEqual(['orgSetup', 'employee', 'role', 'customer', 'beat', 'plan']);
    expect(offered('MANAGER')).toEqual(['approval', 'plan', 'daily', 'missed', 'task']);
    expect(offered('EMPLOYEE')).toEqual(['myPlan', 'myTask', 'correction', 'leave', 'claim']);
    for (const p of portals) expect(offered(p, () => false)).toEqual([]);
  });

  it('hides a guide when only viewing is allowed', () => {
    const view = new Set(['employee.record.view', 'customer.record.view', 'role.record.view']);
    expect(offered('ORG', (p) => view.has(p))).toEqual([]);
    view.add('employee.record.create');
    expect(offered('ORG', (p) => view.has(p))).toEqual(['employee']);
    expect(offered('MANAGER', (p) => ['approval.inbox.view', 'task.record.view', 'exception.record.view'].includes(p))).toEqual([]);
  });

  it('hides the guides of a screen that is not in the menu', () => {
    const off = (m: string) => m !== 'beat_planning';
    expect(offered('ORG', all, off)).toEqual(['orgSetup', 'employee', 'role', 'customer']);
    expect(offered('MANAGER', all, off)).toEqual(['approval', 'task']);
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
    expect(movesOn(beat[save], beat[save + 1], 'beats/:beatId')).toBe(true);
    expect(movesOn(beat[save], beat[save + 1], 'beats')).toBe(false);
    expect(movesOn(beat[0], beat[1], 'beats')).toBe(false);
    expect(movesOn(beat[save], undefined, 'beats')).toBe(false);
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
