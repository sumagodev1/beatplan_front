/**
 * Phase 11 W7: the map of the organization and of the team (B9 `GET /insights/map`), drawn by the map
 * every web screen uses (Google with a key, else the simulated map; Roads stays off). Layers, date and subject are kept
 * in the URL. A completed visit sits at its check-in only where the server allows it; otherwise at the customer
 * (`at: CUSTOMER`) and the map says so, so nobody reads the customer's place as where the person was. More than the
 * server's limit comes as clusters; objects without a position are listed beside the map. A layer the caller may not
 * see is named as left out. "Show this area" asks again for the part of the map in view.
 */
import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Info, Loader2, Map as MapIcon, ScanSearch } from 'lucide-react';
import { formatList, t } from '@/i18n';
import { orgDayOf } from '@/lib/time';
import { Outdated, useAnswer } from '../useAnswer';
import { Button, Checkbox, EmptyState, Field, PageHeader, Panel, UrlDateFilter } from '@/components/ui';
import { MapLegend, SimulatedMap, type LegendItem, type MapCircle, type MapMarker, type MapPath, type MapPolygon } from '@/components/domain/SimulatedMap';
import type { MapBounds, MapCluster } from '@/components/domain/map/types';
import { ErrorState, LoadingState } from '@/features/platform/ui';
import { useP9Paths } from '@/features/fieldwork/ui';
import { calendarApi } from './api';
import { mapObjectLink } from './links';
import { MAP_LAYERS, type MapAnswer, type MapLayer, type MapShape } from './types';
import { MAP_LAYER_KEYS } from './layerKeys';
import { usePerms } from '@/hooks';
import { moduleEnabled, useOrgEntitlements } from '@/features/platform/orgEntitlements';
import { SubjectPickers } from './SubjectPickers';
import { stateText } from './stateText';
import { useLayerSubject } from './useLayerSubject';
import { isDate } from './dates';

/** One colour per layer, in the fixed order of the layers (never by rank). */
const LAYER_COLOR: Record<MapLayer, string> = {
  customers: 'var(--map-customer)',
  visits_planned: 'var(--color-sky-600, #0284c7)',
  visits_completed: 'var(--color-emerald-600, #059669)',
  visits_pending: 'var(--color-amber-600, #d97706)',
  territories: 'var(--map-territory)',
  beats: 'var(--map-route)',
  geofences: 'var(--map-fence)',
};
const LEGEND_SHAPE: Record<MapLayer, LegendItem['shape']> = {
  customers: 'dot',
  visits_planned: 'dot',
  visits_completed: 'dot',
  visits_pending: 'dot',
  territories: 'area',
  beats: 'stop',
  geofences: 'ring',
};
const layerLabel = (l: MapLayer) => t(`insights.map.layer.${l}`);
const omitLabel = (r: string) => t(r === 'MODULE' ? 'insights.cal.omit.MODULE' : r === 'SCOPE' ? 'insights.cal.omit.SCOPE' : 'insights.cal.omit.PERMISSION');
const DEFAULT_LAYERS: MapLayer[] = ['customers', 'visits_completed', 'visits_pending'];

/**
 * The layers the page opens with: the usual ones, or — when the person may see none of them (key and module, §B9) —
 * every layer they may see, so somebody with only territories or geofences gets a map and not "nothing open to you".
 */
export function openingLayers(has: (key: string) => boolean, moduleOn: (module: string) => boolean): MapLayer[] {
  const open = (l: MapLayer) => has(MAP_LAYER_KEYS[l].key) && (MAP_LAYER_KEYS[l].module === null || moduleOn(MAP_LAYER_KEYS[l].module!));
  if (DEFAULT_LAYERS.some(open)) return DEFAULT_LAYERS;
  const mine = MAP_LAYERS.filter(open);
  return mine.length ? mine : DEFAULT_LAYERS;
}

