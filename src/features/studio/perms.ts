/**
 * Permission keys of the Phase 6 screens and API (PHASE6_CONTRACT §6; beatplan_back src/rbac/permission-keys.ts).
 * Each entry is the any-of set the server's @RequireAnyPermission uses (never role names).
 */
export const PERMS = {
  entityManage: ['studio.entity.manage'],
  formManage: ['studio.form.manage'],
  workflowManage: ['studio.workflow.manage'],
  ruleManage: ['approval.rule.manage'],
  mastersView: ['masters.list.view', 'masters.list.manage'],
  mastersManage: ['masters.list.manage'],
  terminologyView: ['terminology.term.manage', 'org.profile.view'],
  terminologyManage: ['terminology.term.manage'],
  customFieldManage: ['org.custom_field.manage'],
  inboxView: ['approval.inbox.view'],
  act: ['approval.request.act'],
  bulkAct: ['approval.request.bulk_act'],
  delegationManage: ['approval.delegation.manage'],
} as const satisfies Record<string, readonly string[]>;
export type PermKey = keyof typeof PERMS;
