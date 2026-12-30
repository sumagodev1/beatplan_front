/**
 * Phase 11 W7: the calendar and map routes of the in-browser mock, by the shapes of B9 (docs/openapi.json since e5ba368). Counts and
 * items come from the same seeded records (field work: attendance days, leave, visits, tasks; org core: customers,
 * beats, territories, geofences, calendars), so a day's count and its items agree. Rules kept from the contract:
 *
 * - a layer without its key or module is in `omitted`, never a 403; an id outside the scope is 404; one's own calendar
 *   needs no key;
 * - a day after today has `reason: NO_BASE` except planned visits and tasks; counts are decimal strings ("0.5");
 * - items only for one person, at most 50 per day and layer, the rest as `more`;
 * - `off` from the person's calendar (`calendarBasis: PERSON`), for a node from the organization's standard calendar
 *   (`ORG_DEFAULT`), with `mixed` when somebody in the node has another calendar or a local holiday;
 * - the map shows a completed visit at its check-in only where §2.8b allows it (own, ORG scope on gps.timeline.view, or
 *   the person open on visit.record.view + gps.timeline.view); otherwise at the customer, `at: CUSTOMER`.
 */
import { ApiError, type MockRequest, type MockServer } from '@/api';
import { addDays } from '@/lib/time';
import { mockEnabledModules, mockTenantUsers } from '@/features/platform/mock';
import { authzOf, mockVisibleUsers } from '@/features/rbac/mock';
import { mockPrimaryNodeOf, mockSubtreeNodeIds, mockTreeNodes } from '@/features/hierarchy/mock';
import { REPORTING_TREE, TERRITORY_TREE } from '@/features/hierarchy/schemas';
import { mockOrgCoreTenant } from '@/features/orgcore/mock';
import { mockFieldRecords } from '@/features/fieldwork/mock';
import { mockKpiViews } from '../mock';
import { idShapeIssues, offeredIds } from '../filtersMock';
import { CALENDAR_LAYERS, MAP_LAYERS } from './types';
import type { CalendarAnswer, CalendarCell, CalendarDayAnswer, CalendarItem, CalendarLayer, CalendarOff, LayerOmitReason, MapAnswer, MapLayer, MapLayerAnswer, MapPoint, MapShape } from './types';

type Caller = { tenantId: string; userId: string };
const MAX_DAYS = 42;
const MAX_ITEMS = 50;
const MAX_POINTS = 2000;
const GPS_KEY = 'gps.timeline.view';

/** §B9: the key and module of each layer (the module key as the subscription names it). */
export const CALENDAR_LAYER_KEYS: Record<CalendarLayer, { key: string; module: string }> = {
  planned_visits: { key: 'plan.record.view', module: 'beat_planning' },
  completed_visits: { key: 'visit.record.view', module: 'visits' },
  pending_visits: { key: 'plan.record.view', module: 'beat_planning' },
  tasks: { key: 'task.record.view', module: 'tasks' },
  leave: { key: 'att.record.view', module: 'attendance' },
  attendance: { key: 'att.record.view', module: 'attendance' },
};
export const MAP_LAYER_KEYS: Record<MapLayer, { key: string; module: string | null }> = {
  customers: { key: 'customer.record.view', module: 'customers' },
  visits_planned: { key: 'plan.record.view', module: 'beat_planning' },
  visits_completed: { key: 'visit.record.view', module: 'visits' },
  visits_pending: { key: 'plan.record.view', module: 'beat_planning' },
  territories: { key: 'territory.node.view', module: null },
  beats: { key: 'beat.record.view', module: 'beat_planning' },
  geofences: { key: 'geofence.record.view', module: null },
};

const invalid = (issues: { path: string; code: string; params?: Record<string, unknown> }[]) =>
  new ApiError({ code: 'VALIDATION_FAILED', message: 'Request validation failed', status: 400, details: issues });
