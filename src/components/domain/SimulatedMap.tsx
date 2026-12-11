/**
 * SimulatedMap — an SVG map canvas for the frontend demo. The PRD leaves the maps provider as an
 * open decision (public OSM tiles are not suitable for production), so the demo projects lat/lng
 * onto a neutral, procedurally drawn street grid and labels itself "Simulated map".
 */
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Crosshair, Minus, Plus } from 'lucide-react';
import type { LatLng } from '@/types';
import { createRng } from '@/lib/random';
import { cn, hashString } from '@/lib/utils';

export interface MapMarker {
  id: string;
  pos: LatLng;
  color?: string;
  label?: string;
  /** Short text drawn inside the marker (initials / sequence no.). */
  text?: string;
  kind?: 'person' | 'customer' | 'office' | 'pin' | 'stop' | 'point';
  pulse?: boolean;
  selected?: boolean;
  /** Draws an accuracy halo (metres). */
  accuracyM?: number;
  faded?: boolean;
  onClick?: () => void;
  title?: string;
}

export interface MapPath {
  id: string;
  points: LatLng[];
  color?: string;
  dashed?: boolean;
  width?: number;
  opacity?: number;
}

export interface MapPolygon {
  id: string;
  points: LatLng[];
  color?: string;
  label?: string;
  selected?: boolean;
  dashed?: boolean;
  onClick?: () => void;
}

export interface MapCircle {
  id: string;
  center: LatLng;
  radiusM: number;
  color?: string;
  dashed?: boolean;
  label?: string;
}

export interface SimulatedMapProps {
  markers?: MapMarker[];
  paths?: MapPath[];
  polygons?: MapPolygon[];
  circles?: MapCircle[];
  height?: number | string;
  className?: string;
  /** Points to fit the view to (defaults to every feature). */
  fit?: LatLng[];
  showLabels?: boolean;
  /** Seed for the background street pattern. */
  seed?: string;
  overlay?: ReactNode;
  legend?: ReactNode;
  onMapClick?: (pos: LatLng) => void;
  compact?: boolean;
}

const W = 1000;

