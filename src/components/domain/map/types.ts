/** What every map of the web app can draw, whoever draws it (PHASE11_CONTRACT §7.2), and the map's colours. */
import type { CSSProperties, ReactNode } from 'react';
import type { LatLng } from '@/types';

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
  /** The marker can be dragged; `onDrag` gets the new position while dragging. */
  draggable?: boolean;
  onDrag?: (pos: LatLng) => void;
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
  /** Dotted outline (drafts / unsaved shapes). */
  dotted?: boolean;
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

/** Many points drawn as one, with their number. */
export interface MapCluster {
  id: string;
  pos: LatLng;
  count: number;
  title?: string;
  onClick?: () => void;
}

export interface MapBounds {
  north: number;
  south: number;
  east: number;
  west: number;
}

export interface MapViewProps {
  clusters?: MapCluster[];
  /** The part of the world now shown (after moving, zooming or fitting). */
  onBounds?: (b: MapBounds) => void;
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

/** Map colour tokens (CSS variables set on the map container; override `--map-*` to re-theme). */
export const MAP_COLORS = {
  territory: 'var(--map-territory)',
  selected: 'var(--map-selected)',
  sibling: 'var(--map-sibling)',
  draft: 'var(--map-draft)',
  customer: 'var(--map-customer)',
  fence: 'var(--map-fence)',
  fenceInactive: 'var(--map-fence-inactive)',
  route: 'var(--map-route)',
  marker: 'var(--map-marker)',
} as const;
export const MAP_VARS = {
  '--map-bg': 'var(--color-slate-100, #eef2f6)',
  '--map-water': 'color-mix(in oklab, var(--color-sky-200, #bae6fd) 70%, white)',
  '--map-block': 'var(--color-slate-200, #e6eaf0)',
  '--map-street': 'var(--color-surface, #ffffff)',
  '--map-label': 'var(--color-ink-2, #334155)',
  '--map-halo': 'var(--color-surface, #ffffff)',
  '--map-territory': 'var(--color-blue-600, #2563eb)',
  '--map-selected': 'var(--color-brand-600, #0f5c57)',
  '--map-sibling': 'var(--color-ink-4, #64748b)',
  '--map-draft': 'var(--color-amber-700, #b45309)',
  '--map-customer': 'var(--color-teal-700, #0f766e)',
  '--map-fence': 'var(--color-violet-600, #7c3aed)',
  '--map-fence-inactive': 'var(--color-slate-400, #94a3b8)',
  '--map-route': 'var(--color-blue-600, #2563eb)',
  '--map-marker': 'var(--color-blue-600, #2563eb)',
  '--map-focus': 'var(--color-ink, #101828)',
} as CSSProperties;

/** One way to draw a map. `MapView` picks it; no screen imports a provider. */
export interface MapProvider {
  id: 'simulated' | 'google';
  render(props: MapViewProps): ReactNode;
}

/** Clusters are drawn as numbered markers. */
export const clusterMarkers = (clusters: MapCluster[]): MapMarker[] =>
  clusters.map((c) => ({ id: `cluster-${c.id}`, pos: c.pos, text: c.count > 999 ? `${Math.floor(c.count / 1000)}k` : String(c.count), kind: 'person', title: c.title ?? String(c.count), onClick: c.onClick }));

export const boundaryToLatLngs = (pts: [number, number][]): LatLng[] => pts.map(([lat, lng]) => ({ lat, lng }));
