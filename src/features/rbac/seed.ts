/**
 * Seed data of the in-browser Phase 4 mock (PHASE4_CONTRACT §1, §3, §8). The backend's `permission_catalogue`,
 * `role_templates` and `navigation_items` tables are the source of truth; this file only lets the mock answer with
 * contract-shaped data. The permission keys and labels come from the web catalogue (src/data/permissions.ts, now a
 * mock seed only); the channel of every key follows BUILD_GUIDE I.11.1.
 */
import { FIELD_PERMS, HEAD_PERMS, MANAGER_PERMS, PERMISSION_GROUPS } from '@/data/permissions';
import { EMP_NAV, MGR_NAV, ORG_NAV, type NavGroup } from '@/app/nav';
import type { DataScope, PermissionChannel, RoleChannel } from './channel';
import { channelOfKeys } from './channel';

/** I.11.1 — permission → channel (Sumago-maintained). Exact keys first, then prefixes. */
const CHANNEL_EXACT: Record<string, PermissionChannel> = {
  'portal.org.access': 'WEB',
  'portal.manager.access': 'WEB',
  'portal.employee.access': 'WEB',
  'portal.mobile.access': 'MOBILE',
  'territory.node.view': 'BOTH',
  'territory.node.manage': 'WEB',
  'customer.record.view': 'BOTH',
  'customer.record.create': 'BOTH',
  'customer.record.edit': 'BOTH',
  'customer.record.verify': 'WEB',
  'customer.record.export': 'WEB',
  'att.record.mark': 'MOBILE',
  'visit.record.create': 'MOBILE',
  'visit.unplanned.create': 'MOBILE',
  'visit.joint.create': 'MOBILE',
  'task.record.execute': 'MOBILE',
  'exp.claim.submit': 'MOBILE',
  'exp.claim.export': 'WEB',
  'exp.policy.manage': 'WEB',
  'approval.rule.manage': 'WEB',
  'report.standard.view': 'WEB',
  'report.builder.use': 'WEB',
  'report.export.run': 'WEB',
  'notify.center.view': 'BOTH',
  'notify.template.manage': 'WEB',
  'notify.channel.manage': 'WEB',
};
const CHANNEL_PREFIX: [string, PermissionChannel][] = [
  ['org.', 'WEB'],
  ['config.', 'WEB'],
  ['employee.', 'WEB'],
  ['role.', 'WEB'],
  ['device.', 'WEB'],
  ['hierarchy.', 'WEB'],
  ['studio.', 'WEB'],
  ['integration.', 'WEB'],
  ['audit.', 'WEB'],
  ['bpl.', 'BOTH'],
  ['gps.', 'BOTH'],
  ['att.', 'BOTH'],
  ['leave.', 'BOTH'],
  ['visit.', 'BOTH'],
  ['task.', 'BOTH'],
  ['exp.', 'BOTH'],
  ['approval.', 'BOTH'],
  ['dashboard.', 'BOTH'],
];

export function seedChannel(key: string): PermissionChannel {
  if (CHANNEL_EXACT[key]) return CHANNEL_EXACT[key];
  return CHANNEL_PREFIX.find(([p]) => key.startsWith(p))?.[1] ?? 'WEB';
}

/** Permission → entitlement module (feature catalogue key); null = always-on core. */
const MODULE_PREFIX: [string, string][] = [
  ['bpl.', 'beat_planning'],
  ['gps.', 'gps_tracking'],
  ['att.', 'attendance'],
  ['leave.', 'attendance'],
  ['visit.', 'visits'],
  ['task.', 'tasks'],
  ['exp.', 'expenses'],
  ['approval.rule.', 'approvals'],
  ['approval.', 'approvals'],
  ['customer.', 'customers'],
  ['report.builder.', 'report_builder'],
  ['report.', 'reports'],
  ['notify.', 'notifications'],
  ['integration.', 'integrations'],
  ['studio.', 'dynamic_entities'],
];

export function seedModule(key: string): string | null {
  return MODULE_PREFIX.find(([p]) => key.startsWith(p))?.[1] ?? null;
}

export interface SeedPermission {
  key: string;
  groupKey: string;
  moduleKey: string | null;
  labels: { en: string };
  descriptionLabels: { en: string } | null;
  channel: PermissionChannel;
  sensitive: boolean;
  sortOrder: number;
}

export interface SeedGroup {
  key: string;
  labels: { en: string };
  sortOrder: number;
}

export const CATALOGUE_VERSION = 1;

export const SEED_GROUPS: SeedGroup[] = PERMISSION_GROUPS.map((g, i) => ({ key: g.key, labels: { en: g.label }, sortOrder: (i + 1) * 10 }));

export const SEED_PERMISSIONS: SeedPermission[] = PERMISSION_GROUPS.flatMap((g, gi) =>
  g.perms.map((p, pi) => ({
    key: p.key,
    groupKey: g.key,
    moduleKey: seedModule(p.key),
    labels: { en: p.label },
    descriptionLabels: null,
    channel: seedChannel(p.key),
    sensitive: Boolean(p.sensitive),
    sortOrder: (gi + 1) * 100 + pi,
  })),
);

