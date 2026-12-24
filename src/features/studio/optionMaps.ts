/**
 * Readable option labels for stored values: the fields' option sources from the shared option cache, and titles of
 * entity / people lookups that are not in the loaded option page. Used by every view that shows answers
 * (records, form submissions, visit forms — FormAnswers).
 */
import { useEffect, useMemo, useState } from 'react';
import { cachedOptions, useOptionEpoch } from '@/features/forms/optionCache';
import type { ResolvedOption } from '@/features/forms/FormRenderer';
import type { Field } from '@/features/forms/engine';
import { recordsApi, userNamesApi } from './api';
import { loadOptions } from './publish';
import { sourcesOf, type OptionMaps } from './display';

const UUIDISH = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * §11.7.2: titles of entity-lookup values that are not in the loaded option page (records beyond the first 100) come
 * from `GET /entities/:key/records?ids=` (scoped; unknown ids stay as they are). People: `GET /admin/users/names`.
 */
export function useLookupTitles(fields: readonly Field[], records: readonly { data: Record<string, unknown> }[], maps: OptionMaps): OptionMaps {
  const [extra, setExtra] = useState<OptionMaps>({});
  const want = useMemo(() => {
    const out: Record<string, string[]> = {};
    for (const f of fields) {
      if (f.type !== 'lookup') continue;
      const src = sourcesOf([f])[0];
      if (!src?.startsWith('entity:') || src === 'entity:customer' || !maps[src]) continue;
      const known = new Set([...(maps[src] ?? []), ...(extra[src] ?? [])].map((o) => o.value));
      for (const r of records) for (const v of [r.data[f.key]].flat()) if (typeof v === 'string' && UUIDISH.test(v) && !known.has(v)) (out[src] ??= []).includes(v) || out[src].push(v);
    }
    return out;
  }, [fields, records, maps, extra]);
  const wantKey = JSON.stringify(want);
  useEffect(() => {
    let live = true;
    for (const [src, ids] of Object.entries(JSON.parse(wantKey) as Record<string, string[]>)) {
      const key = src.slice('entity:'.length);
      const load: Promise<ResolvedOption[]> =
        key === 'user'
          ? userNamesApi.names(ids).then((rows) => rows.map((u) => ({ value: u.id, label: u.employeeCode ? `${u.name} (${u.employeeCode})` : u.name })))
          : recordsApi.byIds(key, ids).then((rows) => rows.map((r) => ({ value: r.id, label: r.title || r.id })));
      // ids that do not resolve are remembered as themselves, so they are not asked for again
      load.then(
        (rows) => live && setExtra((m) => ({ ...m, [src]: [...(m[src] ?? []), ...rows, ...ids.filter((id) => !rows.some((r) => r.value === id)).map((id) => ({ value: id, label: id }))] })),
        () => live && setExtra((m) => ({ ...m, [src]: [...(m[src] ?? []), ...ids.map((id) => ({ value: id, label: id }))] })),
      );
    }
    return () => {
      live = false;
    };
  }, [wantKey]);
  return useMemo(() => {
    if (!Object.keys(extra).length) return maps;
    const out: OptionMaps = { ...maps };
    for (const [src, rows] of Object.entries(extra)) out[src] = [...(maps[src] ?? []), ...(rows ?? []).filter((r) => r.label !== r.value)];
    return out;
  }, [maps, extra]);
}

/** Option lists of the fields' sources, from the shared option cache (code review L4). */
export function useOptionMaps(fields: readonly Field[]): OptionMaps {
  const sources = useMemo(() => sourcesOf(fields), [fields]);
  const [maps, setMaps] = useState<OptionMaps>({});
  const epoch = useOptionEpoch((s) => s.epoch);
  useEffect(() => {
    let live = true;
    for (const s of sources) cachedOptions(loadOptions, s).then((rows: ResolvedOption[]) => live && setMaps((m) => ({ ...m, [s]: rows })), () => undefined);
    return () => {
      live = false;
    };
  }, [sources, epoch]);
  return maps;
}
