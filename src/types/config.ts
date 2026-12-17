/* Tenant configuration metadata — the six dynamic engines (PRD §2, §4) */
import type { TreeKey } from './platform';

export type LatLng = { lat: number; lng: number };
export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

/* ---------------- Terminology ---------------- */
export type TermKey =
  | 'customer'
  | 'customers'
  | 'visit'
  | 'visits'
  | 'beat'
  | 'beats'
  | 'beatPlan'
  | 'beatPlans'
  | 'employee'
  | 'employees'
  | 'territory'
  | 'territories'
  | 'task'
  | 'tasks'
  | 'order'
  | 'orders'
  | 'manager'
  | 'claim'
  | 'claims'
  /** §11.8.10 catalogue term `tax_id` (label of the customer tax ID field, e.g. "GSTIN"). */
  | 'taxId';
export type Terminology = Record<TermKey, string>;

/* ---------------- Policies (Org → Role → Employee cascade) ---------------- */
export type GpsMode = 'DISABLED' | 'CHECKIN_ONLY' | 'PERIODIC' | 'LIVE' | 'GEOFENCE';

export interface PolicySettings {
  gps: {
    mode: GpsMode;
    periodicMinutes: number; // 5–60
    liveSeconds: number; // 30–300
    workWindowOnly: boolean;
    mockLocationAction: 'BLOCK' | 'FLAG';
  };
  attendance: {
    selfieRequired: boolean;
    geofenceRequired: boolean;
    geofenceAnchor: 'OFFICE' | 'FIRST_CUSTOMER';
    geofenceRadiusM: number;
    offlineAllowed: boolean;
    autoCheckoutTime: string;
    lateGraceMin: number;
    halfDayMinHours: number;
    fullDayMinHours: number;
    correctionWindowDays: number;
  };
  visit: {
    radiusM: number;
    outOfRadiusAction: 'BLOCK' | 'FLAG';
    allowUnplanned: boolean;
    unplannedNeedsApproval: boolean;
    minDurationMin: number;
    photoRequired: boolean;
    signatureRequired: boolean;
    customerOtp: boolean;
  };
  beat: {
    approvalRequired: boolean;
    lockTime: string;
    lockDaysBefore: number;
    allowAdhoc: boolean;
    maxStopsPerDay: number;
  };
  device: { maxDevicesPerUser: number; bindingRequired: boolean; biometricUnlock: boolean };
  customer: { onboardingNeedsVerification: boolean; duplicateRadiusM: number; fuzzyNameMatch: boolean };
  notification: { quietHoursStart: string; quietHoursEnd: string; dailyDigestEmail: boolean };
}
export type PolicyOverride = DeepPartial<PolicySettings>;

/* ---------------- RBAC ---------------- */
export type DataScope = 'OWN' | 'REPORTING_SUBTREE' | 'TERRITORY_SUBTREE' | 'ORG';

export interface Role {
  id: string;
  name: string;
  description: string;
  dataScope: DataScope;
  permissions: string[]; // atomic keys module.entity.action
  policyOverride: PolicyOverride;
  isSystem: boolean;
  isActive: boolean;
  color: string;
  createdAt: string;
  clonedFrom?: string;
}

export interface RoleTemplate {
  name: string;
  description: string;
  dataScope: DataScope;
  permissions: string[];
}

/* ---------------- Hierarchy (closure-table backed tree) ---------------- */
export interface HierarchyLevel {
  id: string;
  treeKey: TreeKey;
  levelOrder: number; // spaced 10, 20, 30… to allow mid-tree insertion (e.g. 15)
  levelName: string;
  isActive: boolean;
  createdAt: string;
}

export type Boundary =
  | { type: 'POLYGON'; points: [number, number][] } // [lat, lng]
  | { type: 'CIRCLE'; center: [number, number]; radiusM: number };

export interface HierarchyNode {
  id: string;
  treeKey: TreeKey;
  levelId: string;
  parentId: string | null;
  code: string;
  name: string;
  isActive: boolean;
  createdAt: string;
  deactivatedAt?: string;
  boundary?: Boundary;
  center?: LatLng;
  metadata: Record<string, string | number | boolean>;
}

export interface ClosureRow {
  ancestorId: string;
  descendantId: string;
  depth: number;
}

/** node_user_assignments — effective-dated so historical reports stay accurate after restructures */
export interface NodeAssignment {
  id: string;
  nodeId: string;
  userId: string;
  roleId: string;
  isPrimary: boolean;
  effectiveFrom: string;
  effectiveTo: string | null; // null = currently active
  assignedBy: string;
  note?: string;
}

export type RestructureOp =
  | 'ADD_LEVEL'
  | 'INSERT_LEVEL'
  | 'COLLAPSE_LEVEL'
  | 'REMOVE_LEAF_LEVEL'
  | 'RENAME_LEVEL'
  | 'ADD_NODE'
  | 'EDIT_NODE'
  | 'MOVE_NODE'
  | 'DEACTIVATE_NODE'
  | 'ASSIGN'
  | 'UNASSIGN';

export interface RestructureEvent {
  id: string;
  at: string;
  actor: string;
  treeKey: TreeKey;
  op: RestructureOp;
  summary: string;
  affectedNodes: number;
  closureRowsRebuilt: number;
  configVersion: number;
}

/* ---------------- Dynamic Entity & Form engine ---------------- */
export type FieldType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'currency'
  | 'date'
  | 'time'
  | 'dropdown'
  | 'multiselect'
  | 'checkbox'
  | 'phone'
  | 'email'
  | 'photo'
  | 'signature'
  | 'qr'
  | 'geo'
  | 'rating'
  | 'reference';

