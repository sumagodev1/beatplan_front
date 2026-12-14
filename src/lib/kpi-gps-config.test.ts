import { beforeAll, describe, expect, it } from 'vitest';
import { computeKpis, dailyVisitSeries, isProductive, isTaskOverdue, presetRange, scopedEmployees, scorecards } from './kpi';
import { buildDayTimeline, distanceFromCustomer, freshnessOf, liveView, punchAt } from './gps';
import { diffBundles, recordVersion, restoreBundle, snapshotBundle, MAX_FULL_SNAPSHOTS } from './config';
import { notify } from './notify';
import { guessTerritoryCenter, respreadInheritedCenters } from './placeGuess';
import { addDays, atTime, todayISO } from './time';
import { scopedEmployeeIds } from './rbac';
import { sampleWorkspace, smallOrg } from '@/test/fixtures';
import type { LiveLocation, Visit, Workspace } from '@/types';

let ws: Workspace;
beforeAll(() => {
  ws = sampleWorkspace('MEDIUM');
});

describe('kpi engine', () => {
  it('builds preset ranges relative to the demo date', () => {
    const t = todayISO();
    expect(presetRange('today')).toEqual({ from: t, to: t });
    expect(presetRange('7d')).toEqual({ from: addDays(t, -6), to: t });
    expect(presetRange('30d').from).toBe(addDays(t, -29));
    expect(presetRange('mtd').from).toBe(t.slice(0, 8) + '01');
    const week = presetRange('week');
    expect(week.to).toBe(t);
    expect(new Date(week.from).getDay()).toBe(1);
  });

  it('classifies productive visits', () => {
    const v = (p: Partial<Visit>) => ({ status: 'COMPLETED', ...p }) as Visit;
    expect(isProductive(v({ status: 'MISSED' }))).toBe(false);
    expect(isProductive(v({ orderValue: 100 }))).toBe(true);
    expect(isProductive(v({ outcome: 'Shop closed' }))).toBe(false);
    expect(isProductive(v({ outcome: 'Order booked' }))).toBe(true);
    expect(isProductive(v({}))).toBe(false);
  });

  it('flags overdue tasks only when open and past due', () => {
    expect(isTaskOverdue('OPEN', addDays(todayISO(), -1))).toBe(true);
    expect(isTaskOverdue('CLOSED', addDays(todayISO(), -1))).toBe(false);
    expect(isTaskOverdue('OPEN', todayISO())).toBe(false);
  });

  it('computes an internally consistent snapshot for the whole tenant', () => {
    const k = computeKpis(ws, {}, presetRange('30d'), { withDistance: true });
    expect(k.employees).toBe(ws.employees.filter((e) => e.status === 'ACTIVE').length);
    const t = k.today;
    expect(t.present + t.late + t.halfDay + t.absent + t.onLeave + t.notMarked).toBeLessThanOrEqual(k.employees);
    expect(k.visitedStops + k.missedStops).toBeLessThanOrEqual(k.plannedStops);
    for (const p of [k.attendancePct, k.beatAdherencePct, k.productivePct, k.coveragePct, k.frequencyCompliancePct]) {
      expect(p).toBeGreaterThanOrEqual(0);
      expect(p).toBeLessThanOrEqual(100);
    }
    expect(k.customersVisited).toBeLessThanOrEqual(k.customersInScope);
    expect(k.live + k.stale + k.offline + k.notTracking).toBe(ws.live.filter((l) => ws.employees.find((e) => e.id === l.employeeId)?.status === 'ACTIVE').length);
    expect(k.completedVisits).toBeGreaterThan(0);
    expect(k.distanceKm).toBeGreaterThan(0);
    expect(k.claimsApprovedValue).toBeLessThanOrEqual(k.claimsSubmittedValue);
  });

  it('a manager scope never exceeds the tenant totals', () => {
    const mgr = ws.employees.find((e) => ws.roles.some((r) => e.roleIds.includes(r.id) && r.dataScope === 'REPORTING_SUBTREE')) ?? ws.employees[1];
    const scope = { employeeIds: scopedEmployeeIds(ws, mgr.id) };
    const all = computeKpis(ws, {}, presetRange('30d'));
    const mine = computeKpis(ws, scope, presetRange('30d'));
    expect(mine.employees).toBeLessThanOrEqual(all.employees);
    expect(mine.completedVisits).toBeLessThanOrEqual(all.completedVisits);
    expect(mine.orderValue).toBeLessThanOrEqual(all.orderValue);
    expect(scopedEmployees(ws, scope).every((e) => scope.employeeIds.has(e.id))).toBe(true);
  });

  it('builds a daily series and weighted scorecards', () => {
    const range = presetRange('7d');
    const series = dailyVisitSeries(ws, {}, range);
    expect(series).toHaveLength(7);
    expect(series.reduce((s, p) => s + p.completed, 0)).toBe(computeKpis(ws, {}, range).completedVisits);
    const ids = ws.employees.slice(0, 5).map((e) => e.id);
    const cards = scorecards(ws, [...ids, 'missing'], range);
    expect(cards.length).toBeLessThanOrEqual(5);
    for (const c of cards) {
      const taskScore = c.tasksOverdue === 0 ? 100 : Math.max(0, 100 - c.tasksOverdue * 20);
      expect(c.score).toBe(Math.round(c.adherencePct * 0.35 + c.productivePct * 0.25 + c.attendancePct * 0.25 + taskScore * 0.15));
    }
  });
});

