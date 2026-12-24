/**
 * What a write told about an earlier attempt, for the whole app: the server replayed the stored answer of the same
 * action (`Idempotent-Replayed: true`), or answered 409 ALREADY_SAVED. `RELOAD` asks every open list and record to
 * load again (after ALREADY_SAVED, or when the person chooses to check after an unknown result).
 */
export type SaveEvent = { kind: 'REPLAYED' | 'ALREADY_SAVED' | 'RELOAD' };

const listeners = new Set<(e: SaveEvent) => void>();

export function onSaveEvent(fn: (e: SaveEvent) => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

export function emitSaveEvent(e: SaveEvent) {
  for (const fn of [...listeners]) fn(e);
}

/** Loads every list and record on the page again (useAsync listens). */
export function reloadAll() {
  emitSaveEvent({ kind: 'RELOAD' });
}