export type VisibilityOperator = 'eq' | 'neq' | 'gt' | 'lt' | 'in' | 'filled' | 'empty';

export interface VisibilityRule {
  fieldKey: string;
  operator: VisibilityOperator;
  value?: string | number | boolean | string[];
}

export interface FieldDef {
  id: string;
  key: string;
  label: string;
  type: FieldType;
  required: boolean;
  options?: string[];
  min?: number;
  max?: number;
  pattern?: string;
  placeholder?: string;
  helpText?: string;
  defaultValue?: string | number | boolean;
  showInList?: boolean;
  unique?: boolean;
  system?: boolean; // locked core field
  referenceEntity?: string; // for type 'reference'
  visibleIf?: VisibilityRule | null;
  width?: 'full' | 'half';
}

export interface EntityRelationship {
  id: string;
  key: string;
  label: string;
  targetEntityKey: string;
  cardinality: 'MANY_TO_ONE' | 'ONE_TO_MANY' | 'MANY_TO_MANY';
}

export interface EntityDef {
  id: string;
  key: string;
  displayName: string;
  pluralName: string;
  description: string;
  icon: string;
  fields: FieldDef[];
  relationships: EntityRelationship[];
  isSystem: boolean; // the core customer entity
  isActive: boolean;
  workflowKey?: string;
  linkToTerritory: boolean;
  hasLocation: boolean;
  source: 'BLUEPRINT' | 'TENANT';
  createdAt: string;
  updatedAt: string;
}

export interface EntityRecord {
  id: string;
  entityKey: string;
  nodeId: string | null;
  ownerUserId: string | null;
  status: string;
  data: Record<string, unknown>;
  location?: LatLng;
  createdAt: string;
  updatedAt: string;
}

export type FormPurpose = 'VISIT' | 'ENTITY' | 'TASK' | 'EXPENSE' | 'ATTENDANCE' | 'SURVEY' | 'INSPECTION' | 'ORDER';

export interface FormDef {
  id: string;
  key: string;
  name: string;
  description: string;
  purpose: FormPurpose;
  entityKey?: string;
  fields: FieldDef[];
  version: number;
  status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  publishedAt?: string;
  updatedAt: string;
  availableOffline: boolean;
  assignedRoleIds: string[]; // empty = all roles
  source: 'BLUEPRINT' | 'TENANT';
}

/* ---------------- Workflow engine (state machine) ---------------- */
export type Tone = 'neutral' | 'blue' | 'green' | 'amber' | 'red' | 'violet' | 'sky' | 'teal';

export interface EvidenceRules {
  photo: boolean;
  gps: boolean;
  signature: boolean;
  comment: boolean;
  formKey?: string;
}

export interface WorkflowState {
  key: string;
  label: string;
  tone: Tone;
  isInitial?: boolean;
  isFinal?: boolean;
  x: number;
  y: number;
  slaHours?: number;
}

export interface WorkflowTransition {
  id: string;
  from: string;
  to: string;
  label: string;
  allowedRoleIds: string[]; // empty = any role with edit permission
  evidence: EvidenceRules;
  requiresApproval: boolean;
}

export interface WorkflowDef {
  id: string;
  key: string;
  entityKey: string;
  name: string;
  description: string;
  states: WorkflowState[];
  transitions: WorkflowTransition[];
  version: number;
  status: 'DRAFT' | 'PUBLISHED';
  isCore: boolean; // core module workflow (states locked, guards configurable)
  updatedAt: string;
  source: 'BLUEPRINT' | 'TENANT' | 'CORE';
}

/* ---------------- Approval & rule engine ---------------- */
export type ApprovalRequestType =
  | 'BEAT_PLAN'
  | 'LEAVE'
  | 'ATTENDANCE_CORRECTION'
  | 'CUSTOMER_ONBOARDING'
  | 'ORDER'
  | 'TASK'
  | 'EXPENSE'
  | 'UNPLANNED_VISIT';

export type JsonLogic = { [op: string]: unknown };

export interface ApprovalLevelDef {
  id: string;
  levelNo: number;
  approverType: 'BACK_TRAVERSAL' | 'ROLE' | 'SPECIFIC_USER';
  upLevels: number; // BACK_TRAVERSAL: how many reporting levels above the requester
  roleId?: string;
  userIds?: string[];
  quorum: 'ANY' | 'ALL';
  slaHours: number;
  onSlaBreach: 'REMIND' | 'ESCALATE_NEXT' | 'ESCALATE_ORG_ADMIN';
}

export interface ConditionRow {
  id: string;
  field: string;
  operator: '>' | '>=' | '<' | '<=' | '==' | '!=' | 'in';
  value: string;
}

export interface ApprovalRule {
  id: string;
  name: string;
  requestType: ApprovalRequestType;
  description: string;
  combinator: 'and' | 'or';
  conditions: ConditionRow[]; // builder rows; compiled to JSONLogic
  condition: JsonLogic | null;
  priority: number; // lower number evaluated first
  levels: ApprovalLevelDef[];
  allowDelegation: boolean;
  fallbackToOrgAdmin: boolean;
  isActive: boolean;
  updatedAt: string;
}

export interface KpiDef {
  key: string;
  name: string;
  formula: string;
  unit: '%' | 'count' | 'INR' | 'km' | 'hrs' | 'min' | 'score';
  target?: number;
  version: number;
}
