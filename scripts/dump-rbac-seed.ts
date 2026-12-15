/**
 * Prints the backend's Phase 4 platform seed (permission catalogue, role templates, navigation items, policy field
 * definitions) as JSON. Run by scripts/gen-api.mjs with the backend's tsx; never imported by the app.
 */
import { NAVIGATION, PERMISSION_CATALOGUE_VERSION, PERMISSION_GROUPS, PERMISSIONS, ROLE_TEMPLATES, SYSTEM_ROLE_TEMPLATE_KEYS } from '../../beatplan_back/prisma/seed-rbac';
import { POLICY_FIELDS } from '../../beatplan_back/prisma/seed-policy';

const order = new Map<string, number>();
const navigation = NAVIGATION.map((n) => {
  const scope = `${n.surface}:${n.parent ?? ''}`;
  const o = (order.get(scope) ?? 0) + 10;
  order.set(scope, o);
  return { key: n.key, surface: n.surface, parentKey: n.parent ?? null, labels: n.labels, icon: n.icon ?? null, route: n.route ?? null, order: o, permissionKeys: n.perms ?? [], moduleKey: n.module ?? null };
});

const out = {
  catalogueVersion: PERMISSION_CATALOGUE_VERSION,
  groups: PERMISSION_GROUPS.map((g, i) => ({ key: g.key, labels: g.labels, sortOrder: (i + 1) * 10 })),
  permissions: PERMISSIONS.map((p, i) => ({ key: p.key, groupKey: p.group, moduleKey: p.module, labels: p.labels, channel: p.channel, sensitive: p.sensitive ?? false, sortOrder: (i + 1) * 10 })),
  templates: [...ROLE_TEMPLATES]
    .sort((a, b) => a.sortOrder - b.sortOrder || a.key.localeCompare(b.key))
    .map((t) => ({ key: t.key, labels: t.labels, descriptionLabels: t.descriptionLabels, dataScope: t.dataScope, permissionKeys: t.permissionKeys, platformOnly: t.platformOnly })),
  systemRoleTemplateKeys: [...SYSTEM_ROLE_TEMPLATE_KEYS],
  navigation,
  policyFields: POLICY_FIELDS.map((f) => ({ path: f.path, section: f.path.split('.')[0], kind: f.kind, options: f.options ?? [], min: f.min ?? null, max: f.max ?? null, integer: f.integer ?? false, unit: f.unit ?? null, default: f.default, labels: { en: f.label } })),
};
process.stdout.write(JSON.stringify(out, null, 2) + '\n');
