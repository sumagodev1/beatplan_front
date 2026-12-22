/**
 * Shape of the backend's platform authorization seed (beatplan_back/docs/authz-seed.json) as written to
 * src/api/generated/rbac-seed.ts by `npm run gen:api`.
 */
export interface SeedLabels {
  en: string;
  hi?: string;
  mr?: string;
}

export type SurfaceKey = 'WEB_ORG' | 'WEB_MANAGER' | 'WEB_EMPLOYEE' | 'MOBILE_TAB' | 'MOBILE_DRAWER';

export interface ServerSeed {
  version: number;
  catalogueVersion: number;
  groups: { key: string; labels: SeedLabels; sortOrder: number }[];
  permissions: { key: string; groupKey: string; moduleKey: string | null; labels: SeedLabels; channel: 'WEB' | 'MOBILE' | 'BOTH' | 'PLATFORM'; sensitive: boolean; sortOrder: number }[];
  templates: { key: string; labels: SeedLabels; descriptionLabels: SeedLabels; dataScope: string; scopeMaxDepth: number | null; permissionKeys: string[]; platformOnly: boolean }[];
  systemRoleTemplateKeys: string[];
  /** permission_gates: gate key → any-of permission set. */
  gates: Record<string, string[]>;
  /** navigation_surfaces: the portal key each surface needs, MOBILE_TAB max items with overflow. */
  surfaces: { key: SurfaceKey; accessPermissionKey: string; maxItems: number | null; overflowSurface: string | null }[];
  navigation: {
    key: string;
    surface: SurfaceKey;
    parentKey: string | null;
    labels: SeedLabels;
    icon: string | null;
    route: string | null;
    order: number;
    /** any-of; for a gated item the gate's set. */
    permissionKeys: string[];
    gateKey: string | null;
    moduleKey: string | null;
  }[];
  policyFields: {
    path: string;
    section: string;
    kind: 'bool' | 'number' | 'select' | 'time';
    options: string[];
    min: number | null;
    max: number | null;
    integer: boolean;
    unit: string | null;
    default: boolean | number | string;
    /** Organization-level only: never in a role / employee override. */
    orgOnly: boolean;
    /** §11.14: A2.6 future flag (off, nothing reads it yet). */
    future: boolean;
    labels: SeedLabels;
  }[];
  /** A2.4 example roles (seeded in the demo organization). */
  demoRoles: { key: string; name: string; dataScope: string; scopeMaxDepth: number | null; permissionKeys: string[]; calculatedChannel: string }[];
  roleStatusTransitions: { from: string; to: string; action: string; labels: SeedLabels }[];
}