/** GeoJSON rings ([lng, lat]) as the map's points; every polygon of a MultiPolygon by its outer ring. */
function ringsOf(s: MapShape): { lat: number; lng: number }[][] {
  if (!s.geometry) return [];
  const polys = s.geometry.type === 'Polygon' ? [s.geometry.coordinates] : s.geometry.coordinates;
  return polys.map((p) => (p[0] ?? []).map(([lng, lat]) => ({ lat, lng })));
}

export function MapPage({ scope }: { scope: 'ORG' | 'TEAM' }) {
  const [search, setSearch] = useSearchParams();
  const paths = useP9Paths();
  const navigate = useNavigate();
  const subject = useLayerSubject();
  const perms = usePerms();
  const modules = useOrgEntitlements((s) => s.modules);
  const opening = useMemo(() => openingLayers(perms.has, (m) => moduleEnabled(modules, m)), [perms, modules]);
  // absent = the layers it opens with, `none` = none chosen
  const shown = useMemo(() => {
    const raw = search.get('layers');
    return raw === null ? opening : MAP_LAYERS.filter((l) => raw.split(',').includes(l));
  }, [search, opening]);
  const rawDate = search.get('date');
  const date = isDate(rawDate) ? rawDate : orgDayOf();
  const seen = useRef<MapBounds | null>(null);
  const set = (patch: Record<string, string | null>) =>
    setSearch(
      (s) => {
        const next = new URLSearchParams(s);
        for (const [k, v] of Object.entries(patch))
          if (v === null) next.delete(k);
          else next.set(k, v);
        return next;
      },
      { replace: true },
    );
  const ready = subject.ready && shown.length > 0;
  // the view is fitted to the first answer of a choice only, so asking for an area never moves the map by itself
  const fitKey = JSON.stringify([shown, date, subject.node, subject.userId]);
  // "Show this area" belongs to the choice it was asked for: another subject, day or layers shows everything again
  const [area, setArea] = useState<{ of: string; box: [number, number, number, number] } | null>(null);
  const bbox = area?.of === fitKey ? area.box : null;
  const setBbox = (box: [number, number, number, number] | null) => setArea(box ? { of: fitKey, box } : null);
  const key = JSON.stringify([fitKey, bbox]);
  // a point belongs to its day and place: when the question changes, the old points go at once (useAnswer `current`)
  const res = useAnswer(
    ready
      ? () =>
          calendarApi
            .map({ layers: shown, date, ...(subject.node ? { nodeId: subject.node } : subject.userId ? { userId: subject.userId } : {}), ...(bbox ? { bbox } : {}) })
            .then((answer) => ({ answer, of: fitKey }))
      : null,
    `${key}|${ready}`,
  );
  // the map goes only with another choice (day, subject, layers); another area keeps it where the person put it, with
  // the points of the area asked before until the new ones come (review MM5: "Show this area" must keep the zoom)
  const a = res.data?.of === fitKey ? res.data.answer : undefined;
  const areaLoading = res.stale && !!a;
  const fitted = useRef<{ key: string; points: { lat: number; lng: number }[] } | null>(null);
  const drawn = useMemo(() => (a ? draw(a, paths, navigate) : null), [a, paths, navigate]);
  if (res.data && drawn && fitted.current?.key !== res.data.of) fitted.current = { key: res.data.of, points: drawn.fit };
  const title = t(scope === 'ORG' ? 'insights.nav.map' : 'insights.nav.teamMap');

  return (
    <>
      <PageHeader title={title} icon={MapIcon} />
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <Field label={t('insights.map.date')} htmlFor="map-date" className="w-44">
          <UrlDateFilter id="map-date" value={date} onChange={(v) => set({ date: v || null })} data-testid="map-date" />
        </Field>
        <div className="flex flex-wrap items-end gap-3" data-testid="map-subject">
          <SubjectPickers screen="MAP" prefix="map" subject={subject} />
        </div>
      </div>
      <fieldset className="mb-3 flex flex-wrap gap-x-4 gap-y-1" data-testid="map-layers">
        <legend className="sr-only">{t('insights.map.layers')}</legend>
        {MAP_LAYERS.map((l) => (
          <Checkbox
            key={l}
            data-testid={`map-layer-${l}`}
            checked={shown.includes(l)}
            label={layerLabel(l)}
            onChange={(on) => set({ layers: (on ? MAP_LAYERS.filter((x) => x === l || shown.includes(x)) : shown.filter((x) => x !== l)).join(',') || 'none' })}
          />
        ))}
      </fieldset>

      {shown.length === 0 ? (
        <EmptyState icon={MapIcon} title={t('insights.cal.noLayers')} description={t('insights.map.noLayersHint')} />
      ) : res.error ? (
        <ErrorState error={res.error} onRetry={res.reload} />
      ) : !a || !drawn ? (
        <LoadingState />
      ) : a.layers.length === 0 ? (
        <EmptyState
          icon={MapIcon}
          title={t('insights.map.nothingVisible')}
          description={t('insights.cal.omitted', { list: formatList(a.omitted.map((o) => `${layerLabel(o.layer)} (${omitLabel(o.reason)})`)) })}
        />
      ) : (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,1fr)]">
          <div className="min-w-0" data-testid="map-view" aria-busy={res.loading}>
            <MapNotes answer={a} />
            <SimulatedMap
              markers={drawn.markers}
              clusters={drawn.clusters}
              polygons={drawn.polygons}
              circles={drawn.circles}
              paths={drawn.paths}
              fit={fitted.current?.points.length ? fitted.current.points : undefined}
              height={520}
              seed="insights-map"
              onBounds={(b) => (seen.current = b)}
              legend={<MapLegend items={a.layers.map((l) => ({ key: l.layer, label: `${layerLabel(l.layer)} (${l.total})`, color: LAYER_COLOR[l.layer], shape: LEGEND_SHAPE[l.layer] }))} />}
            />
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                size="sm"
                icon={ScanSearch}
                onClick={() => {
                  const b = seen.current;
                  if (b) setBbox([b.west, b.south, b.east, b.north].map((x) => Math.round(x * 1e5) / 1e5) as [number, number, number, number]);
                }}
                data-testid="map-area"
              >
                {t('insights.map.thisArea')}
              </Button>
              {bbox && (
                <Button size="sm" variant="ghost" onClick={() => setBbox(null)}>
                  {t('insights.map.allAreas')}
                </Button>
              )}
              {areaLoading && (
                <p role="status" className="inline-flex items-center gap-2 text-xs text-ink-3" data-testid="map-area-loading">
                  <Loader2 size={12} className="animate-spin" aria-hidden />
                  {t('insights.map.areaLoading')}
                </p>
              )}
            </div>
          </div>
          <Outdated stale={res.stale} quiet className="space-y-4">
            <ObjectList answer={a} paths={paths} />
            <Panel title={t('insights.map.withoutPosition')} bodyClassName="p-3">
              <WithoutPosition answer={a} paths={paths} />
            </Panel>
          </Outdated>
        </div>
      )}
    </>
  );
}

