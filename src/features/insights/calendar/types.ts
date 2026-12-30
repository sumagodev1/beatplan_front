/**
 * Phase 11 W7: the calendar and map answers of B9 (`GET /insights/calendar`, `/insights/calendar/day`, `/insights/map`;
 * docs/openapi.json since backend e5ba368). Written out here because the generated types leave a shape's GeoJSON as
 * `unknown` and the layers as plain strings; the checks at the end fail the build when the server's types stop fitting.
 */
import type { components } from '@/api/generated/schema';

export const CALENDAR_LAYERS = ['planned_visits', 'completed_visits', 'pending_visits', 'tasks', 'leave', 'attendance'] as const;
export type CalendarLayer = (typeof CALENDAR_LAYERS)[number];
export const MAP_LAYERS = ['customers', 'visits_planned', 'visits_completed', 'visits_pending', 'territories', 'beats', 'geofences'] as const;
export type MapLayer = (typeof MAP_LAYERS)[number];
export type LayerOmitReason = 'PERMISSION' | 'MODULE' | 'SCOPE';
/** A count without a value: NO_BASE (a day after today), BUILDING (not calculated yet), RETENTION (older than kept). */
export type CalendarReason = 'NO_BASE' | 'BUILDING' | 'RETENTION';

export interface CalendarQuery {
  from: string;
  to: string;
  /** Exactly one of these; none = mine. */
  userId?: string;
  nodeId?: string;
  mine?: boolean;
  layers?: CalendarLayer[];
}

export interface CalendarItem {
  id: string;
  title: string;
  time: string | null;
  state: string;
  stateLabel?: string;
  link: { kind: 'VISIT' | 'PLAN_ITEM' | 'TASK' | 'LEAVE' | 'ATTENDANCE'; id: string; date: string };
}

export interface CalendarCell {
  layer: CalendarLayer;
  /** Decimal string without trailing zeros ("3", "0.5"); null with a reason. */
  count: string | null;
  reason?: CalendarReason;
  /** planned_visits: of these, moved on (carried forward). */
  movedOn?: string;
  /** pending_visits: of these, missed. */
  missed?: string;
  /** One person only: at most 50 per day and layer. */
  items?: CalendarItem[];
  more?: number;
}

export interface CalendarOff {
  kind: 'WEEKLY_OFF' | 'HOLIDAY';
  name: string | null;
  half: boolean;
  optional: boolean;
}

export interface CalendarDay {
  date: string;
  off: CalendarOff[];
  cells: CalendarCell[];
}

export interface CalendarAnswer {
  subject: { kind: 'ME' | 'USER' | 'NODE'; id: string; code: string | null; name: string };
  from: string;
  to: string;
  today: string;
  /** 1 = Monday: the organization's first day of the week. */
  weekStart: number;
  layers: CalendarLayer[];
  omitted: { layer: CalendarLayer; reason: LayerOmitReason }[];
  asOf: string;
  hiddenPeople?: true;
  /** Whose days off `off` shows: the person's own calendar, or for a node the organization's standard one. */
  calendarBasis: 'PERSON' | 'ORG_DEFAULT';
  /** Somebody in the node has another calendar or a local holiday on these days. */
  mixed: boolean;
  days: CalendarDay[];
}

export interface CalendarDayQuery {
  date: string;
  nodeId: string;
  layer: CalendarLayer;
  page?: number;
  pageSize?: number;
}

type CountParts = { count: string | null; reason?: CalendarReason; movedOn?: string; missed?: string };
export interface CalendarDayAnswer {
  date: string;
  layer: CalendarLayer;
  node: { id: string; code: string | null; name: string };
  rows: ({ user: { id: string; code: string | null; name: string; inactive?: true } } & CountParts)[];
  total: CountParts;
  pagination: { page: number; pageSize: number; total: number };
  hiddenPeople?: true;
}

export interface MapQuery {
  layers?: MapLayer[];
  /** minLng,minLat,maxLng,maxLat */
  bbox?: [number, number, number, number];
  date?: string;
  nodeId?: string;
  userId?: string;
}

export type MapLinkKind = 'CUSTOMER' | 'VISIT' | 'PLAN_ITEM' | 'TERRITORY' | 'BEAT' | 'GEOFENCE';
export interface MapPoint {
  id: string;
  lat: number;
  lng: number;
  title: string;
  state?: string;
  stateLabel?: string;
  /** Completed visits: where the dot is — the check-in position, or the customer's place when that may not be shown. */
  at?: 'CHECK_IN' | 'CUSTOMER';
  link: { kind: MapLinkKind; id: string };
}
export interface MapShape {
  id: string;
  title: string;
  link: { kind: MapLinkKind; id: string };
  kind: 'POLYGON' | 'CIRCLE';
  geometry?: { type: 'Polygon'; coordinates: number[][][] } | { type: 'MultiPolygon'; coordinates: number[][][][] };
  center?: { lat: number; lng: number };
  radiusM?: number;
}
export interface MapLayerAnswer {
  layer: MapLayer;
  total: number;
  points?: MapPoint[];
  clusters?: { lat: number; lng: number; count: number }[];
  shapes?: MapShape[];
  paths?: { id: string; title: string; link: { kind: MapLinkKind; id: string }; stops: { id: string; lat: number; lng: number; title: string }[] }[];
  withoutPosition: { count: number; items: { id: string; title: string; state?: string; link: { kind: MapLinkKind; id: string } }[] };
  /** Territories, geofences or beats over the limit in the box: only the first ones by name; `total` is the true number. */
  truncated?: true;
  /** Beats: the caller may not see customers, so no beat has stops (each is "without a position" for that reason). */
  stopsHidden?: true;
}
export interface MapAnswer {
  date: string;
  bbox: { minLat: number; minLng: number; maxLat: number; maxLng: number } | null;
  omitted: { layer: MapLayer; reason: LayerOmitReason }[];
  layers: MapLayerAnswer[];
}

/* The server's answers (generated) fit these types; GeoJSON is checked by the map, not by the type. */
type Gen = components['schemas'];
type Fits<A, B> = [A] extends [B] ? true : never;
type NoGeometry<T> = Omit<T, 'layers'> & { layers: (Omit<MapLayerAnswer, 'shapes'> & { shapes?: Omit<MapShape, 'geometry'>[] })[] };
export const B9_TYPES_FIT: [Fits<Gen['CalendarAnswer'], CalendarAnswer>, Fits<Gen['CalendarDayPeople'], CalendarDayAnswer>, Fits<Gen['MapAnswer'], NoGeometry<MapAnswer>>] = [true, true, true];
