/**
 * Permission keys of the Phase 7 screens (PHASE7_CONTRACT §7 / §11.1–§11.6). Each entry is an any-of set. Modules 3–6
 * use exactly the server's keys (the vendored catalogue carries them); the settings / calendar / team sets keep their
 * module 1–2 alternatives (DECISIONS 2026-12-16 "Phase 7 web permission sets"). The server stays the judge of every
 * call; these sets only decide what the screens offer.
 */
export const PERMS7 = {
  settingsView: ['org.profile.view', 'org.profile.manage'],
  settingsManage: ['org.profile.manage'],
  /** §11.9.2 GET /admin/modules: manage or profile view; switching needs manage, settings also policy manage. */
  moduleView: ['org.module.manage', 'org.profile.view'],
  moduleManage: ['org.module.manage'],
  policyManage: ['org.policy.manage'],
  calendarView: ['org.calendar.view', 'org.calendar.manage'],
  calendarManage: ['org.calendar.manage'],
  employeeView: ['employee.record.view'],
  employeeCreate: ['employee.record.create'],
  employeeEdit: ['employee.record.edit'],
  employeeImport: ['employee.record.import'],
  employeeTransfer: ['employee.record.transfer'],
  employeeDeactivate: ['employee.record.deactivate'],
  teamView: ['team.record.view', 'team.record.manage', 'employee.record.view'],
  teamManage: ['team.record.manage', 'employee.record.edit'],
  territoryView: ['territory.node.view', 'hierarchy.node.view'],
  territoryManage: ['territory.boundary.manage'],
  geofenceView: ['geofence.record.view', 'geofence.record.manage'],
  geofenceManage: ['geofence.record.manage'],
  customerView: ['customer.record.view'],
  customerCreate: ['customer.record.create'],
  customerEdit: ['customer.record.edit'],
  customerVerify: ['customer.record.verify'],
  customerImport: ['customer.record.import'],
  customerExport: ['customer.record.export'],
  customerReassign: ['customer.record.reassign'],
  customerDuplicateReview: ['customer.duplicate.review'],
  customerDeactivate: ['customer.record.deactivate'],
  /** §11.9.6 POST /admin/customers/:id/notes: the note permission or record edit. */
  customerNote: ['customer.note.create', 'customer.record.edit'],
  beatView: ['beat.record.view'],
  beatManage: ['beat.record.manage'],
  beatAssign: ['beat.assignment.manage'],
  /** POST /admin/beats/:id/impact: either beat key. */
  beatImpact: ['beat.record.manage', 'beat.assignment.manage'],
} as const satisfies Record<string, readonly string[]>;
export type Perm7 = keyof typeof PERMS7;

/** Import kinds of the shared import framework (§11.1) and the set that may run each (each kind checks its own key). */
export const IMPORT_KINDS = ['EMPLOYEE', 'CUSTOMER', 'HOLIDAY', 'BEAT'] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];
export const IMPORT_PERM: Record<ImportKind, Perm7> = { EMPLOYEE: 'employeeImport', CUSTOMER: 'customerImport', HOLIDAY: 'calendarManage', BEAT: 'beatManage' };
