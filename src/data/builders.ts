import type {
  EntityDef,
  EvidenceRules,
  FieldDef,
  FieldType,
  FormDef,
  FormPurpose,
  KpiDef,
  Tone,
  WorkflowDef,
} from '@/types';

const ISO_EPOCH = '2026-01-05T09:00:00.000Z';

export function fld(key: string, label: string, type: FieldType, extra: Partial<FieldDef> = {}): FieldDef {
  return { id: `f_${key}`, key, label, type, required: false, ...extra };
}

export function entity(
  key: string,
  displayName: string,
  pluralName: string,
  icon: string,
  description: string,
  fields: FieldDef[],
  extra: Partial<EntityDef> = {},
): EntityDef {
  return {
    id: `ent_${key}`,
    key,
    displayName,
    pluralName,
    icon,
    description,
    fields,
    relationships: [],
    isSystem: false,
    isActive: true,
    linkToTerritory: true,
    hasLocation: false,
    source: 'BLUEPRINT',
    createdAt: ISO_EPOCH,
    updatedAt: ISO_EPOCH,
    ...extra,
  };
}

export function form(
  key: string,
  name: string,
  purpose: FormPurpose,
  description: string,
  fields: FieldDef[],
  extra: Partial<FormDef> = {},
): FormDef {
  return {
    id: `frm_${key}`,
    key,
    name,
    description,
    purpose,
    fields,
    version: 1,
    status: 'PUBLISHED',
    publishedAt: ISO_EPOCH,
    updatedAt: ISO_EPOCH,
    availableOffline: true,
    assignedRoleIds: [],
    source: 'BLUEPRINT',
    ...extra,
  };
}

type StateTuple = [key: string, label: string, tone: Tone, col: number, row?: number, flag?: 'initial' | 'final', slaHours?: number];
type TransitionTuple = [from: string, to: string, label: string, evidence?: Partial<EvidenceRules>, requiresApproval?: boolean];

const noEvidence: EvidenceRules = { photo: false, gps: false, signature: false, comment: false };

export function wf(
  key: string,
  entityKey: string,
  name: string,
  description: string,
  states: StateTuple[],
  transitions: TransitionTuple[],
  opts: { source?: WorkflowDef['source']; isCore?: boolean } = {},
): WorkflowDef {
  return {
    id: `wf_${key}`,
    key,
    entityKey,
    name,
    description,
    states: states.map(([k, label, tone, col, row = 0, flag, slaHours]) => ({
      key: k,
      label,
      tone,
      x: 40 + col * 200,
      y: 50 + row * 140,
      isInitial: flag === 'initial',
      isFinal: flag === 'final',
      slaHours,
    })),
    transitions: transitions.map(([from, to, label, evidence, requiresApproval], i) => ({
      id: `tr_${key}_${i}`,
      from,
      to,
      label,
      allowedRoleIds: [],
      evidence: { ...noEvidence, ...evidence },
      requiresApproval: !!requiresApproval,
    })),
    version: 1,
    status: 'PUBLISHED',
    isCore: !!opts.isCore,
    updatedAt: ISO_EPOCH,
    source: opts.source ?? 'BLUEPRINT',
  };
}

export function kpi(key: string, name: string, formula: string, unit: KpiDef['unit'], target?: number): KpiDef {
  return { key, name, formula, unit, target, version: 1 };
}

/** Core customer entity system fields — locked, but tenants add custom fields beside them. */
export function customerSystemFields(customerTypes: string[]): FieldDef[] {
  return [
    fld('name', 'Name', 'text', { required: true, system: true, showInList: true }),
    fld('code', 'Code', 'text', { required: true, system: true, unique: true, showInList: true }),
    fld('type', 'Type', 'dropdown', { required: true, system: true, options: customerTypes, showInList: true }),
    fld('category', 'Class (A/B/C)', 'dropdown', { required: true, system: true, options: ['A', 'B', 'C'], showInList: true, helpText: 'Drives visit-frequency norms' }),
    fld('contactPerson', 'Contact person', 'text', { system: true }),
    fld('phone', 'Phone', 'phone', { required: true, system: true, pattern: '^[6-9]\\d{9}$' }),
    fld('address', 'Address', 'textarea', { system: true }),
    fld('city', 'City', 'text', { system: true, showInList: true }),
    fld('pincode', 'PIN code', 'text', { system: true, pattern: '^\\d{6}$' }),
    fld('location', 'Geo location', 'geo', { required: true, system: true }),
  ];
}

