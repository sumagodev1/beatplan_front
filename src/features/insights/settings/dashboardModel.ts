/**
 * Phase 11 §3.4 (W6): the pure rules of the dashboards settings — a dashboard as it is edited, what changed, and the
 * request (`PATCH /admin/dashboards/:key`: the complete list of cards in the new order). The server checks everything
 * again and names each problem at its place (`widgets.2.config.codes.0`).
 */
import type { LabelsDraft } from '@/features/studio/ui';
import { labelsBody, labelsDraft } from '@/features/studio/ui';
import type { CatalogueEntry, ConfigField, DashboardTemplate, DashboardTemplateUpdateRequest, TemplateWidget, WidgetKey } from '../dashboards/types';

/** A card while it is edited: `key` stays the same for a card that has no id yet. */
export interface CardDraft extends Omit<TemplateWidget, 'id' | 'labels'> {
  key: string;
  id?: string;
  /** null: the usual name of the card. */
  labels: LabelsDraft | null;
}
export interface Draft {
  labels: LabelsDraft;
  active: boolean;
  cards: CardDraft[];
}

export const draftOf = (d: DashboardTemplate): Draft => ({
  labels: labelsDraft(d.labels as Partial<LabelsDraft>),
  active: d.active,
  cards: d.widgets.map((w) => ({ ...w, key: w.id, labels: w.labels ? labelsDraft(w.labels as Partial<LabelsDraft>) : null })),
});

/** The settings of a new card: the catalogue's defaults. */
export function newCard(e: CatalogueEntry, key: string): CardDraft {
  return { key, widget: e.widget, labels: null, enabled: true, size: 'M', surface: 'BOTH', config: Object.fromEntries(e.fields.map((f) => [f.key, f.default ?? null])), extraPermissions: [] };
}
/** The card can be added: the server has its data. */
export const addable = (e: CatalogueEntry) => e.available !== false;

/** Everybody gets this dashboard when no other fits (`match` is empty): it can't be switched off. */
export const forEverybody = (d: Pick<DashboardTemplate, 'match'>) => Object.keys(d.match).length === 0;

export function bodyOf(d: Draft): Required<Pick<DashboardTemplateUpdateRequest, 'labels' | 'active' | 'widgets'>> {
  return {
    active: d.active,
    labels: labelsBody(d.labels) as never,
    widgets: d.cards.map((c) => ({
      ...(c.id ? { id: c.id } : {}),
      widget: c.widget,
      labels: c.labels && c.labels.en.trim() ? (labelsBody(c.labels) as never) : null,
      enabled: c.enabled,
      size: c.size,
      surface: c.surface,
      config: c.config,
      extraPermissions: c.extraPermissions,
    })) as never,
  };
}
export const isChanged = (d: Draft, saved: DashboardTemplate) => JSON.stringify(bodyOf(d)) !== JSON.stringify(bodyOf(draftOf(saved)));

/** What is missing before it can be saved: `cards.<key>.<field>` or `labels`. */
export function missingOf(d: Draft, catalogue: readonly CatalogueEntry[]): Set<string> {
  const out = new Set<string>();
  if (!d.labels.en.trim()) out.add('labels');
  for (const c of d.cards) {
    if (c.labels && !c.labels.en.trim() && (c.labels.hi.trim() || c.labels.mr.trim())) out.add(`${c.key}.labels`);
    for (const f of catalogue.find((e) => e.widget === c.widget)?.fields ?? []) if (!fits(f, c.config[f.key])) out.add(`${c.key}.${f.key}`);
  }
  return out;
}
/** A value the server's check of this setting takes (its limits come with the catalogue). */
export function fits(f: Pick<ConfigField, 'type' | 'min' | 'max' | 'default'>, v: unknown): boolean {
  switch (f.type) {
    case 'INT':
      return typeof v === 'number' && Number.isInteger(v) && v >= (f.min ?? 0) && v <= (f.max ?? Number.MAX_SAFE_INTEGER);
    case 'KPIS':
    case 'ALERTS':
    case 'COUNTS':
    case 'KINDS':
      return Array.isArray(v) && v.length >= (f.min ?? 1) && v.length <= (f.max ?? Number.MAX_SAFE_INTEGER);
    case 'KPI':
      return typeof v === 'string' && v !== '';
    default:
      // a choice without a value is allowed where the server's default is "none"
      return typeof v === 'string' ? v !== '' : (v ?? null) === null && (f.default ?? null) === null;
  }
}

export type AlertSetting = { alert: string; windowDays?: number };
export const alertsOf = (v: unknown): AlertSetting[] => (Array.isArray(v) ? (v as AlertSetting[]) : []);
export const countOf = (cards: readonly CardDraft[], widget: WidgetKey) => cards.filter((c) => c.widget === widget).length;