function draw(a: MapAnswer, paths: ReturnType<typeof useP9Paths>, go: (to: string) => void) {
  const markers: MapMarker[] = [];
  const clusters: MapCluster[] = [];
  const polygons: MapPolygon[] = [];
  const circles: MapCircle[] = [];
  const lines: MapPath[] = [];
  const fit: { lat: number; lng: number }[] = [];
  for (const l of a.layers) {
    const color = LAYER_COLOR[l.layer];
    for (const p of l.points ?? []) {
      const where = p.at === 'CUSTOMER' ? ` · ${t('insights.map.atCustomer')}` : p.at === 'CHECK_IN' ? ` · ${t('insights.map.atCheckIn')}` : '';
      const state = p.stateLabel ? ` · ${p.stateLabel}` : '';
      const href = mapObjectLink(p.link, paths);
      markers.push({
        id: `${l.layer}-${p.id}`,
        pos: { lat: p.lat, lng: p.lng },
        color,
        kind: l.layer === 'customers' ? 'customer' : 'pin',
        title: `${p.title}${state}${where}`,
        faded: p.at === 'CUSTOMER',
        ...(href ? { onClick: () => go(href) } : {}),
      });
      fit.push({ lat: p.lat, lng: p.lng });
    }
    for (const [i, c] of (l.clusters ?? []).entries()) {
      clusters.push({ id: `${l.layer}-c${i}`, pos: { lat: c.lat, lng: c.lng }, count: c.count, title: `${layerLabel(l.layer)}: ${c.count}` });
      fit.push({ lat: c.lat, lng: c.lng });
    }
    for (const s of l.shapes ?? []) {
      if (s.kind === 'CIRCLE' && s.center && s.radiusM) {
        circles.push({ id: `${l.layer}-${s.id}`, center: s.center, radiusM: s.radiusM, color, label: s.title });
        fit.push(s.center);
      } else
        for (const [i, ring] of ringsOf(s).entries()) {
          polygons.push({ id: `${l.layer}-${s.id}-${i}`, points: ring, color, label: s.title, dashed: l.layer === 'geofences' });
          fit.push(...ring);
        }
    }
    for (const p of l.paths ?? []) {
      lines.push({ id: `${l.layer}-${p.id}`, points: p.stops.map((s) => ({ lat: s.lat, lng: s.lng })), color });
      p.stops.forEach((s, i) => markers.push({ id: `${l.layer}-${p.id}-${s.id}`, pos: { lat: s.lat, lng: s.lng }, color, kind: 'stop', text: String(i + 1), title: `${p.title} · ${s.title}` }));
      fit.push(...p.stops.map((s) => ({ lat: s.lat, lng: s.lng })));
    }
  }
  return { markers, clusters, polygons, circles, paths: lines, fit };
}

