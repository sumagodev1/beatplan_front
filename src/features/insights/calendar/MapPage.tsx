/**
 * Phase 11 W7: the map of the organization and of the team (B9 `GET /insights/map`, SERVER-PENDING), drawn by the map
 * every web screen uses (Google with a key, else the simulated map; Roads stays off). Layers, date and subject are kept
 * in the URL. A completed visit sits at its check-in only where the server allows it; otherwise at the customer
 * (`at: CUSTOMER`) and the map says so, so nobody reads the customer's place as where the person was. More than the
 * server's limit comes as clusters; objects without a position are listed beside the map. A layer the caller may not
 * see is named as left out. "Show this area" asks again for the part of the map in view.
 */
import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Info, Map as MapIcon, ScanSearch } from 'lucide-react';
import { formatList, t } from '@/i18n';
import { orgDayOf } from '@/lib/time';
import { useAsync } from '@/auth/hooks';
import { Button, Checkbox, EmptyState, Field, Input, PageHeader, Panel } from '@/components/ui';
import { MapLegend, SimulatedMap, type LegendItem, type MapCircle, type MapMarker, type MapPath, type MapPolygon } from '@/components/domain/SimulatedMap';
import type { MapBounds, MapCluster } from '@/components/domain/map/types';
import { ErrorState, LoadingState } from '@/features/platform/ui';
import { useP9Paths } from '@/features/fieldwork/ui';
import { insightsApi } from '../api';
import { FilterPicker } from '../FilterPicker';
import { calendarApi } from './api';
import { mapObjectLink } from './links';
import { MAP_LAYERS, type MapAnswer, type MapLayer, type MapShape } from './types';
import { useLayerSubject } from './useLayerSubject';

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
  const shown = useMemo(() => {
    const raw = search.get('layers');
    return raw ? MAP_LAYERS.filter((l) => raw.split(',').includes(l)) : DEFAULT_LAYERS;
  }, [search]);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(search.get('date') ?? '') ? search.get('date')! : orgDayOf();
  const [bbox, setBbox] = useState<[number, number, number, number] | null>(null);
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
  const key = JSON.stringify([shown, date, subject.nodeId, subject.userId, bbox]);
  const res = useAsync(
    ready ? () => calendarApi.map({ layers: shown, date, ...(subject.nodeId ? { nodeId: subject.nodeId } : subject.userId ? { userId: subject.userId } : {}), ...(bbox ? { bbox } : {}) }) : null,
    [key, ready],
  );
  const a = res.data;
  // the view is fitted to the first answer of a choice only, so asking for an area never moves the map by itself
  const fitKey = JSON.stringify([shown, date, subject.nodeId, subject.userId]);
  const fitted = useRef<{ key: string; points: { lat: number; lng: number }[] } | null>(null);
  const drawn = useMemo(() => (a ? draw(a, paths, navigate) : null), [a, paths, navigate]);
  if (a && drawn && fitted.current?.key !== fitKey) fitted.current = { key: fitKey, points: drawn.fit };
  const title = t(scope === 'ORG' ? 'insights.nav.map' : 'insights.nav.teamMap');

  return (
    <>
      <PageHeader title={title} icon={MapIcon} />
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <Field label={t('insights.map.date')} htmlFor="map-date" className="w-44">
          <Input id="map-date" type="date" value={date} onChange={(e) => set({ date: e.target.value || null })} data-testid="map-date" />
        </Field>
        <FilterPicker
          id="map-node"
          className="w-56"
          label={t('insights.filters.node')}
          for="MAP"
          kind="NODE"
          value={subject.nodeId}
          onChange={(id) => subject.choose('nodeId', id)}
          onChecked={(c) => subject.onChecked('nodeId', c)}
          fetchOptions={insightsApi.filterOptions}
        />
        <FilterPicker
          id="map-person"
          className="w-56"
          label={t('insights.filters.employee')}
          for="MAP"
          kind="EMPLOYEE"
          value={subject.userId}
          onChange={(id) => subject.choose('userId', id)}
          onChecked={(c) => subject.onChecked('userId', c)}
          fetchOptions={insightsApi.filterOptions}
        />
      </div>
      <fieldset className="mb-3 flex flex-wrap gap-x-4 gap-y-1" data-testid="map-layers">
        <legend className="sr-only">{t('insights.map.layers')}</legend>
        {MAP_LAYERS.map((l) => (
          <Checkbox
            key={l}
            data-testid={`map-layer-${l}`}
            checked={shown.includes(l)}
            label={layerLabel(l)}
            onChange={(on) => set({ layers: (on ? MAP_LAYERS.filter((x) => x === l || shown.includes(x)) : shown.filter((x) => x !== l)).join(',') })}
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
            </div>
          </div>
          <Panel title={t('insights.map.withoutPosition')} bodyClassName="p-3">
            <WithoutPosition answer={a} paths={paths} />
          </Panel>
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
          <ul className="space-y-0.5 text-sm">
            {l.withoutPosition.items.map((it) => {
              const href = mapObjectLink(it.link, paths);
              return (
                <li key={it.id} className="truncate">
                  {href ? (
                    <Link to={href} className="text-brand-700 hover:underline">
                      {it.title}
                    </Link>
                  ) : (
                    it.title
                  )}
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
