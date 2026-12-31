/**
 * Google Maps JavaScript API: loads the script once and tells the screens whether it can be used.
 *
 * The browser key comes from the server (the Super Admin's default or the organization's own key, GET /admin/maps/config,
 * see features/maps/session.ts). When the server has none, `VITE_GOOGLE_MAPS_KEY` of this build is used, as it is without
 * a server (sample data). Neither = the simulated map. Every visitor can read a browser key, so it must
 * be restricted in the Google Cloud console (this website's address, and only the "Maps JavaScript API").
 *
 * off      no key: the screens draw the simulated map
 * loading  the script is on its way
 * ready    `window.google.maps` can be used
 * failed   the script did not arrive, or Google refused the key: the screens draw the simulated map and say so
 */
import { useEffect, useSyncExternalStore } from 'react';

export type GoogleMapsStatus = 'off' | 'loading' | 'ready' | 'failed';

/* Only the parts of the API this app uses. */
export interface GLatLng {
  lat(): number;
  lng(): number;
}
export interface GPoint {
  x: number;
  y: number;
}
export interface GListener {
  remove(): void;
}
export interface GBounds {
  extend(p: { lat: number; lng: number }): GBounds;
  contains(p: { lat: number; lng: number }): boolean;
  toJSON(): { north: number; south: number; east: number; west: number };
}
export interface GMouseEvent {
  latLng: GLatLng | null;
}
export interface GMap {
  fitBounds(b: GBounds, padding?: number): void;
  getBounds(): GBounds | undefined;
  getZoom(): number | undefined;
  setZoom(z: number): void;
  addListener(name: string, fn: (e: GMouseEvent) => void): GListener;
}
export interface GShape {
  setMap(m: GMap | null): void;
  addListener(name: string, fn: (e: GMouseEvent) => void): GListener;
}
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

export interface MapsKey {
  key: string;
  region: string;
}
const envOf = (name: string, env = import.meta.env as unknown as Record<string, unknown>) => String(env[name] ?? '').trim();
export const googleMapsKey = (env?: Record<string, unknown>): string => envOf('VITE_GOOGLE_MAPS_KEY', env);
const envKey = (): MapsKey => ({ key: googleMapsKey(), region: envOf('VITE_GOOGLE_MAPS_REGION') });

/** Asks the server for the signed-in organization's key; null = it has none (or this person may not open maps). */
let source: (() => Promise<MapsKey | null>) | null = null;
/** The answer for this session. */
let known: MapsKey | null = null;
let asking = false;
let session = 0;

const firstStatus = (): GoogleMapsStatus => (source || googleMapsKey() ? 'loading' : 'off');
export const googleMapsStatus = (): GoogleMapsStatus => (status ??= firstStatus());

function set(next: GoogleMapsStatus) {
  if (status === next) return;
  status = next;
  listeners.forEach((l) => l());
}

export const googleMapsApi = (): GoogleMapsApi | undefined => (window as MapsWindow).google?.maps;

/** Google learns the site, never the page: page addresses carry record ids. `region` decides how borders are drawn. */
export const googleMapsUrl = (key: string, callback: string, region = envOf('VITE_GOOGLE_MAPS_REGION')): string =>
  `https://maps.googleapis.com/maps/api/js?${new URLSearchParams({ key, loading: 'async', callback, v: 'weekly', auth_referrer_policy: 'origin', ...(region ? { region } : {}) }).toString()}`;

let script: HTMLScriptElement | null = null;
/** The key the script was asked with. Google's script can be loaded once per page. */
let scriptKey = '';
/** Replaced in tests. */
export const page = { reload: () => window.location.reload() };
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
export function startGoogleMaps(key = googleMapsKey(), region?: string) {
  if (!key || timer !== undefined) return;
  // another organization signed in on this page, with its own key
  if (scriptKey && scriptKey !== key) return page.reload();
  if (final) return stopWaiting('failed');
  if (arrived) return stopWaiting('ready');
  timer = window.setTimeout(() => stopWaiting('failed'), LOAD_TIMEOUT_MS);
  if (script) return; // still on its way since the last try
  const w = window as MapsWindow;
  // Google calls this for a wrong key, a website that is not allowed, or an API that is not enabled. It can come after "ready".
  w.gm_authFailure = failGoogleMaps;
  w.__beatplanMapsReady = () => {
    if (!googleMapsApi()) return failGoogleMaps();
    arrived = true;
    if (status === 'loading' && timer !== undefined) stopWaiting('ready');
  };
  const s = document.createElement('script');
  s.src = googleMapsUrl(key, '__beatplanMapsReady', region);
  s.async = true;
  s.dataset.testid = 'google-maps-script';
  s.onerror = () => {
    s.remove();
    script = null;
    scriptKey = '';
    stopWaiting('failed');
  };
  script = s;
  scriptKey = key;
  document.head.appendChild(s);
}

/** The key first (once per session), then the script. */
async function begin() {
  if (!known && source) {
    if (asking) return;
    asking = true;
    const mine = session;
    let answer: MapsKey | null = null;
    let lost = false;
    try {
      answer = await inTime(source());
    } catch {
      lost = true;
    }
    if (mine !== session) return;
    asking = false;
    if (lost) return stopWaiting('failed');
    known = answer ?? { key: '', region: '' };
  }
  const k = known ?? envKey();
  if (k.key) startGoogleMaps(k.key, k.region);
  else set('off');
}

const inTime = <T>(p: Promise<T>): Promise<T> =>
  new Promise((ok, no) => {
    const limit = window.setTimeout(() => no(new Error('timeout')), LOAD_TIMEOUT_MS);
    p.then(ok, no).finally(() => window.clearTimeout(limit));
  });

/**
 * Somebody signed in or out: the next map asks for the key again. When Google's script is on the page already, a
 * sign-in asks at once: another key needs a page load, and that must not come later in a half-filled form.
 */
export function newGoogleMapsSession(signedIn = false) {
  session++;
  known = null;
  asking = false;
  stopWaiting(firstStatus());
  listeners.forEach((l) => l());
  if (signedIn && source && scriptKey) void begin();
}

export function setGoogleMapsSource(ask: typeof source) {
  source = ask;
  newGoogleMapsSession();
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
  const run = useSyncExternalStore(subscribe, () => session);
  useEffect(() => {
    if (load) retryGoogleMaps();
  }, [load]);
  useEffect(() => {
    if (load && s === 'loading') void begin();
    // `run`: signing in again keeps 'loading', the new session still has to ask
  }, [load, s, run]);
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
  scriptKey = '';
  source = null;
  known = null;
  asking = false;
  session++;
  arrived = false;
  final = false;
  status = next;
  document.querySelectorAll('[data-testid="google-maps-script"]').forEach((e) => e.remove());
  listeners.forEach((l) => l());
}
