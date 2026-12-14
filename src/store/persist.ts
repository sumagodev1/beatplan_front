/**
 * Local demo persistence. Each store slice (and each tenant workspace) is saved under its own
 * localStorage key, debounced, so editing one tenant never re-serialises the others.
 */
const PREFIX = 'beatplan.v2.';
const timers = new Map<string, ReturnType<typeof setTimeout>>();
let warned = false;

export function loadJSON<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

const ORDER_KEY = PREFIX + 'wsOrder';

function wsOrder(): string[] {
  try {
    return JSON.parse(localStorage.getItem(ORDER_KEY) ?? '[]') as string[];
  } catch {
    return [];
  }
}

function touchWs(key: string) {
  if (!key.startsWith('ws.')) return;
  const order = wsOrder().filter((k) => k !== key);
  order.push(key);
  try {
    localStorage.setItem(ORDER_KEY, JSON.stringify(order));
  } catch {
    /* ignore */
  }
}

/**
 * Save a value. When the browser quota is hit, the least recently saved *other* tenant workspaces
 * are evicted (they regenerate from the deterministic seed on next visit) and the save is retried.
 */
export function saveJSON(key: string, value: unknown) {
  const raw = JSON.stringify(value);
  for (let attempt = 0; attempt < 12; attempt++) {
    try {
      localStorage.setItem(PREFIX + key, raw);
      touchWs(key);
      return;
    } catch (err) {
      const victim = wsOrder().find((k) => k !== key);
      if (!victim) {
        if (!warned) {
          warned = true;
          console.info('[Beatplan demo] Local storage is full — recent changes stay in memory for this session.', err);
        }
        return;
      }
      localStorage.removeItem(PREFIX + victim);
      try {
        localStorage.setItem(ORDER_KEY, JSON.stringify(wsOrder().filter((k) => k !== victim)));
      } catch {
        /* ignore */
      }
    }
  }
}

const pendingValues = new Map<string, () => unknown>();

export function scheduleSave(key: string, getValue: () => unknown, delay = 450) {
  const t = timers.get(key);
  if (t) clearTimeout(t);
  pendingValues.set(key, getValue);
  timers.set(
    key,
    setTimeout(() => {
      timers.delete(key);
      pendingValues.delete(key);
      saveJSON(key, getValue());
    }, delay),
  );
}

/** Write every debounced save now (page hide / reload must not lose the last change). */
export function flushSaves() {
  for (const [key, getValue] of pendingValues) {
    const t = timers.get(key);
    if (t) clearTimeout(t);
    timers.delete(key);
    saveJSON(key, getValue());
  }
  pendingValues.clear();
}

export function removeKey(key: string) {
  try {
    localStorage.removeItem(PREFIX + key);
  } catch {
    /* ignore */
  }
}

export function listKeys(prefix: string): string[] {
  const out: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(PREFIX + prefix)) out.push(k.slice(PREFIX.length));
    }
  } catch {
    /* ignore */
  }
  return out;
}

/** Wipe every demo key (including the demo clock) — used by "Reset demo data". */
export function clearAllDemoData() {
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
  pendingValues.clear();
  try {
    const doomed: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('beatplan.')) doomed.push(k);
    }
    doomed.forEach((k) => localStorage.removeItem(k));
  } catch {
    /* ignore */
  }
}
