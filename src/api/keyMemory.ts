/**
 * Open Idempotency-Keys: writes whose outcome is not known yet (lost connection, 5xx, 409 still running / already
 * saved, a failed token refresh). The same action sent again reuses its key, so the server answers it from the first
 * attempt instead of saving twice (beatplan_back P11-K25). A key ends with the first definite answer — after a success
 * the next press is always a new action — and after five minutes.
 *
 * Kept in memory and, for signed-in requests, in this tab's sessionStorage, so a reload or a reopened dialog still finds
 * it. Stored are only a hash of the request (method, path, body) and the random key. Sign-in and other anonymous
 * requests (their body holds a password or a one-time code) stay in memory only (second review of eeab479). Signing
 * out clears it.
 */
import { uuid } from '@/lib/utils';

export const OPEN_KEY_TTL_MS = 5 * 60_000;
const OPEN_KEY_MAX = 100;
const STORE = 'bp:openKeys';

/**
 * `k` the key, `at` when it was issued, `s` the hash of the address it was sent to (writes to one resource), `m` kept
 * in memory only (anonymous requests).
 */
type Entry = { k: string; at: number; s?: string; m?: true };
let mem: Map<string, Entry> | null = null;

function storage(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

/** 53-bit string hash (cyrb53), twice with different seeds: 26 hex characters, enough to tell requests apart. */
export function hashOf(text: string): string {
  const one = (seed: number) => {
    let h1 = 0xdeadbeef ^ seed;
    let h2 = 0x41c6ce57 ^ seed;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 2654435761);
      h2 = Math.imul(h2 ^ c, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(13, '0');
  };
  return one(0) + one(0x9e3779b9);
}

function load(): Map<string, Entry> {
  if (mem) return mem;
  mem = new Map();
  try {
    const raw = storage()?.getItem(STORE);
    const saved = raw ? (JSON.parse(raw) as Record<string, Entry>) : {};
    for (const [h, e] of Object.entries(saved)) if (e && typeof e.k === 'string' && typeof e.at === 'number') mem.set(h, e);
  } catch {
    storage()?.removeItem(STORE);
  }
  return mem;
}

function save(m: Map<string, Entry>) {
  try {
    const kept = [...m].filter(([, e]) => !e.m);
    if (kept.length) storage()?.setItem(STORE, JSON.stringify(Object.fromEntries(kept)));
    else storage()?.removeItem(STORE);
  } catch {
    // storage full or blocked: the memory still holds the keys for this page
  }
}

function prune(m: Map<string, Entry>, now: number) {
  for (const [h, e] of m) if (now - e.at > OPEN_KEY_TTL_MS || e.at > now + OPEN_KEY_TTL_MS) m.delete(h);
}

/**
 * The open key of this request (signature), else a new one that stays open until `forgetKey`. `memoryOnly`: never
 * written to sessionStorage (sign-in and other anonymous requests).
 */
export function openKeyFor(signature: string, now = Date.now(), scope?: string, memoryOnly = false): string {
  const m = load();
  prune(m, now);
  const h = hashOf(signature);
  const hit = m.get(h);
  if (hit) return hit.k;
  const k = uuid();
  m.set(h, { k, at: now, ...(scope ? { s: hashOf(scope) } : {}), ...(memoryOnly ? { m: true as const } : {}) });
  while (m.size > OPEN_KEY_MAX) m.delete(m.keys().next().value as string);
  save(m);
  return k;
}

/** The request got a definite answer: its key is done (every entry that carries it). */
export function forgetKey(key: string | undefined) {
  if (!key) return;
  const m = load();
  let changed = false;
  for (const [h, e] of m)
    if (e.k === key) {
      m.delete(h);
      changed = true;
    }
  if (changed) save(m);
}

/** A later write to the same resource succeeded: earlier open writes to it are overtaken (a toggle pressed on and off). */
export function forgetScope(scope: string) {
  const s = hashOf(scope);
  const m = load();
  let changed = false;
  for (const [h, e] of m)
    if (e.s === s) {
      m.delete(h);
      changed = true;
    }
  if (changed) save(m);
}

/** Sign-out (all keys), or `memoryOnly` to read them again from sessionStorage (tests: a page reload). */
export function clearOpenKeys(opts: { memoryOnly?: boolean } = {}) {
  mem = null;
  if (!opts.memoryOnly) storage()?.removeItem(STORE);
}