/** PLATFORM keys exist in the catalogue but are never listed to, or assignable by, an organization. */
export const PLATFORM_PERMISSION_KEYS = ['platform.tenant.manage', 'platform.plan.manage', 'platform.audit.view'];

const CATALOGUE_MAP = new Map(SEED_PERMISSIONS.map((p) => [p.key, p]));
export const isCatalogueKey = (k: string) => CATALOGUE_MAP.has(k);
const only = (keys: string[]) => [...new Set(keys.filter(isCatalogueKey))];
const byChannel = (c: PermissionChannel) => SEED_PERMISSIONS.filter((p) => p.channel === c).map((p) => p.key);

export interface SeedTemplate {
  key: string;
  labels: { en: string };
  descriptionLabels: { en: string };
  dataScope: DataScope | 'PLATFORM' | 'PARTNER';
  permissionKeys: string[];
  calculatedChannel: RoleChannel;
  platformOnly: boolean;
}

function tpl(key: string, name: string, description: string, dataScope: SeedTemplate['dataScope'], keys: string[], platformOnly = false): SeedTemplate {
  const permissionKeys = only(keys);
  return { key, labels: { en: name }, descriptionLabels: { en: description }, dataScope, permissionKeys, calculatedChannel: platformOnly ? 'WEB' : channelOfKeys(permissionKeys, CATALOGUE_MAP), platformOnly };
}

const FIELD_MOBILE = ['portal.mobile.access', 'att.record.mark', 'visit.record.create', 'visit.unplanned.create', 'task.record.execute', 'exp.claim.submit'];

/** I.11 — the 10 default role templates (Super Admin / Partner Admin are listed only to the platform). */
export const SEED_TEMPLATES: SeedTemplate[] = [
  tpl('SUPER_ADMIN', 'Super Admin', 'Sumago platform administration.', 'PLATFORM', [], true),
  tpl('PARTNER_ADMIN', 'Partner Admin', 'Partner organization administration.', 'PARTNER', [], true),
  tpl('ORG_ADMIN', 'Organization Admin', 'Organization configuration, people, roles and devices on the web.', 'ORG', byChannel('WEB')),
  tpl('BUSINESS_HEAD', 'Business Head', 'Organization-wide visibility, approvals and dashboards.', 'ORG', HEAD_PERMS),
  tpl('REGIONAL_MANAGER', 'Regional / Area Manager', 'Territory subtree: plans, approvals, live team status.', 'TERRITORY_SUBTREE', MANAGER_PERMS),
  tpl('MANAGER', 'Manager', 'Reporting subtree: plans, approvals, live team status.', 'REPORTING_SUBTREE', MANAGER_PERMS),
  tpl('TEAM_LEADER', 'Team Leader', 'Direct team: field work plus first-level approvals.', 'REPORTING_SUBTREE', [...FIELD_PERMS, 'approval.inbox.view', 'approval.request.act', 'gps.live.view', 'dashboard.team.view']),
  tpl('FIELD_EMPLOYEE', 'Field Employee', 'Own data, mobile app: attendance, visits, tasks, expenses.', 'OWN', FIELD_MOBILE),
  tpl('DEALER', 'Dealer / Distributor', 'Own records: customers, plans and notifications.', 'OWN', ['portal.employee.access', 'customer.record.view', 'bpl.plan.view', 'notify.center.view']),
  tpl('AUDITOR', 'Auditor / Viewer', 'Read-only: reports, audit trail, configuration history.', 'ORG', ['portal.org.access', 'report.standard.view', 'audit.log.view', 'employee.record.view', 'role.record.view', 'config.version.view', 'org.profile.view']),
];

/* ---------------- navigation (navigation_items seed mirrors today's web menus) ---------------- */
export type NavSurface = 'WEB_ORG' | 'WEB_MANAGER' | 'WEB_EMPLOYEE';

export interface SeedNavItem {
  key: string;
  surface: NavSurface;
  parentKey: string | null;
  labels: { en: string };
  icon: string | null;
  route: string | null;
  order: number;
  permissionKeys: string[];
  moduleKey: string | null;
}

function navSeed(surface: NavSurface, groups: NavGroup[]): SeedNavItem[] {
  const out: SeedNavItem[] = [];
  groups.forEach((g, gi) => {
    const groupKey = `${surface.toLowerCase()}.${gi}`;
    out.push({ key: groupKey, surface, parentKey: null, labels: { en: g.label }, icon: null, route: null, order: (gi + 1) * 10, permissionKeys: [], moduleKey: null });
    g.items.forEach((it, ii) => {
      const label = typeof it.label === 'string' ? it.label : it.key;
      out.push({
        key: it.key,
        surface,
        parentKey: groupKey,
        labels: { en: label },
        icon: it.icon.displayName ?? null,
        route: it.to,
        order: (ii + 1) * 10,
        permissionKeys: it.perm ? (Array.isArray(it.perm) ? it.perm : [it.perm]) : [],
        moduleKey: it.module ?? null,
      });
    });
  });
  return out;
}

export function seedNavigation(): SeedNavItem[] {
  return [...navSeed('WEB_ORG', ORG_NAV), ...navSeed('WEB_MANAGER', MGR_NAV), ...navSeed('WEB_EMPLOYEE', EMP_NAV)];
}