function MapNotes({ answer: a }: { answer: MapAnswer }) {
  const notes: { key: string; text: string }[] = [];
  if (a.layers.some((l) => l.points?.some((p) => p.at === 'CUSTOMER'))) notes.push({ key: 'atCustomer', text: t('insights.map.atCustomerNote') });
  if (a.layers.some((l) => l.clusters?.length)) notes.push({ key: 'clusters', text: t('insights.map.clustered') });
  const cut = a.layers.filter((l) => l.truncated);
  if (cut.length) notes.push({ key: 'truncated', text: t('insights.map.truncated', { list: formatList(cut.map((l) => layerLabel(l.layer))) }) });
  if (a.omitted.length) notes.push({ key: 'omitted', text: t('insights.cal.omitted', { list: formatList(a.omitted.map((o) => `${layerLabel(o.layer)} (${omitLabel(o.reason)})`)) }) });
  if (a.bbox) notes.push({ key: 'area', text: t('insights.map.areaOnly') });
  if (!notes.length) return null;
  return (
    <ul className="mb-2 space-y-1" data-testid="map-notes">
      {notes.map((n) => (
        <li key={n.key} data-note={n.key} className="flex items-start gap-1.5 text-xs text-ink-3">
          <Info size={13} className="mt-0.5 shrink-0" aria-hidden />
          {n.text}
        </li>
      ))}
    </ul>
  );
}

/** The objects of the map as a list (§7.2: keyboard, screen reader, simulated map). */
function ObjectList({ answer: a, paths }: { answer: MapAnswer; paths: ReturnType<typeof useP9Paths> }) {
  return (
    <div className="max-h-[520px] overflow-y-auto" data-testid="map-list" role="region" aria-label={t('insights.map.list')} tabIndex={0}>
      {a.layers.map((l) => (
        <LayerList key={l.layer} layer={l} paths={paths} />
      ))}
    </div>
  );
}

