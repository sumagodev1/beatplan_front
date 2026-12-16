/**
 * Permission keys of the Phase 7 screens (PHASE7_CONTRACT §7 / §11.1 "New permission keys"). Each entry is an any-of
 * set: the §11 key first, then the Phase 4 catalogue key that already covers the action (fallbacks until the
 * vendored catalogue (`npm run gen:api`) carries the Phase 7 keys; the screens keep working on an older catalogue — DECISIONS 2026-12-16 "Phase 7 web permission sets"). The server stays the judge of every
 * call; these sets only decide what the screens offer.
 */
export const PERMS7 = {
  settingsView: ['org.profile.view', 'org.profile.manage'],
  settingsManage: ['org.profile.manage'],
  calendarView: ['org.calendar.view', 'org.calendar.manage'],
  calendarManage: ['org.calendar.manage'],
  employeeView: ['employee.record.view'],
  employeeCreate: ['employee.record.create'],
  employeeEdit: ['employee.record.edit'],
  employeeImport: ['employee.record.import'],
  employeeTransfer: ['employee.record.transfer', 'employee.record.edit'],
  employeeDeactivate: ['employee.record.deactivate'],
  teamView: ['team.record.view', 'team.record.manage', 'employee.record.view'],
  teamManage: ['team.record.manage', 'employee.record.edit'],
  territoryView: ['territory.node.view', 'territory.node.manage'],
  territoryManage: ['territory.boundary.manage', 'territory.node.manage'],
  geofenceView: ['geofence.record.view', 'geofence.record.manage', 'territory.node.view'],
  geofenceManage: ['geofence.record.manage', 'territory.node.manage'],
  customerView: ['customer.record.view'],
  customerCreate: ['customer.record.create'],
  customerEdit: ['customer.record.edit'],
  customerVerify: ['customer.record.verify'],
  customerImport: ['customer.record.import', 'customer.record.create'],
  customerExport: ['customer.record.export'],
  customerReassign: ['customer.record.reassign', 'customer.record.edit'],
  customerDuplicateReview: ['customer.duplicate.review', 'customer.record.verify'],
  customerDeactivate: ['customer.record.deactivate', 'customer.record.edit'],
  beatView: ['beat.record.view', 'beat.record.manage', 'bpl.plan.view'],
  beatManage: ['beat.record.manage', 'bpl.plan.create'],
  beatAssign: ['beat.assignment.manage', 'beat.record.manage', 'bpl.plan.create'],
} as const satisfies Record<string, readonly string[]>;
export type Perm7 = keyof typeof PERMS7;

/** Import kinds of the shared import framework (§11.1) and the set that may run each (each kind checks its own key). */
export const IMPORT_KINDS = ['EMPLOYEE', 'CUSTOMER', 'HOLIDAY', 'BEAT'] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];
export const IMPORT_PERM: Record<ImportKind, Perm7> = { EMPLOYEE: 'employeeImport', CUSTOMER: 'customerImport', HOLIDAY: 'calendarManage', BEAT: 'beatManage' };
