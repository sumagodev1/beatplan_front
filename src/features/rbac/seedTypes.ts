/** Shape of the backend's Phase 4 platform seed as written to src/api/generated/rbac-seed.ts by `npm run gen:api`. */
export interface SeedLabels {
  en: string;
  hi?: string;
  mr?: string;
}

export interface ServerSeed {
  catalogueVersion: number;
  groups: { key: string; labels: SeedLabels; sortOrder: number }[];
  permissions: { key: string; groupKey: string; moduleKey: string | null; labels: SeedLabels; channel: 'WEB' | 'MOBILE' | 'BOTH' | 'PLATFORM'; sensitive: boolean; sortOrder: number }[];
  templates: { key: string; labels: SeedLabels; descriptionLabels: SeedLabels; dataScope: string; permissionKeys: string[]; platformOnly: boolean }[];
  systemRoleTemplateKeys: string[];
  navigation: {
    key: string;
    surface: 'WEB_ORG' | 'WEB_MANAGER' | 'WEB_EMPLOYEE' | 'MOBILE_TAB' | 'MOBILE_DRAWER';
    parentKey: string | null;
    labels: SeedLabels;
    icon: string | null;
    route: string | null;
    order: number;
    permissionKeys: string[];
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
    labels: SeedLabels;
  }[];
}