describe('gps simulation', () => {
  const ref = new Date('2026-12-14T10:00:00Z');
  const minsAgo = (m: number) => new Date(ref.getTime() - m * 60000).toISOString();
  const loc = (status: LiveLocation['status'], lastPingAt: string) => ({ employeeId: 'e1', lat: 18.5, lng: 73.8, status, lastPingAt, accuracyM: 10 }) as LiveLocation;

  it('derives freshness from the last ping', () => {
    expect(freshnessOf(minsAgo(2), ref)).toBe('LIVE');
    expect(freshnessOf(minsAgo(30), ref)).toBe('STALE');
    expect(freshnessOf(minsAgo(120), ref)).toBe('OFFLINE');
  });

  it('simulates live / stale / offline / not-tracking views', () => {
    expect(liveView(loc('NOT_TRACKING', minsAgo(1)), ref).displayStatus).toBe('NOT_TRACKING');
    const live = liveView(loc('LIVE', minsAgo(500)), ref);
    expect(live.displayStatus).toBe('LIVE');
    expect(freshnessOf(live.lastPingAt, ref)).toBe('LIVE');
    expect(liveView(loc('STALE', minsAgo(1)), ref).displayStatus).toBe('STALE');
    expect(liveView(loc('OFFLINE', minsAgo(1)), ref).displayStatus).toBe('OFFLINE');
    expect(liveView(loc('OFFLINE', minsAgo(30)), ref).displayStatus).toBe('STALE');
  });

  it('builds a day timeline from check-in through visits, filtering GPS jumps', () => {
    const att = ws.attendance.find((a) => a.checkIn && a.checkOut && ws.visits.some((v) => v.employeeId === a.employeeId && v.date === a.date && v.checkOutAt));
    expect(att).toBeDefined();
    const tl = buildDayTimeline(ws, att!.employeeId, att!.date);
    expect(tl.points[0].kind).toBe('CHECK_IN');
    expect(tl.points.at(-1)?.kind).toBe('CHECK_OUT');
    expect(tl.points.some((p) => p.kind === 'VISIT_START')).toBe(true);
    expect(tl.filteredKm).toBeLessThanOrEqual(tl.rawKm);
    expect(tl.droppedPoints).toBe(tl.points.filter((p) => p.filtered).length);
    // Deterministic.
    expect(buildDayTimeline(ws, att!.employeeId, att!.date)).toEqual(tl);
    expect(buildDayTimeline(ws, 'nobody', att!.date)).toEqual({ points: [], rawKm: 0, filteredKm: 0, droppedPoints: 0 });
  });

  it('rounds customer distance and jitters punches deterministically', () => {
    expect(distanceFromCustomer({ lat: 18.5, lng: 73.8 }, { lat: 18.5, lng: 73.8 })).toBe(0);
    const p = punchAt('2026-12-14', '09:30', 10, 'seed');
    expect(p).toBe(punchAt('2026-12-14', '09:30', 10, 'seed'));
    expect(Math.abs(new Date(p).getTime() - new Date(atTime('2026-12-14', '09:30')).getTime())).toBeLessThanOrEqual(10 * 60000);
  });
});

