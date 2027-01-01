/** The guide's rules without React: which guides a person gets, where a step belongs, where its card goes. */
import { matchPath } from 'react-router';
import { EMPLOYEE_ROUTES, MANAGER_ROUTES, ORG_ROUTES, SA_ROUTES, type ScreenRoute } from '@/app/screens';
import { loadJSON, saveJSON } from '@/store/persist';
import { GUIDES, type Guide, type GuidePortal, type GuideStep } from './guides';

export const GUIDE_ROUTES: Record<GuidePortal, { base: string; routes: ScreenRoute[] }> = {
  SUPER_ADMIN: { base: '/sa', routes: SA_ROUTES },
  ORG: { base: '/org', routes: ORG_ROUTES },
  MANAGER: { base: '/mgr', routes: MANAGER_ROUTES },
  EMPLOYEE: { base: '/me', routes: EMPLOYEE_ROUTES },
};

/** The route of an address. The first match counts, so `beat-plans/daily` is never a plan's own page. */
export function screenOf(portal: GuidePortal, pathname: string): string | null {
  const { base, routes } = GUIDE_ROUTES[portal];
  return routes.find((r) => matchPath({ path: r.path ? `${base}/${r.path}` : base, end: true }, pathname))?.path ?? null;
}

/**
 * The guides this person can finish: the first screen is in their menu, and they hold the guide's own permission (with
 * its module on, where the guide names one).
 */
export function guidesFor(portal: GuidePortal, has: (perm: string) => boolean, menu: ReadonlySet<string>, moduleOn: (module: string) => boolean = () => true): Guide[] {
  const holds = (g: Guide, p: string) => has(p) && (!g.modules?.[p] || moduleOn(g.modules[p]!));
  return GUIDES[portal]
    .filter((g) => menu.has(g.steps[0].to!.split('?')[0]) && g.perm.some((p) => holds(g, p)))
    .map((g) => ({ ...g, steps: g.steps.filter((s) => !s.perm || s.perm.some(has)) }));
}

/** True when the address already shows what `to` asks for (its parameters; others, such as a filter, do not matter). */
export function isAt(to: string, pathname: string, search: string): boolean {
  const [path, query = ''] = to.split('?');
  const now = new URLSearchParams(search);
  return path === pathname && [...new URLSearchParams(query)].every(([k, v]) => now.get(k) === v);
}

/**
 * A save opened the next step's record (a new role, plan …): the guide goes on by itself. Only once the page of this step
 * was there (`seen`): a guide may start on the page of a later step, and its first page is still on its way.
 */
export function movesOn(step: GuideStep, next: GuideStep | undefined, screen: string | null, seen: boolean): boolean {
  return seen && next !== undefined && next.screen !== step.screen && next.screen === screen;
}

/** Back works unless the step before was on another screen that the guide cannot open (the form that made this record). */
export function canGoBack(step: GuideStep, before: GuideStep | undefined): boolean {
  return before !== undefined && (before.screen === step.screen || before.to !== undefined);
}

/**
 * Where a `follow` step goes when its part was shown and is gone (a form's own Next or Back, a row that opened): the
 * step whose part is on the screen now, the next one first. Back only to another `follow` step: a list that is empty
 * for a moment (a filter, a reload) must not send the guide back to the heading above it.
 */
export function followTo(steps: readonly GuideStep[], index: number, visible: (step: GuideStep) => boolean): number | null {
  const others = steps.flatMap((s, i) => (s.follow ? [i] : []));
  const before = others.filter((i) => i === index - 1);
  const to = [index + 1, ...before, ...others].find((i) => i !== index && steps[i]?.targets.length > 0 && visible(steps[i]));
  return to ?? null;
}

/* ---------------- highlight and card ---------------- */
export interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

export function unionBox(boxes: readonly Box[]): Box | null {
  if (!boxes.length) return null;
  const top = Math.min(...boxes.map((b) => b.top));
  const left = Math.min(...boxes.map((b) => b.left));
  return {
    top,
    left,
    width: Math.max(...boxes.map((b) => b.left + b.width)) - left,
    height: Math.max(...boxes.map((b) => b.top + b.height)) - top,
  };
}