export function SimulatedMap({ markers = [], paths = [], polygons = [], circles = [], height = 420, className, fit, showLabels, seed = 'map', overlay, legend, onMapClick, compact }: SimulatedMapProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  const [view, setView] = useState({ k: 1, x: 0, y: 0 });

  // Measure the rendered container so the drawing area matches its shape exactly (no cropping, and
  // markers/labels keep a constant on-screen size on narrow phones as well as wide desktops).
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) setBox((b) => (b && Math.abs(b.w - r.width) < 1 && Math.abs(b.h - r.height) < 1 ? b : { w: r.width, h: r.height }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | null>(null);

  const allPts = useMemo(() => {
    if (fit && fit.length) return fit;
    const pts: LatLng[] = [];
    markers.forEach((m) => pts.push(m.pos));
    paths.forEach((p) => pts.push(...p.points));
    polygons.forEach((p) => pts.push(...p.points));
    circles.forEach((c) => {
      const dLat = c.radiusM / 111_320;
      const dLng = c.radiusM / (111_320 * Math.cos((c.center.lat * Math.PI) / 180));
      pts.push({ lat: c.center.lat + dLat, lng: c.center.lng + dLng }, { lat: c.center.lat - dLat, lng: c.center.lng - dLng });
    });
    return pts;
  }, [fit, markers, paths, polygons, circles]);

  const proj = useMemo(() => {
    const valid = allPts.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
    const lats = valid.map((p) => p.lat);
    const lngs = valid.map((p) => p.lng);
    let minLat = valid.length ? Math.min(...lats) : 18.5;
    let maxLat = valid.length ? Math.max(...lats) : 18.6;
    let minLng = valid.length ? Math.min(...lngs) : 73.8;
    let maxLng = valid.length ? Math.max(...lngs) : 73.9;
    const midLat = (minLat + maxLat) / 2;
    const cosLat = Math.cos((midLat * Math.PI) / 180);
    // ensure a minimum span (~600 m) so single points are not infinitely zoomed
    const minSpan = 0.006;
    if (maxLat - minLat < minSpan) {
      minLat = midLat - minSpan / 2;
      maxLat = midLat + minSpan / 2;
    }
    const midLng = (minLng + maxLng) / 2;
    if ((maxLng - minLng) * cosLat < minSpan) {
      minLng = midLng - minSpan / cosLat / 2;
      maxLng = midLng + minSpan / cosLat / 2;
    }
    const spanX = (maxLng - minLng) * cosLat;
    const spanY = maxLat - minLat;
    const aspect = box ? Math.min(3, Math.max(0.2, box.h / box.w)) : Math.min(1.1, Math.max(0.45, spanY / spanX));
    const H = Math.round(W * aspect);
    const pad = 0.1;
    const scale = Math.min((W * (1 - 2 * pad)) / spanX, (H * (1 - 2 * pad)) / spanY);
    const offX = (W - spanX * scale) / 2;
    const offY = (H - spanY * scale) / 2;
    const toXY = (p: LatLng): [number, number] => [offX + (p.lng - minLng) * cosLat * scale, H - (offY + (p.lat - minLat) * scale)];
    const fromXY = (x: number, y: number): LatLng => ({ lng: minLng + (x - offX) / (cosLat * scale), lat: minLat + (H - y - offY) / scale });
    const metresToPx = (m: number) => (m / 111_320) * scale;
    return { H, toXY, fromXY, metresToPx };
  }, [allPts, box]);

  const streets = useMemo(() => {
    const rng = createRng(hashString(seed));
    const lines: { d: string; w: number }[] = [];
    for (let i = 0; i < 9; i++) {
      const y = rng.float(0, proj.H);
      const y2 = y + rng.float(-120, 120);
      lines.push({ d: `M -50 ${y} C ${W * 0.3} ${y + rng.float(-60, 60)}, ${W * 0.7} ${y2 + rng.float(-60, 60)}, ${W + 50} ${y2}`, w: rng.chance(0.3) ? 7 : 3.5 });
    }
    for (let i = 0; i < 11; i++) {
      const x = rng.float(0, W);
      const x2 = x + rng.float(-140, 140);
      lines.push({ d: `M ${x} -50 C ${x + rng.float(-60, 60)} ${proj.H * 0.35}, ${x2 + rng.float(-60, 60)} ${proj.H * 0.65}, ${x2} ${proj.H + 50}`, w: rng.chance(0.25) ? 7 : 3.5 });
    }
    const blocks: { x: number; y: number; w: number; h: number }[] = [];
    for (let i = 0; i < 26; i++) blocks.push({ x: rng.float(0, W), y: rng.float(0, proj.H), w: rng.float(30, 110), h: rng.float(20, 80) });
    const water = rng.chance(0.55) ? `M ${rng.float(-50, W * 0.3)} ${proj.H + 20} Q ${rng.float(W * 0.2, W * 0.6)} ${rng.float(proj.H * 0.5, proj.H * 0.9)} ${rng.float(W * 0.6, W + 40)} ${proj.H + 30}` : null;
    return { lines, blocks, water };
  }, [seed, proj.H]);

  const zoom = (factor: number, cx = W / 2, cy = proj.H / 2) => {
    setView((v) => {
      const k = Math.min(12, Math.max(1, v.k * factor));
      const ratio = k / v.k;
      return { k, x: cx - (cx - v.x) * ratio, y: cy - (cy - v.y) * ratio };
    });
  };

  const svgPoint = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const r = svg.getBoundingClientRect();
    const scale = Math.max(r.width / W, r.height / proj.H); // matches preserveAspectRatio="… slice"
    const ox = (r.width - W * scale) / 2;
    const oy = (r.height - proj.H * scale) / 2;
    return { x: (clientX - r.left - ox) / scale, y: (clientY - r.top - oy) / scale };
  };

  const k = view.k;
  /** viewBox units per screen pixel — sizes below are written in pixels and converted with this. */
  const u = box ? W / box.w : 1;
  const ku = k / u;
  const mr = ((compact ? 7 : 9) * u) / Math.sqrt(k);

  return (
    <div ref={boxRef} className={cn('relative isolate overflow-hidden rounded-xl border border-line bg-[#eef2f6]', className)} style={{ height }}>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${proj.H}`}
        preserveAspectRatio="xMidYMid slice"
        className="h-full w-full touch-none select-none"
        onWheel={(e) => {
          const p = svgPoint(e.clientX, e.clientY);
          zoom(e.deltaY < 0 ? 1.2 : 1 / 1.2, p.x, p.y);
        }}
        onPointerDown={(e) => {
          drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const r = svgRef.current!.getBoundingClientRect();
          const s = W / r.width;
          const dx = (e.clientX - d.x) * s;
          const dy = (e.clientY - d.y) * s;
          if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
          if (d.moved) setView((v) => ({ ...v, x: d.vx + dx, y: d.vy + dy }));
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          drag.current = null;
          if (d && !d.moved && onMapClick) {
            const p = svgPoint(e.clientX, e.clientY);
            onMapClick(proj.fromXY((p.x - view.x) / view.k, (p.y - view.y) / view.k));
          }
        }}
        onPointerLeave={() => (drag.current = null)}
        role="img"
        aria-label="Simulated map"
      >
        <g transform={`translate(${view.x} ${view.y}) scale(${k})`}>
          {/* background */}
          <rect x={-W} y={-proj.H} width={W * 3} height={proj.H * 3} fill="#eef2f6" />
          {streets.water && <path d={streets.water} stroke="#cfe1f3" strokeWidth={60} fill="none" strokeLinecap="round" />}
          {streets.blocks.map((b, i) => (
            <rect key={i} x={b.x} y={b.y} width={b.w} height={b.h} rx={4} fill="#e6eaf0" />
          ))}
          {streets.lines.map((l, i) => (
            <path key={i} d={l.d} stroke="#ffffff" strokeWidth={l.w} fill="none" strokeLinecap="round" />
          ))}

          {/* polygons (territories / geofences) */}
          {polygons.map((pg) => {
            const pts = pg.points.map((p) => proj.toXY(p).join(',')).join(' ');
            const c = pg.color ?? '#2563eb';
            const [cx, cy] = proj.toXY({ lat: pg.points.reduce((a, p) => a + p.lat, 0) / pg.points.length, lng: pg.points.reduce((a, p) => a + p.lng, 0) / pg.points.length });
            return (
              <g key={pg.id} onClick={pg.onClick} className={pg.onClick ? 'cursor-pointer' : undefined}>
                <polygon points={pts} fill={c} fillOpacity={pg.selected ? 0.2 : 0.08} stroke={c} strokeWidth={(pg.selected ? 2.5 : 1.5) / ku} strokeDasharray={pg.dashed ? `${6 / ku} ${4 / ku}` : undefined} />
                {pg.label && (showLabels || pg.selected) && (
                  <text x={cx} y={cy} textAnchor="middle" fontSize={12 * u / Math.sqrt(k)} fontWeight={600} fill="#334155" stroke="#fff" strokeWidth={3 * u / Math.sqrt(k)} paintOrder="stroke">
                    {pg.label}
                  </text>
                )}
              </g>
            );
          })}

          {circles.map((c) => {
            const [x, y] = proj.toXY(c.center);
            const col = c.color ?? '#0284c7';
            return (
              <g key={c.id}>
                <circle cx={x} cy={y} r={proj.metresToPx(c.radiusM)} fill={col} fillOpacity={0.08} stroke={col} strokeWidth={1.5 / ku} strokeDasharray={c.dashed ? `${5 / ku} ${4 / ku}` : undefined} />
                {c.label && showLabels && (
                  <text x={x} y={y - proj.metresToPx(c.radiusM) - 4 / ku} textAnchor="middle" fontSize={11 * u / Math.sqrt(k)} fill="#475467" stroke="#fff" strokeWidth={3 * u / Math.sqrt(k)} paintOrder="stroke">
                    {c.label}
                  </text>
                )}
              </g>
            );
          })}

          {paths.map((p) => (
            <polyline
              key={p.id}
              points={p.points.map((pt) => proj.toXY(pt).join(',')).join(' ')}
              fill="none"
              stroke={p.color ?? '#2563eb'}
              strokeOpacity={p.opacity ?? 0.9}
              strokeWidth={(p.width ?? 2.5) / ku}
              strokeLinejoin="round"
              strokeLinecap="round"
              strokeDasharray={p.dashed ? `${6 / ku} ${5 / ku}` : undefined}
            />
          ))}

          {markers.map((m) => {
            const [x, y] = proj.toXY(m.pos);
            const col = m.color ?? '#2563eb';
            const r = m.kind === 'point' ? mr * 0.45 : m.kind === 'customer' || m.kind === 'stop' ? mr * 0.85 : mr;
            return (
              <g key={m.id} onClick={m.onClick} className={m.onClick ? 'cursor-pointer' : undefined} opacity={m.faded ? 0.45 : 1}>
                {m.title && <title>{m.title}</title>}
                {m.accuracyM ? <circle cx={x} cy={y} r={Math.max(r, proj.metresToPx(m.accuracyM))} fill={col} fillOpacity={0.1} stroke={col} strokeOpacity={0.3} strokeWidth={1 / ku} /> : null}
                {m.pulse && (
                  <circle cx={x} cy={y} r={r} fill={col} opacity={0.35}>
                    <animate attributeName="r" from={r} to={r * 2.6} dur="1.8s" repeatCount="indefinite" />
                    <animate attributeName="opacity" from="0.35" to="0" dur="1.8s" repeatCount="indefinite" />
                  </circle>
                )}
                {m.kind === 'office' ? (
                  <rect x={x - r} y={y - r} width={r * 2} height={r * 2} rx={3 / ku} fill={col} stroke="#fff" strokeWidth={2 / ku} />
                ) : m.kind === 'pin' ? (
                  <path d={`M ${x} ${y} l ${-r * 0.9} ${-r * 1.6} a ${r} ${r} 0 1 1 ${r * 1.8} 0 z`} fill={col} stroke="#fff" strokeWidth={1.5 / ku} />
                ) : (
                  <circle cx={x} cy={y} r={r} fill={m.kind === 'customer' ? '#fff' : col} stroke={m.kind === 'customer' ? col : '#fff'} strokeWidth={(m.kind === 'customer' ? 2.5 : 2) / ku} />
                )}
                {m.selected && <circle cx={x} cy={y} r={r + 4 / ku} fill="none" stroke="#101828" strokeWidth={2 / ku} />}
                {m.text && m.kind !== 'pin' && (
                  <text x={x} y={y + r * 0.36} textAnchor="middle" fontSize={r * 1.0} fontWeight={700} fill={m.kind === 'customer' ? col : '#fff'} pointerEvents="none">
                    {m.text}
                  </text>
                )}
                {m.label && (showLabels || m.selected) && (
                  <text x={x} y={y - r - 5 / ku} textAnchor="middle" fontSize={11.5 * u / Math.sqrt(k)} fontWeight={600} fill="#1d2939" stroke="#fff" strokeWidth={3 * u / Math.sqrt(k)} paintOrder="stroke" pointerEvents="none">
                    {m.label}
                  </text>
                )}
              </g>
            );
          })}
        </g>
      </svg>

      <div className="absolute top-2 right-2 flex flex-col overflow-hidden rounded-lg border border-line bg-surface shadow-card">
        <button type="button" onClick={() => zoom(1.4)} className="p-1.5 text-ink-2 hover:bg-slate-50" aria-label="Zoom in">
          <Plus size={15} />
        </button>
        <button type="button" onClick={() => zoom(1 / 1.4)} className="border-t border-line p-1.5 text-ink-2 hover:bg-slate-50" aria-label="Zoom out">
          <Minus size={15} />
        </button>
        <button type="button" onClick={() => setView({ k: 1, x: 0, y: 0 })} className="border-t border-line p-1.5 text-ink-2 hover:bg-slate-50" aria-label="Reset view">
          <Crosshair size={15} />
        </button>
      </div>
      {overlay}
      {legend && <div className="absolute bottom-2 left-2 max-w-[70%] rounded-lg border border-line bg-surface/95 px-2.5 py-1.5 text-xs shadow-card">{legend}</div>}
      <div className="pointer-events-none absolute right-2 bottom-2 rounded bg-white/85 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">Simulated map · provider TBD</div>
    </div>
  );
}

export const boundaryToLatLngs = (pts: [number, number][]): LatLng[] => pts.map(([lat, lng]) => ({ lat, lng }));
