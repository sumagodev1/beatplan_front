/**
 * Permission keys of the Phase 9 web screens (PHASE9_CONTRACT §10.5; existing catalogue keys reused). Each entry is an
 * any-of set. The server stays the judge of every call; these sets only decide what the screens offer.
 */
export const PERMS9 = {
  notifyView: ['notify.center.view'],
  notifyTemplates: ['notify.template.manage'],
  notifyChannels: ['notify.channel.manage'],
  notifyAdmin: ['notify.template.manage', 'notify.channel.manage'],
  attView: ['att.record.view'],
  corrRequest: ['att.correction.request'],
  corrApprove: ['att.correction.approve'],
  corrList: ['att.correction.approve', 'att.record.view'],
  /** §11.12 `GET /me/attendance` (own days, WEB). `att.record.mark` is a phone permission: with it alone the server refuses the web. */
  myAttendance: ['att.correction.request', 'att.record.view'],
  /** §11.12 correction on behalf of someone in my approve scope (H5). */
  corrOnBehalf: ['att.correction.request', 'att.correction.approve'],
  leaveRequest: ['leave.request.create'],
  leaveApprove: ['leave.request.approve'],
  /** New in Phase 9 (§10.5, WEB). */
  leaveBalanceManage: ['leave.balance.manage'],
  leaveBalanceView: ['leave.request.approve', 'leave.balance.manage', 'att.record.view'],
  gpsLive: ['gps.live.view'],
  gpsTimeline: ['gps.timeline.view'],
  gpsAlerts: ['gps.alert.view'],
  gpsCompliance: ['gps.live.view', 'gps.alert.view'],
  auditView: ['audit.log.view'],
  visitView: ['visit.record.view'],
  taskView: ['task.record.view'],
  taskCreate: ['task.record.create'],
  taskClose: ['task.record.close'],
  taskExecute: ['task.record.execute'],
  /** §11.13: escalate a task in scope (the assignee escalates their own without it). */
  taskEscalate: ['task.record.escalate'],
  claimView: ['exp.claim.view'],
  claimSubmit: ['exp.claim.submit'],
  claimApprove: ['exp.claim.approve'],
  claimExport: ['exp.claim.export'],
  policyManage: ['exp.policy.manage'],
  exceptionAction: ['exception.record.action'],
  teamLive: ['gps.live.view', 'att.record.view', 'visit.record.view'],
} as const satisfies Record<string, readonly string[]>;
export type Perm9 = keyof typeof PERMS9;

/** Module of each area (entitlement; §0). */
export const MODULES9 = {
  notifications: 'notifications',
  attendance: 'attendance',
  tracking: 'gps_tracking',
  visits: 'visits',
  tasks: 'tasks',
  expenses: 'expenses',
  approvals: 'approvals',
} as const;
