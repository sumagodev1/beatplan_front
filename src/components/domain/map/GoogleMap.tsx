/**
 * The same map as `SketchMap` (same props), drawn on Google Maps. Screens never use it directly: `MapView`
 * picks it when a key is set up and Google accepted it.
 *
 * Lines and areas are Google shapes. Markers and labels are our own elements in a Google overlay, so they keep the
 * look, the colours and the keyboard access of the simulated map and need no map ID.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { Crosshair, Minus, Plus } from 'lucide-react';
import type { LatLng } from '@/types';
import { t } from '@/i18n';
import { cn } from '@/lib/utils';
import { failGoogleMaps, googleMapsApi, type GMap, type GProjection, type GShape } from '@/lib/googleMaps';
import { clusterMarkers, MAP_COLORS, MAP_VARS, type MapMarker, type MapViewProps } from './types';
import { useBoundsReport } from './useBoundsReport';

const valid = (p: LatLng) => Number.isFinite(p.lat) && Number.isFinite(p.lng);
const M_PER_DEG = 111_320;
/** A map that still shows nothing after this long (seconds, on screen) has failed. */
const DRAW_LIMIT_S = 10;
/** Above this many markers they are no tab stops: the list beside the map has the same objects. */
const MAX_TAB_STOPS = 200;

/** A circle as a ring of points: Google circles cannot have a dashed outline, polylines can. */
export function circleRing(c: LatLng, radiusM: number, n = 64): LatLng[] {
  const dLat = radiusM / M_PER_DEG;
  const dLng = dLat / Math.max(0.01, Math.cos((c.lat * Math.PI) / 180));
  return Array.from({ length: n }, (_, i) => {
    const a = (2 * Math.PI * i) / n;
    return { lat: c.lat + dLat * Math.sin(a), lng: c.lng + dLng * Math.cos(a) };
  });
}