/** The dialog or drawer on top, if one is open. */
export function openDialog(root: Document = document): HTMLElement | null {
  return [...root.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')].at(-1) ?? null;
}

/**
 * The elements to highlight. While a dialog or drawer is open only what is inside the top one counts: anything behind
 * it cannot be used.
 */
export function findTargets(selectors: readonly string[], root: Document = document): HTMLElement[] {
  const scope: ParentNode = openDialog(root) ?? root;
  return selectors.flatMap((s) => [...scope.querySelectorAll<HTMLElement>(s)].find((el) => el.getClientRects().length > 0) ?? []);
}

/** The box of an element, with its label when it is a form field. */
export function boxOf(el: HTMLElement): Box {
  const labels = 'labels' in el ? [...((el as HTMLInputElement).labels ?? [])].filter((l) => l.getClientRects().length > 0) : [];
  return unionBox([el, ...labels].map((x) => x.getBoundingClientRect()))!;
}

export const CARD_GAP = 14;
const EDGE = 12;
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(v, Math.max(min, max)));

const overlap = (a: Box, b: Box) => a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;

type Place = { top: number; left: number };
/**
 * Where the card covers the fewest `controls` (buttons, fields, open lists): below, above, right or left of the
 * highlight, else a corner; the first of equals. `now` stays when nothing is better, so the card does not jump about.
 */
export function placeCard(target: Box | null, card: { width: number; height: number }, view: { width: number; height: number }, controls: readonly Box[] = [], now?: Place | null): Place {
  const end = { top: Math.max(EDGE, view.height - card.height - EDGE), left: Math.max(EDGE, view.width - card.width - EDGE) };
  const places: Place[] = [];
  if (target) {
    const left = clamp(target.left, EDGE, end.left);
    const top = clamp(target.top, EDGE, end.top);
    const right = target.left + target.width;
    const bottom = target.top + target.height;
    if (bottom + CARD_GAP <= end.top && bottom >= 0) places.push({ top: bottom + CARD_GAP, left });
    if (target.top - CARD_GAP - card.height >= EDGE && target.top <= view.height) places.push({ top: target.top - CARD_GAP - card.height, left });
    if (right + CARD_GAP <= end.left) places.push({ top, left: right + CARD_GAP });
    if (target.left - CARD_GAP - card.width >= EDGE) places.push({ top, left: target.left - CARD_GAP - card.width });
  }
  places.push(end, { top: end.top, left: EDGE }, { top: EDGE, left: end.left }, { top: EDGE, left: EDGE });
  const cost = (p: Place) => {
    const box = { ...p, ...card };
    return controls.filter((c) => overlap(box, c)).length + (target && overlap(box, target) ? 3 : 0);
  };
  const best = places.reduce((a, b) => (cost(b) < cost(a) ? b : a));
  return now && cost(now) <= cost(best) ? now : best;
}

/** What a person can press or fill right now, apart from the card; what lies behind an open form does not count. */
export function usableControls(card: HTMLElement): Box[] {
  const all = document.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, [role="option"], [role="button"]');
  return [...all].flatMap((el) => {
    if (card.contains(el) || (el as HTMLButtonElement).disabled) return [];
    const r = el.getBoundingClientRect();
    const [x, y] = [r.left + r.width / 2, r.top + r.height / 2];
    if (!r.width || !r.height || x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) return [];
    const top = document.elementsFromPoint(x, y).find((e) => !card.contains(e));
    return top && el.contains(top) ? [{ top: r.top, left: r.left, width: r.width, height: r.height }] : [];
  });
}

/* ---------------- finished guides (this browser only) ---------------- */
const doneKey = (tenantId: string, userId: string) => `guideDone.${tenantId}.${userId}`;

export function loadDone(tenantId: string, userId: string): string[] {
  const v = loadJSON<unknown>(doneKey(tenantId, userId));
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

export function saveDone(tenantId: string, userId: string, guideId: string): string[] {
  const next = [...new Set([...loadDone(tenantId, userId), guideId])];
  saveJSON(doneKey(tenantId, userId), next);
  return next;
}
