/**
 * Permission gate keys may hold `*` for one key segment (Phase 10 §11.2 / §11.8: `entity.*.view` = the view key of any
 * entity). A plain key is an exact match.
 */
export function holdsKey(held: ReadonlySet<string>, key: string): boolean {
  if (!key.includes('*')) return held.has(key);
  const parts = key.split('.');
  for (const k of held) {
    const p = k.split('.');
    if (p.length === parts.length && parts.every((x, i) => x === '*' || x === p[i])) return true;
  }
  return false;
}