const notFound = () => new ApiError({ code: 'NOT_FOUND', message: 'Not found', status: 404 });
const isoDay = /^\d{4}-\d{2}-\d{2}$/;
const dec = (n: number) => String(Math.round(n * 100) / 100);
const daysOf = (from: string, to: string) => {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
};
/** ISO weekday 1 (Monday) … 7 (Sunday) of a date. */
const weekdayOf = (d: string) => ((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;

const STATE_LABELS: Record<string, string> = {
  COMPLETED: 'Completed',
  IN_PROGRESS: 'In progress',
  OPEN: 'Not started',
  MISSED: 'Missed',
  CANCELLED: 'Cancelled',
  DONE: 'Done',
  APPROVED: 'Approved',
  PENDING: 'Waiting for approval',
  REJECTED: 'Rejected',
  PRESENT: 'Present',
  LEAVE: 'On leave',
  WEEKLY_OFF: 'Weekly off',
  ABSENT: 'Absent',
};
const stateLabel = (s: string) => STATE_LABELS[s] ?? s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ');

function layerAccess<L extends string>(c: Caller, keys: Record<L, { key: string; module: string | null }>, asked: readonly L[], own: boolean) {
  const perms = new Set(authzOf(c.tenantId, c.userId).permissions);
  const mods = mockEnabledModules(c.tenantId);
  const layers: L[] = [];
  const omitted: { layer: L; reason: LayerOmitReason }[] = [];
  for (const l of asked) {
    const { key, module } = keys[l];
    if (module && mods && !mods.has(module)) omitted.push({ layer: l, reason: 'MODULE' });
    else if (!own && !perms.has(key)) omitted.push({ layer: l, reason: 'PERMISSION' });
    else layers.push(l);
  }
  return { layers, omitted, perms };
}

function layersOf<L extends string>(raw: string | null, all: readonly L[]): L[] {
  if (!raw) return [...all];
  const list = raw.split(',').filter(Boolean);
  const bad = list.find((x) => !(all as readonly string[]).includes(x));
  if (bad) throw invalid([{ path: 'layers', code: 'NOT_IN_LIST', params: { value: bad } }]);
  return all.filter((l) => list.includes(l));
}

/** The people a node holds today (primary place in the node or below). */
/** The tree a node is in: B9 takes a node of either tree as `nodeId` (filter-options offer NODE and TERRITORY_NODE). */
function treeOf(tenantId: string, nodeId: string): typeof REPORTING_TREE | typeof TERRITORY_TREE | null {
  if (mockTreeNodes(tenantId, REPORTING_TREE).some((n) => n.id === nodeId)) return REPORTING_TREE;
  return mockTreeNodes(tenantId, TERRITORY_TREE).some((n) => n.id === nodeId) ? TERRITORY_TREE : null;
}
/** A node is offered when either of its kinds offers it. */
function nodeOffered(tenantId: string, userId: string, keys: readonly string[], nodeId: string, today: string): boolean {
  return offeredIds(tenantId, userId, keys, 'NODE', today).has(nodeId) || offeredIds(tenantId, userId, keys, 'TERRITORY_NODE', today).has(nodeId);
}

function membersOf(tenantId: string, nodeId: string, today: string): string[] {
  const sub = mockSubtreeNodeIds(tenantId, nodeId);
  const tree = treeOf(tenantId, nodeId) ?? REPORTING_TREE;
  return mockTenantUsers(tenantId)
    .filter((u) => {
      const home = mockPrimaryNodeOf(tenantId, u.id, tree, today);
      return !!home && sub.has(home);
    })
    .map((u) => u.id);
}

/** The calendar of a person on a day (assignment, else the standard one). */
function calendarIdOf(tenantId: string, userId: string | null, date: string): string | null {
  const t = mockOrgCoreTenant(tenantId);
  const own = userId ? t.calendarAssignments.find((a) => a.userId === userId && a.effectiveFrom <= date && (a.effectiveTo === null || a.effectiveTo >= date)) : undefined;
  return own?.calendarId ?? t.calendars.find((x) => x.isDefault && x.active && !x.deleted)?.id ?? null;
}

function offOf(tenantId: string, calendarId: string | null, date: string): CalendarOff[] {
  const t = mockOrgCoreTenant(tenantId);
  const cal = t.calendars.find((x) => x.id === calendarId);
  const out: CalendarOff[] = [];
  const wd = weekdayOf(date);
  const nth = Math.floor((Number(date.slice(8, 10)) - 1) / 7) + 1;
  for (const w of cal?.weeklyOffs ?? []) if (w.weekday === wd && (!w.weeks.length || w.weeks.includes(nth))) out.push({ kind: 'WEEKLY_OFF', name: null, half: w.halfDay, optional: false });
  for (const h of t.holidays)
    if (!h.deleted && h.date === date && !h.territoryNodeId && (h.calendarId === null || h.calendarId === calendarId)) out.push({ kind: 'HOLIDAY', name: h.name, half: false, optional: h.optional });
  return out;
}

type Who = { own: boolean; userIds: string[]; subject: CalendarAnswer['subject']; person: boolean; nodeId: string | null };

function whoOf(c: Caller, q: URLSearchParams, keys: string[], today: string): Who {
  const userId = q.get('userId');
  const nodeId = q.get('nodeId');
  const mine = q.get('mine') === '1' || q.get('mine') === 'true';
  const given = [userId, nodeId, mine ? 'mine' : null].filter(Boolean);
  if (given.length > 1) throw invalid([{ path: 'userId', code: 'NOT_ALLOWED' }]);
  const bad = idShapeIssues([...(userId ? [['userId', userId] as [string, string]] : []), ...(nodeId ? [['nodeId', nodeId] as [string, string]] : [])]);
  if (bad.length) throw invalid(bad);
  const users = mockTenantUsers(c.tenantId);
  const named = (id: string) => users.find((u) => u.id === id);
  if (!userId && !nodeId) {
    const me = named(c.userId);
    return { own: true, userIds: [c.userId], subject: { kind: 'ME', id: c.userId, code: me?.employeeCode ?? null, name: me?.name ?? '' }, person: true, nodeId: null };
  }
  if (userId) {
    const u = named(userId);
    if (!u) throw notFound();
    if (userId !== c.userId && !offeredIds(c.tenantId, c.userId, keys, 'EMPLOYEE', today).has(userId)) throw notFound();
    return { own: userId === c.userId, userIds: [userId], subject: { kind: 'USER', id: u.id, code: u.employeeCode ?? null, name: u.name }, person: true, nodeId: null };
  }
  if (!nodeOffered(c.tenantId, c.userId, keys, nodeId!, today)) throw notFound();
  const node = mockTreeNodes(c.tenantId, treeOf(c.tenantId, nodeId!)!).find((n) => n.id === nodeId)!;
  // a node lists the people the caller may see in it (the rest leave `hiddenPeople`)
  const seen = new Set<string>();
  for (const k of keys) {
    const v = mockVisibleUsers(c.tenantId, c.userId, k);
    if (v === 'ALL') users.forEach((u) => seen.add(u.id));
    else v.forEach((id) => seen.add(id));
  }
  return {
    own: false,
    userIds: membersOf(c.tenantId, nodeId!, today).filter((id) => seen.has(id)),
    subject: { kind: 'NODE', id: node.id, code: node.code, name: node.name },
    person: false,
    nodeId: node.id,
  };
}

/** The count and the items of one layer on one day for these people, from the seeded records. */
function cellOf(tenantId: string, layer: CalendarLayer, date: string, today: string, userIds: ReadonlySet<string>, withItems: boolean): Omit<CalendarCell, 'layer'> {
  if (date > today && layer !== 'planned_visits' && layer !== 'tasks') return { count: null, reason: 'NO_BASE' };
  const r = mockFieldRecords(tenantId);
  const customers = new Map(mockOrgCoreTenant(tenantId).customers.map((x) => [x.id, x.name]));
  const visits = r.visits.filter((v) => v.date === date && userIds.has(v.userId) && v.status !== 'CANCELLED');
  const visitItem = (v: (typeof visits)[number]): CalendarItem => ({
    id: v.id,
    title: (v.customerId && customers.get(v.customerId)) || v.purposeCode || v.id,
    time: v.checkInAt,
    state: v.status,
    stateLabel: stateLabel(v.status),
    link: { kind: 'VISIT', id: v.id, date },
  });
  let list: CalendarItem[] = [];
  let count = 0;
  let extra: Partial<CalendarCell> = {};
  if (layer === 'planned_visits') {
    const planned = visits.filter((v) => v.source === 'PLANNED');
    count = planned.length;
    list = planned.map(visitItem);
    extra = { movedOn: dec(planned.filter((v) => v.flags.includes('CARRIED_FORWARD')).length) };
  } else if (layer === 'completed_visits') {
    const done = visits.filter((v) => v.status === 'COMPLETED');
    count = done.length;
    list = done.map(visitItem);
  } else if (layer === 'pending_visits') {
    const open = visits.filter((v) => v.source === 'PLANNED' && v.status !== 'COMPLETED');
    count = open.length;
    list = open.map(visitItem);
    extra = { missed: dec(open.filter((v) => v.status === 'MISSED').length) };
  } else if (layer === 'tasks') {
    const due = r.tasks.filter((x) => x.dueAt.slice(0, 10) === date && userIds.has(x.assigneeId) && x.status !== 'CANCELLED');
    count = due.length;
    list = due.map((x) => ({ id: x.id, title: x.title, time: x.dueAt, state: x.status, stateLabel: stateLabel(x.status), link: { kind: 'TASK', id: x.id, date } }));
  } else if (layer === 'leave') {
    const on = r.leaves.filter((l) => l.status === 'APPROVED' && userIds.has(l.userId) && l.fromDate <= date && l.toDate >= date);
    count = on.reduce((s, l) => s + ((l.fromDate === date && l.fromHalf === 'SECOND') || (l.toDate === date && l.toHalf === 'FIRST') ? 0.5 : 1), 0);
    list = on.map((l) => ({ id: l.id, title: l.typeCode, time: null, state: l.status, stateLabel: stateLabel(l.status), link: { kind: 'LEAVE', id: l.id, date } }));
  } else {
    const days = r.days.filter((d) => d.date === date && userIds.has(d.userId) && d.checkInAt);
    count = days.length;
    list = days.map((d) => ({ id: d.id, title: stateLabel(d.statusCode), time: d.checkInAt, state: d.statusCode, stateLabel: stateLabel(d.statusCode), link: { kind: 'ATTENDANCE', id: d.id, date } }));
  }
  const items = withItems ? { items: list.slice(0, MAX_ITEMS), ...(list.length > MAX_ITEMS ? { more: list.length - MAX_ITEMS } : {}) } : {};
  return { count: dec(count), ...extra, ...items };
}

export function installCalendarMock(server: MockServer, auth: { tenantCaller(req: MockRequest): Caller }) {
  server
    .on('GET', '/insights/calendar', (req) => {
      const c = auth.tenantCaller(req);
      const q = req.query;
      const from = q.get('from') ?? '';
      const to = q.get('to') ?? '';
      if (!isoDay.test(from)) throw invalid([{ path: 'from', code: 'REQUIRED' }]);
      if (!isoDay.test(to)) throw invalid([{ path: 'to', code: 'REQUIRED' }]);
      if (from > to) throw invalid([{ path: 'to', code: 'WRONG_ORDER' }]);
      if (daysOf(from, to).length > MAX_DAYS) throw invalid([{ path: 'to', code: 'OUT_OF_RANGE', params: { max: MAX_DAYS } }]);
      const asked = layersOf(q.get('layers'), CALENDAR_LAYERS);
      const { today } = mockKpiViews(c.tenantId);
      const keys = [...new Set(Object.values(CALENDAR_LAYER_KEYS).map((x) => x.key))];
      const who = whoOf(c, q, keys, today);
      const { layers, omitted } = layerAccess(c, CALENDAR_LAYER_KEYS, asked, who.own);
      const ids = new Set(who.userIds);
      const org = mockOrgCoreTenant(c.tenantId);
      const standard = calendarIdOf(c.tenantId, null, from);
      const personCal = who.person ? (d: string) => calendarIdOf(c.tenantId, who.userIds[0], d) : () => standard;
      const mixed =
        !who.person && (who.userIds.some((u) => calendarIdOf(c.tenantId, u, from) !== standard) || org.holidays.some((h) => !h.deleted && !!h.territoryNodeId && h.date >= from && h.date <= to));
      const answer: CalendarAnswer = {
        subject: who.subject,
        from,
        to,
        today,
        weekStart: org.settings.weekStart ?? 1,
        layers,
        omitted,
        asOf: new Date().toISOString(),
        calendarBasis: who.person ? 'PERSON' : 'ORG_DEFAULT',
        mixed,
        days: daysOf(from, to).map((date) => ({
          date,
          off: offOf(c.tenantId, personCal(date), date),
          cells: layers.map((layer) => ({ layer, ...cellOf(c.tenantId, layer, date, today, ids, who.person) })),
        })),
      };
      return answer;
    })
    .on('GET', '/insights/calendar/day', (req) => {
      const c = auth.tenantCaller(req);
      const q = req.query;
      const date = q.get('date') ?? '';
      const nodeId = q.get('nodeId');
      const layer = q.get('layer') as CalendarLayer | null;
      if (!isoDay.test(date)) throw invalid([{ path: 'date', code: 'REQUIRED' }]);
      if (!nodeId) throw invalid([{ path: 'nodeId', code: 'REQUIRED' }]);
      if (idShapeIssues([['nodeId', nodeId]]).length) throw invalid(idShapeIssues([['nodeId', nodeId]]));
      if (!layer || !CALENDAR_LAYERS.includes(layer)) throw invalid([{ path: 'layer', code: 'NOT_IN_LIST' }]);
      const page = Math.max(1, Number(q.get('page') ?? 1) || 1);
      const pageSize = Number(q.get('pageSize') ?? 25) || 25;
      if (pageSize < 1 || pageSize > 100) throw invalid([{ path: 'pageSize', code: 'OUT_OF_RANGE', params: { max: 100 } }]);
      const { today } = mockKpiViews(c.tenantId);
      const { key } = CALENDAR_LAYER_KEYS[layer];
      const { layers } = layerAccess(c, CALENDAR_LAYER_KEYS, [layer], false);
      if (!layers.length) throw new ApiError({ code: 'FORBIDDEN', message: 'You do not have access to this function', status: 403, details: { permission: key } });
      const who = whoOf(c, new URLSearchParams({ nodeId }), [key], today);
      const users = new Map(mockTenantUsers(c.tenantId).map((u) => [u.id, u]));
      const rows = who.userIds
        .map((id) => users.get(id)!)
        .sort((x, y) => x.name.localeCompare(y.name) || (x.id < y.id ? -1 : 1))
        .map((u) => {
          const { items: _items, more: _more, ...cell } = cellOf(c.tenantId, layer, date, today, new Set([u.id]), false);
          return { user: { id: u.id, code: u.employeeCode ?? null, name: u.name, ...(u.status !== 'ACTIVE' ? { inactive: true as const } : {}) }, ...cell };
        });
      const { items: _i, more: _m, ...total } = cellOf(c.tenantId, layer, date, today, new Set(who.userIds), false);
      const answer: CalendarDayAnswer = {
        date,
        layer,
        node: { id: who.subject.id, code: who.subject.code, name: who.subject.name },
        rows: rows.slice((page - 1) * pageSize, page * pageSize),
        total,
        pagination: { page, pageSize, total: rows.length },
      };
      return answer;
    })
    .on('GET', '/insights/map', (req) => {
      const c = auth.tenantCaller(req);
      const q = req.query;
      const { today } = mockKpiViews(c.tenantId);
      const date = q.get('date') ?? today;
      if (!isoDay.test(date)) throw invalid([{ path: 'date', code: 'NOT_ALLOWED' }]);
      const asked = layersOf(q.get('layers'), MAP_LAYERS);
      const raw = q.get('bbox');
      const box = raw ? raw.split(',').map(Number) : null;
      if (box && (box.length !== 4 || box.some((x) => !Number.isFinite(x)))) throw invalid([{ path: 'bbox', code: 'NOT_ALLOWED' }]);
      const inBox = (lat: number, lng: number) => !box || (lng >= box[0] && lat >= box[1] && lng <= box[2] && lat <= box[3]);
      const keys = [...new Set(Object.values(MAP_LAYER_KEYS).map((x) => x.key))];
      const userId = q.get('userId');
      const nodeId = q.get('nodeId');
      if (userId && nodeId) throw invalid([{ path: 'userId', code: 'NOT_ALLOWED' }]);
      const bad = idShapeIssues([...(userId ? [['userId', userId] as [string, string]] : []), ...(nodeId ? [['nodeId', nodeId] as [string, string]] : [])]);
      if (bad.length) throw invalid(bad);
      if (userId && userId !== c.userId && !offeredIds(c.tenantId, c.userId, keys, 'EMPLOYEE', today).has(userId)) throw notFound();
      if (nodeId && !nodeOffered(c.tenantId, c.userId, keys, nodeId, today)) throw notFound();
      const { layers, omitted, perms } = layerAccess(c, MAP_LAYER_KEYS, asked, false);
      const auth8 = authzOf(c.tenantId, c.userId).scopesByPermission;
      const visible = (key: string) => {
        const v = mockVisibleUsers(c.tenantId, c.userId, key);
        return (id: string | null) => !!id && (id === c.userId || v === 'ALL' || v.has(id));
      };
      // P11-C63(b): the structure of the day asked for, never today's
      const narrow = userId ? new Set([userId]) : nodeId ? new Set(membersOf(c.tenantId, nodeId, date)) : null;
      const inFilter = (id: string | null) => !narrow || (!!id && narrow.has(id));
      const org = mockOrgCoreTenant(c.tenantId);
      const customers = org.customers.filter((x) => x.status !== 'DELETED');
      const custOf = new Map(customers.map((x) => [x.id, x]));
      const records = mockFieldRecords(c.tenantId);
      // §2.8b: a check-in position of another person only with ORG scope on the timeline key, or the person open on both keys
      const gpsOrg = perms.has(GPS_KEY) && auth8[GPS_KEY]?.dataScope === 'ORG';
      const gpsSees = perms.has(GPS_KEY) ? visible(GPS_KEY) : () => false;
      const checkInShown = (uid: string) => uid === c.userId || gpsOrg || (perms.has('visit.record.view') && visible('visit.record.view')(uid) && gpsSees(uid));

      // B9 5828ac4: territories, geofences and beats over the limit: the first ones by name, `total` the true number
      const cap = <T extends { title: string; id: string }>(list: T[]) => {
        const sorted = [...list].sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
        return { total: list.length, truncated: list.length > MAX_POINTS, items: sorted.slice(0, MAX_POINTS) };
      };
      const capped = (layer: MapLayer, list: MapShape[]): MapLayerAnswer => {
        const { total, truncated, items } = cap(list);
        return { layer, total, shapes: items, ...(truncated ? { truncated: true as const } : {}), withoutPosition: { count: 0, items: [] } };
      };
      const answerLayer = (layer: MapLayer): MapLayerAnswer => {
        const { key } = MAP_LAYER_KEYS[layer];
        const sees = visible(key);
        const orgScope = auth8[key]?.dataScope === 'ORG';
        const points: MapPoint[] = [];
        const without: MapLayerAnswer['withoutPosition']['items'] = [];
        if (layer === 'customers') {
          for (const x of customers) {
            if (!(orgScope || sees(x.assignedUserId)) || !inFilter(x.assignedUserId)) continue;
            const link = { kind: 'CUSTOMER' as const, id: x.id };
            if (x.lat === null || x.lng === null) without.push({ id: x.id, title: x.name, link });
            else if (inBox(x.lat, x.lng)) points.push({ id: x.id, lat: x.lat, lng: x.lng, title: x.name, link });
          }
        } else if (layer === 'visits_planned' || layer === 'visits_completed' || layer === 'visits_pending') {
          const pick =
            layer === 'visits_completed' ? (s: string) => s === 'COMPLETED' : layer === 'visits_pending' ? (s: string) => s !== 'COMPLETED' && s !== 'CANCELLED' : (s: string) => s !== 'CANCELLED';
          for (const v of records.visits) {
            if (v.date !== date || !pick(v.status) || (layer !== 'visits_completed' && v.source !== 'PLANNED') || !sees(v.userId) || !inFilter(v.userId)) continue;
            const cust = v.customerId ? custOf.get(v.customerId) : undefined;
            const title = cust?.name ?? v.purposeCode ?? v.id;
            const link = { kind: 'VISIT' as const, id: v.id };
            const base = { id: v.id, title, state: v.status, stateLabel: stateLabel(v.status), link };
            if (layer === 'visits_completed' && v.lat !== null && v.lng !== null && checkInShown(v.userId)) {
              if (inBox(v.lat, v.lng)) points.push({ ...base, lat: v.lat, lng: v.lng, at: 'CHECK_IN' });
            } else if (cust && cust.lat !== null && cust.lng !== null) {
              if (inBox(cust.lat, cust.lng)) points.push({ ...base, lat: cust.lat, lng: cust.lng, ...(layer === 'visits_completed' ? { at: 'CUSTOMER' as const } : {}) });
            } else without.push({ id: v.id, title, state: v.status, link });
          }
        }
        if (layer === 'territories') {
          const nodes = new Map(mockTreeNodes(c.tenantId, TERRITORY_TREE).map((n) => [n.id, n]));
          const open = orgScope ? null : offeredIds(c.tenantId, c.userId, [key], 'TERRITORY_NODE', today);
          const shapes = Object.entries(org.boundaries)
            .filter(([id]) => nodes.has(id) && (!open || open.has(id)))
            .map(([id, b]) => ({ id, title: nodes.get(id)!.name, link: { kind: 'TERRITORY' as const, id }, kind: 'POLYGON' as const, geometry: b.geometry }));
          return capped(layer, shapes);
        }
        if (layer === 'geofences') {
          const shapes = org.geofences
            .filter((g) => g.active && !g.deleted)
            .map((g) =>
              g.shape === 'CIRCLE' && g.centerLat !== null && g.centerLng !== null
                ? { id: g.id, title: g.name, link: { kind: 'GEOFENCE' as const, id: g.id }, kind: 'CIRCLE' as const, center: { lat: g.centerLat, lng: g.centerLng }, radiusM: g.radiusM ?? 0 }
                : { id: g.id, title: g.name, link: { kind: 'GEOFENCE' as const, id: g.id }, kind: 'POLYGON' as const, ...(g.geometry ? { geometry: g.geometry } : {}) },
            );
          return capped(layer, shapes);
        }
        if (layer === 'beats') {
          // B9 5828ac4: without customer.record.view or the customers' module no beat has stops; all of them are then
          // without a position for that reason (`stopsHidden`), not because their customers have none
          const mods = mockEnabledModules(c.tenantId);
          const stopsHidden = !perms.has(MAP_LAYER_KEYS.customers.key) || (!!mods && !mods.has(MAP_LAYER_KEYS.customers.module!));
          const all = org.beats
            .filter((b) => b.active)
            .map((b) => ({
              id: b.id,
              title: b.name,
              link: { kind: 'BEAT' as const, id: b.id },
              stops: org.beatCustomers
                .filter((x) => x.beatId === b.id)
                .sort((x, y) => x.sequence - y.sequence)
                .map((x) => custOf.get(x.customerId))
                .filter((x): x is NonNullable<typeof x> => !!x && x.lat !== null && x.lng !== null && (orgScope || sees(x.assignedUserId)))
                .map((x) => ({ id: x.id, lat: x.lat!, lng: x.lng!, title: x.name })),
            }))
            .map((p) => (stopsHidden ? { ...p, stops: [] } : p));
          const placed = all.filter((p) => p.stops.length > 0 && p.stops.some((s) => inBox(s.lat, s.lng)));
          const unplaced = all.filter((p) => p.stops.length === 0).map((p) => ({ id: p.id, title: p.title, link: p.link }));
          const { total, truncated, items } = cap(placed);
          return {
            layer,
            total,
            paths: items,
            ...(truncated ? { truncated: true as const } : {}),
            ...(stopsHidden ? { stopsHidden: true as const } : {}),
            withoutPosition: { count: unplaced.length, items: unplaced.slice(0, 200) },
          };
        }
        const total = points.length;
        const withoutPosition = { count: without.length, items: without.slice(0, 200) };
        if (total <= MAX_POINTS) return { layer, total, points, withoutPosition };
        const grid = new Map<string, { lat: number; lng: number; count: number }>();
        for (const p of points) {
          const k = `${Math.round(p.lat * 10)}|${Math.round(p.lng * 10)}`;
          const g = grid.get(k) ?? { lat: Math.round(p.lat * 10) / 10, lng: Math.round(p.lng * 10) / 10, count: 0 };
          g.count += 1;
          grid.set(k, g);
        }
        return { layer, total, clusters: [...grid.values()], withoutPosition };
      };
      const answer: MapAnswer = {
        date,
        bbox: box ? { minLng: box[0], minLat: box[1], maxLng: box[2], maxLat: box[3] } : null,
        omitted,
        layers: layers.map(answerLayer),
      };
      return answer;
    });
}
