/**
 * Atomic permission catalogue (permissions table). Keys follow module.entity.action.
 * Dynamic entity permissions (entity.<key>.<action>) are generated per tenant from its entity metadata.
 */
export interface PermissionDef {
  key: string;
  label: string;
  sensitive?: boolean;
}

export interface PermissionGroup {
  key: string;
  label: string;
  module: string; // PRD module reference
  perms: PermissionDef[];
}

export const PERMISSION_GROUPS: PermissionGroup[] = [
  {
    key: 'portal',
    label: 'Portal access',
    module: 'Cross-cutting',
    perms: [
      { key: 'portal.org.access', label: 'Access Organization web portal' },
      { key: 'portal.manager.access', label: 'Access Manager web views' },
      { key: 'portal.employee.access', label: 'Access Employee web' },
      { key: 'portal.mobile.access', label: 'Use the mobile app' },
    ],
  },
  {
    key: 'org',
    label: 'Organization configuration',
    module: 'M2',
    perms: [
      { key: 'org.profile.view', label: 'View company profile & settings' },
      { key: 'org.profile.manage', label: 'Edit company profile & localization', sensitive: true },
      { key: 'org.policy.manage', label: 'Manage GPS / attendance / visit policies', sensitive: true },
      { key: 'org.calendar.manage', label: 'Manage shifts, weekly offs & holidays' },
      { key: 'org.terminology.manage', label: 'Manage terminology & masters' },
      { key: 'config.version.view', label: 'View configuration history' },
      { key: 'config.version.rollback', label: 'Roll back configuration', sensitive: true },
    ],
  },
  {
    key: 'employee',
    label: 'Employees, roles & devices',
    module: 'M3',
    perms: [
      { key: 'employee.record.view', label: 'View employees' },
      { key: 'employee.record.create', label: 'Create employees' },
      { key: 'employee.record.edit', label: 'Edit employees' },
      { key: 'employee.record.deactivate', label: 'Deactivate & transfer dependencies', sensitive: true },
      { key: 'employee.record.import', label: 'Bulk import employees' },
      { key: 'role.record.view', label: 'View roles & permissions' },
      { key: 'role.record.manage', label: 'Create / edit / clone roles', sensitive: true },
      { key: 'device.record.view', label: 'View devices' },
      { key: 'device.record.revoke', label: 'Revoke device binding', sensitive: true },
      { key: 'device.record.wipe', label: 'Remote wipe device data', sensitive: true },
    ],
  },
  {
    key: 'hierarchy',
    label: 'Hierarchy engine',
    module: 'Engine 4',
    perms: [
      { key: 'hierarchy.node.view', label: 'View hierarchy tree' },
      { key: 'hierarchy.node.manage', label: 'Create / edit / move nodes' },
      { key: 'hierarchy.level.manage', label: 'Manage hierarchy levels', sensitive: true },
      { key: 'hierarchy.assignment.manage', label: 'Node-wise person & role assignment' },
      { key: 'hierarchy.restructure.execute', label: 'Execute restructures (insert / collapse levels)', sensitive: true },
    ],
  },
  {
    key: 'studio',
    label: 'Metadata studio',
    module: 'Engines 1, 2, 3, 6',
    perms: [
      { key: 'studio.entity.manage', label: 'Dynamic Entity Builder', sensitive: true },
      { key: 'studio.form.manage', label: 'Dynamic Form Builder' },
      { key: 'studio.workflow.manage', label: 'Dynamic Workflow Builder', sensitive: true },
      { key: 'approval.rule.manage', label: 'Approval rules & routing', sensitive: true },
    ],
  },
  {
    key: 'customer',
    label: 'Territory & customers',
    module: 'M4',
    perms: [
      { key: 'territory.node.view', label: 'View territories & map' },
      { key: 'territory.node.manage', label: 'Manage territories, polygons & geofences' },
      { key: 'customer.record.view', label: 'View customers' },
      { key: 'customer.record.create', label: 'Create customers' },
      { key: 'customer.record.edit', label: 'Edit customers' },
      { key: 'customer.record.verify', label: 'Verify onboarded customers' },
      { key: 'customer.record.export', label: 'Export customers' },
    ],
  },
  {
    key: 'bpl',
    label: 'Beat plans',
    module: 'M5',
    perms: [
      { key: 'bpl.plan.view', label: 'View beat plans' },
      { key: 'bpl.plan.create', label: 'Create & edit beat plans' },
      { key: 'bpl.plan.submit', label: 'Submit beat plans' },
      { key: 'bpl.plan.approve', label: 'Approve beat plans' },
      { key: 'bpl.plan.reassign', label: 'Copy / reassign / reschedule plans' },
    ],
  },
  {
    key: 'gps',
    label: 'GPS & live location',
    module: 'M6',
    perms: [
      { key: 'gps.live.view', label: 'View live map' },
      { key: 'gps.timeline.view', label: 'View day timeline & route' },
      { key: 'gps.alert.view', label: 'View geofence alerts' },
    ],
  },
  {
    key: 'att',
    label: 'Attendance & leave',
    module: 'M7',
    perms: [
      { key: 'att.record.view', label: 'View attendance' },
      { key: 'att.record.mark', label: 'Mark own attendance' },
      { key: 'att.correction.request', label: 'Request missed-punch correction' },
      { key: 'att.correction.approve', label: 'Approve corrections' },
      { key: 'leave.request.create', label: 'Apply for leave' },
      { key: 'leave.request.approve', label: 'Approve leave' },
    ],
  },
  {
    key: 'visit',
    label: 'Visits',
    module: 'M8',
    perms: [
      { key: 'visit.record.view', label: 'View visits' },
      { key: 'visit.record.create', label: 'Execute visits' },
      { key: 'visit.unplanned.create', label: 'Unplanned (ad-hoc) visits' },
      { key: 'visit.joint.create', label: 'Joint visits' },
    ],
  },
  {
    key: 'task',
    label: 'Tasks & activities',
    module: 'M9',
    perms: [
      { key: 'task.record.view', label: 'View tasks' },
      { key: 'task.record.create', label: 'Create & assign tasks' },
      { key: 'task.record.execute', label: 'Execute assigned tasks' },
      { key: 'task.record.close', label: 'Close / return tasks' },
    ],
  },
  {
    key: 'exp',
    label: 'Expenses & claims',
    module: 'M13',
    perms: [
      { key: 'exp.claim.view', label: 'View claims' },
      { key: 'exp.claim.submit', label: 'Submit claims' },
      { key: 'exp.claim.approve', label: 'Approve claims' },
      { key: 'exp.claim.export', label: 'Payroll / accounting export' },
      { key: 'exp.policy.manage', label: 'Manage grade-wise expense policy', sensitive: true },
    ],
  },
  {
    key: 'approval',
    label: 'Approvals',
    module: 'Cross-cutting',
    perms: [
      { key: 'approval.inbox.view', label: 'Approvals inbox' },
      { key: 'approval.request.act', label: 'Approve / reject / return requests' },
      { key: 'approval.delegation.manage', label: 'Delegate approvals' },
    ],
  },
  {
    key: 'report',
    label: 'Insights & reports',
    module: 'M10',
    perms: [
      { key: 'dashboard.org.view', label: 'Organization dashboard' },
      { key: 'dashboard.team.view', label: 'Team dashboard' },
      { key: 'report.standard.view', label: 'Standard reports' },
      { key: 'report.builder.use', label: 'Dynamic Report Builder' },
      { key: 'report.export.run', label: 'Export reports (audited)' },
    ],
  },
  {
    key: 'notify',
    label: 'Notifications',
    module: 'M11',
    perms: [
      { key: 'notify.center.view', label: 'Notification center' },
      { key: 'notify.template.manage', label: 'Events & templates' },
      { key: 'notify.channel.manage', label: 'Email / SMS / WhatsApp / push channels', sensitive: true },
    ],
  },
  {
    key: 'integration',
    label: 'Integrations',
    module: 'Cross-cutting',
    perms: [
      { key: 'integration.webhook.manage', label: 'Webhooks', sensitive: true },
      { key: 'integration.apikey.manage', label: 'API keys', sensitive: true },
    ],
  },
  {
    key: 'audit',
    label: 'Audit',
    module: 'Cross-cutting',
    perms: [{ key: 'audit.log.view', label: 'View immutable audit trail' }],
  },
];

