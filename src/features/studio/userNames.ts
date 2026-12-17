/**
 * Names of people by id (UI review H2): approval rule steps store user ids; the editor shows names. One shared cache:
 * unknown ids are read in batches of 100 through `GET /admin/users/names` (§11.7.2; only people in the caller's
 * scope come back). People picked in a user picker are remembered right away.
 */
import { useEffect, useState } from 'react';
import { userNamesApi } from './api';
import { useSession } from '@/store/session';

const names = new Map<string, string>();
const pending = new Map<string, Promise<void>>();
let cacheTenant: string | null = null;

export function rememberUserName(id: string, name: string) {
  if (id && name) names.set(id, name);
}

function resetFor(tenant: string | null) {
  if (tenant === cacheTenant) return;
  cacheTenant = tenant;
  names.clear();
  pending.clear();
}

async function resolve(ids: string[]): Promise<void> {
  const todo = [...new Set(ids)].filter((id) => !names.has(id) && !pending.has(id));
  for (let i = 0; i < todo.length; i += 100) {
    const batch = todo.slice(i, i + 100);
    const p = userNamesApi
      .names(batch)
      .then((rows) => rows.forEach((u) => rememberUserName(u.id, u.employeeCode ? `${u.name} (${u.employeeCode})` : u.name)))
      .catch(() => undefined);
    for (const id of batch) pending.set(id, p);
  }
  await Promise.all(ids.map((id) => pending.get(id)).filter(Boolean));
}

/** id → name for the given ids (unknown ids stay out of the map until they resolve). */
export function useUserNames(ids: string[]): Map<string, string> {
  const tenant = useSession((s) => s.tenantId);
  const key = [...new Set(ids)].sort().join(',');
  const [, setTick] = useState(0);
  resetFor(tenant);
  useEffect(() => {
    if (!key) return;
    let live = true;
    void resolve(key.split(',')).then(() => live && setTick((x) => x + 1));
    return () => {
      live = false;
    };
  }, [key, tenant]);
  // recomputed on every render: a landed lookup re-renders through `tick`
  return new Map(key ? key.split(',').flatMap((id) => (names.has(id) ? [[id, names.get(id)!] as const] : [])) : []);
}
