/**
 * GPS & live location simulation (M6). No real tracking happens in this prototype: live pings,
 * timelines and distances are derived deterministically from attendance and visit data.
 */
import type { LatLng, LiveLocation, LiveStatus, TimelinePoint, Workspace } from '@/types';
import { distanceM, offsetM, pathDistanceKm } from './geo';
import { createRng } from './random';
import { addMinutes, atTime, now, todayISO } from './time';
import { hashString } from './utils';

export const FRESHNESS_RULES = { liveWithinMin: 5, staleWithinMin: 60 };

export function freshnessOf(lastPingAt: string, ref: Date = now()): LiveStatus {
  const ageMin = (ref.getTime() - new Date(lastPingAt).getTime()) / 60000;
  if (ageMin <= FRESHNESS_RULES.liveWithinMin) return 'LIVE';
  if (ageMin <= FRESHNESS_RULES.staleWithinMin) return 'STALE';
  return 'OFFLINE';
}

export interface LiveView extends LiveLocation {
  displayStatus: LiveStatus;
}

/** Simulated live feed: LIVE devices keep pinging (small drift), others keep their last fix. */
export function liveView(l: LiveLocation, ref: Date = now()): LiveView {
  if (l.status === 'NOT_TRACKING') return { ...l, displayStatus: 'NOT_TRACKING' };
  const h = hashString(l.employeeId);
  if (l.status === 'LIVE') {
    const t = ref.getTime() / 1000;
    const drift = offsetM({ lat: l.lat, lng: l.lng }, Math.sin(t / 37 + h) * 90, Math.cos(t / 41 + h) * 90);
    const lastPingAt = new Date(ref.getTime() - ((h % 50) + 5) * 1000).toISOString();
    return { ...l, ...drift, lastPingAt, displayStatus: 'LIVE' };
  }
  if (l.status === 'STALE') {
    const lastPingAt = new Date(ref.getTime() - (8 + (h % 40)) * 60000).toISOString();
    return { ...l, lastPingAt, displayStatus: 'STALE' };
  }
  return { ...l, displayStatus: freshnessOf(l.lastPingAt, ref) === 'LIVE' ? 'OFFLINE' : freshnessOf(l.lastPingAt, ref) };
}

export interface DayTimeline {
  points: TimelinePoint[];
  rawKm: number;
  filteredKm: number;
  droppedPoints: number;
}

/** Day timeline: check-in → travel pings → visit start/end → … → check-out (or now). */
export function buildDayTimeline(ws: Workspace, employeeId: string, date: string): DayTimeline {
  const att = ws.attendance.find((a) => a.employeeId === employeeId && a.date === date);
  if (!att?.checkIn) return { points: [], rawKm: 0, filteredKm: 0, droppedPoints: 0 };
  const rng = createRng(hashString(employeeId + date));
  const visits = ws.visits
    .filter((v) => v.employeeId === employeeId && v.date === date && v.checkInAt && v.status !== 'MISSED')
    .sort((a, b) => (a.checkInAt! < b.checkInAt! ? -1 : 1));
  const custLoc = (id: string): LatLng | undefined => ws.customers.find((c) => c.id === id)?.location;
  const firstLoc = visits.length ? custLoc(visits[0].customerId) : undefined;
  const start: LatLng = att.checkIn.location ?? (firstLoc ? offsetM(firstLoc, 1200, -900) : ws.officeLocations[0]?.location ?? { lat: 18.52, lng: 73.85 });
  const points: TimelinePoint[] = [{ at: att.checkIn.at, lat: start.lat, lng: start.lng, kind: 'CHECK_IN', label: 'Attendance check-in', accuracyM: 12, filtered: false }];

  const travel = (from: LatLng, to: LatLng, fromAt: string, toAt: string) => {
    const mins = Math.max(0, (new Date(toAt).getTime() - new Date(fromAt).getTime()) / 60000);
    const steps = Math.min(8, Math.max(1, Math.floor(mins / 6)));
    for (let i = 1; i < steps; i++) {
      const f = i / steps;
      const base = { lat: from.lat + (to.lat - from.lat) * f, lng: from.lng + (to.lng - from.lng) * f };
      const jump = rng.chance(0.07);
      const p = offsetM(base, (rng.next() - 0.5) * (jump ? 2600 : 140), (rng.next() - 0.5) * (jump ? 2600 : 140));
      points.push({ at: addMinutes(fromAt, Math.round(mins * f)), lat: p.lat, lng: p.lng, kind: 'PING', accuracyM: jump ? rng.int(180, 900) : rng.int(6, 35), filtered: jump });
    }
  };

  let cursor = start;
  let cursorAt = att.checkIn.at;
  for (const v of visits) {
    const loc = custLoc(v.customerId);
    if (!loc) continue;
    const at = v.location ?? offsetM(loc, (v.distanceFromCustomerM ?? 40) * 0.7, (v.distanceFromCustomerM ?? 40) * 0.7);
    travel(cursor, at, cursorAt, v.checkInAt!);
    const name = ws.customers.find((c) => c.id === v.customerId)?.name ?? 'Customer';
    points.push({ at: v.checkInAt!, lat: at.lat, lng: at.lng, kind: 'VISIT_START', label: `Check-in · ${name}`, accuracyM: rng.int(5, 20), filtered: false });
    const endAt = v.checkOutAt ?? (date === todayISO() ? now().toISOString() : addMinutes(v.checkInAt!, 20));
    if (v.checkOutAt) points.push({ at: endAt, lat: at.lat, lng: at.lng, kind: 'VISIT_END', label: `Check-out · ${name}`, accuracyM: rng.int(5, 20), filtered: false });
    cursor = at;
    cursorAt = endAt;
  }
  if (att.checkOut) {
    const back = offsetM(cursor, -800, 600);
    travel(cursor, back, cursorAt, att.checkOut.at);
    points.push({ at: att.checkOut.at, lat: att.checkOut.location?.lat ?? back.lat, lng: att.checkOut.location?.lng ?? back.lng, kind: 'CHECK_OUT', label: 'Attendance check-out', accuracyM: 10, filtered: false });
  } else if (date === todayISO()) {
    const live = ws.live.find((l) => l.employeeId === employeeId);
    if (live && live.status !== 'NOT_TRACKING') {
      const lv = liveView(live);
      const at = lv.lastPingAt > cursorAt ? lv.lastPingAt : addMinutes(cursorAt, 5);
      travel(cursor, { lat: lv.lat, lng: lv.lng }, cursorAt, at);
      points.push({ at, lat: lv.lat, lng: lv.lng, kind: 'PING', label: 'Latest fix', accuracyM: lv.accuracyM, filtered: false });
    }
  }
  const kept = points.filter((p) => !p.filtered);
  return {
    points,
    rawKm: pathDistanceKm(points),
    filteredKm: pathDistanceKm(kept),
    droppedPoints: points.length - kept.length,
  };
}

export function distanceFromCustomer(p: LatLng, c: LatLng): number {
  return Math.round(distanceM(p, c));
}

/** Rough clock-time helper for generated punches. */
export function punchAt(date: string, hhmm: string, jitterMin: number, seed: string): string {
  const rng = createRng(hashString(seed));
  return addMinutes(atTime(date, hhmm), rng.int(-jitterMin, jitterMin));
}