/** Core module workflows present in every tenant (states locked; guards and evidence configurable). */
export function coreWorkflows(): WorkflowDef[] {
  return [
    wf(
      'beat_plan',
      'beat_plan',
      'Beat plan lifecycle',
      'Draft → Submitted → Approved → In Progress → Completed with lock-time enforcement (M5).',
      [
        ['DRAFT', 'Draft', 'neutral', 0, 0, 'initial'],
        ['SUBMITTED', 'Submitted', 'blue', 1, 0, undefined, 24],
        ['APPROVED', 'Approved', 'green', 2, 0],
        ['IN_PROGRESS', 'In progress', 'violet', 3, 0],
        ['COMPLETED', 'Completed', 'teal', 4, 0, 'final'],
        ['REJECTED', 'Rejected', 'red', 1, 1],
      ],
      [
        ['DRAFT', 'SUBMITTED', 'Submit', {}, true],
        ['SUBMITTED', 'APPROVED', 'Approve'],
        ['SUBMITTED', 'REJECTED', 'Reject', { comment: true }],
        ['SUBMITTED', 'DRAFT', 'Return for changes', { comment: true }],
        ['REJECTED', 'DRAFT', 'Revise'],
        ['APPROVED', 'IN_PROGRESS', 'Start day', { gps: true }],
        ['IN_PROGRESS', 'COMPLETED', 'Complete'],
      ],
      { source: 'CORE', isCore: true },
    ),
    wf(
      'task',
      'task',
      'Task lifecycle',
      'Open → Accepted → In Progress → Submitted → Closed, or Returned for rework with a mandatory comment (M9).',
      [
        ['OPEN', 'Open', 'neutral', 0, 0, 'initial'],
        ['ACCEPTED', 'Accepted', 'sky', 1, 0],
        ['IN_PROGRESS', 'In progress', 'violet', 2, 0],
        ['SUBMITTED', 'Submitted', 'blue', 3, 0, undefined, 48],
        ['CLOSED', 'Closed', 'green', 4, 0, 'final'],
        ['RETURNED', 'Returned', 'amber', 3, 1],
      ],
      [
        ['OPEN', 'ACCEPTED', 'Accept'],
        ['ACCEPTED', 'IN_PROGRESS', 'Start'],
        ['IN_PROGRESS', 'SUBMITTED', 'Submit', { photo: true, comment: true }],
        ['SUBMITTED', 'CLOSED', 'Close'],
        ['SUBMITTED', 'RETURNED', 'Return for rework', { comment: true }],
        ['RETURNED', 'IN_PROGRESS', 'Resume'],
      ],
      { source: 'CORE', isCore: true },
    ),
    wf(
      'customer_onboarding',
      'customer',
      'Customer onboarding',
      'Mobile onboarding (GPS + photo) → Pending Verification → Active / Rejected (M4).',
      [
        ['PENDING_VERIFICATION', 'Pending verification', 'amber', 0, 0, 'initial', 48],
        ['ACTIVE', 'Active', 'green', 1, 0],
        ['REJECTED', 'Rejected', 'red', 1, 1, 'final'],
        ['INACTIVE', 'Inactive', 'neutral', 2, 0, 'final'],
      ],
      [
        ['PENDING_VERIFICATION', 'ACTIVE', 'Verify', {}, true],
        ['PENDING_VERIFICATION', 'REJECTED', 'Reject', { comment: true }],
        ['ACTIVE', 'INACTIVE', 'Deactivate', { comment: true }],
      ],
      { source: 'CORE', isCore: true },
    ),
    wf(
      'expense_claim',
      'expense_claim',
      'Expense claim',
      'Draft → Submitted → Approved (multi-level via back-traversal) → Paid (M13).',
      [
        ['DRAFT', 'Draft', 'neutral', 0, 0, 'initial'],
        ['SUBMITTED', 'Submitted', 'blue', 1, 0, undefined, 72],
        ['APPROVED', 'Approved', 'green', 2, 0],
        ['PAID', 'Paid', 'teal', 3, 0, 'final'],
        ['REJECTED', 'Rejected', 'red', 1, 1, 'final'],
        ['RETURNED', 'Returned', 'amber', 2, 1],
      ],
      [
        ['DRAFT', 'SUBMITTED', 'Submit', { photo: true }, true],
        ['SUBMITTED', 'APPROVED', 'Approve'],
        ['SUBMITTED', 'REJECTED', 'Reject', { comment: true }],
        ['SUBMITTED', 'RETURNED', 'Return', { comment: true }],
        ['RETURNED', 'SUBMITTED', 'Resubmit'],
        ['APPROVED', 'PAID', 'Mark paid'],
      ],
      { source: 'CORE', isCore: true },
    ),
  ];
}