export const ALL_STATIC_PERMISSIONS: string[] = PERMISSION_GROUPS.flatMap((g) => g.perms.map((p) => p.key));

export const ENTITY_ACTIONS = ['view', 'create', 'edit', 'delete'] as const;
export const entityPerm = (entityKey: string, action: (typeof ENTITY_ACTIONS)[number]) => `entity.${entityKey}.${action}`;

const P = (prefixes: string[]) => ALL_STATIC_PERMISSIONS.filter((k) => prefixes.some((p) => k === p || k.startsWith(p)));

/** Field executive: own data, mobile + employee web. */
export const FIELD_PERMS = [
  'portal.employee.access',
  'portal.mobile.access',
  'customer.record.view',
  'customer.record.create',
  'bpl.plan.view',
  'bpl.plan.create',
  'bpl.plan.submit',
  'att.record.view',
  'att.record.mark',
  'att.correction.request',
  'leave.request.create',
  'visit.record.view',
  'visit.record.create',
  'visit.unplanned.create',
  'task.record.view',
  'task.record.execute',
  'exp.claim.view',
  'exp.claim.submit',
  'notify.center.view',
  'territory.node.view',
];

/** First-line / area manager: reporting subtree, manager web + mobile. */
export const MANAGER_PERMS = [
  ...FIELD_PERMS,
  'portal.manager.access',
  'dashboard.team.view',
  'bpl.plan.approve',
  'bpl.plan.reassign',
  'gps.live.view',
  'gps.timeline.view',
  'gps.alert.view',
  'att.correction.approve',
  'leave.request.approve',
  'visit.joint.create',
  'task.record.create',
  'task.record.close',
  'exp.claim.approve',
  'approval.inbox.view',
  'approval.request.act',
  'approval.delegation.manage',
  'report.standard.view',
  'employee.record.view',
  'customer.record.verify',
  'hierarchy.node.view',
];

