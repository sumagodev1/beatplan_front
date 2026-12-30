/**
 * Phase 11 W7: the calendar and map API of the web (B9). Answers are checked on arrival and loose, so a field the server
 * adds later does not break a page. B9 routes, in docs/openapi.json since backend e5ba368.
 */
import { z } from 'zod';
import type { HttpClient } from '@/api';
import { tenantAuth } from '@/auth';
import { CALENDAR_LAYERS, MAP_LAYERS } from './types';
import type { CalendarAnswer, CalendarDayAnswer, CalendarDayQuery, CalendarQuery, MapAnswer, MapQuery } from './types';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** Decimal strings without trailing zeros ("3", "0.5", "1.5"). */
const count = z.string().regex(/^-?\d+(\.\d+)?$/);
const reason = z.enum(['NO_BASE', 'BUILDING', 'RETENTION']);
const omitReason = z.enum(['PERMISSION', 'MODULE', 'SCOPE']);
const calendarLayer = z.enum(CALENDAR_LAYERS);
const mapLayer = z.enum(MAP_LAYERS);
const countParts = { count: count.nullable(), reason: reason.optional(), movedOn: count.optional(), missed: count.optional() };

const calendarItem = z
  .object({
    id: z.string(),
    title: z.string(),
    time: z.string().nullable(),
    state: z.string(),
    stateLabel: z.string().optional(),
    link: z.object({ kind: z.enum(['VISIT', 'PLAN_ITEM', 'TASK', 'LEAVE', 'ATTENDANCE']), id: z.string(), date: isoDate }).loose(),
  })
  .loose();

export const calendarSchema: z.ZodType<CalendarAnswer> = z
  .object({
    subject: z.object({ kind: z.enum(['ME', 'USER', 'NODE']), id: z.string(), code: z.string().nullable(), name: z.string() }).loose(),
    from: isoDate,
    to: isoDate,
    today: isoDate,
    weekStart: z.number().int().min(1).max(7),
    layers: z.array(calendarLayer),
    omitted: z.array(z.object({ layer: calendarLayer, reason: omitReason }).loose()),
    asOf: z.string(),
    hiddenPeople: z.literal(true).optional(),
    calendarBasis: z.enum(['PERSON', 'ORG_DEFAULT']),
    mixed: z.boolean(),
    days: z.array(
      z
        .object({
          date: isoDate,
          off: z.array(z.object({ kind: z.enum(['WEEKLY_OFF', 'HOLIDAY']), name: z.string().nullable(), half: z.boolean(), optional: z.boolean() }).loose()),
          cells: z.array(z.object({ layer: calendarLayer, ...countParts, items: z.array(calendarItem).optional(), more: z.number().int().optional() }).loose()),
        })
        .loose(),
    ),
  })
  .loose();

export const calendarDaySchema: z.ZodType<CalendarDayAnswer> = z
  .object({
    date: isoDate,
    layer: calendarLayer,
    node: z.object({ id: z.string(), code: z.string().nullable(), name: z.string() }).loose(),
    rows: z.array(z.object({ user: z.object({ id: z.string(), code: z.string().nullable(), name: z.string(), inactive: z.literal(true).optional() }).loose(), ...countParts }).loose()),
    total: z.object(countParts).loose(),
    pagination: z.object({ page: z.number().int(), pageSize: z.number().int(), total: z.number().int() }).loose(),
    hiddenPeople: z.literal(true).optional(),
  })
  .loose();

const mapLink = z.object({ kind: z.enum(['CUSTOMER', 'VISIT', 'PLAN_ITEM', 'TERRITORY', 'BEAT', 'GEOFENCE']), id: z.string() }).loose();
export const mapSchema: z.ZodType<MapAnswer> = z
  .object({
    date: isoDate,
    bbox: z.object({ minLat: z.number(), minLng: z.number(), maxLat: z.number(), maxLng: z.number() }).loose().nullable(),
    omitted: z.array(z.object({ layer: mapLayer, reason: omitReason }).loose()),
    layers: z.array(
      z
        .object({
          layer: mapLayer,
          total: z.number().int(),
          points: z
            .array(
              z
                .object({
                  id: z.string(),
                  lat: z.number(),
                  lng: z.number(),
                  title: z.string(),
                  state: z.string().optional(),
                  stateLabel: z.string().optional(),
                  at: z.enum(['CHECK_IN', 'CUSTOMER']).optional(),
                  link: mapLink,
                })
                .loose(),
            )
            .optional(),
          clusters: z.array(z.object({ lat: z.number(), lng: z.number(), count: z.number().int() }).loose()).optional(),
          shapes: z
            .array(
              z
                .object({
                  id: z.string(),
                  title: z.string(),
                  link: mapLink,
                  kind: z.enum(['POLYGON', 'CIRCLE']),
                  geometry: z
                    .union([
                      z.object({ type: z.literal('Polygon'), coordinates: z.array(z.array(z.array(z.number()))) }),
                      z.object({ type: z.literal('MultiPolygon'), coordinates: z.array(z.array(z.array(z.array(z.number())))) }),
                    ])
                    .optional(),
                  center: z.object({ lat: z.number(), lng: z.number() }).optional(),
                  radiusM: z.number().optional(),
                })
                .loose(),
            )
            .optional(),
          paths: z
            .array(z.object({ id: z.string(), title: z.string(), link: mapLink, stops: z.array(z.object({ id: z.string(), lat: z.number(), lng: z.number(), title: z.string() }).loose()) }).loose())
            .optional(),
          withoutPosition: z.object({ count: z.number().int(), items: z.array(z.object({ id: z.string(), title: z.string(), state: z.string().optional(), link: mapLink }).loose()) }).loose(),
          truncated: z.literal(true).optional(),
          stopsHidden: z.literal(true).optional(),
        })
        .loose(),
    ),
  })
  .loose();

export function calendarApiFor(client: () => HttpClient) {
  return {
    calendar: async (q: CalendarQuery): Promise<CalendarAnswer> =>
      (
        await client().get('/insights/calendar', {
          schema: calendarSchema,
          query: { from: q.from, to: q.to, userId: q.userId, nodeId: q.nodeId, mine: q.mine ? '1' : undefined, layers: q.layers?.length ? q.layers.join(',') : undefined },
        })
      ).data,
    day: async (q: CalendarDayQuery): Promise<CalendarDayAnswer> =>
      (await client().get('/insights/calendar/day', { schema: calendarDaySchema, query: { date: q.date, nodeId: q.nodeId, layer: q.layer, page: q.page, pageSize: q.pageSize } })).data,
    map: async (q: MapQuery): Promise<MapAnswer> =>
      (
        await client().get('/insights/map', {
          schema: mapSchema,
          query: { layers: q.layers?.length ? q.layers.join(',') : undefined, bbox: q.bbox ? q.bbox.join(',') : undefined, date: q.date, nodeId: q.nodeId, userId: q.userId },
        })
      ).data,
  };
}

export const calendarApi = calendarApiFor(() => tenantAuth.client);