describe('config versioning and rollback', () => {
  it('records versions, caps full snapshots and diffs bundles', () => {
    const { ws: w } = smallOrg();
    const before = snapshotBundle(w);
    const startVersion = w.configVersion;
    w.roles[0].name = 'Renamed admin';
    w.terminology.customer = 'Shop (test)';
    w.policies.visit.radiusM = 999;
    recordVersion(w, 'ROLES', 'rename', 'tester');
    expect(w.configVersion).toBe(startVersion + 1);
    expect(w.snapshots[0]).toMatchObject({ version: startVersion + 1, area: 'ROLES', by: 'tester' });
    const diff = diffBundles(before, w.snapshots[0].data!);
    expect(diff.map((d) => d.area).sort()).toEqual(['POLICIES', 'ROLES', 'TERMINOLOGY']);
    expect(diff.find((d) => d.area === 'ROLES')?.changes[0]).toMatch(/changed/);
    for (let i = 0; i < MAX_FULL_SNAPSHOTS + 3; i++) recordVersion(w, 'POLICIES', `v${i}`, 'tester');
    expect(w.snapshots.filter((s) => s.data).length).toBe(MAX_FULL_SNAPSHOTS);
  });

  it('restores selected areas and closes assignments on nodes that no longer exist', () => {
    const { ws: w, ctx, nodes, people } = smallOrg();
    const snap = snapshotBundle(w);
    w.terminology.customer = 'Shop (test)';
    w.roles[0].name = 'Changed';
    // New node created after the snapshot, with someone assigned.
    const extra = w.nodes.find((n) => n.id === nodes.zone2.id)!;
    const added = { ...extra, id: 'node_new', parentId: nodes.zone2.id, levelId: nodes.area.levelId, code: 'NEW', name: 'New area' };
    w.nodes.push(added);
    w.assignments.push({ id: 'asg_new', nodeId: 'node_new', userId: people.finance.id, roleId: 'role_t3', isPrimary: true, effectiveFrom: 'x', effectiveTo: null, assignedBy: ctx.actor });
    w.customers.push({ id: 'cust', territoryNodeId: 'node_new' } as Workspace['customers'][number]);
    restoreBundle(w, snap, ['TERMINOLOGY', 'HIERARCHY']);
    expect(w.terminology.customer).toBe(snap.terminology.customer);
    expect(w.roles[0].name).toBe('Changed'); // not restored
    expect(w.nodes.find((n) => n.id === 'node_new')?.isActive).toBe(false);
    expect(w.assignments.find((a) => a.id === 'asg_new')?.effectiveTo).not.toBeNull();
    expect(w.customers.find((c) => c.id === 'cust')?.territoryNodeId).toBe(nodes.zone2.id);
    restoreBundle(w, snap, ['ROLES', 'ENTITIES', 'FORMS', 'WORKFLOWS', 'APPROVALS', 'POLICIES', 'CALENDAR']);
    expect(w.roles[0].name).toBe(snap.roles[0].name);
  });
});

describe('notify and place guessing', () => {
  it('creates one unread notification per unique user and caps the inbox', () => {
    const { ws: w } = smallOrg();
    const before = w.notifications.length;
    notify(w, ['u1', 'u1', 'u2'], { title: 't', body: 'b', eventKey: 'x', module: 'm', link: 'approvals' });
    expect(w.notifications.length).toBe(before + 2);
    expect(w.notifications[0]).toMatchObject({ read: false, priority: 'NORMAL', mandatory: false });
    for (let i = 0; i < 700; i++) notify(w, ['u3'], { title: 't', body: 'b', eventKey: 'x', module: 'm', link: 'x' });
    expect(w.notifications.length).toBe(600);
  });

  it('guesses centres for known states / cities and spreads unknown places around the parent', () => {
    const { ws: w, terr } = smallOrg();
    const mh = guessTerritoryCenter(w, 'Maharashtra', terr.country);
    expect(mh).toBeDefined();
    const pune = guessTerritoryCenter(w, 'Pune', terr.state);
    expect(pune?.lat).toBeCloseTo(18.52, 1);
    expect(guessTerritoryCenter(w, '', terr.state)).toEqual(terr.state.center);
    const unknown = guessTerritoryCenter(w, 'Zzyzx Nowhere', terr.city);
    expect(unknown).toBeDefined();
    expect(unknown).toEqual(guessTerritoryCenter(w, 'Zzyzx Nowhere', terr.city));
    expect(guessTerritoryCenter(w, 'Zzyzx Nowhere', undefined)).toBeUndefined();
  });

  it('re-spreads territory nodes stuck on their parent centre', () => {
    const { ws: w, terr } = smallOrg();
    const node = w.nodes.find((n) => n.id === terr.city.id)!;
    node.center = w.nodes.find((n) => n.id === terr.state.id)!.center;
    node.boundary = undefined;
    expect(respreadInheritedCenters(w)).toBe(true);
    expect(respreadInheritedCenters(w)).toBe(false);
  });
});
