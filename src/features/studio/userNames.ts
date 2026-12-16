/**
 * Names of people by id (UI review H2): approval rule steps store user ids; the editor shows names. One shared cache:
 * the first lookup reads one page of the organization's users (pageSize 100, the API maximum), the ids still unknown
 * are read one by one (GET /admin/users/:id). People picked in a user picker are remembered right away.
 */
import { useEffect, useState } from 'react';
import { orgAdminApi } from '@/features/platform/api';
import { rbacApi } from '@/features/rbac/api';
import { useSession } from '@/store/session';

const names = new Map<string, string>();
const pending = new Map<string, Promise<void>>();
let firstPage: Promise<void> | null = null;
let cacheTenant: string | null = null;

export function rememberUserName(id: string, name: string) {
  if (id && name) names.set(id, name);
}

function resetFor(tenant: string | null) {
  if (tenant === cacheTenant) return;
  cacheTenant = tenant;
  names.clear();
  pending.clear();
  firstPage = null;
}

async function resolve(ids: string[]): Promise<void> {
  if (!firstPage) {
    firstPage = orgAdminApi
      .users({ pageSize: 100 })
      .then((p) => p.rows.forEach((u) => rememberUserName(u.id, u.employeeCode ? `${u.name} (${u.employeeCode})` : u.name)))
      .catch(() => undefined);
  }
  await firstPage;
  await Promise.all(
    ids
      .filter((id) => !names.has(id))
      .map((id) => {
        if (!pending.has(id))
          pending.set(
            id,
            rbacApi
              .user(id)
              .then((u) => rememberUserName(u.id, u.employeeCode ? `${u.name} (${u.employeeCode})` : u.name))
              .catch(() => undefined),
          );
        return pending.get(id)!;
      }),
  );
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
