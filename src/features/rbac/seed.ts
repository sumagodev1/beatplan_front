/**
 * Seed data of the in-browser Phase 4 mock (PHASE4_CONTRACT §1, §3, §6, §8). The backend's platform tables
 * (`permission_catalogue`, `role_templates`, `navigation_items`, `policy_fields`) are the source of truth: their seed
 * (beatplan_back/prisma/seed-rbac.ts, seed-policy.ts) is copied into src/api/generated/rbac-seed.ts by
 * `npm run gen:api`, so the mock answers with exactly the server's keys, channels, templates, menus and policy fields.
 */
import { SERVER_SEED } from '@/api/generated/rbac-seed';
import type { DataScope, PermissionChannel, RoleChannel } from './channel';
import { channelOfKeys } from './channel';
import type { SeedLabels, ServerSeed } from './seedTypes';

export interface SeedPermission {
  key: string;
  groupKey: string;
  moduleKey: string | null;
  labels: SeedLabels;
  channel: PermissionChannel;
  sensitive: boolean;
  sortOrder: number;
}

export interface SeedGroup {
  key: string;
  labels: SeedLabels;
  sortOrder: number;
}

export const CATALOGUE_VERSION = SERVER_SEED.catalogueVersion;

export const SEED_GROUPS: SeedGroup[] = SERVER_SEED.groups;

/** Every catalogue row, PLATFORM keys included (they are never listed to, or assignable by, an organization). */
export const SEED_PERMISSIONS: SeedPermission[] = SERVER_SEED.permissions;

export const PLATFORM_PERMISSION_KEYS = SEED_PERMISSIONS.filter((p) => p.channel === 'PLATFORM').map((p) => p.key);

const CATALOGUE_MAP = new Map(SEED_PERMISSIONS.map((p) => [p.key, p]));
export const isCatalogueKey = (k: string) => CATALOGUE_MAP.has(k);

/** I.11.1 channel of a catalogue key (WEB when unknown). */
export function seedChannel(key: string): PermissionChannel {
  return CATALOGUE_MAP.get(key)?.channel ?? 'WEB';
}

export interface SeedTemplate {
  key: string;
  labels: SeedLabels;
  descriptionLabels: SeedLabels;
  dataScope: DataScope | 'PLATFORM' | 'PARTNER';
  /** CR-002: depth limit of a subtree scope (TEAM_LEADER: 1). */
  scopeMaxDepth: number | null;
  permissionKeys: string[];
  calculatedChannel: RoleChannel;
  platformOnly: boolean;
}

/** I.11 — the 10 role templates; Super Admin / Partner Admin are platform-only (8 are listed to an organization). */
export const SEED_TEMPLATES: SeedTemplate[] = SERVER_SEED.templates.map((t) => ({
  ...t,
  dataScope: t.dataScope as SeedTemplate['dataScope'],
  calculatedChannel: channelOfKeys(t.permissionKeys, CATALOGUE_MAP),
}));

/** Templates every organization starts with as system roles (ORG_ADMIN WEB, MANAGER BOTH, FIELD_EMPLOYEE MOBILE). */
export const SYSTEM_ROLE_TEMPLATE_KEYS: string[] = SERVER_SEED.systemRoleTemplateKeys;

/* ---------------- navigation (navigation_surfaces, navigation_items) ---------------- */
export type NavSurface = ServerSeed['navigation'][number]['surface'];
export const NAV_SURFACES: NavSurface[] = SERVER_SEED.surfaces.map((x) => x.key);
/** The portal key a surface needs before any of its items is shown (navigation_surfaces.access_permission_key). */
export const SURFACE_PORTAL_KEY = Object.fromEntries(SERVER_SEED.surfaces.map((x) => [x.key, x.accessPermissionKey])) as Record<NavSurface, string>;
/** permission_gates: gate key → any-of permission set. */
export const SEED_GATES: Readonly<Record<string, readonly string[]>> = SERVER_SEED.gates;

export type SeedNavItem = ServerSeed['navigation'][number];

export function seedNavigation(): SeedNavItem[] {
  return SERVER_SEED.navigation;
}
export const SEED_NAV_KEYS_FOR_TEST = () => SERVER_SEED.navigation.map((n) => `${n.surface}:${n.key}`);

/* ---------------- policy fields (policy_fields) ---------------- */
export type SeedPolicyField = ServerSeed['policyFields'][number];

/** The 37 policy paths of the seven sections, in the server's order. */
export const SEED_POLICY_FIELDS: SeedPolicyField[] = SERVER_SEED.policyFields;
