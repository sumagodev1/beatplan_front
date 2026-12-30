/**
 * Phase 11 §B9: the key and the module each calendar and map layer needs on the server (the module key as the
 * subscription names it). The pages open with what the person may see; the mock refuses the rest the same way.
 */
import type { CalendarLayer, MapLayer } from './types';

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
