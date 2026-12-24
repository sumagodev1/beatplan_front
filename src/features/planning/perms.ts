/**
 * Permission keys of the Phase 8 screens (PHASE8_CONTRACT §7, §11.0 catalogue). Each entry is an any-of set. The
 * server stays the judge of every call; these sets only decide what the screens offer.
 */
export const PERMS8 = {
  planView: ['plan.record.view'],
  planCreate: ['plan.record.create'],
  planEdit: ['plan.record.edit'],
  planSubmit: ['plan.record.submit'],
  planApprove: ['plan.record.approve'],
  planPublish: ['plan.record.publish'],
  changeRequest: ['plan.change.request'],
  changeApprove: ['plan.change.approve'],
  templateManage: ['plan.template.manage'],
  targetView: ['target.record.view'],
  targetEdit: ['target.record.edit'],
  targetAllocate: ['target.record.allocate'],
  targetPublish: ['target.record.publish'],
  exceptionView: ['exception.record.view'],
  exceptionAction: ['exception.record.action'],
  replanManage: ['replan.record.manage'],
  issueView: ['issue.record.view'],
  issueCreate: ['issue.record.create'],
  issueRespond: ['issue.record.respond'],
  periodClose: ['period.record.close'],
} as const satisfies Record<string, readonly string[]>;
export type Perm8 = keyof typeof PERMS8;

/** The Phase 8 keys of §7 (the catalogue additions). */
export const P8_KEYS = [
  'plan.record.view',
  'plan.record.create',
  'plan.record.edit',
  'plan.record.submit',
  'plan.record.approve',
  'plan.record.publish',
  'plan.change.request',
  'plan.change.approve',
  'plan.template.manage',
  'target.record.view',
  'target.record.edit',
  'target.record.allocate',
  'target.record.publish',
  'exception.record.view',
  'exception.record.action',
  'replan.record.manage',
  'issue.record.view',
  'issue.record.create',
  'issue.record.respond',
  'period.record.close',
] as const;

/**
 * Mock only: for roles without a template (the sample organization's prototype roles), a planning key held implies the
 * neighbouring duties of the same job (an approver also publishes, acts on exceptions, closes weeks …). Template roles
 * follow the vendored seed. The server's roles decide in live mode.
 */
export const P8_IMPLIED_GRANTS: Record<string, readonly string[]> = {
  'plan.record.view': ['target.record.view', 'exception.record.view', 'issue.record.view', 'issue.record.create', 'plan.change.request'],
  'plan.record.approve': ['plan.record.publish', 'exception.record.view', 'exception.record.action', 'replan.record.manage', 'issue.record.respond', 'target.record.allocate', 'period.record.close'],
};