/** Senior head: org-wide visibility plus portal access. */
export const HEAD_PERMS = [
  ...MANAGER_PERMS,
  'portal.org.access',
  'dashboard.org.view',
  'report.builder.use',
  'report.export.run',
  'customer.record.export',
];

export const HR_PERMS = [
  'portal.org.access',
  'portal.employee.access',
  'dashboard.org.view',
  ...P(['employee.', 'device.record.view', 'att.', 'leave.', 'org.calendar.manage', 'org.profile.view', 'hierarchy.node.view', 'hierarchy.assignment.manage']),
  'role.record.view',
  'approval.inbox.view',
  'approval.request.act',
  'report.standard.view',
  'report.export.run',
  'notify.center.view',
];

export const FINANCE_PERMS = [
  'portal.org.access',
  'portal.employee.access',
  'dashboard.org.view',
  ...P(['exp.']),
  'employee.record.view',
  'approval.inbox.view',
  'approval.request.act',
  'report.standard.view',
  'report.builder.use',
  'report.export.run',
  'notify.center.view',
];

export const ANALYST_PERMS = [
  'portal.org.access',
  'portal.employee.access',
  'dashboard.org.view',
  'report.standard.view',
  'report.builder.use',
  'report.export.run',
  'employee.record.view',
  'customer.record.view',
  'bpl.plan.view',
  'visit.record.view',
  'att.record.view',
  'task.record.view',
  'exp.claim.view',
  'gps.live.view',
  'notify.center.view',
];

export function permissionLabel(key: string): string {
  for (const g of PERMISSION_GROUPS) {
    const p = g.perms.find((x) => x.key === key);
    if (p) return p.label;
  }
  const m = key.match(/^entity\.([a-z0-9_]+)\.(view|create|edit|delete)$/);
  if (m) return `${m[2][0].toUpperCase() + m[2].slice(1)} ${m[1].replace(/_/g, ' ')} records`;
  return key;
}
