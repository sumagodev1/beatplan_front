/* Field operations domain — Modules M3–M9, M13 */
import type { ApprovalRequestType, LatLng, PolicyOverride } from './config';

/* ---------------- Employees & devices (M3) ---------------- */
export type EmployeeStatus = 'ACTIVE' | 'INACTIVE' | 'INVITED';

export interface EmployeeHistoryEntry {
  id: string;
  at: string;
  field: 'MANAGER' | 'TERRITORY' | 'ROLE' | 'NODE' | 'STATUS' | 'GRADE' | 'DEVICE';
  from: string;
  to: string;
  by: string;
}

export interface Employee {
  id: string;
  employeeCode: string;
  fullName: string;
  mobile: string;
  email: string;
  designation: string;
  department: string;
  grade: string;
  roleIds: string[];
  orgNodeId: string | null; // primary ORG_REPORTING node (assignments hold the effective-dated truth)
  territoryNodeIds: string[];
  status: EmployeeStatus;
  workMode: 'FIELD' | 'OFFICE' | 'HYBRID';
  shiftId: string;
  city: string;
  joinedOn: string;
  deactivatedOn?: string;
  policyOverride: PolicyOverride;
  language: string;
  quietHours: { enabled: boolean; start: string; end: string };
  customData: Record<string, unknown>;
  history: EmployeeHistoryEntry[];
  leaveBalances: Record<string, number>;
}

export interface Device {
  id: string;
  employeeId: string;
  deviceName: string;
  model: string;
  os: 'ANDROID' | 'IOS';
  osVersion: string;
  appVersion: string;
  boundAt: string;
  lastSeenAt: string;
  /** Device status (PHASE2 contract C1): a wipe is a flag on a revoked device, never a status. */
  status: 'ACTIVE' | 'REVOKED' | 'BLOCKED';
  /** A wipe order is pending: the app deletes its data at the next contact. */
  wipeRequested?: boolean;
  /** When the (simulated) app confirmed the wipe. */
  wipedAt?: string;
  isPrimary: boolean;
  mockLocationDetected: boolean;
  rooted: boolean;
  biometricEnabled: boolean;
  /** P11-C51: what the (simulated) app last reported as not sent yet; missing = an app that does not report it. */
  unsent?: { operations: number; files: number; oldestAt: string | null; reportedAt: string };
}

export interface ImportJob {
  id: string;
  fileName: string;
  at: string;
  by: string;
  totalRows: number;
  created: number;
  updated: number;
  failed: number;
  status: 'COMPLETED' | 'COMPLETED_WITH_ERRORS' | 'FAILED';
}

/* ---------------- Customers (M4) ---------------- */
export type CustomerClass = 'A' | 'B' | 'C';
export type CustomerStatus = 'ACTIVE' | 'PENDING_VERIFICATION' | 'REJECTED' | 'INACTIVE';

export interface Customer {
  id: string;
  code: string;
  name: string;
  type: string;
  category: CustomerClass;
  contactPerson: string;
  phone: string;
  email?: string;
  address: string;
  city: string;
  pincode: string;
  territoryNodeId: string;
  location: LatLng;
  geofenceRadiusM: number;
  status: CustomerStatus;
  ownerUserId: string | null;
  source: 'WEB' | 'MOBILE' | 'IMPORT';
  createdAt: string;
  createdBy: string;
  data: Record<string, unknown>; // tenant-defined dynamic fields
  lastVisitAt?: string;
  duplicateOfId?: string;
  verificationNote?: string;
}

/* ---------------- Beat plans (M5) ---------------- */
export type BeatPlanStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'IN_PROGRESS' | 'COMPLETED';
export type Priority = 'HIGH' | 'MEDIUM' | 'LOW';

export interface BeatStop {
  id: string;
  customerId: string;
  date: string;
  sequence: number;
  windowStart: string;
  windowEnd: string;
  priority: Priority;
  purpose: string;
  status: 'PLANNED' | 'VISITED' | 'MISSED' | 'SKIPPED';
  visitId?: string;
}

export interface TimelineEntry {
  at: string;
  actor: string;
  text: string;
}

export interface BeatPlan {
  id: string;
  code: string;
  name: string;
  employeeId: string;
  period: 'DAILY' | 'WEEKLY' | 'MONTHLY';
  recurrence: 'NONE' | 'WEEKLY' | 'FORTNIGHTLY' | 'MONTHLY';
  startDate: string;
  endDate: string;
  status: BeatPlanStatus;
  stops: BeatStop[];
  createdBy: string;
  createdAt: string;
  submittedAt?: string;
  approvedAt?: string;
  approvalRequestId?: string;
  lockAt?: string;
  notes?: string;
  isTemplate?: boolean;
  history: TimelineEntry[];
}

