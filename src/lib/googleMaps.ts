/**
 * Google Maps JavaScript API: loads the script once and tells the screens whether it can be used.
 *
 * The browser key comes from `VITE_GOOGLE_MAPS_KEY`. Every visitor can read a browser key, so it must be restricted
 * in the Google Cloud console (this website's address, and only the "Maps JavaScript API").
 *
 * off      no key: the screens draw the simulated map
 * loading  the script is on its way
 * ready    `window.google.maps` can be used
 * failed   the script did not arrive, or Google refused the key: the screens draw the simulated map and say so
 */
import { useEffect, useSyncExternalStore } from 'react';

export type GoogleMapsStatus = 'off' | 'loading' | 'ready' | 'failed';

/* Only the parts of the API this app uses. */
export interface GLatLng { lat(): number; lng(): number }
export interface GPoint { x: number; y: number }
export interface GListener { remove(): void }
export interface GBounds { extend(p: { lat: number; lng: number }): GBounds; contains(p: { lat: number; lng: number }): boolean; toJSON(): { north: number; south: number; east: number; west: number } }
export interface GMouseEvent { latLng: GLatLng | null }
export interface GMap {
  fitBounds(b: GBounds, padding?: number): void;
  getBounds(): GBounds | undefined;
  getZoom(): number | undefined;
  setZoom(z: number): void;
  addListener(name: string, fn: (e: GMouseEvent) => void): GListener;
}
export interface GShape { setMap(m: GMap | null): void; addListener(name: string, fn: (e: GMouseEvent) => void): GListener }
export interface GProjection {
  fromLatLngToDivPixel(p: GLatLng): GPoint | null;
  fromContainerPixelToLatLng(p: GPoint): GLatLng | null;
}
export interface GOverlay {
  setMap(m: GMap | null): void;
  getPanes(): { overlayMouseTarget: HTMLElement } | null;
  getProjection(): GProjection | undefined;
  onAdd(): void;
  draw(): void;
  onRemove(): void;
}
export interface GoogleMapsApi {
  Map: new (el: HTMLElement, o: Record<string, unknown>) => GMap;
  LatLng: new (lat: number, lng: number) => GLatLng;
  LatLngBounds: new () => GBounds;
  Point: new (x: number, y: number) => GPoint;
  Polyline: new (o: Record<string, unknown>) => GShape;
  Polygon: new (o: Record<string, unknown>) => GShape;
  OverlayView: new () => GOverlay;
}
type MapsWindow = Window & { google?: { maps?: GoogleMapsApi }; gm_authFailure?: () => void; __beatplanMapsReady?: () => void };

const LOAD_TIMEOUT_MS = 10_000;
let status: GoogleMapsStatus | null = null;
const listeners = new Set<() => void>();

export const googleMapsKey = (env: Record<string, unknown> = import.meta.env as unknown as Record<string, unknown>): string => String(env.VITE_GOOGLE_MAPS_KEY ?? '').trim();

export const googleMapsStatus = (): GoogleMapsStatus => (status ??= googleMapsKey() ? 'loading' : 'off');

function set(next: GoogleMapsStatus) {
  if (status === next) return;
  status = next;
  listeners.forEach((l) => l());
}

export const googleMapsApi = (): GoogleMapsApi | undefined => (window as MapsWindow).google?.maps;

/** Google learns the site, never the page: page addresses carry record ids. `region` decides how borders are drawn. */
export const googleMapsUrl = (key: string, callback: string, region = String((import.meta.env as Record<string, unknown>).VITE_GOOGLE_MAPS_REGION ?? '').trim()): string =>
  `https://maps.googleapis.com/maps/api/js?${new URLSearchParams({ key, loading: 'async', callback, v: 'weekly', auth_referrer_policy: 'origin', ...(region ? { region } : {}) }).toString()}`;

let script: HTMLScriptElement | null = null;
let timer: number | undefined;
/** The script ran, perhaps after we stopped waiting. */
let arrived = false;
/** Trying again cannot help before the page is loaded again: the key was refused, or a map could not be drawn. */
let final = false;

function stopWaiting(next: GoogleMapsStatus) {
  window.clearTimeout(timer);
  timer = undefined;
  set(next);
}

/** The script arrived, but a map could not be drawn. */
export function failGoogleMaps() {
  final = true;
  stopWaiting('failed');
}

/** Adds the script once; later calls do nothing. */
export function startGoogleMaps(key = googleMapsKey()) {
  if (!key || final || arrived || timer !== undefined) return;
  timer = window.setTimeout(() => stopWaiting('failed'), LOAD_TIMEOUT_MS);
  if (script) return; // still on its way since the last try
  const w = window as MapsWindow;
  // Google calls this for a wrong key, a website that is not allowed, or an API that is not enabled. It can come after "ready".
  w.gm_authFailure = failGoogleMaps;
  w.__beatplanMapsReady = () => {
    if (!googleMapsApi()) return failGoogleMaps();
    arrived = true;
    if (status === 'loading') stopWaiting('ready');
  };
  const s = document.createElement('script');
  s.src = googleMapsUrl(key, '__beatplanMapsReady');
  s.async = true;
  s.dataset.testid = 'google-maps-script';
  s.onerror = () => {
    s.remove();
    script = null;
    stopWaiting('failed');
  };
  script = s;
  document.head.appendChild(s);
}

/** After a network failure the next map that opens tries again. */
function retryGoogleMaps() {
  if (status === 'failed' && !final) set(arrived ? 'ready' : 'loading');
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** Current state. With `load`, the first map on a page also starts the download. */
export function useGoogleMapsStatus(load = false): GoogleMapsStatus {
  const s = useSyncExternalStore(subscribe, googleMapsStatus);
  useEffect(() => {
    if (load) retryGoogleMaps();
  }, [load]);
  useEffect(() => {
    if (load && s === 'loading') startGoogleMaps();
  }, [load, s]);
  return s;
}

/** True when the maps on screen are the simulated ones (for the "Simulated map" badges). */
export function useMapSimulated(): boolean {
  const s = useGoogleMapsStatus();
  return s === 'off' || s === 'failed';
}

/** Tests only: forget the script and the state. */
export function resetGoogleMaps(next: GoogleMapsStatus | null = null) {
  window.clearTimeout(timer);
  timer = undefined;
  script = null;
  arrived = false;
  final = false;
  status = next;
  document.querySelectorAll('[data-testid="google-maps-script"]').forEach((e) => e.remove());
  listeners.forEach((l) => l());
}