/** Google needs plain colours: turns `var(--map-…)` and modern colour functions into `rgb(…)`. */
function plainColor(el: HTMLElement, color: string): string {
  const probe = document.createElement('span');
  probe.style.color = color;
  el.appendChild(probe);
  const css = getComputedStyle(probe).color || color;
  probe.remove();
  if (/^(#|rgb)/.test(css)) return css;
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!ctx) return css;
  ctx.fillStyle = css;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `rgb(${r}, ${g}, ${b})`;
}

/** Google draws dashes and dots as symbols repeated along an invisible line. */
const dashes = (color: string, weight: number, dotted: boolean, opacity = 1) => ({
  strokeOpacity: 0,
  icons: [{ icon: { path: dotted ? 'M 0,0 0,0.1' : 'M 0,-1 0,1', strokeColor: color, strokeOpacity: opacity, strokeWeight: dotted ? weight + 1.5 : weight, scale: dotted ? 1 : 3 }, offset: '0', repeat: dotted ? '6px' : '12px' }],
});

export function GoogleMap({ markers: ownMarkers = [], clusters, paths = [], polygons = [], circles = [], height = 420, className, fit, showLabels, seed = 'map', overlay, legend, onMapClick, onBounds, compact }: MapViewProps) {
  const markers = useMemo(() => (clusters?.length ? [...ownMarkers, ...clusterMarkers(clusters)] : ownMarkers), [ownMarkers, clusters]);
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<GMap | null>(null);
  const [layer, setLayer] = useState<HTMLElement | null>(null);
  /** Where the map puts a position on the screen; a new object after every zoom, so markers are placed again. */
  const [view, setView] = useState<{ proj?: GProjection } | null>(null);
  /** The person moved the map: new data must not pull the view away from them. */
  const moved = useRef(false);
  /** Our own fitBounds is running: its zoom and centre changes are not the person's. */
  const fitting = useRef<number | undefined>(undefined);
  const fitted = useRef(false);
  const reportBounds = useBoundsReport(onBounds);
  const live = useRef({ onMapClick, polygons });
  useEffect(() => {
    live.current = { onMapClick, polygons };
  });
  const fitDone = useCallback(() => {
    window.clearTimeout(fitting.current);
    fitting.current = undefined;
  }, []);

  useEffect(() => {
    const api = googleMapsApi();
    const el = canvasRef.current;
    if (!api || !el) return;
    // Before there is anything to show: all of India.
    let m: GMap;
    try {
      m = new api.Map(el, { center: { lat: 22.5, lng: 79 }, zoom: 4, maxZoom: 20, disableDefaultUI: true, clickableIcons: false, gestureHandling: 'cooperative', keyboardShortcuts: true });
    } catch {
      failGoogleMaps();
      return;
    }
    // Google loads the map in parts; if they do not come, the box would stay empty. Google draws only once the box is
    // scrolled into view, so only time in view on a visible page counts.
    let waited = 0;
    let inSight = typeof IntersectionObserver === 'undefined';
    const sight = inSight ? null : new IntersectionObserver((e) => (inSight = e[e.length - 1].isIntersecting));
    sight?.observe(el);
    const watchdog = window.setInterval(() => {
      const r = el.getBoundingClientRect();
      if (inSight && document.visibilityState === 'visible' && r.width > 0 && r.height > 0 && ++waited >= DRAW_LIMIT_S) failGoogleMaps();
    }, 1000);
    let ready = false; // before the first `idle` only our own fit moves the map
    const byPerson = () => {
      if (ready && fitting.current === undefined) moved.current = true;
    };
    const zoomed = m.addListener('zoom_changed', byPerson);
    const panned = m.addListener('center_changed', byPerson);
    const click = m.addListener('click', (e) => {
      if (!e.latLng || !live.current.onMapClick) return;
      moved.current = true;
      live.current.onMapClick({ lat: e.latLng.lat(), lng: e.latLng.lng() });
    });
    const dragged = m.addListener('dragstart', () => {
      moved.current = true;
    });
    const idle = m.addListener('idle', () => {
      ready = true;
      fitDone();
      const b = m.getBounds();
      if (b) reportBounds(b.toJSON());
    });
    const div = document.createElement('div');
    const o = new api.OverlayView();
    o.onAdd = () => {
      window.clearInterval(watchdog);
      sight?.disconnect();
      o.getPanes()?.overlayMouseTarget.appendChild(div);
      setLayer(div);
    };
    o.draw = () => setView({ proj: o.getProjection() });
    o.onRemove = () => div.remove();
    o.setMap(m);
    setMap(m);
    return () => {
      window.clearInterval(watchdog);
      sight?.disconnect();
      fitDone();
      zoomed.remove();
      panned.remove();
      click.remove();
      dragged.remove();
      idle.remove();
      o.setMap(null);
      setView(null);
      setLayer(null);
      setMap(null);
      el.replaceChildren();
    };
  }, [reportBounds, fitDone]);

  // --- view ---
  const pts = useMemo(() => (fit?.length ? fit : [...markers.map((m) => m.pos), ...paths.flatMap((p) => p.points), ...polygons.flatMap((p) => p.points), ...circles.flatMap((c) => circleRing(c.center, c.radiusM, 4))]).filter(valid), [fit, markers, paths, polygons, circles]);
  const ptsKey = JSON.stringify(pts);
  const holdView = !!onBounds && !fit?.length;
  const latestPts = useRef(pts);
  const shownPts = useRef(pts);
  useEffect(() => {
    shownPts.current = latestPts.current;
    latestPts.current = pts;
  }, [pts]);
  const fitAll = useCallback((m: GMap) => {
    const api = googleMapsApi();
    const all = latestPts.current;
    if (!api || !all.length) return;
    const b = new api.LatLngBounds();
    all.forEach((p) => b.extend(p));
    // at least about 600 m, so one point is not shown at the closest zoom
    const lat = (Math.min(...all.map((p) => p.lat)) + Math.max(...all.map((p) => p.lat))) / 2;
    const lng = (Math.min(...all.map((p) => p.lng)) + Math.max(...all.map((p) => p.lng))) / 2;
    b.extend({ lat: lat - 0.003, lng: lng - 0.003 });
    b.extend({ lat: lat + 0.003, lng: lng + 0.003 });
    fitted.current = true;
    window.clearTimeout(fitting.current);
    fitting.current = window.setTimeout(fitDone, 1000); // `idle` does not come when nothing changes
    m.fitBounds(b, 40);
  }, [fitDone]);
  useEffect(() => {
    moved.current = false; // another person, plan or area
    fitted.current = false;
  }, [seed]);
  useEffect(() => {
    if (!map) return;
    // The screen asks for the objects of the area shown: following them would shrink the area by itself.
    if (fitted.current && holdView) return;
    const seen = map.getBounds();
    const inView = (list: LatLng[]) => !!seen && list.some((p) => seen.contains(p));
    // Follow the person's view, unless what they were looking at is gone from it.
    if (moved.current && seen && (inView(latestPts.current) || (fitted.current && !inView(shownPts.current)))) return;
    moved.current = false;
    fitAll(map);
  }, [map, ptsKey, seed, holdView, fitAll]);

  // --- lines and areas ---
  const shapesKey = JSON.stringify([paths, polygons, circles]);
  const shapes = useRef({ paths, polygons, circles });
  useEffect(() => {
    shapes.current = { paths, polygons, circles };
  });
  /** What is drawn, by kind and id, so a change rebuilds only the shape that changed. */
  const drawn = useRef(new Map<string, { as: string; parts: GShape[] }>());
  useEffect(() => {
    const api = googleMapsApi();
    const box = boxRef.current;
    if (!map || !api || !box) return;
    const wanted = new Set<string>();
    const keep = (id: string, spec: unknown, build: () => GShape[]) => {
      let key = id;
      for (let n = 2; wanted.has(key); n++) key = `${id}#${n}`;
      wanted.add(key);
      const as = JSON.stringify(spec);
      const old = drawn.current.get(key);
      if (old?.as === as) return;
      old?.parts.forEach((s) => s.setMap(null));
      drawn.current.set(key, { as, parts: build() });
    };
    const area = (points: LatLng[], color: string, o: { fill: number; weight: number; z: number; dashed?: boolean; dotted?: boolean; polygonId?: string }): GShape[] => {
      const path = points.filter(valid);
      if (path.length < 2) return [];
      const broken = !!(o.dashed || o.dotted);
      const s = new api.Polygon({ map, paths: path, zIndex: o.z, clickable: !!o.polygonId, fillColor: color, fillOpacity: o.fill, strokeColor: color, strokeOpacity: broken ? 0 : 1, strokeWeight: o.weight });
      if (o.polygonId)
        s.addListener('click', (e) => {
          live.current.polygons.find((p) => p.id === o.polygonId)?.onClick?.();
          if (e.latLng) live.current.onMapClick?.({ lat: e.latLng.lat(), lng: e.latLng.lng() });
        });
      return broken ? [s, new api.Polyline({ map, path: [...path, path[0]], zIndex: o.z, clickable: false, ...dashes(color, o.weight, !!o.dotted) })] : [s];
    };
    shapes.current.polygons.forEach((p) =>
      keep(`area:${p.id}`, [p, !!p.onClick], () => area(p.points, plainColor(box, p.color ?? MAP_COLORS.territory), { fill: p.selected ? 0.2 : 0.08, weight: p.selected ? 2.5 : 1.5, z: p.selected ? 2 : 1, dashed: p.dashed, dotted: p.dotted, polygonId: p.onClick ? p.id : undefined })),
    );
    shapes.current.circles.forEach((c) => keep(`circle:${c.id}`, c, () => (valid(c.center) ? area(circleRing(c.center, c.radiusM), plainColor(box, c.color ?? MAP_COLORS.fence), { fill: 0.08, weight: 1.5, z: 3, dashed: c.dashed }) : [])));
    shapes.current.paths.forEach((p) =>
      keep(`line:${p.id}`, p, () => {
        const color = plainColor(box, p.color ?? MAP_COLORS.route);
        const weight = p.width ?? 3;
        const opacity = p.opacity ?? 0.9;
        return [new api.Polyline({ map, path: p.points.filter(valid), zIndex: 4, clickable: false, ...(p.dashed ? dashes(color, weight, false, opacity) : { strokeColor: color, strokeOpacity: opacity, strokeWeight: weight }) })];
      }),
    );
    drawn.current.forEach((d, key) => {
      if (wanted.has(key)) return;
      d.parts.forEach((s) => s.setMap(null));
      drawn.current.delete(key);
    });
  }, [map, shapesKey]);
  useEffect(() => {
    const all = drawn.current;
    return () => {
      all.forEach((d) => d.parts.forEach((s) => s.setMap(null)));
      all.clear();
    };
  }, [map]);

  // --- markers and labels ---
  const at = (p: LatLng) => {
    const api = googleMapsApi();
    const proj = view?.proj;
    return api && proj && valid(p) ? proj.fromLatLngToDivPixel(new api.LatLng(p.lat, p.lng)) : null;
  };
  const labels = [
    ...polygons.filter((p) => p.label && p.points.length && (showLabels || p.selected)).map((p) => ({ id: `p-${p.id}`, text: p.label!, pos: { lat: p.points.reduce((a, q) => a + q.lat, 0) / p.points.length, lng: p.points.reduce((a, q) => a + q.lng, 0) / p.points.length } })),
    ...circles.filter((c) => c.label && showLabels).map((c) => ({ id: `c-${c.id}`, text: c.label!, pos: { lat: c.center.lat + c.radiusM / M_PER_DEG, lng: c.center.lng } })),
  ];
  const zoomBy = (d: number) => {
    const z = map?.getZoom();
    if (!map || z === undefined) return;
    moved.current = true;
    map.setZoom(z + d);
  };
  const dragTo = (m: MapMarker, e: ReactPointerEvent) => {
    const api = googleMapsApi();
    const r = canvasRef.current?.getBoundingClientRect();
    const p = api && r && view?.proj?.fromContainerPixelToLatLng(new api.Point(e.clientX - r.left, e.clientY - r.top));
    if (p) m.onDrag?.({ lat: p.lat(), lng: p.lng() });
  };

  return (
    <div ref={boxRef} data-testid="google-map" className={cn('relative isolate overflow-hidden rounded-xl border border-line', className)} style={{ ...MAP_VARS, height, background: 'var(--map-bg)' }}>
      <div
        ref={canvasRef}
        role="region"
        aria-label={t('map.aria')}
        className="h-full w-full"
      />
      {layer &&
        createPortal(
          <>
            {labels.map((l) => {
              const xy = at(l.pos);
              return xy && <MapText key={l.id} x={xy.x} y={xy.y} text={l.text} />;
            })}
            {markers.map((m) => {
              const xy = at(m.pos);
              return xy && <Marker key={m.id} m={m} x={xy.x} y={xy.y} compact={compact} showLabels={showLabels} tabStop={markers.length <= MAX_TAB_STOPS} haloPx={m.accuracyM ? haloPx(at, m) : 0} onDragStart={() => (moved.current = true)} onDragTo={(e) => dragTo(m, e)} />;
            })}
          </>,
          layer,
        )}
      <div className="absolute top-2 right-2 flex flex-col overflow-hidden rounded-lg border border-line bg-surface shadow-card">
        <button type="button" onClick={() => zoomBy(1)} className="p-1.5 text-ink-2 hover:bg-slate-50" aria-label={t('map.zoomIn')}>
          <Plus size={15} />
        </button>
        <button type="button" onClick={() => zoomBy(-1)} className="border-t border-line p-1.5 text-ink-2 hover:bg-slate-50" aria-label={t('map.zoomOut')}>
          <Minus size={15} />
        </button>
        <button
          type="button"
          onClick={() => {
            moved.current = false;
            if (map) fitAll(map);
          }}
          className="border-t border-line p-1.5 text-ink-2 hover:bg-slate-50"
          aria-label={t('map.resetView')}
        >
          <Crosshair size={15} />
        </button>
      </div>
      {overlay}
      {/* Above the bottom edge: Google's logo and terms must stay visible. */}
      {legend && <div className="absolute bottom-7 left-2 max-w-[calc(100%-1rem)] rounded-lg border border-line bg-surface/95 px-2.5 py-1.5 text-xs shadow-card">{legend}</div>}
    </div>
  );
}

function haloPx(at: (p: LatLng) => { x: number; y: number } | null, m: MapMarker): number {
  const a = at(m.pos);
  const b = at({ lat: m.pos.lat + (m.accuracyM ?? 0) / M_PER_DEG, lng: m.pos.lng });
  return a && b ? Math.abs(a.y - b.y) : 0;
}

function MapText({ x, y, text }: { x: number; y: number; text: string }) {
  return (
    <span className="pointer-events-none absolute text-xs font-semibold whitespace-nowrap" style={{ left: x, top: y, transform: 'translate(-50%, -50%)', color: 'var(--map-label)', WebkitTextStroke: '3px var(--map-halo)', paintOrder: 'stroke' }}>
      {text}
    </span>
  );
}

function Marker({ m, x, y, compact, showLabels, tabStop, haloPx: halo, onDragStart, onDragTo }: { m: MapMarker; x: number; y: number; compact?: boolean; showLabels?: boolean; tabStop: boolean; haloPx: number; onDragStart: () => void; onDragTo: (e: ReactPointerEvent) => void }) {
  const dragging = useRef(false);
  const col = m.color ?? MAP_COLORS.marker;
  const base = compact ? 7 : 9;
  const r = m.kind === 'point' ? base * 0.45 : m.kind === 'customer' || m.kind === 'stop' ? base * 0.85 : base;
  const c = r + 8;
  const customer = m.kind === 'customer';
  const art = (
    <svg width={c * 2} height={c * 2} viewBox={`${-c} ${-c} ${c * 2} ${c * 2}`} className="block overflow-visible" aria-hidden>
      {halo > r && <circle r={halo} style={{ fill: col, stroke: col }} fillOpacity={0.1} strokeOpacity={0.3} pointerEvents="none" />}
      {m.pulse && (
        <circle r={r} style={{ fill: col }} opacity={0.35} pointerEvents="none">
          <animate attributeName="r" from={r} to={r * 2.6} dur="1.8s" repeatCount="indefinite" />
          <animate attributeName="opacity" from="0.35" to="0" dur="1.8s" repeatCount="indefinite" />
        </circle>
      )}
      {m.kind === 'office' ? (
        <rect x={-r} y={-r} width={r * 2} height={r * 2} rx={3} style={{ fill: col, stroke: 'var(--map-halo)' }} strokeWidth={2} />
      ) : m.kind === 'pin' ? (
        <path d={`M 0 0 l ${-r * 0.9} ${-r * 1.6} a ${r} ${r} 0 1 1 ${r * 1.8} 0 z`} style={{ fill: col, stroke: 'var(--map-halo)' }} strokeWidth={1.5} />
      ) : (
        <circle r={r} style={{ fill: customer ? 'var(--map-halo)' : col, stroke: customer ? col : 'var(--map-halo)' }} strokeWidth={customer ? 2.5 : 2} />
      )}
      {m.selected && <circle r={r + 4} fill="none" style={{ stroke: 'var(--map-focus)' }} strokeWidth={2} />}
      {m.text && m.kind !== 'pin' && (
        <text y={r * 0.36} textAnchor="middle" fontSize={r} fontWeight={700} style={{ fill: customer ? col : 'var(--map-halo)' }} pointerEvents="none">
          {m.text}
        </text>
      )}
    </svg>
  );
  const style = { left: x - c, top: y - c, opacity: m.faded ? 0.45 : 1, zIndex: m.selected ? 2 : m.kind === 'point' ? 0 : 1 };
  return (
    <>
      {m.draggable ? (
        <div
          title={m.title}
          data-marker={m.id}
          className="absolute cursor-move touch-none"
          style={style}
          onPointerDown={(e) => {
            e.stopPropagation();
            e.currentTarget.setPointerCapture?.(e.pointerId);
            dragging.current = true;
            onDragStart();
          }}
          onPointerMove={(e) => {
            if (dragging.current) onDragTo(e);
          }}
          onPointerUp={() => (dragging.current = false)}
          onPointerCancel={() => (dragging.current = false)}
          onMouseDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            m.onClick?.();
          }}
        >
          {art}
        </div>
      ) : m.onClick ? (
        <button type="button" tabIndex={tabStop ? undefined : -1} title={m.title} aria-label={m.title ?? m.label ?? m.text ?? t('map.point')} data-marker={m.id} className="absolute cursor-pointer rounded-full" style={style} onClick={m.onClick}>
          {art}
        </button>
      ) : (
        <div title={m.title} data-marker={m.id} className="absolute" style={style}>
          {art}
        </div>
      )}
      {m.label && (showLabels || m.selected) && <MapText x={x} y={y - r - 12} text={m.label} />}
    </>
  );
}