/* ---------------- Visits (M8) ---------------- */
export type VisitStatus = 'SCHEDULED' | 'IN_PROGRESS' | 'COMPLETED' | 'MISSED' | 'CANCELLED';

export interface Visit {
  id: string;
  code: string;
  customerId: string;
  employeeId: string;
  beatPlanId?: string;
  stopId?: string;
  planned: boolean;
  date: string;
  checkInAt?: string;
  checkOutAt?: string;
  durationMin?: number;
  distanceFromCustomerM?: number;
  withinRadius?: boolean;
  flagged: boolean;
  flagReason?: string;
  status: VisitStatus;
  outcome?: string;
  notes?: string;
  formKey?: string;
  formData?: Record<string, unknown>;
  photos: number;
  signature: boolean;
  documents: number;
  orderValue?: number;
  followUp?: { date: string; note: string; taskId?: string };
  missedReason?: string;
  jointWithUserId?: string;
  location?: LatLng;
  mockLocation?: boolean;
  source: 'MOBILE' | 'WEB';
}

/* ---------------- Tasks (M9) ---------------- */
export type TaskStatus = 'OPEN' | 'ACCEPTED' | 'IN_PROGRESS' | 'SUBMITTED' | 'CLOSED' | 'RETURNED';

export interface TaskCategory {
  id: string;
  name: string;
  evidence: { photo: boolean; gps: boolean; signature: boolean; comment: boolean; formKey?: string };
  slaHours: number;
}

export interface TaskActivity {
  id: string;
  at: string;
  actorId: string;
  type: 'CREATE' | 'STATUS' | 'COMMENT' | 'RETURN' | 'EVIDENCE';
  text: string;
}

export interface Task {
  id: string;
  code: string;
  title: string;
  description: string;
  categoryId: string;
  assigneeId: string;
  groupId?: string; // team assignment fan-out
  createdBy: string;
  priority: Priority | 'URGENT';
  dueDate: string;
  status: TaskStatus;
  link?: { type: 'CUSTOMER' | 'VISIT' | 'BEAT_PLAN' | 'TERRITORY'; id: string; label: string };
  createdAt: string;
  updatedAt: string;
  evidence: { photos: number; gps?: LatLng; signature: boolean; comment?: string };
  activity: TaskActivity[];
}

/* ---------------- Attendance & leave (M7) ---------------- */
export type AttendanceStatus = 'PRESENT' | 'LATE' | 'HALF_DAY' | 'ABSENT' | 'ON_LEAVE' | 'WEEKLY_OFF' | 'HOLIDAY' | 'MISSED_PUNCH';

export interface AttendancePunch {
  at: string;
  location?: LatLng;
  selfie: boolean;
  geofenceOk: boolean;
  distanceM?: number;
  mockDetected?: boolean;
  offline?: boolean;
  source: 'MOBILE' | 'WEB' | 'AUTO' | 'CORRECTION';
}

export interface AttendanceRecord {
  id: string;
  employeeId: string;
  date: string;
  shiftId: string;
  status: AttendanceStatus;
  checkIn?: AttendancePunch;
  checkOut?: AttendancePunch;
  workMinutes?: number;
  lateMinutes?: number;
  earlyMinutes?: number;
  mode: 'FIELD' | 'OFFICE';
  autoCheckout?: boolean;
}

export interface Shift {
  id: string;
  name: string;
  start: string;
  end: string;
  graceMin: number;
  breakMin: number;
  weeklyOffs: number[]; // 0 = Sunday
  appliesTo: 'FIELD' | 'OFFICE' | 'ALL';
}

export interface Holiday {
  id: string;
  date: string;
  name: string;
  type: 'NATIONAL' | 'REGIONAL' | 'OPTIONAL';
}

export interface LeaveType {
  code: string;
  name: string;
  annualQuota: number;
  accrual: 'MONTHLY' | 'YEARLY' | 'NONE';
  carryForward: boolean;
}

export interface LeaveRequest {
  id: string;
  employeeId: string;
  typeCode: string;
  from: string;
  to: string;
  days: number;
  halfDay: boolean;
  reason: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  appliedAt: string;
  approvalRequestId?: string;
}