/** The rows of one layer: the first {@link LIST_STEP}, then more on request (a layer can bring up to 2,000 points). */
export const LIST_STEP = 100;
function LayerList({ layer: l, paths }: { layer: MapAnswer['layers'][number]; paths: ReturnType<typeof useP9Paths> }) {
  const [limit, setLimit] = useState(LIST_STEP);
  const all = [...(l.points ?? []), ...(l.shapes ?? []), ...(l.paths ?? [])];
  return (
    <section className="mb-3" data-testid={`map-list-${l.layer}`}>
      <h3 className="mb-1 text-xs font-semibold text-ink-2">
        {layerLabel(l.layer)} · {l.total}
      </h3>
      <ul className="space-y-0.5 text-sm">
        {all.slice(0, limit).map((o) => {
          const href = mapObjectLink(o.link, paths);
          const at = 'at' in o && o.at ? ` · ${t(o.at === 'CUSTOMER' ? 'insights.map.atCustomer' : 'insights.map.atCheckIn')}` : '';
          const state = 'state' in o ? stateText(o.state, o.stateLabel) : null;
          const name = o.title?.trim() || layerLabel(l.layer); // never a link without text
          return (
            <li key={o.id}>
              {href ? (
                <Link to={href} className="text-brand-700 hover:underline">
                  {name}
                </Link>
              ) : (
                name
              )}
              {state && ` · ${state}`}
              {at}
            </li>
          );
        })}
        {all.length > limit && (
          <li>
            <Button size="sm" variant="ghost" onClick={() => setLimit((n) => n + LIST_STEP)} data-testid={`map-list-${l.layer}-more`}>
              {t('insights.map.showMore', { n: Math.min(LIST_STEP, all.length - limit), left: all.length - limit })}
            </Button>
          </li>
        )}
        {l.clusters?.length ? (
          <li className="text-xs text-ink-3" data-testid={`map-list-${l.layer}-grouped`}>
            {t('insights.map.inGroups', { n: l.clusters.reduce((n, c) => n + c.count, 0) })}
          </li>
        ) : null}
      </ul>
    </section>
  );
}

function WithoutPosition({ answer: a, paths }: { answer: MapAnswer; paths: ReturnType<typeof useP9Paths> }) {
  const layers = a.layers.filter((l) => l.withoutPosition.count > 0);
  if (!layers.length) return <p className="text-xs text-ink-3">{t('insights.map.allPlaced')}</p>;
  return (
    <div className="space-y-3" data-testid="map-without">
      {layers.map((l) => (
        <section key={l.layer}>
          <h3 className="mb-1 text-xs font-semibold text-ink-2">
            {layerLabel(l.layer)} · {l.withoutPosition.count}
          </h3>
          {l.stopsHidden && (
            <p className="mb-1 text-xs text-ink-3" data-testid={`map-without-${l.layer}-why`}>
              {t('insights.map.stopsHidden')}
            </p>
          )}
          <ul className="space-y-0.5 text-sm">
            {l.withoutPosition.items.map((it) => {
              const href = mapObjectLink(it.link, paths);
              const name = it.title?.trim() || layerLabel(l.layer);
              const state = stateText(it.state);
              return (
                <li key={it.id} className="truncate">
                  {href ? (
                    <Link to={href} className="text-brand-700 hover:underline">
                      {name}
                    </Link>
                  ) : (
                    name
                  )}
                  {state && ` · ${state}`}
                </li>
              );
            })}
            {l.withoutPosition.count > l.withoutPosition.items.length && (
              <li className="text-xs text-ink-3">{t('insights.cal.more', { n: l.withoutPosition.count - l.withoutPosition.items.length })}</li>
            )}
          </ul>
        </section>
      ))}
    </div>
  );
}

export const OrgMapPage = () => <MapPage scope="ORG" />;
export const TeamMapPage = () => <MapPage scope="TEAM" />;