export interface AttendanceCorrection {
  id: string;
  employeeId: string;
  date: string;
  punchType: 'CHECK_IN' | 'CHECK_OUT' | 'BOTH';
  requestedIn?: string;
  requestedOut?: string;
  reason: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  appliedAt: string;
  approvalRequestId?: string;
}

export interface OfficeLocation {
  id: string;
  name: string;
  location: LatLng;
  radiusM: number;
}

/* ---------------- GPS & live location (M6) ---------------- */
export type LiveStatus = 'LIVE' | 'STALE' | 'OFFLINE' | 'NOT_TRACKING';

export interface LiveLocation {
  employeeId: string;
  lat: number;
  lng: number;
  lastPingAt: string;
  battery: number;
  accuracyM: number;
  speedKmh: number;
  status: LiveStatus;
  mockDetected: boolean;
  gpsEnabled: boolean;
  activity: string;
}

export interface GeofenceEvent {
  id: string;
  employeeId: string;
  type: 'ENTER' | 'EXIT';
  targetType: 'CUSTOMER' | 'TERRITORY' | 'OFFICE';
  targetName: string;
  at: string;
  location: LatLng;
}

export interface TimelinePoint {
  at: string;
  lat: number;
  lng: number;
  kind: 'CHECK_IN' | 'PING' | 'VISIT_START' | 'VISIT_END' | 'IDLE' | 'CHECK_OUT';
  label?: string;
  accuracyM: number;
  filtered: boolean; // dropped by the accuracy/jump filter for distance
}

/* ---------------- Expenses (M13) ---------------- */
export type ExpenseType = 'TA' | 'DA' | 'FUEL' | 'LODGING' | 'CLIENT_MEAL' | 'MISC';

export interface ExpenseItem {
  id: string;
  type: ExpenseType;
  date: string;
  amount: number;
  description: string;
  travelMode?: 'BIKE' | 'CAR' | 'PUBLIC';
  claimedKm?: number;
  gpsKm?: number;
  receipt: boolean;
  receiptName?: string;
  limit?: number;
  violation: boolean;
  violationNote?: string;
}

export type ClaimStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'RETURNED' | 'PAID';

export interface ExpenseClaim {
  id: string;
  claimNo: string;
  employeeId: string;
  title: string;
  periodFrom: string;
  periodTo: string;
  items: ExpenseItem[];
  total: number;
  status: ClaimStatus;
  createdAt: string;
  submittedAt?: string;
  approvalRequestId?: string;
  paidAt?: string;
  exportedAt?: string;
  history: TimelineEntry[];
}

export interface ExpensePolicy {
  grade: string;
  daPerDay: number;
  ratePerKmBike: number;
  ratePerKmCar: number;
  lodgingPerNight: number;
  clientMealCap: number;
  miscCap: number;
  receiptAbove: number;
}

/* ---------------- Approvals (runtime) ---------------- */
export interface ApprovalDecision {
  userId: string;
  decision: 'APPROVED' | 'REJECTED' | 'RETURNED';
  comment?: string;
  at: string;
  onBehalfOf?: string;
}

export interface ApprovalStep {
  levelNo: number;
  label: string;
  approverIds: string[];
  quorum: 'ANY' | 'ALL';
  status: 'WAITING' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'RETURNED' | 'ESCALATED' | 'SKIPPED';
  decisions: ApprovalDecision[];
  dueAt: string;
  resolvedVia: 'BACK_TRAVERSAL' | 'ROLE' | 'USER' | 'FALLBACK';
  nodeName?: string;
  slaHours: number;
  onSlaBreach: 'REMIND' | 'ESCALATE_NEXT' | 'ESCALATE_ORG_ADMIN';
  delegations?: { fromUserId: string; toUserId: string }[];
}

export interface ApprovalRequest {
  id: string;
  code: string;
  type: ApprovalRequestType;
  refId: string;
  title: string;
  summary: string;
  requesterId: string;
  amount?: number;
  context: Record<string, string | number>;
  ruleId?: string;
  ruleName?: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'RETURNED' | 'CANCELLED';
  currentStep: number; // index into steps
  steps: ApprovalStep[];
  createdAt: string;
  updatedAt: string;
  history: TimelineEntry[];
}

export interface Delegation {
  id: string;
  fromUserId: string;
  toUserId: string;
  startsOn: string;
  endsOn: string;
  types: ApprovalRequestType[] | 'ALL';
  reason: string;
  active: boolean;
}

export interface SalesTarget {
  employeeId: string;
  month: string; // YYYY-MM
  target: number;
  achieved: number;
}
