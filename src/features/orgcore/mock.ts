/**
 * In-browser mock of the Phase 7 contract (PHASE7_CONTRACT §1–§5, shapes §11.1–§11.6; ./api for the paths) for
 * VITE_API_MODE=mock: organization settings and profile, calendars / shifts / weekly offs / holidays, the shared import
 * framework (template → upload → validated preview → commit, background jobs, error report, idempotent re-import by
 * key), employee profiles with territories, teams, transfer / deactivate / exit (dependent groups with KEEP / REASSIGN /
 * UNASSIGN, savepoint previews, history, as-of reads), territory boundaries (GeoJSON / KML / drawn, versions, bulk
 * import, point lookup) and geofences, customers (scope, duplicate detection exact + fuzzy, override with a master
 * reason, verification, review queue, bulk reassignment, deactivation impact, assignment history, Customer 360,
 * export) and beats (sequence, effective-dated assignments, impact preview + confirmation, history).
 *
 * Server rules mirrored here (a permissive mock hides bugs): every route needs its permission set (./perms) on the
 * WEB channel; writes carry `version` (409 CONFLICT VERSION_CONFLICT) and `reason` where the contract says so;
 * required custom fields are enforced with the shared form engine. State per organization lives in localStorage
 * (`mockOrgCore.v3`), seeded from the sample workspace of a sample organization.
 */
import { ApiError, mockCursorPage, mockPage, type MockRequest, type MockServer } from '@/api';
import { assertChangedYear, MOCK_YEAR_RANGE, outOfYearRange } from '@/api/mockDateRange';
import { loadJSON, saveJSON } from '@/store/persist';
import { mockActiveDevices, mockDeviceLimitOf, mockPhoneDevices, setMockMeFormats } from '@/auth/mock/mockAuth';
import { usePlatform } from '@/store/platform';
import { ensureWorkspace } from '@/store/workspaces';
import { uuid } from '@/lib/utils';
import { addDays, orgDayOf } from '@/lib/time';
import { mockAddTenantUser, mockEnabledModules, mockModuleCatalogue, mockSubscriptionActive, mockSubscriptionModules, mockTenantRecord, setMockOrgModulesOff, mockTenantUsers, mockUpdateTenantRecord, mockUpdateTenantUser } from '@/features/platform/mock';
import { addMockNavRows, authzOf, mockAppendAudit, mockMergeOrgPolicy, mockOrgPolicyDoc, mockOrgPolicyValues, mockRolesOf, mockVisibleUsers } from '@/features/rbac/mock';
import { SEED_POLICY_FIELDS } from '@/features/rbac/seed';
import type { SeedNavItem } from '@/features/rbac/seed';
import { mockEndPlacements, mockPrimaryNodeOf, mockSetNodeBoundary, mockSubtreeNodeIds, mockTransferPlacement, mockTreeNodes, setMockTerritoryWorkHook } from '@/features/hierarchy/mock';
import { mockCustomFieldSchema, mockMasterCodes, mockMasterValues, mockStudioState } from '@/features/studio/mock';
import { REPORTING_TREE, TERRITORY_TREE } from '@/features/hierarchy/schemas';
import { validate as validateForm } from '@/features/forms/engine';
import { csvObjects, toCsv } from '@/features/studio/csv';
import { PERMS7, IMPORT_KINDS, IMPORT_PERM, type ImportKind, type Perm7 } from './perms';
import { areaKm2, bboxOf, checkGeometry, DEFAULT_MAX_VERTICES, DEFAULT_NAME_THRESHOLD, FUZZY_RADIUS_M, haversineM, nameSimilarity, normCode, normPhone, normTaxId, outerRings, parseBoundaryFile, pointInGeometry, polygonFromPoints, vertexCount } from './geo';
import { formatIdPattern, idPatternValid } from './idPattern';
import { HANDED_OVER, reasonOf as storedReason } from '@/features/handover/systemReason';
import { DATE_FORMATS, GEOFENCE_RADIUS_M, TIME_FORMATS, WEEKDAYS, type Geometry, type HistoryRow, type ImportRow, type ImportStatus, type Labels, type Weekday } from './schemas';

const KEY = 'mockOrgCore.v3';
const BACKGROUND_ROWS = 500;
const MAX_IMPORT_ROWS = 50_000;
const TEMPLATE_VERSION = 1;

/* ---------------- navigation (§11.1; until the vendored seed carries the rows) ---------------- */
const navRow = (key: string, parentKey: string, en: string, hi: string, mr: string, icon: string, route: string, order: number, perms: readonly string[], moduleKey: string | null = null) =>
  ({ key, surface: 'WEB_ORG', parentKey, labels: { en, hi, mr }, icon, route, order, permissionKeys: [...perms], moduleKey, gateKey: null }) as unknown as SeedNavItem;
const P7_NAV_ROWS: SeedNavItem[] = [
  navRow('org-geofences', 'org.customers', 'Geofences', 'जियोफ़ेंस', 'जिओफेन्स', 'CircleDot', '/org/territories/geofences', 40, PERMS7.geofenceView),
  navRow('org-customer-verification', 'org.customers', 'Customer verification', 'ग्राहक सत्यापन', 'ग्राहक पडताळणी', 'BadgeCheck', '/org/customers/verification', 50, PERMS7.customerVerify, 'customers'),
  navRow('org-customer-duplicates', 'org.customers', 'Duplicate review', 'डुप्लिकेट समीक्षा', 'प्रत पुनरावलोकन', 'Copy', '/org/customers/duplicates', 60, PERMS7.customerDuplicateReview, 'customers'),
  navRow('org-beats', 'org.customers', 'Beats', 'बीट', 'बीट', 'Route', '/org/beats', 70, PERMS7.beatView, 'beat_planning'),
  navRow('org-teams', 'org.people', 'Teams', 'टीमें', 'टीम', 'UsersRound', '/org/teams', 15, PERMS7.teamView),
  navRow('org-imports', 'org.people', 'Bulk import', 'बल्क इम्पोर्ट', 'एकत्रित आयात', 'Upload', '/org/imports', 16, [...new Set(IMPORT_KINDS.flatMap((k) => PERMS7[IMPORT_PERM[k]]))]),
  navRow('org-calendars', 'org.admin', 'Calendars, shifts & holidays', 'कैलेंडर, शिफ्ट और छुट्टियाँ', 'दिनदर्शिका, शिफ्ट आणि सुट्ट्या', 'CalendarDays', '/org/settings/calendars', 25, PERMS7.calendarView),
];

/* ---------------- state ---------------- */
interface MSettings {
  languages: ('en' | 'hi' | 'mr')[];
  defaultLanguage: 'en' | 'hi' | 'mr';
  currency: string;
  dateFormat: string;
  timeFormat: string;
  distanceUnit: 'KM' | 'MI';
  weekStart: number;
  workingDays: number[];
  privacyText: Labels;
  planning: { daysAhead: number; lockTime: string; sameDayChange: 'ALLOWED' | 'APPROVAL' | 'BLOCKED' };
  employeeId: { enabled: boolean; pattern: string; prefix: string | null; reset: 'NEVER' | 'YEARLY' | 'MONTHLY' };
  customerCode: { enabled: boolean; pattern: string; prefix: string | null; reset: 'NEVER' | 'YEARLY' | 'MONTHLY' };
  /** §11.8.6 beat code numbering (same shape as customerCode). */
  beatCode: { enabled: boolean; pattern: string; prefix: string | null; reset: 'NEVER' | 'YEARLY' | 'MONTHLY' };
  geo: { maxVertices: number };
  version: number;
  updatedAt: string | null;
  /** Internal (customer policy; §4 module) — not part of the OrgSettings response. */
  verificationRequired: boolean;
  duplicateNameThreshold: number;
}
interface MShift {
  id: string;
  calendarId: string;
  code: string;
  name: string;
  labels: Labels;
  startTime: string;
  endTime: string;
  graceMinutes: number;
  breakMinutes: number;
  isDefault: boolean;
  active: boolean;
  version: number;
  deleted?: boolean;
}
interface MCalendar {
  id: string;
  code: string;
  name: string;
  labels: Labels;
  isDefault: boolean;
  active: boolean;
  shifts: MShift[];
  weeklyOffs: { weekday: number; weeks: number[]; halfDay: boolean }[];
  version: number;
  updatedAt: string;
  deleted?: boolean;
}
interface MHoliday {
  id: string;
  date: string;
  name: string;
  labels: Labels;
  typeCode: string;
  optional: boolean;
  calendarId: string | null;
  territoryNodeId: string | null;
  version: number;
  deleted?: boolean;
}
interface MJob {
  id: string;
  kind: ImportKind;
  status: ImportStatus;
  mode: 'PREVIEW' | 'COMMIT';
  format: 'CSV' | 'XLSX';
  fileName: string;
  fileHash: string;
  partial: boolean;
  rows: ImportRow[];
  error: string | null;
  /** ms epoch when the current stage started (validation or import) — the mock finishes a stage ~stageMs later. */
  stageAt: number | null;
  createdAt: string;
  startedAt: string | null;
  validatedAt: string | null;
  finishedAt: string | null;
  createdBy: { id: string; name: string };
  /** §11.8.2: who committed the job (null until committed). */
  committedBy?: { id: string; name: string } | null;
}
interface MProfile {
  departmentCode: string | null;
  designationCode: string | null;
  gradeCode: string | null;
  employmentTypeCode: string | null;
  joiningDate: string | null;
  calendarId: string | null;
  customData: Record<string, unknown>;
  profileConfirmedAt: string | null;
  /** §11.2 ProfileCorrection asked from the mobile profile. */
  correction?: { fields: string[]; note: string | null; requestedAt: string; status: 'OPEN' | 'RESOLVED'; resolvedAt: string | null; resolvedBy: string | null; resolution: string | null } | null;
  version: number;
}
type MHist = HistoryRow & { subjectId: string };
interface MEmpTerritory {
  id: string;
  userId: string;
  nodeId: string;
  isPrimary: boolean;
  effectiveFrom: string;
  effectiveTo: string | null;
}
interface MTeam {
  id: string;
  code: string;
  name: string;
  leadUserId: string | null;
  territoryNodeId?: string | null;
  labels?: Record<string, string>;
  active: boolean;
  version: number;
}
interface MMember {
  id: string;
  teamId: string;
  userId: string;
  isPrimary?: boolean;
  effectiveFrom: string;
  effectiveTo: string | null;
}
interface MGeofence {
  id: string;
  code: string;
  name: string;
  shape: 'CIRCLE' | 'POLYGON';
  centerLat: number | null;
  centerLng: number | null;
  radiusM: number | null;
  geometry: Geometry | null;
  customerId: string | null;
  territoryNodeId: string | null;
  active: boolean;
  version: number;
  updatedAt: string;
  deleted?: boolean;
}
interface MContact {
  id: string;
  name: string;
  designation: string | null;
  phone: string | null;
  email: string | null;
  isPrimary: boolean;
}
interface MCustomer {
  id: string;
  code: string;
  name: string;
  type: string | null;
  category: string | null;
  customerClass: string | null;
  priority: string | null;
  visitFrequency: string | null;
  visitEveryDays: number | null;
  parentCustomerId: string | null;
  territoryNodeId: string | null;
  assignedUserId: string | null;
  /** customer_status code (metadata.active says whether it counts as active). */
  status: string;
  /** customer_verification state (PENDING_VERIFICATION | VERIFIED | REJECTED) or null = not required. */
  verificationStatus: string | null;
  phone: string | null;
  email: string | null;
  taxId: string | null;
  address: string | null;
  addressLine2: string | null;
  city: string | null;
  district: string | null;
  state: string | null;
  pinCode: string | null;
  lat: number | null;
  lng: number | null;
  locationAccuracyM: number | null;
  locationCapturedAt: string | null;
  source: 'WEB' | 'MOBILE' | 'IMPORT' | 'SYSTEM';
  contacts: MContact[];
  customData: Record<string, unknown>;
  version: number;
  createdAt: string;
  updatedAt: string;
  deleted?: boolean;
}
/** customer_assignments: who / which territory held the customer, effective-dated (validTo inclusive). */
interface MCustomerAssign {
  id: string;
  customerId: string;
  userId: string | null;
  territoryNodeId: string | null;
  validFrom: string;
  validTo: string | null;
  reason: string | null;
}
interface MCustomerHist {
  id: string;
  customerId: string;
  at: string;
  version: number;
  action: 'CREATED' | 'UPDATED' | 'REASSIGNED' | 'DEACTIVATED' | 'ACTIVATED' | 'VERIFIED' | 'REJECTED' | 'DELETED';
  changes: { field: string; from: unknown; to: unknown }[];
  reason: string | null;
  source: string;
  actorUserId: string | null;
}
interface MDup {
  id: string;
  customerId: string;
  candidateId: string;
  matchedOn: string[];
  score: number | null;
  distanceM: number | null;
  overrideReasonCode: string | null;
  remark: string | null;
  source: string;
  status: 'OPEN' | 'NOT_DUPLICATE' | 'RESOLVED';
  resolution: string | null;
  deactivatedId: string | null;
  resolutionReason: string | null;
  createdAt: string;
  createdBy: string | null;
  resolvedAt: string | null;
}
interface MVisit {
  id: string;
  customerId: string;
  date: string;
  status: string;
  employeeId: string | null;
  outcome: string | null;
  beatId: string | null;
}
interface MBeat {
  id: string;
  code: string;
  name: string;
  labels: Labels;
  description: string | null;
  territoryNodeId: string | null;
  preferredDays: Weekday[];
  frequencyCode: string | null;
  priorityCode: string | null;
  active: boolean;
  createdBy: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}
interface MBeatCustomer {
  beatId: string;
  customerId: string;
  sequence: number;
}
interface MBeatAssign {
  id: string;
  beatId: string;
  kind: 'USER' | 'TEAM';
  targetId: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  reason: string | null;
}
interface MBeatHist {
  id: string;
  beatId: string;
  at: string;
  version: number;
  action: 'CREATED' | 'UPDATED' | 'CUSTOMERS_CHANGED' | 'ASSIGNED' | 'UNASSIGNED' | 'REASSIGNED' | 'DEACTIVATED' | 'ACTIVATED' | 'IMPORTED';
  changes: Record<string, unknown>;
  reason: string | null;
  actorUserId: string | null;
}
interface MBoundary {
  geometry: Geometry;
  source: 'GEOJSON' | 'KML' | 'DRAWN';
  version: number;
  updatedAt: string;
}
interface MBoundaryHist {
  id: string;
  nodeId: string;
  version: number;
  action: 'SAVED' | 'REMOVED';
  vertexCount: number | null;
  reason: string | null;
  actorUserId: string | null;
  at: string;
  geometry: Geometry | null;
}
type MoveSnap = { status: string; reporting: { nodeId: string; code: string; name: string } | null; territories: { nodeId: string; code: string; name: string; isPrimary: boolean }[]; team: { id: string; name: string } | null; calendarId: string | null };
/** employee_status_history + employee_transfer_history (§11.3). */
interface MEmpHist {
  id: string;
  userId: string;
  type: 'STATUS' | 'TRANSFER' | 'EXIT';
  at: string;
  effectiveOn: string;
  actorUserId: string | null;
  reason: string | null;
  fromStatus: string | null;
  toStatus: string | null;
  before: MoveSnap | null;
  after: MoveSnap | null;
  reassignments: { group: string; mode: string; toUserId: string | null; count: number }[] | null;
}
export interface TOrg {
  settings: MSettings;
  calendars: MCalendar[];
  holidays: MHoliday[];
  jobs: MJob[];
  profiles: Record<string, MProfile>;
  history: MHist[];
  empTerritories: MEmpTerritory[];
  teams: MTeam[];
  members: MMember[];
  boundaries: Record<string, MBoundary>;
  boundaryHistory: MBoundaryHist[];
  geofences: MGeofence[];
  customers: MCustomer[];
  customerHistory: MCustomerHist[];
  customerAssignments: MCustomerAssign[];
  duplicates: MDup[];
  visits: MVisit[];
  beats: MBeat[];
  beatCustomers: MBeatCustomer[];
  beatAssignments: MBeatAssign[];
  beatHistory: MBeatHist[];
  employeeHistory: MEmpHist[];
  /** §11.9.6 append-only customer notes (optional: older saved states lack it). */
  notes?: { id: string; customerId: string; text: string; authorId: string; createdAt: string }[];
  /** §11.9.2 tenant_module_settings: the organization's own switch per module (absent = on). */
  modules?: Record<string, { orgEnabled: boolean; version: number; reason: string | null; updatedAt: string | null; updatedBy: string | null }>;
  /** §11.9.1 closed role periods recorded by the mock (exit); open periods come from the current roles. */
  roleHistory?: { id: string; userId: string; roleId: string; key: string; name: string; validFrom: string; validTo: string | null; source: string; reason: string | null; actorId: string | null; endedSource: string | null; endedReason: string | null; endedBy: string | null }[];
  /** §11.4 organization profile fields the platform tenant record does not hold. */
  orgProfile: { taxId: string | null; website: string | null; version: number };
  /** Idempotency-Key replay: key → the first answer. */
  ops: Record<string, unknown>;
  calendarAssignments: { id: string; userId: string; calendarId: string; effectiveFrom: string; effectiveTo: string | null }[];
  /** Import idempotency: kind:key → fingerprint of the last imported row (UNCHANGED on an identical re-import). */
  importSeen: Record<string, { fp: string; entityId: string }>;
  seq: Record<string, number>;
}
interface MockState {
  tenants: Record<string, TOrg>;
}

let state: MockState = { tenants: {} };
let persist = true;
const save = () => {
  if (persist) saveJSON(KEY, state);
};
let nowFn: () => Date = () => new Date();
/** Test hook: the mock's clock. */
export function setMockOrgCoreNow(fn: (() => Date) | null) {
  nowFn = fn ?? (() => new Date());
}
export function mockOrgCoreState(): MockState {
  return state;
}
const nowIso = () => nowFn().toISOString();
const today = () => orgDayOf(nowFn());
/** The organization's day of an instant (filters, due days, file names), like the server — never its UTC date. */
const dayOf = (iso: string) => orgDayOf(new Date(iso));
const err = (code: string, message: string, status: number, details?: unknown) => new ApiError({ code, message, status, details });
const invalid = (path: string, message: string, code?: string) => err('VALIDATION_FAILED', 'Invalid request', 400, [{ path, message, ...(code ? { code } : {}) }]);
const notFound = (what: string) => err('NOT_FOUND', `${what} not found`, 404);
const body = (req: MockRequest) => (req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {});
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const nstr = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const CODE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;
const reasonOf = (b: Record<string, unknown>) => {
  const r = str(b.reason);
  if (!r) throw invalid('reason', 'A reason is required');
  if (r.length > 500) throw invalid('reason', 'At most 500 characters');
  return r;
};
const checkVersion = (b: Record<string, unknown>, current: number) => {
  if (typeof b.version !== 'number') throw invalid('version', 'Required');
  if (b.version !== current) throw err('CONFLICT', 'Someone else changed this in the meantime. Reload and try again.', 409, { reason: 'VERSION_CONFLICT', currentVersion: current });
};
/** A real calendar date (2026-02-30 is refused). */
const isRealDate = (d: string) => DATE_RE.test(d) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
const dateOf = (v: unknown, path: string) => {
  const d = str(v);
  if (!isRealDate(d)) throw invalid(path, 'A date (YYYY-MM-DD) is required');
  return d;
};
const validOn = (r: { effectiveFrom: string; effectiveTo: string | null }, d: string) => r.effectiveFrom <= d && (r.effectiveTo === null || r.effectiveTo >= d);
const fnv = (s: string) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
};

/* ---------------- master codes (studio mock) ---------------- */
function masterCodes(tenantId: string, listKey: string): Set<string> {
  return mockMasterCodes(tenantId, listKey);
}
/** A master code field: null / empty clears; an unknown code is refused (400 with the path). */
function masterCode(tenantId: string, listKey: string, v: unknown, path: string): string | null {
  const c = nstr(v);
  if (c === null) return null;
  const codes = masterCodes(tenantId, listKey);
  if (!codes.has(c)) throw invalid(path, `Unknown ${listKey} code ${c}`, 'UNKNOWN_MASTER_CODE');
  return c;
}

/* ---------------- seed ---------------- */
const DEFAULT_SETTINGS = (): MSettings => ({
  languages: ['en', 'hi', 'mr'],
  defaultLanguage: 'en',
  currency: 'INR',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: 'hh:mm A',
  distanceUnit: 'KM',
  weekStart: 1,
  workingDays: [1, 2, 3, 4, 5, 6],
  privacyText: {},
  planning: { daysAhead: 7, lockTime: '09:00', sameDayChange: 'APPROVAL' },
  employeeId: { enabled: true, pattern: '{PREFIX}{SEQ:4}', prefix: 'EMP', reset: 'NEVER' },
  customerCode: { enabled: true, pattern: '{PREFIX}-{SEQ:5}', prefix: 'CUS', reset: 'NEVER' },
  beatCode: { enabled: true, pattern: '{PREFIX}-{SEQ:4}', prefix: 'BEAT', reset: 'NEVER' },
  geo: { maxVertices: DEFAULT_MAX_VERTICES },
  version: 0,
  updatedAt: null,
  verificationRequired: true,
  duplicateNameThreshold: 0.8,
});

function circlePolygon(lat: number, lng: number, radiusM: number, sides = 16): Geometry {
  const pts = Array.from({ length: sides }, (_, i) => {
    const a = (2 * Math.PI * i) / sides;
    return { lat: lat + (radiusM / 111_320) * Math.cos(a), lng: lng + (radiusM / (111_320 * Math.cos((lat * Math.PI) / 180))) * Math.sin(a) };
  });
  return polygonFromPoints(pts);
}

function seedTenant(tenantId: string): TOrg {
  const at = nowIso();
  const day = today();
  const t: TOrg = {
    settings: DEFAULT_SETTINGS(),
    calendars: [],
    holidays: [],
    jobs: [],
    profiles: {},
    history: [],
    empTerritories: [],
    teams: [],
    members: [],
    boundaries: {},
    boundaryHistory: [],
    geofences: [],
    customers: [],
    customerHistory: [],
    customerAssignments: [],
    duplicates: [],
    visits: [],
    beats: [],
    beatCustomers: [],
    beatAssignments: [],
    beatHistory: [],
    employeeHistory: [],
    orgProfile: { taxId: null, website: null, version: 1 },
    ops: {},
    calendarAssignments: [],
    importSeen: {},
    seq: {},
  };
  const calId = uuid();
  const cal: MCalendar = {
    id: calId,
    code: 'GENERAL',
    name: 'General',
    labels: { en: 'General' },
    isDefault: true,
    active: true,
    shifts: [{ id: uuid(), calendarId: calId, code: 'GENERAL', name: 'General', labels: { en: 'General' }, startTime: '09:30', endTime: '18:30', graceMinutes: 15, breakMinutes: 60, isDefault: true, active: true, version: 1 }],
    weeklyOffs: [{ weekday: 7, weeks: [], halfDay: false }],
    version: 1,
    updatedAt: at,
  };
  t.calendars.push(cal);
  const year = day.slice(0, 4);
  for (const [md, name, type] of [
    ['01-26', 'Republic Day', 'NATIONAL'],
    ['08-15', 'Independence Day', 'NATIONAL'],
    ['10-02', 'Gandhi Jayanti', 'NATIONAL'],
  ] as const)
    t.holidays.push({ id: uuid(), date: `${year}-${md}`, name, labels: { en: name }, typeCode: type, optional: false, calendarId: null, territoryNodeId: null, version: 1 });
  const sample = usePlatform.getState().tenants.find((x) => x.id === tenantId);
  if (!sample?.workspaceProfile) return t;
  const ws = ensureWorkspace(tenantId);
  const terrNodes = new Set(mockTreeNodes(tenantId, TERRITORY_TREE).map((n) => n.id));
  for (const n of ws.nodes) {
    if (!n.boundary || !terrNodes.has(n.id)) continue;
    const geometry = n.boundary.type === 'POLYGON' ? polygonFromPoints(n.boundary.points.map(([lat, lng]) => ({ lat, lng }))) : circlePolygon(n.boundary.center[0], n.boundary.center[1], n.boundary.radiusM);
    t.boundaries[n.id] = { geometry, source: 'DRAWN', version: 1, updatedAt: at };
  }
  const deptCodes: Record<string, string> = { sales: 'SALES', marketing: 'MARKETING', operations: 'OPERATIONS', service: 'SERVICE', finance: 'FINANCE', hr: 'HR' };
  for (const e of ws.employees) {
    t.profiles[e.id] = { departmentCode: deptCodes[(e.department ?? '').toLowerCase()] ?? null, designationCode: null, gradeCode: null, employmentTypeCode: 'PERMANENT', joiningDate: e.joinedOn ?? null, calendarId: null, customData: {}, profileConfirmedAt: null, version: 1 };
    (e.territoryNodeIds ?? [])
      .filter((id) => terrNodes.has(id))
      .forEach((nodeId, i) => t.empTerritories.push({ id: uuid(), userId: e.id, nodeId, isPrimary: i === 0, effectiveFrom: e.joinedOn ?? '2020-01-01', effectiveTo: null }));
  }
  const users = new Set(mockTenantUsers(tenantId).map((u) => u.id));
  for (const c of ws.customers.slice(0, 600)) {
    const x: MCustomer = {
      id: c.id,
      code: c.code,
      name: c.name,
      type: null,
      category: c.category ?? null,
      customerClass: c.category ?? null,
      priority: c.category === 'A' ? 'HIGH' : c.category === 'B' ? 'MEDIUM' : 'LOW',
      visitFrequency: c.category === 'A' ? 'WEEKLY' : c.category === 'B' ? 'FORTNIGHTLY' : 'MONTHLY',
      visitEveryDays: null,
      parentCustomerId: null,
      territoryNodeId: terrNodes.has(c.territoryNodeId) ? c.territoryNodeId : null,
      assignedUserId: c.ownerUserId && users.has(c.ownerUserId) ? c.ownerUserId : null,
      status: c.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
      verificationStatus: c.status === 'PENDING_VERIFICATION' ? 'PENDING_VERIFICATION' : 'VERIFIED',
      phone: c.phone || null,
      email: c.email ?? null,
      taxId: null,
      address: c.address || null,
      addressLine2: null,
      city: c.city || null,
      district: null,
      state: null,
      pinCode: c.pincode || null,
      lat: c.location?.lat ?? null,
      lng: c.location?.lng ?? null,
      locationAccuracyM: c.location ? 12 : null,
      locationCapturedAt: c.location ? (c.createdAt ?? at) : null,
      source: 'WEB',
      contacts: c.contactPerson ? [{ id: uuid(), name: c.contactPerson, designation: 'Owner', phone: c.phone || null, email: c.email ?? null, isPrimary: true }] : [],
      customData: { ...(c.data ?? {}) },
      version: 1,
      createdAt: c.createdAt ?? at,
      updatedAt: c.createdAt ?? at,
    };
    t.customers.push(x);
    if (x.assignedUserId || x.territoryNodeId) t.customerAssignments.push({ id: uuid(), customerId: x.id, userId: x.assignedUserId, territoryNodeId: x.territoryNodeId, validFrom: (x.createdAt ?? at).slice(0, 10), validTo: null, reason: null });
  }
  const custIds = new Set(t.customers.map((c) => c.id));
  for (const v of ws.visits.slice(-1500)) {
    if (!custIds.has(v.customerId)) continue;
    t.visits.push({ id: v.id, customerId: v.customerId, date: v.date, status: String((v as { status?: string }).status ?? 'COMPLETED'), employeeId: v.employeeId, outcome: (v as { outcome?: string }).outcome ?? null, beatId: null });
  }
  // Beats: up to six territory nodes with customers, sequenced west → east, assigned to the customers' owner.
  const byNode = new Map<string, MCustomer[]>();
  for (const c of t.customers) if (c.territoryNodeId && c.status === 'ACTIVE') byNode.set(c.territoryNodeId, [...(byNode.get(c.territoryNodeId) ?? []), c]);
  const nodeNames = new Map(mockTreeNodes(tenantId, TERRITORY_TREE).map((n) => [n.id, n.name]));
  [...byNode.entries()]
    .filter(([, cs]) => cs.length >= 3)
    .slice(0, 6)
    .forEach(([nodeId, cs], i) => {
      const days: Weekday[] = [WEEKDAYS[i % 6]];
      const name = `${nodeNames.get(nodeId) ?? 'Beat'} ${days[0]}`;
      const b: MBeat = { id: uuid(), code: `BEAT-${String(i + 1).padStart(4, '0')}`, name, labels: { en: name }, description: null, territoryNodeId: nodeId, preferredDays: days, frequencyCode: 'WEEKLY', priorityCode: 'MEDIUM', active: true, createdBy: null, version: 1, createdAt: at, updatedAt: at };
      t.beats.push(b);
      const members = [...cs].sort((a, z) => (a.lng ?? 0) - (z.lng ?? 0)).slice(0, 12);
      members.forEach((c, k) => t.beatCustomers.push({ beatId: b.id, customerId: c.id, sequence: k + 1 }));
      const owner = members.find((c) => c.assignedUserId)?.assignedUserId ?? null;
      if (owner) t.beatAssignments.push({ id: uuid(), beatId: b.id, kind: 'USER', targetId: owner, effectiveFrom: '2020-01-01', effectiveTo: null, reason: null });
      t.beatHistory.push({ id: uuid(), beatId: b.id, at, version: 1, action: 'CREATED', changes: { name: b.name, customers: members.length }, reason: null, actorUserId: null });
      for (const d of nextDays(day, days, 2)) for (const c of members) t.visits.push({ id: uuid(), customerId: c.id, date: d, status: 'PLANNED', employeeId: owner, outcome: null, beatId: b.id });
    });
  t.seq.customer = t.customers.length;
  t.seq.beat = t.beats.length;
  t.seq.employee = ws.employees.length;
  return t;
}

/** The next `count` dates on or after tomorrow that fall on one of `days`. */
function nextDays(from: string, days: readonly Weekday[], count: number): string[] {
  const out: string[] = [];
  for (let i = 1; out.length < count && i < 60; i++) {
    const d = addDays(from, i);
    const wd = WEEKDAYS[(new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7];
    if (days.includes(wd)) out.push(d);
  }
  return out;
}

type CustomerExport = { count: number; csv: () => string; rows: () => (MCustomer & { territoryName: string | null })[] };
let customerExportHook: ((tenantId: string, userId: string, q: URLSearchParams) => CustomerExport) | null = null;
/** Phase 11 (W4): the customers a person may export with these list filters (the direct export's rows and file). */
export function mockCustomerExport(tenantId: string, userId: string, q: URLSearchParams): CustomerExport {
  return customerExportHook ? customerExportHook(tenantId, userId, q) : { count: 0, csv: () => '', rows: () => [] };
}

/** Phase 8: the organization's org-core state (seeded on first use) — plans read customers, beats and calendars. */
export function mockOrgCoreTenant(tenantId: string): TOrg {
  return tenant(tenantId);
}

function tenant(tenantId: string): TOrg {
  if (!state.tenants[tenantId]) {
    state.tenants[tenantId] = seedTenant(tenantId);
    save();
  }
  return state.tenants[tenantId];
}

/* ---------------- authorization ---------------- */
export interface OrgCoreMockAuth {
  tenantCaller(req: MockRequest): { tenantId: string; userId: string; viaToken: boolean };
}
interface Caller {
  tenantId: string;
  userId: string;
  t: TOrg;
  perms: Set<string>;
  name: string | null;
}

/* ---------------- install ---------------- */
export function installOrgCoreMock(server: MockServer, auth: OrgCoreMockAuth, options: { persist?: boolean } = {}) {
  persist = options.persist ?? true;
  state = (persist && loadJSON<MockState>(KEY)) || { tenants: {} };
  addMockNavRows(P7_NAV_ROWS);
  // Phase 8 review M7: every signed-in user reads the organization's display formats on /auth/me.
  setMockMeFormats((tenantId) => {
    const st = tenant(tenantId).settings;
    const tz = (usePlatform.getState().tenants.find((x) => x.id === tenantId) as { timezone?: string } | undefined)?.timezone;
    const f: Record<string, unknown> = { dateFormat: st.dateFormat, timeFormat: st.timeFormat, distanceUnit: st.distanceUnit, language: st.defaultLanguage, locale: st.defaultLanguage, weekStart: st.weekStart };
    if (st.currency) f.currency = st.currency;
    if (tz) f.timezone = tz;
    return f;
  });

  const userName = (tenantId: string, id: string | null | undefined) => (id ? (mockTenantUsers(tenantId).find((u) => u.id === id)?.name ?? null) : null);
  /** §11.8.1 duplicate-check probe limit (backend defaults: 30 calls per 60 s). */
  const PROBE_MAX = 30;
  const PROBE_TTL_MS = 60_000;
  const probeHits = new Map<string, number[]>();
  const need = (req: MockRequest, ...sets: Perm7[]): Caller => {
    const c = auth.tenantCaller(req);
    const perms = new Set(authzOf(c.tenantId, c.userId).permissions);
    const keys = sets.flatMap((s) => PERMS7[s]);
    if (!keys.some((k) => perms.has(k))) throw err('FORBIDDEN', 'You do not have access to this function', 403, { permission: keys[0] });
    return { tenantId: c.tenantId, userId: c.userId, t: tenant(c.tenantId), perms, name: userName(c.tenantId, c.userId) };
  };
  const has = (c: Caller, s: Perm7) => PERMS7[s].some((k) => c.perms.has(k));
  const audit = (c: Caller, action: string, entity: string, entityId: string | null, reason: string | null, after?: unknown, before?: unknown, metadata?: unknown) =>
    mockAppendAudit(c.tenantId, { action, entity, entityId, actorUserId: c.userId, actorName: c.name, reason, after: after ?? null, before: before ?? null, metadata });
  const hist = (list: MHist[], c: Caller, subjectId: string, action: string, extra: Partial<HistoryRow> = {}) =>
    list.push({ id: uuid(), subjectId, at: nowIso(), action, fromValue: null, toValue: null, effectiveDate: null, reason: null, actorName: c.name, details: null, ...extra });
  const nodeIndex = (tenantId: string) => new Map(mockTreeNodes(tenantId, TERRITORY_TREE).map((n) => [n.id, n]));
  const reportingIndex = (tenantId: string) => new Map(mockTreeNodes(tenantId, REPORTING_TREE).map((n) => [n.id, n]));
  const nextSeq = (t: TOrg, k: string) => (t.seq[k] = (t.seq[k] ?? 0) + 1);

  /** Custom fields (§2 / §4): the published schema of the target validates `customData` (400 with `customData.` paths). */
  const checkCustom = (tenantId: string, target: 'user' | 'customer', data: unknown): Record<string, unknown> => {
    const values = data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
    const schema = mockCustomFieldSchema(tenantId, target);
    if (!schema) return values;
    const errors = validateForm(schema, values, {});
    if (errors.length) throw err('VALIDATION_FAILED', 'Invalid request', 400, errors.map((e) => ({ path: `customData.${e.path}`, code: e.code, params: e.params, message: e.code })));
    return values;
  };

  /* ---------- §1 / §11.1 organization settings ---------- */
  const tenantTz = (tenantId: string) => (usePlatform.getState().tenants.find((x) => x.id === tenantId) as { timezone?: string } | undefined)?.timezone ?? 'Asia/Kolkata';
  const settingsDto = (c: Pick<Caller, 't' | 'tenantId'>) => {
    const { verificationRequired: _v, duplicateNameThreshold: _d, ...rest } = c.t.settings;
    void _v;
    void _d;
    return { timezone: tenantTz(c.tenantId), ...structuredClone(rest) };
  };
  const LANGS = ['en', 'hi', 'mr'] as const;
  const isoDay = (v: unknown, path: string) => {
    if (!Number.isInteger(v) || (v as number) < 1 || (v as number) > 7) throw invalid(path, 'ISO weekday 1–7');
    return v as number;
  };
  const labelsOf = (v: unknown, path = 'labels'): Labels => {
    if (v === undefined || v === null) return {};
    if (typeof v !== 'object' || Array.isArray(v)) throw invalid(path, 'An object {en, hi, mr}');
    const out: Labels = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (!(LANGS as readonly string[]).includes(k)) throw invalid(`${path}.${k}`, 'Unknown language');
      if (typeof x === 'string' && x.trim()) out[k as 'en'] = x.trim();
    }
    return out;
  };
  // §11.7.6: a TERRITORY REMOVE_LEVEL / COLLAPSE moves customers (assignment row + REASSIGNED history) and beats
  // (version bump + UPDATED history) of the removed nodes to the rule's node; the preview only counts them.
  setMockTerritoryWorkHook((tenantId, moves, apply, reason) => {
    const t = tenant(tenantId);
    const custs = t.customers.filter((x) => !x.deleted && x.territoryNodeId !== null && x.territoryNodeId in moves);
    const beats = t.beats.filter((x) => x.territoryNodeId !== null && x.territoryNodeId in moves);
    if (apply) {
      const at = nowIso();
      const day = today();
      for (const x of custs) {
        const from = x.territoryNodeId;
        x.territoryNodeId = moves[from!] ?? null;
        x.version++;
        x.updatedAt = at;
        for (const a of t.customerAssignments.filter((y) => y.customerId === x.id && y.validTo === null)) a.validTo = a.validFrom >= day ? a.validFrom : addDays(day, -1);
        if (x.assignedUserId || x.territoryNodeId) t.customerAssignments.push({ id: uuid(), customerId: x.id, userId: x.assignedUserId, territoryNodeId: x.territoryNodeId, validFrom: day, validTo: null, reason });
        t.customerHistory.push({ id: uuid(), customerId: x.id, at, version: x.version, action: 'REASSIGNED', changes: [{ field: 'territoryNodeId', from, to: x.territoryNodeId }], reason, source: 'SYSTEM', actorUserId: null });
      }
      for (const b of beats) {
        const from = b.territoryNodeId;
        b.territoryNodeId = moves[from!] ?? null;
        b.version++;
        b.updatedAt = at;
        t.beatHistory.push({ id: uuid(), beatId: b.id, at, version: b.version, action: 'UPDATED', changes: { territoryNodeId: { from, to: b.territoryNodeId } }, reason, actorUserId: null });
      }
      save();
    }
    return { customers: custs.length, beats: beats.length };
  });
  const SETTINGS_KEYS = new Set(['languages', 'defaultLanguage', 'currency', 'dateFormat', 'timeFormat', 'distanceUnit', 'weekStart', 'workingDays', 'privacyText', 'planning', 'employeeId', 'customerCode', 'beatCode', 'geo', 'version', 'reason']);
  /** §11.9.7 the code the next record would get, without taking a number (null when numbering is off). */
  const previewCode = (t: TOrg, cfg: { enabled: boolean; pattern: string; prefix: string | null }, seqKey: string, taken: (code: string) => boolean) => {
    if (!cfg.enabled) return null;
    let n = t.seq[seqKey] ?? 0;
    let code = '';
    do code = formatIdPattern(cfg.pattern, cfg.prefix, ++n, today()).toUpperCase();
    while (taken(code) && n < (t.seq[seqKey] ?? 0) + 10_000);
    return code;
  };
  /* ---------- §11.9.2 organization module switches + settings ---------- */
  const MODULE_DEFAULT = { orgEnabled: true, version: 0, reason: null, updatedAt: null, updatedBy: null };
  setMockOrgModulesOff((tenantId) => Object.entries(state.tenants[tenantId]?.modules ?? {}).filter(([, m]) => !m.orgEnabled).map(([k]) => k));
  const moduleDto = (c: Caller, m: ReturnType<typeof mockModuleCatalogue>[number]) => {
    const sub = mockSubscriptionModules(c.tenantId) ?? new Set<string>();
    const active = mockSubscriptionActive(c.tenantId);
    const sw = c.t.modules?.[m.key] ?? MODULE_DEFAULT;
    // Values = the organization's effective values of the sections (OrgModulesService.list).
    const policy = mockOrgPolicyValues(c.tenantId);
    const fields = SEED_POLICY_FIELDS.filter((f) => m.policySections.includes(f.section) && !f.orgOnly);
    const values: Record<string, Record<string, unknown>> = Object.fromEntries(m.policySections.map((s) => [s, {}]));
    for (const f of fields) if (f.path in policy) values[f.section][f.path.slice(f.section.length + 1)] = policy[f.path];
    return {
      key: m.key,
      labels: m.labels,
      category: m.category,
      inSubscription: sub.has(m.key),
      orgEnabled: sw.orgEnabled,
      enabled: active && sub.has(m.key) && sw.orgEnabled,
      version: sw.version,
      reason: sw.reason,
      updatedAt: sw.updatedAt,
      updatedBy: sw.updatedBy ? { id: sw.updatedBy, name: userName(c.tenantId, sw.updatedBy) ?? sw.updatedBy } : null,
      settings: { sections: m.policySections, fields: fields.map(({ orgOnly: _o, ...f }) => (void _o, f)), values },
    };
  };
  const MODULE_KEYS = new Set(['enabled', 'settings', 'version', 'policyVersion', 'reason']);
  server
    .on('GET', '/admin/modules', (req) => {
      const c = need(req, 'moduleView');
      return { subscriptionActive: mockSubscriptionActive(c.tenantId), policyVersion: mockOrgPolicyDoc(c.tenantId).version, modules: mockModuleCatalogue().map((m) => moduleDto(c, m)) };
    })
    .on('PATCH', '/admin/modules/:key', (req) => {
      const c = need(req, 'moduleManage');
      const m = mockModuleCatalogue().find((x) => x.key === req.params.key);
      if (!m) throw notFound('Module');
      const b = body(req);
      for (const k of Object.keys(b)) if (!MODULE_KEYS.has(k)) throw invalid(k, 'Unrecognized key');
      const reason = reasonOf(b);
      // Same order as OrgModulesService.update: NO_CHANGE, NOT_IN_SUBSCRIPTION, settings checks, version, then a switch
      // only when the value differs (sending the current value is not an error).
      if (b.enabled === undefined && b.settings === undefined) throw vIssues([{ path: 'enabled', code: 'NO_CHANGE' }]);
      const inSub = mockSubscriptionActive(c.tenantId) && (mockSubscriptionModules(c.tenantId)?.has(m.key) ?? false);
      if (!inSub) throw err('MODULE_NOT_ENABLED', 'This module is not part of your subscription', 403, { key: m.key, reason: 'NOT_IN_SUBSCRIPTION', upgradeHint: true });
      const flat: Record<string, unknown> = {};
      if (b.settings !== undefined) {
        if (!has(c, 'policyManage')) throw err('FORBIDDEN', 'You do not have access to this function', 403, { permission: 'org.policy.manage' });
        const issues: { path: string; code: string; params?: Record<string, unknown> }[] = [];
        if (typeof b.policyVersion !== 'number') issues.push({ path: 'policyVersion', code: 'REQUIRED' });
        const settings = b.settings && typeof b.settings === 'object' ? (b.settings as Record<string, unknown>) : {};
        for (const [section, vals] of Object.entries(settings)) {
          if (!m.policySections.includes(section)) issues.push({ path: `settings.${section}`, code: 'NOT_A_MODULE_SETTING', params: { module: m.key } });
          else for (const [field, v] of Object.entries((vals ?? {}) as Record<string, unknown>)) flat[`${section}.${field}`] = v;
        }
        if (issues.length) throw vIssues(issues);
      }
      const sw = { ...MODULE_DEFAULT, ...c.t.modules?.[m.key] };
      if (typeof b.version !== 'number' || !Number.isInteger(b.version) || b.version < 0) throw vIssues([{ path: 'version', code: 'REQUIRED' }]);
      if (b.version !== sw.version) throw err('CONFLICT', 'The module was changed by someone else. Reload and try again.', 409, { reason: 'VERSION_CONFLICT', currentVersion: sw.version });
      const switching = typeof b.enabled === 'boolean' && b.enabled !== sw.orgEnabled;
      if (b.settings !== undefined) mockMergeOrgPolicy(c.tenantId, flat, b.policyVersion as number, { id: c.userId, name: c.name }, reason);
      if (switching) {
        const before = { enabled: sw.orgEnabled };
        (c.t.modules ??= {})[m.key] = { orgEnabled: b.enabled as boolean, version: sw.version + 1, reason, updatedAt: nowIso(), updatedBy: c.userId };
        audit(c, b.enabled ? 'org.module_enabled' : 'org.module_disabled', 'module', m.key, reason, { enabled: b.enabled }, before, { sensitive: true });
      }
      save();
      return moduleDto(c, m);
    })
    .on('GET', '/admin/org-settings/next-codes', (req) => {
      const c = need(req, 'settingsView');
      const s = c.t.settings;
      return {
        employeeCode: s.employeeId.enabled ? formatCode(c.t, (c.t.seq.employee ?? 0) + 1) : null,
        customerCode: previewCode(c.t, s.customerCode, 'customer', (code) => c.t.customers.some((y) => normCode(y.code) === code)),
        beatCode: previewCode(c.t, s.beatCode, 'beat', (code) => c.t.beats.some((y) => y.code.toUpperCase() === code)),
      };
    })
    .on('GET', '/admin/org-settings', (req) => settingsDto(need(req, 'settingsView')))
    .on('PATCH', '/admin/org-settings', (req) => {
      const c = need(req, 'settingsManage');
      const b = body(req);
      const s = c.t.settings;
      for (const k of Object.keys(b)) if (!SETTINGS_KEYS.has(k)) throw invalid(k, 'Unrecognized key');
      // version 0 = never saved (the contract's Version is ≥ 1 on the wire; the first save sends 0 → mock accepts).
      checkVersion(b, s.version);
      const reason = reasonOf(b);
      const before = settingsDto(c);
      const next = structuredClone(s);
      if (b.languages !== undefined) {
        const langs = Array.isArray(b.languages) ? b.languages : [];
        if (!langs.length || langs.length > 3 || langs.some((x) => !(LANGS as readonly unknown[]).includes(x))) throw invalid('languages', '1–3 of en, hi, mr');
        next.languages = [...new Set(langs)] as MSettings['languages'];
      }
      if (b.defaultLanguage !== undefined) {
        if (!(LANGS as readonly unknown[]).includes(b.defaultLanguage)) throw invalid('defaultLanguage', 'en, hi or mr');
        next.defaultLanguage = b.defaultLanguage as MSettings['defaultLanguage'];
      }
      if (!next.languages.includes(next.defaultLanguage)) throw invalid('defaultLanguage', 'The default language must be one of the languages');
      if (b.currency !== undefined) {
        if (!/^[A-Z]{3}$/.test(str(b.currency))) throw invalid('currency', 'ISO 4217 code');
        next.currency = str(b.currency);
      }
      if (b.dateFormat !== undefined) {
        if (!(DATE_FORMATS as readonly string[]).includes(str(b.dateFormat))) throw invalid('dateFormat', 'Unknown date format');
        next.dateFormat = str(b.dateFormat);
      }
      if (b.timeFormat !== undefined) {
        if (!(TIME_FORMATS as readonly string[]).includes(str(b.timeFormat))) throw invalid('timeFormat', 'HH:mm or hh:mm A');
        next.timeFormat = str(b.timeFormat);
      }
      if (b.distanceUnit !== undefined) {
        if (!['KM', 'MI'].includes(str(b.distanceUnit))) throw invalid('distanceUnit', 'KM or MI');
        next.distanceUnit = str(b.distanceUnit) as 'KM' | 'MI';
      }
      if (b.weekStart !== undefined) next.weekStart = isoDay(b.weekStart, 'weekStart');
      if (b.workingDays !== undefined) {
        const days = Array.isArray(b.workingDays) ? b.workingDays.map((d, i) => isoDay(d, `workingDays[${i}]`)) : [];
        if (!days.length) throw invalid('workingDays', 'At least one working day');
        next.workingDays = [...new Set(days)].sort();
      }
      if (b.privacyText !== undefined) {
        const p = b.privacyText && typeof b.privacyText === 'object' ? (b.privacyText as Record<string, unknown>) : {};
        for (const [k, v] of Object.entries(p)) {
          if (!(LANGS as readonly string[]).includes(k)) throw invalid(`privacyText.${k}`, 'Unknown language');
          if (typeof v === 'string' && v.length > 5000) throw invalid(`privacyText.${k}`, 'At most 5,000 characters');
          if (typeof v === 'string') next.privacyText[k as 'en'] = v;
        }
      }
      if (b.planning && typeof b.planning === 'object') {
        const p = b.planning as Record<string, unknown>;
        if (p.daysAhead !== undefined) {
          if (!Number.isInteger(p.daysAhead) || (p.daysAhead as number) < 1 || (p.daysAhead as number) > 90) throw invalid('planning.daysAhead', 'Between 1 and 90 days');
          next.planning.daysAhead = p.daysAhead as number;
        }
        if (p.lockTime !== undefined) {
          if (!TIME_RE.test(str(p.lockTime))) throw invalid('planning.lockTime', 'Expected HH:MM (24-hour)');
          next.planning.lockTime = str(p.lockTime);
        }
        if (p.sameDayChange !== undefined) {
          if (!['ALLOWED', 'APPROVAL', 'BLOCKED'].includes(str(p.sameDayChange))) throw invalid('planning.sameDayChange', 'ALLOWED, APPROVAL or BLOCKED');
          next.planning.sameDayChange = str(p.sameDayChange) as MSettings['planning']['sameDayChange'];
        }
      }
      for (const key of ['employeeId', 'customerCode', 'beatCode'] as const) {
        if (!b[key] || typeof b[key] !== 'object') continue;
        const p = b[key] as Record<string, unknown>;
        if (p.enabled !== undefined) next[key].enabled = p.enabled === true;
        if (p.pattern !== undefined) {
          const pat = str(p.pattern);
          if (!idPatternValid(pat)) throw invalid(`${key}.pattern`, 'The pattern needs a {SEQ:n} token');
          next[key].pattern = pat;
        }
        if (p.prefix !== undefined) {
          if (str(p.prefix).length > 16) throw invalid(`${key}.prefix`, 'At most 16 characters');
          next[key].prefix = nstr(p.prefix);
        }
        if (p.reset !== undefined) {
          if (!['NEVER', 'YEARLY', 'MONTHLY'].includes(str(p.reset))) throw invalid(`${key}.reset`, 'NEVER, YEARLY or MONTHLY');
          next[key].reset = str(p.reset) as MSettings['employeeId']['reset'];
        }
      }
      if (b.geo && typeof b.geo === 'object') {
        const m = (b.geo as Record<string, unknown>).maxVertices;
        if (m !== undefined) {
          if (!Number.isInteger(m) || (m as number) < 4 || (m as number) > 20000) throw invalid('geo.maxVertices', '4–20,000');
          next.geo.maxVertices = m as number;
        }
      }
      next.version++;
      next.updatedAt = nowIso();
      c.t.settings = next;
      audit(c, 'org.settings.updated', 'org_settings', null, reason, settingsDto(c), before);
      save();
      return settingsDto(c);
    });

  /* ---------- calendars, shifts, weekly offs ---------- */
  const liveCalendars = (t: TOrg) => t.calendars.filter((x) => !x.deleted);
  const defaultCalendar = (t: TOrg) => liveCalendars(t).find((x) => x.isDefault) ?? null;
  const calendarOverrideOn = (t: TOrg, userId: string, d = today()) => t.calendarAssignments.find((a) => a.userId === userId && validOn(a, d)) ?? null;
  const calendarDto = (t: TOrg, x: MCalendar) => ({
    ...structuredClone(x),
    shifts: x.shifts.filter((s) => !s.deleted).map((s) => ({ ...s, deleted: undefined })),
    deleted: undefined,
    employeeOverrides: t.calendarAssignments.filter((a) => a.calendarId === x.id && validOn(a, today())).length,
  });
  const calOr404 = (c: Caller, id: string) => {
    const x = c.t.calendars.find((y) => y.id === id && !y.deleted);
    if (!x) throw notFound('Calendar');
    return x;
  };
  const codeOf = (v: unknown, path = 'code') => {
    const code = str(v);
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(code)) throw invalid(path, 'letters, digits, _ . -; up to 64 characters');
    return code;
  };
  const nameOf = (v: unknown, path = 'name') => {
    const name = str(v);
    if (!name || name.length > 120) throw invalid(path, 'Required, up to 120 characters');
    return name;
  };
  const offsOf = (v: unknown): MCalendar['weeklyOffs'] => {
    if (!Array.isArray(v) || v.length > 7) throw invalid('items', 'Up to 7 rows');
    const seen = new Set<number>();
    return v.map((raw, i) => {
      const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
      const weekday = isoDay(o.weekday, `items[${i}].weekday`);
      if (seen.has(weekday)) throw invalid('items', 'one row per weekday');
      seen.add(weekday);
      const weeks = Array.isArray(o.weeks) ? [...new Set(o.weeks.map(Number))].sort() : [];
      if (weeks.some((w) => !Number.isInteger(w) || w < 1 || w > 5)) throw invalid(`items[${i}].weeks`, 'Weeks 1–5');
      return { weekday, weeks, halfDay: o.halfDay === true };
    });
  };
  const bump = (x: { version: number; updatedAt?: string }) => {
    x.version++;
    if ('updatedAt' in x) x.updatedAt = nowIso();
  };
  const setDefaultCalendar = (t: TOrg, x: MCalendar) => {
    for (const y of t.calendars) if (y.isDefault && y !== x) {
      y.isDefault = false;
      bump(y);
    }
    x.isDefault = true;
  };
  server
    .on('GET', '/admin/calendars', (req) => {
      const c = need(req, 'calendarView');
      return liveCalendars(c.t)
        .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name))
        .map((x) => calendarDto(c.t, x));
    })
    .on('GET', '/admin/calendars/:id', (req) => {
      const c = need(req, 'calendarView');
      return calendarDto(c.t, calOr404(c, req.params.id));
    })
    .on('POST', '/admin/calendars', (req) => {
      const c = need(req, 'calendarManage');
      const b = body(req);
      const reason = reasonOf(b);
      const code = codeOf(b.code);
      if (liveCalendars(c.t).some((x) => x.code.toUpperCase() === code.toUpperCase())) throw err('CONFLICT', 'A calendar with this code exists', 409, { reason: 'DUPLICATE', field: 'code' });
      const x: MCalendar = { id: uuid(), code, name: nameOf(b.name), labels: labelsOf(b.labels), isDefault: false, active: true, shifts: [], weeklyOffs: b.weeklyOffs === undefined ? [] : offsOf(b.weeklyOffs), version: 1, updatedAt: nowIso() };
      c.t.calendars.push(x);
      if (b.isDefault === true) setDefaultCalendar(c.t, x);
      audit(c, 'calendar.created', 'calendar', x.id, reason, x);
      save();
      return calendarDto(c.t, x);
    })
    .on('PATCH', '/admin/calendars/:id', (req) => {
      const c = need(req, 'calendarManage');
      const x = calOr404(c, req.params.id);
      const b = body(req);
      checkVersion(b, x.version);
      const reason = reasonOf(b);
      const before = structuredClone(x);
      if (b.name !== undefined) x.name = nameOf(b.name);
      if (b.labels !== undefined) x.labels = labelsOf(b.labels);
      if (b.active === false && x.isDefault) throw err('CONFLICT', 'The default calendar cannot be deactivated', 409, { reason: 'DEFAULT_CALENDAR' });
      if (typeof b.active === 'boolean') x.active = b.active;
      if (b.isDefault !== undefined) {
        if (b.isDefault !== true) throw invalid('isDefault', 'Only true (make default)');
        if (!x.active) throw invalid('isDefault', 'An inactive calendar cannot be the default');
        setDefaultCalendar(c.t, x);
      }
      bump(x);
      audit(c, 'calendar.updated', 'calendar', x.id, reason, x, before);
      save();
      return calendarDto(c.t, x);
    })
    .on('DELETE', '/admin/calendars/:id', (req) => {
      const c = need(req, 'calendarManage');
      const x = calOr404(c, req.params.id);
      const b = body(req);
      checkVersion(b, x.version);
      const reason = reasonOf(b);
      if (x.isDefault) throw err('CONFLICT', 'The default calendar cannot be deleted', 409, { reason: 'DEFAULT_CALENDAR' });
      if (c.t.calendarAssignments.some((a) => a.calendarId === x.id && (a.effectiveTo === null || a.effectiveTo >= today()))) throw err('CONFLICT', 'People use this calendar', 409, { reason: 'CALENDAR_IN_USE' });
      x.deleted = true;
      audit(c, 'calendar.deleted', 'calendar', x.id, reason, null, x);
      save();
      return { id: x.id, deleted: true };
    })
    .on('PUT', '/admin/calendars/:id/weekly-offs', (req) => {
      const c = need(req, 'calendarManage');
      const x = calOr404(c, req.params.id);
      const b = body(req);
      checkVersion(b, x.version);
      const reason = reasonOf(b);
      const before = structuredClone(x.weeklyOffs);
      x.weeklyOffs = offsOf(b.items);
      bump(x);
      audit(c, 'calendar.weekly_offs.updated', 'calendar', x.id, reason, x.weeklyOffs, before);
      save();
      return calendarDto(c.t, x);
    })
    .on('POST', '/admin/calendars/:id/shifts', (req) => {
      const c = need(req, 'calendarManage');
      const x = calOr404(c, req.params.id);
      const b = body(req);
      const reason = reasonOf(b);
      const code = codeOf(b.code);
      if (x.shifts.some((s) => !s.deleted && s.code.toUpperCase() === code.toUpperCase())) throw err('CONFLICT', 'A shift with this code exists', 409, { reason: 'DUPLICATE', field: 'code' });
      const sh = shiftFields(b, { id: uuid(), calendarId: x.id, code, name: '', labels: {}, startTime: '', endTime: '', graceMinutes: 0, breakMinutes: 0, isDefault: false, active: true, version: 1 }, true);
      const live = x.shifts.filter((s) => !s.deleted);
      if (!live.length || b.isDefault === true) {
        for (const s of live) s.isDefault = false;
        sh.isDefault = true;
      }
      x.shifts.push(sh);
      bump(x);
      audit(c, 'shift.created', 'shift', sh.id, reason, sh);
      save();
      return sh;
    })
    .on('PATCH', '/admin/calendars/:id/shifts/:shiftId', (req) => {
      const c = need(req, 'calendarManage');
      const x = calOr404(c, req.params.id);
      const sh = x.shifts.find((s) => s.id === req.params.shiftId && !s.deleted);
      if (!sh) throw notFound('Shift');
      const b = body(req);
      checkVersion(b, sh.version);
      const reason = reasonOf(b);
      const before = structuredClone(sh);
      shiftFields(b, sh, false);
      if (b.active === false && sh.isDefault) throw err('CONFLICT', 'The default shift cannot be deactivated', 409, { reason: 'DEFAULT_SHIFT' });
      if (typeof b.active === 'boolean') sh.active = b.active;
      if (b.isDefault === true) for (const s of x.shifts) s.isDefault = s === sh;
      sh.version++;
      bump(x);
      audit(c, 'shift.updated', 'shift', sh.id, reason, sh, before);
      save();
      return sh;
    })
    .on('DELETE', '/admin/calendars/:id/shifts/:shiftId', (req) => {
      const c = need(req, 'calendarManage');
      const x = calOr404(c, req.params.id);
      const sh = x.shifts.find((s) => s.id === req.params.shiftId && !s.deleted);
      if (!sh) throw notFound('Shift');
      const b = body(req);
      checkVersion(b, sh.version);
      const reason = reasonOf(b);
      if (sh.isDefault) throw err('CONFLICT', 'The default shift cannot be deleted', 409, { reason: 'DEFAULT_SHIFT' });
      sh.deleted = true;
      bump(x);
      audit(c, 'shift.deleted', 'shift', sh.id, reason, null, sh);
      save();
      return { id: sh.id, deleted: true };
    });
  function shiftFields(b: Record<string, unknown>, sh: MShift, create: boolean): MShift {
    if (create || b.name !== undefined) sh.name = nameOf(b.name);
    if (b.labels !== undefined) sh.labels = labelsOf(b.labels);
    for (const k of ['startTime', 'endTime'] as const) {
      if (create || b[k] !== undefined) {
        if (!TIME_RE.test(str(b[k]))) throw invalid(k, 'Expected HH:MM (24-hour)');
        sh[k] = str(b[k]);
      }
    }
    if (sh.startTime === sh.endTime) throw invalid('endTime', 'must differ from startTime');
    if (b.graceMinutes !== undefined) {
      if (!Number.isInteger(b.graceMinutes) || (b.graceMinutes as number) < 0 || (b.graceMinutes as number) > 240) throw invalid('graceMinutes', '0–240 minutes');
      sh.graceMinutes = b.graceMinutes as number;
    }
    if (b.breakMinutes !== undefined) {
      if (!Number.isInteger(b.breakMinutes) || (b.breakMinutes as number) < 0 || (b.breakMinutes as number) > 480) throw invalid('breakMinutes', '0–480 minutes');
      sh.breakMinutes = b.breakMinutes as number;
    }
    const [sh1, sm1] = sh.startTime.split(':').map(Number);
    const [eh, em] = sh.endTime.split(':').map(Number);
    const span = (eh * 60 + em - (sh1 * 60 + sm1) + 1440) % 1440;
    if (sh.breakMinutes >= span) throw err('VALIDATION_FAILED', 'Invalid request', 400, [{ path: 'breakMinutes', code: 'TOO_LONG', message: 'The break is longer than the shift' }]);
    return sh;
  }

  /* ---------- holidays ---------- */
  const holidayDto = (tenantId: string, h: MHoliday) => {
    const { deleted: _d, ...rest } = h;
    void _d;
    return { ...rest, territoryNodeName: h.territoryNodeId ? (nodeIndex(tenantId).get(h.territoryNodeId)?.name ?? null) : null };
  };
  const holidayFields = (c: Caller, b: Record<string, unknown>, cur?: MHoliday) => {
    const date = b.date !== undefined ? dateOf(b.date, 'date') : cur!.date;
    const name = b.name !== undefined ? nameOf(b.name) : cur!.name;
    const labels = b.labels !== undefined ? labelsOf(b.labels) : (cur?.labels ?? {});
    if (!cur && b.typeCode === undefined) throw invalid('typeCode', 'Required');
    const typeCode = b.typeCode !== undefined ? masterCode(c.tenantId, 'holiday_type', b.typeCode, 'typeCode') : cur!.typeCode;
    if (!typeCode) throw invalid('typeCode', 'Required');
    const calendarId = b.calendarId !== undefined ? nstr(b.calendarId) : (cur?.calendarId ?? null);
    if (calendarId && !liveCalendars(c.t).some((x) => x.id === calendarId)) throw invalid('calendarId', 'Unknown calendar');
    const territoryNodeId = b.territoryNodeId !== undefined ? nstr(b.territoryNodeId) : (cur?.territoryNodeId ?? null);
    if (territoryNodeId && !nodeIndex(c.tenantId).has(territoryNodeId)) throw invalid('territoryNodeId', 'Not a TERRITORY node');
    const optional = typeof b.optional === 'boolean' ? b.optional : (cur?.optional ?? false);
    if (c.t.holidays.some((h) => !h.deleted && h !== cur && h.date === date && h.name.toLowerCase() === name.toLowerCase() && h.calendarId === calendarId && h.territoryNodeId === territoryNodeId))
      throw err('CONFLICT', 'This holiday already exists for this date and scope', 409, { reason: 'DUPLICATE' });
    return { date, name, labels, typeCode, calendarId, territoryNodeId, optional };
  };
  server
    .on('GET', '/admin/holidays', (req) => {
      const c = need(req, 'calendarView');
      const y = today().slice(0, 4);
      const from = req.query.get('from') ?? `${y}-01-01`;
      const to = req.query.get('to') ?? `${y}-12-31`;
      if (!DATE_RE.test(from) || !DATE_RE.test(to) || to < from) throw invalid('to', 'A date range');
      if (Number(to.slice(0, 4)) - Number(from.slice(0, 4)) > 3) throw invalid('to', 'At most 3 years');
      const cal = req.query.get('calendarId');
      const node = req.query.get('territoryNodeId');
      const type = req.query.get('typeCode');
      return c.t.holidays
        .filter((h) => !h.deleted && h.date >= from && h.date <= to && (!cal || h.calendarId === null || h.calendarId === cal) && (!node || h.territoryNodeId === null || h.territoryNodeId === node) && (!type || h.typeCode === type))
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((h) => holidayDto(c.tenantId, h));
    })
    .on('POST', '/admin/holidays', (req) => {
      const c = need(req, 'calendarManage');
      const b = body(req);
      const reason = reasonOf(b);
      const h: MHoliday = { id: uuid(), ...holidayFields(c, b), version: 1 };
      c.t.holidays.push(h);
      audit(c, 'holiday.created', 'holiday', h.id, reason, h);
      save();
      return holidayDto(c.tenantId, h);
    })
    .on('PATCH', '/admin/holidays/:id', (req) => {
      const c = need(req, 'calendarManage');
      const h = c.t.holidays.find((x) => x.id === req.params.id && !x.deleted);
      if (!h) throw notFound('Holiday');
      const b = body(req);
      // §13.B0: an old stored date may come back unchanged; a changed one must be in the year range.
      assertChangedYear([{ path: 'date', next: b.date, stored: h.date }]);
      checkVersion(b, h.version);
      const reason = reasonOf(b);
      const before = { ...h };
      Object.assign(h, holidayFields(c, b, h));
      h.version++;
      audit(c, 'holiday.updated', 'holiday', h.id, reason, h, before);
      save();
      return holidayDto(c.tenantId, h);
    })
    .on('DELETE', '/admin/holidays/:id', (req) => {
      const c = need(req, 'calendarManage');
      const h = c.t.holidays.find((x) => x.id === req.params.id && !x.deleted);
      if (!h) throw notFound('Holiday');
      const b = body(req);
      checkVersion(b, h.version);
      const reason = reasonOf(b);
      h.deleted = true;
      audit(c, 'holiday.deleted', 'holiday', h.id, reason, null, h);
      save();
      return { id: h.id, deleted: true };
    });

  /* ---------- employee calendar (effective-dated override) ---------- */
  const employeeCalendarDto = (c: Caller, userId: string) => {
    const o = calendarOverrideOn(c.t, userId);
    const cal = o ? c.t.calendars.find((x) => x.id === o.calendarId) : defaultCalendar(c.t);
    return {
      userId,
      current: cal ? { calendarId: cal.id, code: cal.code, name: cal.name, source: o ? 'OVERRIDE' : 'DEFAULT' } : null,
      history: c.t.calendarAssignments
        .filter((a) => a.userId === userId)
        .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))
        .map((a) => {
          const k = c.t.calendars.find((x) => x.id === a.calendarId);
          return { id: a.id, calendarId: a.calendarId, calendarCode: k?.code ?? '', calendarName: k?.name ?? '', effectiveFrom: a.effectiveFrom, effectiveTo: a.effectiveTo };
        }),
    };
  };
  server
    .on('GET', '/admin/employees/:id/calendar', (req) => {
      const c = need(req, 'employeeView', 'calendarView');
      visibleEmployee(c, req.params.id);
      return employeeCalendarDto(c, req.params.id);
    })
    .on('PUT', '/admin/employees/:id/calendar', (req) => {
      const c = need(req, 'calendarManage');
      visibleEmployee(c, req.params.id);
      const b = body(req);
      const reason = reasonOf(b);
      const from = dateOf(b.effectiveFrom, 'effectiveFrom');
      if (from < today()) throw invalid('effectiveFrom', 'Today or later');
      const calId = nstr(b.calendarId);
      if (calId && !liveCalendars(c.t).some((x) => x.id === calId && x.active)) throw invalid('calendarId', 'Unknown or inactive calendar');
      for (const a of c.t.calendarAssignments.filter((y) => y.userId === req.params.id && (y.effectiveTo === null || y.effectiveTo >= from))) {
        if (a.effectiveFrom >= from) a.effectiveTo = addDays(a.effectiveFrom, -1);
        else a.effectiveTo = addDays(from, -1);
      }
      c.t.calendarAssignments = c.t.calendarAssignments.filter((a) => a.effectiveTo === null || a.effectiveTo >= a.effectiveFrom);
      if (calId) c.t.calendarAssignments.push({ id: uuid(), userId: req.params.id, calendarId: calId, effectiveFrom: from, effectiveTo: null });
      audit(c, 'employee.calendar.set', 'user', req.params.id, reason, { calendarId: calId, effectiveFrom: from });
      save();
      return employeeCalendarDto(c, req.params.id);
    });

  /* ---------- §2 employees ---------- */
  const profileOf = (t: TOrg, userId: string): MProfile => (t.profiles[userId] ??= { departmentCode: null, designationCode: null, gradeCode: null, employmentTypeCode: null, joiningDate: null, calendarId: null, customData: {}, profileConfirmedAt: null, version: 1 });
  const userRow = (tenantId: string, id: string) => mockTenantUsers(tenantId).find((u) => u.id === id);
  const currentTerritories = (t: TOrg, userId: string, d = today()) => t.empTerritories.filter((x) => x.userId === userId && validOn(x, d));
  const nodeRef = (c: Caller, nodeId: string | null | undefined) => {
    if (!nodeId) return null;
    const n = nodeIndex(c.tenantId).get(nodeId);
    return n ? { nodeId, code: n.code, name: n.name } : null;
  };
  const primaryTeam = (c: Caller, userId: string, d = today()) => {
    const ms = c.t.members.filter((m) => m.userId === userId && validOn(m, d));
    const m = ms.find((x) => x.isPrimary !== false) ?? ms[0];
    const team = m ? c.t.teams.find((x) => x.id === m.teamId) : undefined;
    return team ? { id: team.id, name: team.name } : null;
  };
  const territoryDto = (c: Caller, x: MEmpTerritory) => {
    const n = nodeIndex(c.tenantId).get(x.nodeId);
    return { assignmentId: x.id, nodeId: x.nodeId, code: n?.code ?? '', name: n?.name ?? x.nodeId, isPrimary: x.isPrimary, effectiveFrom: x.effectiveFrom, effectiveTo: x.effectiveTo, version: 1 };
  };
  /** §11.2 EmployeeRow. */
  const employeeRow = (c: Caller, u: ReturnType<typeof mockTenantUsers>[number]) => {
    const p = profileOf(c.t, u.id);
    const prim = currentTerritories(c.t, u.id).find((x) => x.isPrimary);
    return {
      id: u.id,
      employeeCode: u.employeeCode,
      name: u.name,
      mobile: u.mobile,
      email: u.email,
      status: u.status,
      roleKeys: u.roleKeys,
      departmentCode: p.departmentCode,
      designationCode: p.designationCode,
      gradeCode: p.gradeCode,
      employmentTypeCode: p.employmentTypeCode,
      joiningDate: p.joiningDate,
      team: primaryTeam(c, u.id),
      territory: prim ? nodeRef(c, prim.nodeId) : null,
      manager: null,
      profileConfirmedAt: p.profileConfirmedAt,
      correctionOpen: p.correction?.status === 'OPEN',
      createdAt: u.createdAt ?? nowIso(),
    };
  };
  /** §11.2 EmployeeDetail (status / transfer history: GET /history, §11.3). */
  const employeeDetail = (c: Caller, id: string) => {
    const u = userRow(c.tenantId, id);
    if (!u) throw notFound('Employee');
    const p = profileOf(c.t, id);
    const d = today();
    return {
      ...employeeRow(c, u),
      roles: u.roleKeys.map((k) => ({ id: k, key: k, name: k, status: 'ACTIVE' })),
      channels: ['WEB', 'MOBILE'],
      customData: p.customData,
      profile: { departmentCode: p.departmentCode, designationCode: p.designationCode, gradeCode: p.gradeCode, employmentTypeCode: p.employmentTypeCode, joiningDate: p.joiningDate, version: p.version },
      correctionRequest: p.correction ?? null,
      territories: c.t.empTerritories
        .filter((x) => x.userId === id && (x.effectiveTo === null || x.effectiveTo >= d))
        .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))
        .map((x) => territoryDto(c, x)),
      teams: c.t.members
        .filter((m) => m.userId === id && (m.effectiveTo === null || m.effectiveTo >= d))
        .map((m) => {
          const team = c.t.teams.find((x) => x.id === m.teamId);
          return { membershipId: m.id, teamId: m.teamId, code: team?.code ?? '', name: team?.name ?? '', isPrimary: m.isPrimary !== false, effectiveFrom: m.effectiveFrom, effectiveTo: m.effectiveTo };
        }),
      deviceLimit: deviceLimitFor(c, id),
      version: p.version,
    };
  };
  /** §13.B7a-3: null without `device.record.view` for this person (server: scope of that permission). */
  const deviceLimitFor = (c: Caller, id: string) => {
    if (!c.perms.has('device.record.view')) return null;
    const v = mockVisibleUsers(c.tenantId, c.userId, ['device.record.view']);
    if (v !== 'ALL' && !v.has(id)) return null;
    const lim = mockDeviceLimitOf(c.tenantId, id);
    return lim ? { ...lim, activeDevices: mockActiveDevices(c.tenantId, id) } : null;
  };
  const territoriesView = (c: Caller, userId: string, withHistory: boolean) => {
    const d = today();
    const rows = c.t.empTerritories.filter((x) => x.userId === userId).sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
    return {
      userId,
      current: rows.filter((x) => x.effectiveTo === null || x.effectiveTo >= d).map((x) => territoryDto(c, x)),
      history: withHistory ? rows.filter((x) => x.effectiveTo !== null && x.effectiveTo < d).map((x) => territoryDto(c, x)) : [],
    };
  };
  const visibleEmployee = (c: Caller, id: string) => {
    const v = mockVisibleUsers(c.tenantId, c.userId, PERMS7.employeeView);
    if (v !== 'ALL' && !v.has(id) && id !== c.userId) throw notFound('Employee');
  };
  const emailOk = (e: string | null) => !e || /^\S+@\S+\.\S+$/.test(e);
  const formatCode = (t: TOrg, n: number) =>
    t.settings.employeeId.pattern
      .replace('{PREFIX}', t.settings.employeeId.prefix ?? '')
      .replace(/\{SEQ(?::(\d))?\}/, (_, w: string | undefined) => String(n).padStart(Number(w ?? 4), '0'))
      .replace('{YYYY}', today().slice(0, 4))
      .replace('{YY}', today().slice(2, 4))
      .replace('{MM}', today().slice(5, 7))
      .replace('{DD}', today().slice(8, 10));
  const autoCode = (t: TOrg) => {
    const pattern = t.settings.employeeId.pattern.replace('{PREFIX}', t.settings.employeeId.prefix ?? '');
    const users = new Set(mockTenantUsers(Object.keys(state.tenants).find((k) => state.tenants[k] === t) ?? '').map((u) => u.employeeCode.toUpperCase()));
    for (;;) {
      const n = nextSeq(t, 'employee');
      const code = pattern.replace(/\{SEQ(?::(\d))?\}/, (_, w: string | undefined) => String(n).padStart(Number(w ?? 4), '0')).replace('{YYYY}', today().slice(0, 4)).replace('{YY}', today().slice(2, 4)).replace('{MM}', today().slice(5, 7)).replace('{DD}', today().slice(8, 10));
      if (!users.has(code.toUpperCase())) return code;
    }
  };
  /** Profile fields of a create / update body (master codes checked). */
  const profileFields = (c: Caller, body0: Record<string, unknown>, p: MProfile) => {
    // §11.2: profile fields are nested under `profile` (null clears); the import passes them flat.
    const nested = body0.profile !== undefined;
    if (nested && body0.profile === null) {
      Object.assign(p, { departmentCode: null, designationCode: null, gradeCode: null, employmentTypeCode: null, joiningDate: null });
      return;
    }
    const b = (nested ? body0.profile : body0) as Record<string, unknown>;
    const pre = nested ? 'profile.' : '';
    if (body0.calendarId !== undefined) b.calendarId = body0.calendarId;
    if (b.departmentCode !== undefined) p.departmentCode = masterCode(c.tenantId, 'department', b.departmentCode, `${pre}departmentCode`);
    if (b.designationCode !== undefined) p.designationCode = masterCode(c.tenantId, 'designation', b.designationCode, `${pre}designationCode`);
    if (b.gradeCode !== undefined) p.gradeCode = masterCode(c.tenantId, 'grade', b.gradeCode, `${pre}gradeCode`);
    if (b.employmentTypeCode !== undefined) p.employmentTypeCode = masterCode(c.tenantId, 'employment_type', b.employmentTypeCode, `${pre}employmentTypeCode`);
    if (b.joiningDate !== undefined) p.joiningDate = b.joiningDate ? dateOf(b.joiningDate, `${pre}joiningDate`) : null;
    if (b.calendarId !== undefined) {
      const cal = nstr(b.calendarId);
      if (cal && !c.t.calendars.some((x) => x.id === cal && x.active)) throw invalid('calendarId', 'Unknown or inactive calendar');
      p.calendarId = cal;
    }
  };
  /** §11.2 PUT territories semantics: a different primary = transfer (old row ends the day before); removed rows end the day before. */
  const applyTerritories = (c: Caller, userId: string, primaryNodeId: string | null, additional: string[], from: string) => {
    const nodes = nodeIndex(c.tenantId);
    for (const id of [primaryNodeId, ...additional]) if (id && !nodes.has(id)) throw invalid('primaryNodeId', 'Unknown territory', 'NOT_FOUND');
    if (additional.length > 20) throw invalid('additionalNodeIds', 'At most 20');
    const want = new Map<string, boolean>();
    if (primaryNodeId) want.set(primaryNodeId, true);
    for (const id of additional) if (!want.has(id)) want.set(id, false);
    const cur = c.t.empTerritories.filter((x) => x.userId === userId && (x.effectiveTo === null || x.effectiveTo >= from));
    const end = (x: MEmpTerritory) => {
      x.effectiveTo = addDays(from, -1);
    };
    for (const x of cur) {
      const w = want.get(x.nodeId);
      if (w === undefined || w !== x.isPrimary) {
        end(x);
        hist(c.t.history, c, userId, 'territory.ended', { fromValue: nodes.get(x.nodeId)?.name ?? x.nodeId, effectiveDate: addDays(from, -1) });
      } else want.delete(x.nodeId);
    }
    for (const [nodeId, isPrimary] of want) {
      c.t.empTerritories.push({ id: uuid(), userId, nodeId, isPrimary, effectiveFrom: from, effectiveTo: null });
      hist(c.t.history, c, userId, 'territory.added', { toValue: nodes.get(nodeId)?.name ?? nodeId, effectiveDate: from, details: { isPrimary } });
    }
  };
  /** Creates (or, with `existingId`, updates) a person — shared by POST /admin/employees and the employee import. */
  const upsertEmployee = (c: Caller, b: Record<string, unknown>, existingId?: string) => {
    const users = mockTenantUsers(c.tenantId);
    const name = str(b.name);
    const mobile = str(b.mobile);
    const email = nstr(b.email);
    if (!existingId || b.name !== undefined) if (!name || name.length > 120) throw invalid('name', 'Required (at most 120 characters)');
    if (!existingId || b.mobile !== undefined) if (!/^[6-9]\d{9}$/.test(mobile)) throw invalid('mobile', 'A 10-digit mobile number');
    if (!emailOk(email)) throw invalid('email', 'Not an e-mail address');
    const active = users.filter((u) => u.id !== existingId && u.status !== 'EXITED' && u.status !== 'INACTIVE');
    if (mobile && active.some((u) => u.mobile === mobile)) throw err('DUPLICATE', 'This mobile number is used by another active person', 409, { field: 'mobile', path: 'mobile' });
    if (email && active.some((u) => u.email?.toLowerCase() === email.toLowerCase())) throw err('DUPLICATE', 'This e-mail is used by another active person', 409, { field: 'email', path: 'email' });
    const custom = b.customData !== undefined ? checkCustom(c.tenantId, 'user', b.customData) : undefined;
    if (existingId) {
      const u = users.find((x) => x.id === existingId)!;
      const p = profileOf(c.t, existingId);
      const before = { ...u, ...p };
      if (b.name !== undefined) u.name = name;
      if (b.mobile !== undefined) u.mobile = mobile;
      if (b.email !== undefined) u.email = email;
      profileFields(c, b, p);
      if (custom) p.customData = custom;
      p.version++;
      mockUpdateTenantUser(c.tenantId, u.id, {});
      return { id: u.id, created: false, before };
    }
    let code = str(b.employeeCode);
    if (code && users.some((u) => u.employeeCode.toUpperCase() === code.toUpperCase())) throw err('DUPLICATE', 'This employee ID is already used', 409, { field: 'employeeCode', path: 'employeeCode' });
    if (!code && !c.t.settings.employeeId.enabled) throw invalid('employeeCode', 'Automatic employee IDs are off — enter the ID', 'REQUIRED');
    if (!code) code = autoCode(c.t);
    if (!Array.isArray(b.roleKeys) || b.roleKeys.length < 1 || b.roleKeys.length > 10) throw invalid('roleKeys', 'Choose 1 to 10 roles');
    const roles = b.roleKeys.map(String);
    const id = uuid();
    const p = profileOf(c.t, id);
    profileFields(c, b, p);
    p.customData = custom ?? checkCustom(c.tenantId, 'user', {});
    mockAddTenantUser(c.tenantId, { id, employeeCode: code, name, mobile, email, status: 'ACTIVE', roleKeys: roles, level: null, lastLoginAt: null, createdAt: nowIso() });
    hist(c.t.history, c, id, 'status.created', { toValue: 'ACTIVE', effectiveDate: p.joiningDate ?? today() });
    // §11.2 create extras: primary / additional territories and a team, from today.
    const terr = b.territories as { primaryNodeId?: string | null; additionalNodeIds?: string[] } | undefined;
    if (terr) applyTerritories(c, id, terr.primaryNodeId ?? null, terr.additionalNodeIds ?? [], today());
    if (b.teamId) {
      const team = c.t.teams.find((x) => x.id === b.teamId && x.active);
      if (!team) throw invalid('teamId', 'Unknown or inactive team', 'NOT_FOUND');
      c.t.members.push({ id: uuid(), teamId: team.id, userId: id, isPrimary: true, effectiveFrom: today(), effectiveTo: null });
    }
    return { id, created: true, before: null };
  };
  server
    .on('GET', '/admin/employees', (req) => {
      const c = need(req, 'employeeView');
      const q = (req.query.get('search') ?? '').toLowerCase();
      const status = req.query.get('status');
      const grade = req.query.get('gradeCode');
      const corr = req.query.get('correctionOpen') === 'true';
      const dept = req.query.get('departmentCode');
      const desig = req.query.get('designationCode');
      const team = req.query.get('teamId');
      const node = req.query.get('territoryNodeId');
      const vis = mockVisibleUsers(c.tenantId, c.userId, PERMS7.employeeView);
      const d = today();
      const nodes = node ? mockSubtreeNodeIds(c.tenantId, node) : null;
      const rows = mockTenantUsers(c.tenantId)
        .filter((u) => vis === 'ALL' || vis.has(u.id) || u.id === c.userId)
        .filter((u) => !q || `${u.name} ${u.employeeCode} ${u.mobile} ${u.email ?? ''}`.toLowerCase().includes(q))
        .filter((u) => !status || u.status === status)
        .filter((u) => !dept || profileOf(c.t, u.id).departmentCode === dept)
        .filter((u) => !grade || profileOf(c.t, u.id).gradeCode === grade)
        .filter((u) => !corr || profileOf(c.t, u.id).correction?.status === 'OPEN')
        .filter((u) => !desig || profileOf(c.t, u.id).designationCode === desig)
        .filter((u) => !team || c.t.members.some((m) => m.teamId === team && m.userId === u.id && validOn(m, d)))
        .filter((u) => !nodes || currentTerritories(c.t, u.id, d).some((x) => nodes.has(x.nodeId)))
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((u) => employeeRow(c, u));
      return mockPage(rows, Number(req.query.get('page') ?? 1), Math.min(100, Number(req.query.get('pageSize') ?? 25)));
    })
    .on('GET', '/admin/employees/next-code', (req) => {
      const c = need(req, 'employeeCreate');
      return { employeeCode: c.t.settings.employeeId.enabled ? formatCode(c.t, (c.t.seq.employee ?? 0) + 1) : null };
    })
    .on('GET', '/admin/employees/:id', (req) => {
      const c = need(req, 'employeeView');
      visibleEmployee(c, req.params.id);
      return employeeDetail(c, req.params.id);
    })
    .on('POST', '/admin/employees', (req) => {
      const c = need(req, 'employeeCreate');
      const b = body(req);
      const r = upsertEmployee(c, b);
      audit(c, 'employee.created', 'user', r.id, nstr(b.reason), employeeDetail(c, r.id));
      save();
      return employeeDetail(c, r.id);
    })
    .on('PATCH', '/admin/employees/:id', (req) => {
      const c = need(req, 'employeeEdit');
      visibleEmployee(c, req.params.id);
      if (!userRow(c.tenantId, req.params.id)) throw notFound('Employee');
      const b = body(req);
      // §13.B0: an old stored joining date may come back unchanged; a changed one must be in the year range.
      const sentProfile = b.profile && typeof b.profile === 'object' ? (b.profile as Record<string, unknown>) : null;
      assertChangedYear([{ path: 'profile.joiningDate', next: sentProfile?.joiningDate, stored: profileOf(c.t, req.params.id).joiningDate }]);
      checkVersion(b, profileOf(c.t, req.params.id).version);
      const reason = reasonOf(b);
      delete b.mobile; // §11.2: mobile, status and roles stay on the user endpoints
      const r = upsertEmployee(c, b, req.params.id);
      audit(c, 'employee.updated', 'user', r.id, reason, employeeDetail(c, r.id), r.before);
      save();
      return employeeDetail(c, r.id);
    })
    .on('GET', '/admin/employees/:id/territories', (req) => {
      const c = need(req, 'employeeView');
      visibleEmployee(c, req.params.id);
      if (!userRow(c.tenantId, req.params.id)) throw notFound('Employee');
      return territoriesView(c, req.params.id, req.query.get('history') === 'true');
    })
    .on('PUT', '/admin/employees/:id/territories', (req) => {
      const c = need(req, 'employeeEdit');
      visibleEmployee(c, req.params.id);
      if (!userRow(c.tenantId, req.params.id)) throw notFound('Employee');
      const b = body(req);
      const reason = reasonOf(b);
      const from = b.effectiveFrom ? dateOf(b.effectiveFrom, 'effectiveFrom') : today();
      if (from < today()) throw invalid('effectiveFrom', 'Today or later', 'IN_PAST');
      const additional = Array.isArray(b.additionalNodeIds) ? b.additionalNodeIds.map(String) : [];
      applyTerritories(c, req.params.id, nstr(b.primaryNodeId), additional, from);
      audit(c, 'employee.territories_changed', 'user', req.params.id, reason, { primaryNodeId: b.primaryNodeId, additional, from });
      save();
      return territoriesView(c, req.params.id, false);
    })
    .on('POST', '/admin/employees/:id/correction/resolve', (req) => {
      const c = need(req, 'employeeEdit');
      visibleEmployee(c, req.params.id);
      const p = profileOf(c.t, req.params.id);
      if (p.correction?.status !== 'OPEN') throw err('INVALID_TRANSITION', 'There is no open correction request', 409);
      const b = body(req);
      const reason = reasonOf(b);
      const resolution = str(b.resolution);
      if (!resolution) throw invalid('resolution', 'Required');
      p.correction = { ...p.correction, status: 'RESOLVED', resolvedAt: nowIso(), resolvedBy: c.userId, resolution };
      audit(c, 'employee.correction_resolved', 'user', req.params.id, reason, p.correction);
      save();
      return p.correction;
    });

  /* ---------- §11.3 transfer / deactivate / exit, history, as-of ---------- */
  type Mode = 'KEEP' | 'REASSIGN' | 'UNASSIGN';
  /** One kind of open work a person holds; `apply` hands it over from `from` (REASSIGN → toUserId; UNASSIGN → nobody). */
  interface DepGroup {
    key: 'customers' | 'visits' | 'records' | 'beats';
    modes: Mode[];
    defaultTransferMode: Mode;
    defaultExitMode: Mode;
    items(c: Caller, userId: string, from: string): { id: string; label: string }[];
    apply(c: Caller, userId: string, mode: Exclude<Mode, 'KEEP'>, toUserId: string | null, from: string, reason: string): number;
  }
  const studioRecords = (c: Caller) => mockStudioState().tenants[c.tenantId]?.records ?? [];
  const DEP_GROUPS: DepGroup[] = [
    {
      key: 'customers',
      modes: ['KEEP', 'REASSIGN', 'UNASSIGN'],
      defaultTransferMode: 'KEEP',
      defaultExitMode: 'UNASSIGN',
      items: (c, userId) => c.t.customers.filter((x) => !x.deleted && x.assignedUserId === userId && statusActive(c, x.status)).map((x) => ({ id: x.id, label: `${x.name} (${x.code})` })),
      apply: (c, userId, mode, toUserId, from, reason) => {
        const list = c.t.customers.filter((x) => !x.deleted && x.assignedUserId === userId && statusActive(c, x.status));
        for (const x of list) {
          const before = x.assignedUserId;
          x.assignedUserId = mode === 'REASSIGN' ? toUserId : null;
          x.version++;
          x.updatedAt = nowIso();
          moveCustomerAssignment(c, x, from, reason);
          customerHist(c, x, 'REASSIGNED', [{ field: 'assignedUserId', from: before, to: x.assignedUserId }], reason, 'SYSTEM');
        }
        return list.length;
      },
    },
    {
      key: 'visits',
      modes: ['KEEP', 'REASSIGN'],
      defaultTransferMode: 'KEEP',
      defaultExitMode: 'KEEP',
      items: (c, userId, from) => c.t.visits.filter((v) => v.employeeId === userId && v.date >= from && v.status === 'PLANNED').map((v) => ({ id: v.id, label: `${v.date} · ${c.t.customers.find((x) => x.id === v.customerId)?.name ?? ''}` })),
      apply: (c, userId, _mode, toUserId, from) => {
        const list = c.t.visits.filter((v) => v.employeeId === userId && v.date >= from && v.status === 'PLANNED');
        for (const v of list) v.employeeId = toUserId;
        return list.length;
      },
    },
    {
      key: 'records',
      modes: ['KEEP', 'REASSIGN', 'UNASSIGN'],
      defaultTransferMode: 'KEEP',
      defaultExitMode: 'KEEP',
      items: (c, userId) => studioRecords(c).filter((r) => r.ownerUserId === userId && !r.deleted).map((r) => ({ id: r.id, label: `${r.entityKey} ${r.id.slice(0, 8)}` })),
      apply: (c, userId, mode, toUserId) => {
        const list = studioRecords(c).filter((r) => r.ownerUserId === userId && !r.deleted);
        for (const r of list) r.ownerUserId = mode === 'REASSIGN' ? toUserId : null;
        return list.length;
      },
    },
    {
      key: 'beats',
      modes: ['KEEP', 'REASSIGN', 'UNASSIGN'],
      defaultTransferMode: 'KEEP',
      defaultExitMode: 'UNASSIGN',
      items: (c, userId, from) => c.t.beatAssignments.filter((a) => a.kind === 'USER' && a.targetId === userId && (a.effectiveTo === null || a.effectiveTo >= from)).map((a) => ({ id: a.beatId, label: c.t.beats.find((b) => b.id === a.beatId)?.name ?? a.beatId })),
      // Direct assignments running on the effective day end the day before; REASSIGN opens the same period for the taker.
      apply: (c, userId, mode, toUserId, from, reason) => {
        const list = c.t.beatAssignments.filter((a) => a.kind === 'USER' && a.targetId === userId && (a.effectiveTo === null || a.effectiveTo >= from));
        for (const a of list) {
          const to = a.effectiveTo;
          const start = a.effectiveFrom > from ? a.effectiveFrom : from;
          a.effectiveTo = addDays(start, -1);
          if (mode === 'REASSIGN') c.t.beatAssignments.push({ id: uuid(), beatId: a.beatId, kind: 'USER', targetId: toUserId!, effectiveFrom: start, effectiveTo: to, reason });
          const beat = c.t.beats.find((b) => b.id === a.beatId);
          if (beat) {
            beat.version++;
            beat.updatedAt = nowIso();
            beatHistPush(c, beat, mode === 'REASSIGN' ? 'REASSIGNED' : 'UNASSIGNED', { fromUserId: userId, toUserId: mode === 'REASSIGN' ? toUserId : null, effectiveFrom: start }, reason);
          }
        }
        c.t.beatAssignments = c.t.beatAssignments.filter((a) => a.effectiveTo === null || a.effectiveTo >= a.effectiveFrom);
        return list.length;
      },
    },
  ];
  const moduleOn = (c: Caller, key: string) => {
    const m = mockEnabledModules(c.tenantId);
    return !m || m.has(key);
  };
  const groupsFor = (c: Caller) => DEP_GROUPS.filter((g) => g.key !== 'beats' || moduleOn(c, 'beat_planning'));
  const pendingApprovals = (c: Caller, userId: string) => {
    const reqs = mockStudioState().tenants[c.tenantId]?.requests ?? [];
    return {
      asApprover: reqs.filter((r) => r.status === 'PENDING' && r.steps.some((s) => s.status === 'PENDING' && s.approvers.some((a) => a.userId === userId && a.status === 'PENDING'))).length,
      asRequester: reqs.filter((r) => r.status === 'PENDING' && r.requesterId === userId).length,
    };
  };
  const dependentsOf = (c: Caller, userId: string, day: string) => {
    const open = (x: { effectiveTo: string | null }) => x.effectiveTo === null || x.effectiveTo >= day;
    const ap = pendingApprovals(c, userId);
    const auto = (group: string, count: number, exit: string) => ({ group, count, modes: ['AUTO'], defaultTransferMode: 'AUTO', defaultExitMode: exit, sample: [] as { id: string; label: string }[] });
    const placements = mockPrimaryNodeOf(c.tenantId, userId, REPORTING_TREE, day) ? 1 : 0;
    return {
      userId,
      effectiveFrom: day,
      groups: [
        ...groupsFor(c).map((g) => {
          const items = g.items(c, userId, day);
          return { group: g.key, count: items.length, modes: [...g.modes], defaultTransferMode: g.defaultTransferMode, defaultExitMode: g.defaultExitMode, sample: items.slice(0, 5) };
        }),
        auto('approvals_as_approver', ap.asApprover, 'AUTO'),
        auto('approvals_as_requester', ap.asRequester, 'KEEP'),
        auto('territories', c.t.empTerritories.filter((x) => x.userId === userId && open(x)).length, 'END'),
        auto('placements', placements, 'END'),
        auto('teams', c.t.members.filter((m) => m.userId === userId && open(m)).length, 'END'),
      ],
    };
  };
  const vIssues = (list: { path: string; code: string; params?: Record<string, unknown> }[]) => err('VALIDATION_FAILED', 'Invalid request', 400, list);
  /** Validates `reassignments` and resolves every group's mode (default per move kind) and taker. */
  const planMoves = (c: Caller, userId: string, raw: unknown, kind: 'TRANSFER' | 'DEACTIVATE' | 'EXIT', from: string) => {
    const rs = Array.isArray(raw) ? (raw as { group?: unknown; mode?: unknown; toUserId?: unknown }[]) : [];
    const groups = groupsFor(c);
    const issues: { path: string; code: string; params?: Record<string, unknown> }[] = [];
    const seen = new Set<string>();
    rs.forEach((r, i) => {
      const def = groups.find((g) => g.key === r.group);
      if (!def) return void issues.push({ path: `reassignments.${i}.group`, code: 'UNKNOWN_GROUP' });
      if (seen.has(def.key)) issues.push({ path: `reassignments.${i}.group`, code: 'DUPLICATE' });
      seen.add(def.key);
      if (!def.modes.includes(r.mode as Mode)) issues.push({ path: `reassignments.${i}.mode`, code: 'MODE_NOT_ALLOWED', params: { modes: def.modes } });
      if (r.mode === 'REASSIGN' && !nstr(r.toUserId)) issues.push({ path: `reassignments.${i}.toUserId`, code: 'REQUIRED' });
      if (nstr(r.toUserId) === userId) issues.push({ path: `reassignments.${i}.toUserId`, code: 'SAME_PERSON' });
    });
    if (issues.length) throw vIssues(issues);
    const editable = mockVisibleUsers(c.tenantId, c.userId, PERMS7.employeeEdit);
    return groups.map((def) => {
      const r = rs.find((x) => x.group === def.key);
      const mode = (r?.mode as Mode | undefined) ?? (kind === 'TRANSFER' ? def.defaultTransferMode : def.defaultExitMode);
      const toUserId = mode === 'REASSIGN' ? nstr(r?.toUserId) : null;
      if (mode === 'REASSIGN' && !toUserId) throw vIssues([{ path: 'reassignments', code: 'REASSIGNMENT_REQUIRED', params: { group: def.key } }]);
      if (toUserId) {
        const to = userRow(c.tenantId, toUserId);
        if (!to || (editable !== 'ALL' && !editable.has(toUserId))) throw vIssues([{ path: 'reassignments', code: 'NOT_FOUND', params: { group: def.key } }]);
        if (to.status !== 'ACTIVE') throw vIssues([{ path: 'reassignments', code: 'NOT_ACTIVE', params: { group: def.key } }]);
      }
      return { def, mode, toUserId, count: def.items(c, userId, from).length };
    });
  };
  /**
   * P11-C51 `contact` as it is before the move, and its warnings (never a refusal): the last working day as named, else
   * the day before today; UNSENT_WORK from the queues the active phones reported (null = not known, not counted), then
   * NO_CONTACT_SINCE_WORKING_DAY.
   */
  const phoneContact = (c: Caller, userId: string, lastWorkingDay: string | null, unsentAfter: 'CANNOT_BE_SENT' | 'STILL_ACCEPTED') => {
    const devices = mockPhoneDevices(c.tenantId, userId);
    const lastContactAt = devices.reduce<string | null>((a, d) => (d.lastSeenAt && (!a || d.lastSeenAt > a) ? d.lastSeenAt : a), null);
    const day = lastWorkingDay && lastWorkingDay < today() ? lastWorkingDay : addDays(today(), -1);
    return { lastContactAt, lastWorkReceivedAt: null, lastWorkingDay: day, devices, unsentAfter };
  };
  /** As the server's contactWarnings (people/phone-contact.ts): queues of active phones, then no contact since the last working day. */
  const contactWarnings = (x: ReturnType<typeof phoneContact>) => {
    const out: { code: string; params: Record<string, unknown> }[] = [];
    const waiting = x.devices.flatMap((d) => (d.status === 'ACTIVE' && d.unsent && d.unsent.operations + d.unsent.files > 0 ? [d.unsent] : []));
    const oldest = (vs: (string | null)[]) => vs.filter((v): v is string => !!v).sort()[0] ?? null;
    if (waiting.length)
      out.push({
        code: 'UNSENT_WORK',
        params: {
          operations: waiting.reduce((n, u) => n + u.operations, 0),
          files: waiting.reduce((n, u) => n + u.files, 0),
          oldestAt: oldest(waiting.map((u) => u.oldestAt)),
          reportedAt: oldest(waiting.map((u) => u.reportedAt)),
        },
      });
    if ((x.devices.length > 0 || x.lastContactAt) && x.lastWorkingDay && (!x.lastContactAt || x.lastContactAt.slice(0, 10) < x.lastWorkingDay))
      out.push({ code: 'NO_CONTACT_SINCE_WORKING_DAY', params: { lastContactAt: x.lastContactAt, lastWorkingDay: x.lastWorkingDay } });
    return out;
  };
  const handOver = (c: Caller, userId: string, plan: ReturnType<typeof planMoves>, from: string, preview: boolean) =>
    // P11-C65: the typed reason stays with the office (transfer history, audit); the work's histories get the neutral code
    plan.map((p) => ({ group: p.def.key, mode: p.mode, toUserId: p.toUserId, count: p.mode === 'KEEP' || p.count === 0 || preview ? p.count : p.def.apply(c, userId, p.mode, p.toUserId, from, HANDED_OVER) }));
  /** Where a person stands on `day` (placements / memberships valid that day; manager = nearest ancestor's primary person). */
  const snapshotOn = (c: Caller, userId: string, day: string) => {
    const rep = mockPrimaryNodeOf(c.tenantId, userId, REPORTING_TREE, day);
    const repNode = rep ? reportingIndex(c.tenantId).get(rep) : undefined;
    const ms = c.t.members.filter((m) => m.userId === userId && m.isPrimary !== false && validOn(m, day));
    const team = ms[0] ? c.t.teams.find((x) => x.id === ms[0].teamId) : undefined;
    let managerUserId: string | null = null;
    if (rep) {
      let p = reportingIndex(c.tenantId).get(rep)?.parentId ?? null;
      for (let i = 0; p && i < 50 && !managerUserId; i++) {
        managerUserId = mockTenantUsers(c.tenantId).find((u) => u.id !== userId && mockPrimaryNodeOf(c.tenantId, u.id, REPORTING_TREE, day) === p)?.id ?? null;
        p = reportingIndex(c.tenantId).get(p)?.parentId ?? null;
      }
    }
    return {
      reporting: repNode ? { nodeId: repNode.id, code: repNode.code, name: repNode.name } : null,
      territories: c.t.empTerritories
        .filter((x) => x.userId === userId && validOn(x, day))
        .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary))
        .map((x) => ({ ...nodeRef(c, x.nodeId)!, isPrimary: x.isPrimary }))
        .filter((x) => x.nodeId),
      team: team ? { id: team.id, name: team.name } : null,
      managerUserId,
    };
  };
  /**
   * §11.9.1 role periods: the closed ones the mock recorded plus one period per current role (from the account's
   * creation, source BACKFILL like the migration); an exit closes the open periods the day after the last working day.
   */
  const rolePeriods = (c: Caller, userId: string) => {
    const closed = (c.t.roleHistory ?? []).filter((r) => r.userId === userId);
    const u = userRow(c.tenantId, userId);
    const from = (u?.createdAt ? dayOf(u.createdAt) : '2020-01-01');
    const exit = c.t.employeeHistory.find((h) => h.userId === userId && h.type === 'EXIT');
    const open = mockRolesOf(c.tenantId, userId)
      .filter((r) => !closed.some((x) => x.roleId === r.id && x.validTo === null))
      .map((r) => ({
        id: `rh-${userId}-${r.id}`,
        userId,
        roleId: r.id,
        key: r.key,
        name: r.name,
        validFrom: from,
        validTo: exit ? addDays(exit.effectiveOn, 1) : null,
        source: 'BACKFILL',
        reason: null,
        actorId: null,
        endedSource: exit ? 'EXIT' : null,
        endedReason: exit?.reason ?? null,
        endedBy: exit?.actorUserId ?? null,
      }));
    return [...closed, ...open];
  };
  const moveSnap = (c: Caller, userId: string, day: string): MoveSnap => {
    const s = snapshotOn(c, userId, day);
    return { status: userRow(c.tenantId, userId)?.status ?? 'ACTIVE', reporting: s.reporting, territories: s.territories, team: s.team, calendarId: calendarOverrideOn(c.t, userId, day)?.calendarId ?? null };
  };
  const empStatusHist = (c: Caller, userId: string, fromStatus: string | null, toStatus: string, effectiveOn: string, reason: string | null) =>
    c.t.employeeHistory.push({ id: uuid(), userId, type: 'STATUS', at: nowIso(), effectiveOn, actorUserId: c.userId, reason, fromStatus, toStatus, before: null, after: null, reassignments: null });
  const historyDto = (c: Caller, h: MEmpHist) => ({
    id: h.id,
    type: h.type,
    at: h.at,
    effectiveOn: h.effectiveOn,
    actor: h.actorUserId ? { id: h.actorUserId, name: userName(c.tenantId, h.actorUserId) ?? '' } : null,
    // why somebody was moved or left is a personnel matter (P11-C65, server 48a4dd4): only for the office
    reason: c.perms.has('hierarchy.assignment.manage') || c.perms.has('employee.record.edit') ? h.reason : null,
    fromStatus: h.fromStatus,
    toStatus: h.toStatus,
    before: h.before,
    after: h.after,
    reassignments: h.reassignments,
  });
  /** Idempotency-Key replay (24 h on the server): same key + caller + path → the first answer. */
  const idempotent = <T>(c: Caller, req: MockRequest, run: () => T): T => {
    const k = req.headers.get('Idempotency-Key');
    if (!k) return run();
    const id = `${c.userId}:${req.method}:${req.path}:${k}`;
    if (id in c.t.ops) return c.t.ops[id] as T;
    const out = run();
    c.t.ops[id] = out;
    save();
    return out;
  };
  const transfer = (c: Caller, userId: string, b: Record<string, unknown>, preview: boolean) => {
    const reason = reasonOf(b);
    const hasReporting = b.reporting !== undefined && b.reporting !== null;
    const hasTerritories = b.territories !== undefined && b.territories !== null;
    if ((hasReporting || hasTerritories) && !c.perms.has('hierarchy.assignment.manage')) throw err('FORBIDDEN', 'You do not have access to this function', 403, { permission: 'hierarchy.assignment.manage' });
    if (b.calendarId !== undefined && !c.perms.has('org.calendar.manage')) throw err('FORBIDDEN', 'You do not have access to this function', 403, { permission: 'org.calendar.manage' });
    visibleEmployee(c, userId);
    const u = userRow(c.tenantId, userId);
    if (!u) throw notFound('Employee');
    if (u.status !== 'ACTIVE') throw err('INVALID_TRANSITION', 'Only active people can be transferred', 409, { from: u.status });
    const d = today();
    const from = b.effectiveFrom ? dateOf(b.effectiveFrom, 'effectiveFrom') : d;
    if (from < d && !c.perms.has('org.hierarchy.backdate')) throw err('FORBIDDEN', 'Back-dating needs its own permission', 403, { permission: 'org.hierarchy.backdate', path: 'effectiveFrom' });
    const rs = Array.isArray(b.reassignments) ? (b.reassignments as { mode?: unknown }[]) : [];
    if (!hasReporting && !hasTerritories && b.teamId === undefined && b.calendarId === undefined && !rs.some((r) => r.mode !== 'KEEP')) throw vIssues([{ path: '', code: 'NO_CHANGE' }]);
    const plan = planMoves(c, userId, b.reassignments, 'TRANSFER', from);
    const rep = hasReporting ? (b.reporting as { toNodeId?: unknown }) : null;
    const toNodeId = rep ? str(rep.toNodeId) : null;
    if (rep && !reportingIndex(c.tenantId).has(toNodeId!)) throw vIssues([{ path: 'reporting.toNodeId', code: 'NOT_FOUND' }]);
    const terr = hasTerritories ? (b.territories as { primaryNodeId?: unknown; additionalNodeIds?: unknown }) : null;
    const primary = terr ? nstr(terr.primaryNodeId) : null;
    const additional = terr && Array.isArray(terr.additionalNodeIds) ? terr.additionalNodeIds.map(String) : [];
    if (terr) for (const id of [primary, ...additional]) if (id && !nodeIndex(c.tenantId).has(id)) throw vIssues([{ path: 'territories.primaryNodeId', code: 'NOT_FOUND' }]);
    const teamId = b.teamId === undefined ? undefined : nstr(b.teamId);
    if (teamId && !c.t.teams.some((x) => x.id === teamId && x.active)) throw vIssues([{ path: 'teamId', code: 'NOT_FOUND' }]);
    const calendarId = b.calendarId === undefined ? undefined : nstr(b.calendarId);
    if (calendarId && !liveCalendars(c.t).some((x) => x.id === calendarId && x.active)) throw vIssues([{ path: 'calendarId', code: 'NOT_FOUND' }]);
    const before = moveSnap(c, userId, from < d ? from : d);
    const warnings: { code: string; params: Record<string, unknown> }[] = [];
    const curNode = mockPrimaryNodeOf(c.tenantId, userId, REPORTING_TREE, from);
    if (toNodeId && curNode === toNodeId) warnings.push({ code: 'SAME_REPORTING_NODE', params: {} });
    const approvalsBefore = pendingApprovals(c, userId).asApprover;
    const contact = phoneContact(c, userId, null, 'STILL_ACCEPTED');
    warnings.push(...contactWarnings(contact));
    const reassignments = handOver(c, userId, plan, from, preview);
    let after: MoveSnap;
    if (preview) {
      const team = teamId === undefined ? before.team : teamId ? { id: teamId, name: c.t.teams.find((x) => x.id === teamId)?.name ?? '' } : null;
      after = {
        status: before.status,
        reporting: toNodeId && curNode !== toNodeId ? (() => { const n = reportingIndex(c.tenantId).get(toNodeId)!; return { nodeId: n.id, code: n.code, name: n.name }; })() : before.reporting,
        territories: terr ? [primary, ...additional].filter((x): x is string => Boolean(x)).map((id, i) => ({ ...nodeRef(c, id)!, isPrimary: i === 0 && Boolean(primary) })) : before.territories,
        team,
        calendarId: calendarId === undefined ? before.calendarId : calendarId,
      };
    } else {
      if (toNodeId && curNode !== toNodeId) mockTransferPlacement(c.tenantId, userId, REPORTING_TREE, toNodeId, from);
      if (terr) applyTerritories(c, userId, primary, additional, from);
      if (teamId !== undefined) {
        const day = from < d ? d : from;
        for (const m of c.t.members.filter((y) => y.userId === userId && (y.effectiveTo === null || y.effectiveTo >= day) && (teamId === null || y.isPrimary !== false))) m.effectiveTo = addDays(day, -1);
        if (teamId) c.t.members.push({ id: uuid(), teamId, userId, isPrimary: true, effectiveFrom: day, effectiveTo: null });
        c.t.members = c.t.members.filter((m) => m.effectiveTo === null || m.effectiveTo >= m.effectiveFrom);
      }
      if (calendarId !== undefined) {
        const day = from < d ? d : from;
        for (const a of c.t.calendarAssignments.filter((y) => y.userId === userId && (y.effectiveTo === null || y.effectiveTo >= day))) a.effectiveTo = addDays(a.effectiveFrom >= day ? a.effectiveFrom : day, -1);
        c.t.calendarAssignments = c.t.calendarAssignments.filter((a) => a.effectiveTo === null || a.effectiveTo >= a.effectiveFrom);
        if (calendarId) c.t.calendarAssignments.push({ id: uuid(), userId, calendarId, effectiveFrom: day, effectiveTo: null });
      }
      after = moveSnap(c, userId, from);
    }
    const out = {
      userId,
      kind: 'TRANSFER' as const,
      preview,
      effectiveFrom: from,
      before,
      after,
      reassignments,
      approvalsRerouted: toNodeId || terr ? approvalsBefore : 0,
      revokedSessions: 0,
      revokedDevices: 0,
      warnings,
      historyId: null as string | null,
      contact,
    };
    if (preview) return out;
    const h: MEmpHist = { id: uuid(), userId, type: 'TRANSFER', at: nowIso(), effectiveOn: from, actorUserId: c.userId, reason, fromStatus: null, toStatus: null, before, after, reassignments };
    c.t.employeeHistory.push(h);
    profileOf(c.t, userId).version++;
    audit(c, 'employee.transferred', 'user', userId, reason, after, before, { effectiveFrom: from, reassignments, sensitive: true });
    save();
    return { ...out, historyId: h.id };
  };
  const exitPerson = (c: Caller, userId: string, b: Record<string, unknown>, preview: boolean) => {
    const reason = reasonOf(b);
    const kind = str(b.kind) as 'DEACTIVATE' | 'EXIT';
    if (kind !== 'DEACTIVATE' && kind !== 'EXIT') throw vIssues([{ path: 'kind', code: 'NOT_IN_LIST', params: { values: ['DEACTIVATE', 'EXIT'] } }]);
    if (kind === 'EXIT' && !c.perms.has('hierarchy.assignment.manage')) throw err('FORBIDDEN', 'You do not have access to this function', 403, { permission: 'hierarchy.assignment.manage' });
    const revokeDevices = typeof b.revokeDevices === 'boolean' ? b.revokeDevices : kind === 'EXIT';
    if (revokeDevices && !c.perms.has('device.record.revoke')) throw err('FORBIDDEN', 'You do not have access to this function', 403, { permission: 'device.record.revoke' });
    visibleEmployee(c, userId);
    const u = userRow(c.tenantId, userId);
    if (!u) throw notFound('Employee');
    if (userId === c.userId) throw err('INVALID_TRANSITION', 'You cannot deactivate yourself', 409, { reason: 'SELF' });
    const to = kind === 'EXIT' ? 'EXITED' : 'INACTIVE';
    const allowed = kind === 'EXIT' ? ['ACTIVE', 'INACTIVE', 'LOCKED', 'SUSPENDED'] : ['ACTIVE', 'LOCKED', 'SUSPENDED'];
    if (!allowed.includes(u.status)) throw err('INVALID_TRANSITION', `A ${u.status} person cannot be set to ${to}`, 409, { from: u.status, to });
    const d = today();
    const last = b.lastWorkingDay ? dateOf(b.lastWorkingDay, 'lastWorkingDay') : d;
    if (last > d) throw vIssues([{ path: 'lastWorkingDay', code: 'IN_FUTURE' }]);
    const exitReasonCode = nstr(b.exitReasonCode);
    if (exitReasonCode && !masterCodes(c.tenantId, 'exit_reason').has(exitReasonCode)) throw vIssues([{ path: 'exitReasonCode', code: 'NOT_IN_LIST', params: { list: 'exit_reason' } }]);
    const next = addDays(last, 1);
    const from = next > d ? d : next;
    const plan = planMoves(c, userId, b.reassignments, kind, from);
    const before = moveSnap(c, userId, d);
    const warnings: { code: string; params: Record<string, unknown> }[] = plan.filter((p) => p.mode === 'KEEP' && p.count > 0).map((p) => ({ code: 'WORK_LEFT_WITH_PERSON', params: { group: p.def.key, count: p.count } }));
    const approvals = pendingApprovals(c, userId).asApprover;
    const contact = phoneContact(c, userId, last, 'CANNOT_BE_SENT');
    warnings.push(...contactWarnings(contact));
    const reassignments = handOver(c, userId, plan, from, preview);
    const devices = revokeDevices ? 1 : 0;
    let after: MoveSnap;
    if (preview) after = kind === 'EXIT' ? { status: to, reporting: null, territories: [], team: null, calendarId: before.calendarId } : { ...before, status: to };
    else {
      if (kind === 'EXIT') {
        mockEndPlacements(c.tenantId, userId, last);
        for (const x of c.t.empTerritories.filter((y) => y.userId === userId && (y.effectiveTo === null || y.effectiveTo > last))) x.effectiveTo = x.effectiveFrom > last ? addDays(x.effectiveFrom, -1) : last;
        for (const m of c.t.members.filter((y) => y.userId === userId && (y.effectiveTo === null || y.effectiveTo > last))) m.effectiveTo = m.effectiveFrom > last ? addDays(m.effectiveFrom, -1) : last;
      }
      mockUpdateTenantUser(c.tenantId, userId, { status: to });
      empStatusHist(c, userId, u.status, to, last, exitReasonCode ? `${exitReasonCode}: ${reason}` : reason);
      after = moveSnap(c, userId, next);
    }
    const out = {
      userId,
      kind,
      preview,
      effectiveFrom: last,
      before,
      after,
      reassignments,
      approvalsRerouted: approvals,
      revokedSessions: 1,
      revokedDevices: devices,
      warnings,
      historyId: null as string | null,
      contact,
    };
    if (preview) return out;
    const h: MEmpHist = { id: uuid(), userId, type: 'EXIT', at: nowIso(), effectiveOn: last, actorUserId: c.userId, reason, fromStatus: null, toStatus: null, before, after, reassignments };
    c.t.employeeHistory.push(h);
    profileOf(c.t, userId).version++;
    audit(c, kind === 'EXIT' ? 'employee.exited' : 'user.deactivated', 'user', userId, reason, after, before, { lastWorkingDay: last, reassignments, revokedDevices: devices, exitReasonCode, wipe: b.wipe === true, sensitive: true });
    save();
    return { ...out, historyId: h.id };
  };
  server
    .on('GET', '/admin/employees/:id/dependents', (req) => {
      const c = need(req, 'employeeView');
      visibleEmployee(c, req.params.id);
      if (!userRow(c.tenantId, req.params.id)) throw notFound('Employee');
      const day = req.query.get('effectiveFrom') ? dateOf(req.query.get('effectiveFrom'), 'effectiveFrom') : today();
      return dependentsOf(c, req.params.id, day);
    })
    .on('POST', '/admin/employees/:id/transfer/preview', (req) => transfer(need(req, 'employeeTransfer'), req.params.id, body(req), true))
    .on('POST', '/admin/employees/:id/transfer', (req) => {
      const c = need(req, 'employeeTransfer');
      return idempotent(c, req, () => transfer(c, req.params.id, body(req), false));
    })
    .on('POST', '/admin/employees/:id/exit/preview', (req) => exitPerson(need(req, 'employeeDeactivate'), req.params.id, body(req), true))
    .on('POST', '/admin/employees/:id/exit', (req) => {
      const c = need(req, 'employeeDeactivate');
      return idempotent(c, req, () => exitPerson(c, req.params.id, body(req), false));
    })
    .on('GET', '/admin/employees/:id/history', (req) => {
      const c = need(req, 'employeeView');
      visibleEmployee(c, req.params.id);
      if (!userRow(c.tenantId, req.params.id)) throw notFound('Employee');
      return c.t.employeeHistory
        .filter((h) => h.userId === req.params.id)
        .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.id < b.id ? 1 : -1))
        .map((h) => historyDto(c, h));
    })
    .on('GET', '/admin/employees/:id/as-of', (req) => {
      const c = need(req, 'employeeView');
      visibleEmployee(c, req.params.id);
      if (!userRow(c.tenantId, req.params.id)) throw notFound('Employee');
      const day = dateOf(req.query.get('date'), 'date');
      // §11.9.1 roles held at any time that day.
      const roles = rolePeriods(c, req.params.id)
        .filter((r) => r.validFrom <= day && (r.validTo === null || r.validTo > day))
        .map((r) => ({ roleId: r.roleId, key: r.key, name: r.name, validFrom: r.validFrom, validTo: r.validTo }));
      return { userId: req.params.id, asOf: day, ...snapshotOn(c, req.params.id, day), roles };
    })
    .on('GET', '/admin/employees/:id/role-history', (req) => {
      const c = need(req, 'employeeView');
      visibleEmployee(c, req.params.id);
      if (!userRow(c.tenantId, req.params.id)) throw notFound('Employee');
      const ref = (id: string | null) => (id ? { id, name: userName(c.tenantId, id) ?? id } : null);
      const full = c.perms.has('role.record.view') || c.perms.has('employee.record.edit');
      return rolePeriods(c, req.params.id)
        .sort((a, b) => b.validFrom.localeCompare(a.validFrom) || a.key.localeCompare(b.key))
        .slice(0, 1000)
        .map((r) => ({
          id: r.id,
          roleId: r.roleId,
          key: r.key,
          name: r.name,
          validFrom: r.validFrom,
          validTo: r.validTo,
          source: r.source,
          // §11.9.9 (SEC2-L1): why and by whom only for role.record.view / employee.record.edit holders.
          reason: full ? r.reason : null,
          actor: full ? ref(r.actorId) : null,
          endedSource: r.endedSource,
          endedReason: full ? r.endedReason : null,
          endedBy: full ? ref(r.endedBy) : null,
        }));
    });

  /* ---------- teams (§11.2) ---------- */
  const teamDto = (c: Caller, x: MTeam) => ({
    id: x.id,
    code: x.code,
    name: x.name,
    labels: x.labels ?? { en: x.name },
    lead: x.leadUserId ? { id: x.leadUserId, name: userName(c.tenantId, x.leadUserId) ?? x.leadUserId } : null,
    territory: nodeRef(c, x.territoryNodeId),
    active: x.active,
    memberCount: c.t.members.filter((m) => m.teamId === x.id && validOn(m, today())).length,
    version: x.version,
  });
  const memberDto = (c: Caller, m: MMember) => ({ membershipId: m.id, userId: m.userId, name: userName(c.tenantId, m.userId) ?? m.userId, employeeCode: userRow(c.tenantId, m.userId)?.employeeCode ?? '', isPrimary: m.isPrimary !== false, effectiveFrom: m.effectiveFrom, effectiveTo: m.effectiveTo });
  const checkLead = (c: Caller, v: unknown) => {
    const id = nstr(v);
    if (id && userRow(c.tenantId, id)?.status !== 'ACTIVE') throw invalid('leadUserId', 'The lead must be an active person');
    return id;
  };
  const checkTeamNode = (c: Caller, v: unknown) => {
    const id = nstr(v);
    if (id && !nodeIndex(c.tenantId).has(id)) throw invalid('territoryNodeId', 'Unknown territory', 'NOT_FOUND');
    return id;
  };
  server
    .on('GET', '/admin/teams', (req) => {
      const c = need(req, 'teamView');
      const q = (req.query.get('search') ?? '').toLowerCase();
      const active = req.query.get('active');
      return c.t.teams
        .filter((x) => !q || `${x.code} ${x.name}`.toLowerCase().includes(q))
        .filter((x) => !active || String(x.active) === active)
        .map((x) => teamDto(c, x))
        .sort((a, b) => a.name.localeCompare(b.name));
    })
    .on('GET', '/admin/teams/:id', (req) => {
      const c = need(req, 'teamView');
      const x = c.t.teams.find((y) => y.id === req.params.id);
      if (!x) throw notFound('Team');
      return teamDto(c, x);
    })
    .on('POST', '/admin/teams', (req) => {
      const c = need(req, 'teamManage');
      const b = body(req);
      const reason = reasonOf(b);
      const code = str(b.code).toUpperCase();
      if (!CODE_RE.test(code)) throw invalid('code', 'Letters, digits, - or _');
      if (c.t.teams.some((x) => x.code.toUpperCase() === code)) throw err('DUPLICATE', 'A team with this code exists', 409, { field: 'code', path: 'code' });
      if (!str(b.name)) throw invalid('name', 'Required');
      const x: MTeam = { id: uuid(), code, name: str(b.name), labels: (b.labels as Record<string, string>) ?? undefined, leadUserId: checkLead(c, b.leadUserId), territoryNodeId: checkTeamNode(c, b.territoryNodeId), active: true, version: 1 };
      c.t.teams.push(x);
      audit(c, 'team.created', 'team', x.id, reason, x);
      save();
      return teamDto(c, x);
    })
    .on('PATCH', '/admin/teams/:id', (req) => {
      const c = need(req, 'teamManage');
      const x = c.t.teams.find((y) => y.id === req.params.id);
      if (!x) throw notFound('Team');
      const b = body(req);
      checkVersion(b, x.version);
      const reason = reasonOf(b);
      const before = { ...x };
      if (b.name !== undefined) {
        if (!str(b.name)) throw invalid('name', 'Required');
        x.name = str(b.name);
      }
      if (b.labels !== undefined) x.labels = b.labels as Record<string, string>;
      if (b.leadUserId !== undefined) x.leadUserId = checkLead(c, b.leadUserId);
      if (b.territoryNodeId !== undefined) x.territoryNodeId = checkTeamNode(c, b.territoryNodeId);
      if (typeof b.active === 'boolean') {
        // active=false ends today's memberships.
        if (!b.active && x.active) for (const m of c.t.members.filter((y) => y.teamId === x.id && validOn(y, today()))) m.effectiveTo = today();
        x.active = b.active;
      }
      x.version++;
      audit(c, 'team.updated', 'team', x.id, reason, x, before);
      save();
      return teamDto(c, x);
    })
    .on('GET', '/admin/teams/:id/members', (req) => {
      const c = need(req, 'teamView');
      if (!c.t.teams.some((y) => y.id === req.params.id)) throw notFound('Team');
      const all = req.query.get('history') === 'true';
      const d = today();
      const vis = mockVisibleUsers(c.tenantId, c.userId, PERMS7.employeeView);
      return c.t.members
        .filter((m) => m.teamId === req.params.id && (all || m.effectiveTo === null || m.effectiveTo >= d))
        .filter((m) => vis === 'ALL' || vis.has(m.userId))
        .map((m) => memberDto(c, m))
        .sort((a, b) => a.name.localeCompare(b.name));
    })
    .on('POST', '/admin/teams/:id/members', (req) => {
      const c = need(req, 'teamManage');
      const x = c.t.teams.find((y) => y.id === req.params.id);
      if (!x) throw notFound('Team');
      const b = body(req);
      const reason = reasonOf(b);
      const from = b.effectiveFrom ? dateOf(b.effectiveFrom, 'effectiveFrom') : today();
      if (from < today()) throw invalid('effectiveFrom', 'Today or later', 'IN_PAST');
      const add = Array.isArray(b.add) ? (b.add as { userId?: unknown; isPrimary?: unknown }[]) : [];
      const remove = Array.isArray(b.remove) ? b.remove.map(String) : [];
      if (!add.length && !remove.length) throw invalid('add', 'Add or remove at least one person');
      let added = 0;
      let removed = 0;
      for (const userId of remove) {
        for (const m of c.t.members.filter((y) => y.teamId === x.id && y.userId === userId && (y.effectiveTo === null || y.effectiveTo >= from))) {
          m.effectiveTo = addDays(from, -1);
          removed++;
          hist(c.t.history, c, userId, 'team.left', { fromValue: x.name, effectiveDate: m.effectiveTo, reason });
        }
      }
      add.forEach((a, i) => {
        const userId = str(a.userId);
        const st = userRow(c.tenantId, userId)?.status;
        if (st !== 'ACTIVE' && st !== 'INVITED') throw invalid(`add.${i}.userId`, 'Choose an active person');
        if (c.t.members.some((m) => m.teamId === x.id && m.userId === userId && (m.effectiveTo === null || m.effectiveTo >= from))) throw err('CONFLICT', 'Already a member', 409, { reason: 'ALREADY_MEMBER', path: `add.${i}.userId` });
        const isPrimary = a.isPrimary !== false;
        // One PRIMARY team per person: a new primary ends the other primary the day before.
        if (isPrimary) for (const m of c.t.members.filter((y) => y.userId === userId && y.isPrimary !== false && (y.effectiveTo === null || y.effectiveTo >= from))) m.effectiveTo = addDays(from, -1);
        c.t.members.push({ id: uuid(), teamId: x.id, userId, isPrimary, effectiveFrom: from, effectiveTo: null });
        added++;
        hist(c.t.history, c, userId, 'team.joined', { toValue: x.name, effectiveDate: from, reason });
      });
      audit(c, 'team.members_changed', 'team', x.id, reason, { added, removed, from });
      save();
      return { teamId: x.id, added, removed };
    });

  /* ---------- §11.4 territory boundaries, geofences, point lookup, organization profile ---------- */
  /** Tree view: territory.node.view or hierarchy.node.view; scope = the caller's TERRITORY nodes (ORG = all). */
  const territoryScope = (c: Caller): ((nodeId: string) => boolean) => {
    const auth = authzOf(c.tenantId, c.userId);
    const scope = ['territory.node.view', 'hierarchy.node.view', 'territory.boundary.manage'].map((k) => auth.scopesByPermission?.[k]?.dataScope).find(Boolean);
    if (!scope || scope === 'ORG') return () => true;
    const nodes = new Set<string>();
    for (const x of currentTerritories(c.t, c.userId)) for (const id of mockSubtreeNodeIds(c.tenantId, x.nodeId)) nodes.add(id);
    return (id) => nodes.has(id);
  };
  const territoryNodeOr = (c: Caller, nodeId: string, path = 'nodeId') => {
    const n = nodeIndex(c.tenantId).get(nodeId);
    if (!n) {
      if (reportingIndex(c.tenantId).has(nodeId)) throw vIssues([{ path, code: 'NOT_A_TERRITORY_NODE' }]);
      throw notFound('Territory');
    }
    if (!territoryScope(c)(nodeId)) throw notFound('Territory');
    return n;
  };
  const geoIssues = (issues: { code: string; path?: string | null; params?: Record<string, unknown> }[], path: string) =>
    vIssues(issues.map((i) => ({ path: i.path ?? path, code: i.code, ...(i.params ? { params: i.params } : {}) })));
  /** GeoJSON (Polygon / MultiPolygon / Feature / FeatureCollection with one) or KML (one Placemark) → a normalized, valid area. */
  const areaOf = (c: Caller, input: { geometry?: unknown; kml?: unknown; format?: string }, path = 'geometry'): Geometry => {
    let g: Geometry | null = null;
    if (input.format === 'KML') {
      const text = typeof input.kml === 'string' ? input.kml : '';
      const r = parseBoundaryFile('x.kml', text, c.t.settings.geo.maxVertices);
      if (!r.geometry) throw geoIssues(r.issues.length ? r.issues : [{ code: 'NOT_A_POLYGON' }], 'kml');
      g = r.geometry;
    } else {
      const raw = input.geometry;
      const r = parseBoundaryFile('x.geojson', typeof raw === 'string' ? raw : JSON.stringify(raw ?? null), c.t.settings.geo.maxVertices);
      if (!r.geometry) throw geoIssues(r.issues.length && r.issues[0].code !== 'PARSE_ERROR' ? r.issues : [{ code: 'NOT_A_POLYGON' }], path);
      g = r.geometry;
    }
    const issues = checkGeometry(g, c.t.settings.geo.maxVertices);
    if (issues.length) throw geoIssues(issues, input.format === 'KML' ? 'kml' : path);
    return g;
  };
  /** Never-blocking warnings: vertices outside the parent's boundary, overlap with a sibling's. */
  const boundaryWarnings = (c: Caller, nodeId: string, g: Geometry) => {
    const out: { code: string; params: Record<string, unknown> }[] = [];
    const n = nodeIndex(c.tenantId).get(nodeId);
    const pts = outerRings(g).flat();
    const parent = n?.parentId ? c.t.boundaries[n.parentId] : undefined;
    if (parent) {
      const outside = pts.filter((p) => !pointInGeometry(p, parent.geometry)).length;
      if (outside) out.push({ code: 'OUTSIDE_PARENT', params: { parentNodeId: n!.parentId, vertices: outside } });
    }
    for (const sib of mockTreeNodes(c.tenantId, TERRITORY_TREE).filter((x) => x.parentId === (n?.parentId ?? null) && x.id !== nodeId)) {
      const b = c.t.boundaries[sib.id];
      if (b && (pts.some((p) => pointInGeometry(p, b.geometry)) || outerRings(b.geometry).flat().some((p) => pointInGeometry(p, g)))) out.push({ code: 'OVERLAPS_SIBLING', params: { nodeId: sib.id, code: sib.code } });
    }
    return out;
  };
  const boundaryDto = (c: Caller, nodeId: string) => {
    const b = c.t.boundaries[nodeId];
    const n = nodeIndex(c.tenantId).get(nodeId);
    if (!b || !n) return null;
    return { nodeId, nodeCode: n.code, nodeName: n.name, geometry: b.geometry, source: b.source, vertexCount: vertexCount(b.geometry), areaKm2: areaKm2(b.geometry), bbox: bboxOf(b.geometry), version: b.version, updatedAt: b.updatedAt };
  };
  const saveBoundary = (c: Caller, nodeId: string, g: Geometry, source: MBoundary['source'], reason: string) => {
    const cur = c.t.boundaries[nodeId];
    const version = (cur?.version ?? Math.max(0, ...c.t.boundaryHistory.filter((h) => h.nodeId === nodeId).map((h) => h.version))) + 1;
    c.t.boundaries[nodeId] = { geometry: g, source, version, updatedAt: nowIso() };
    c.t.boundaryHistory.push({ id: uuid(), nodeId, version, action: 'SAVED', vertexCount: vertexCount(g), reason, actorUserId: c.userId, at: nowIso(), geometry: g });
    mockSetNodeBoundary(c.tenantId, nodeId, true);
    audit(c, 'territory.boundary_saved', 'hierarchy_node', nodeId, reason, { version, source, vertexCount: vertexCount(g) }, cur ? { version: cur.version, vertexCount: vertexCount(cur.geometry) } : null);
  };
  server
    .on('GET', '/admin/territories/boundaries', (req) => {
      const c = need(req, 'territoryView');
      const root = req.query.get('rootNodeId');
      const sub = root ? (territoryNodeOr(c, root, 'rootNodeId'), mockSubtreeNodeIds(c.tenantId, root)) : null;
      const bb = (req.query.get('bbox') ?? '').split(',').map(Number);
      const box = bb.length === 4 && bb.every(Number.isFinite) ? { minLng: bb[0], minLat: bb[1], maxLng: bb[2], maxLat: bb[3] } : null;
      const inScope = territoryScope(c);
      // §11.8.3: paged (default 100, max 500); geometry only with `geometry=full`, or by default with bbox / rootNodeId.
      const g = req.query.get('geometry');
      const full = g === 'full' || (g !== 'none' && Boolean(root || box));
      const rows = Object.keys(c.t.boundaries)
        .filter((id) => inScope(id) && (!sub || sub.has(id)))
        .map((id) => boundaryDto(c, id))
        .filter((x): x is NonNullable<typeof x> => x !== null)
        .filter((x) => !box || !(x.bbox.maxLng < box.minLng || x.bbox.minLng > box.maxLng || x.bbox.maxLat < box.minLat || x.bbox.minLat > box.maxLat))
        .sort((a, b) => a.nodeCode.localeCompare(b.nodeCode))
        .map((x) => (full ? x : { ...x, geometry: null }));
      return mockPage(rows, Number(req.query.get('page') ?? 1), Math.min(500, Number(req.query.get('pageSize') ?? 100)));
    })
    .on('POST', '/admin/territories/boundaries/import', (req) => {
      const c = need(req, 'territoryManage');
      const b = body(req);
      const reason = reasonOf(b);
      const format = str(b.format);
      if (format !== 'GEOJSON' && format !== 'KML') throw vIssues([{ path: 'format', code: 'NOT_IN_LIST' }]);
      const dryRun = b.dryRun === true;
      const matchBy = str(b.matchBy) === 'name' ? 'name' : 'code';
      const nodes = mockTreeNodes(c.tenantId, TERRITORY_TREE);
      // Features: GeoJSON Features (property `code` any case / `name`) or KML Placemarks (ExtendedData code / <name>).
      const features: { key: string | null; input: { geometry?: unknown; kml?: string; format: string } }[] = [];
      if (format === 'GEOJSON') {
        let json: unknown = b.content;
        if (typeof json === 'string') {
          try {
            json = JSON.parse(json);
          } catch {
            throw vIssues([{ path: 'content', code: 'NOT_A_POLYGON' }]);
          }
        }
        const fc = json as { type?: string; features?: { properties?: Record<string, unknown>; geometry?: unknown }[] };
        for (const f of fc?.type === 'FeatureCollection' && Array.isArray(fc.features) ? fc.features : [json as { properties?: Record<string, unknown>; geometry?: unknown }]) {
          const props = Object.fromEntries(Object.entries(f?.properties ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
          features.push({ key: props[matchBy] === undefined || props[matchBy] === null ? null : String(props[matchBy]), input: { geometry: f?.geometry, format } });
        }
      } else {
        const doc = new DOMParser().parseFromString(typeof b.content === 'string' ? b.content : '', 'application/xml');
        for (const pm of Array.from(doc.getElementsByTagName('Placemark'))) {
          const data = Array.from(pm.getElementsByTagName('Data')).find((x) => x.getAttribute('name')?.toLowerCase() === 'code');
          const key = matchBy === 'code' ? (data?.getElementsByTagName('value')[0]?.textContent ?? null) : (pm.getElementsByTagName('name')[0]?.textContent ?? null);
          features.push({ key: key?.trim() || null, input: { kml: `<kml>${new XMLSerializer().serializeToString(pm)}</kml>`, format } });
        }
      }
      if (features.length > 500) throw vIssues([{ path: 'content', code: 'TOO_MANY_FEATURES', params: { features: features.length, max: 500 } }]);
      const items = features.map((f, index) => {
        const node = f.key ? nodes.find((n) => (matchBy === 'code' ? n.code.toUpperCase() === f.key!.toUpperCase() : n.name.toLowerCase() === f.key!.toLowerCase())) : undefined;
        if (!node || !territoryScope(c)(node.id)) return { index, key: f.key, nodeId: null, status: 'FAILED' as const, issues: [{ code: 'NODE_NOT_FOUND', params: { matchBy } }], warnings: [] };
        try {
          const g = areaOf(c, f.input);
          const warnings = boundaryWarnings(c, node.id, g);
          if (!dryRun) saveBoundary(c, node.id, g, format === 'KML' ? 'KML' : 'GEOJSON', reason);
          return { index, key: f.key, nodeId: node.id, status: dryRun ? ('VALID' as const) : ('SAVED' as const), issues: [], warnings };
        } catch (e) {
          const det = e instanceof ApiError && Array.isArray(e.details) ? (e.details as { code: string; params?: Record<string, unknown> }[]) : [{ code: 'NOT_A_POLYGON' }];
          return { index, key: f.key, nodeId: node.id, status: 'FAILED' as const, issues: det.map((x) => ({ code: x.code, params: x.params ?? {} })), warnings: [] };
        }
      });
      if (!dryRun) save();
      return { dryRun, features: features.length, saved: items.filter((i) => i.status === 'SAVED').length, failed: items.filter((i) => i.status === 'FAILED').length, items };
    })
    .on('GET', '/admin/territories/locate', (req) => {
      const c = need(req, 'territoryView');
      const lat = Number(req.query.get('lat'));
      const lng = Number(req.query.get('lng'));
      if (!Number.isFinite(lat) || Math.abs(lat) > 90) throw vIssues([{ path: 'lat', code: 'OUT_OF_RANGE' }]);
      if (!Number.isFinite(lng) || Math.abs(lng) > 180) throw vIssues([{ path: 'lng', code: 'OUT_OF_RANGE' }]);
      const p = { lat, lng };
      const inScope = territoryScope(c);
      const depthOf = (id: string) => {
        let d = 0;
        for (let n = nodeIndex(c.tenantId).get(id); n?.parentId && d < 50; n = nodeIndex(c.tenantId).get(n.parentId)) d++;
        return d;
      };
      const nodes = Object.entries(c.t.boundaries)
        .filter(([id, b]) => inScope(id) && pointInGeometry(p, b.geometry))
        .map(([id]) => ({ nodeId: id, code: nodeIndex(c.tenantId).get(id)?.code ?? '', name: nodeIndex(c.tenantId).get(id)?.name ?? '', depth: depthOf(id) }))
        .sort((a, b) => b.depth - a.depth);
      const geofences = c.t.geofences
        .filter((g) => !g.deleted && g.active && geofenceVisible(c)(g))
        .map((g) => ({ g, d: g.shape === 'CIRCLE' ? haversineM(p, { lat: g.centerLat!, lng: g.centerLng! }) : null }))
        .filter(({ g, d }) => (g.shape === 'CIRCLE' ? d! <= g.radiusM! : pointInGeometry(p, g.geometry)))
        .map(({ g, d }) => ({ id: g.id, code: g.code, name: g.name, distanceM: d === null ? null : Math.round(d) }));
      return { lat, lng, nodes, geofences };
    })
    .on('GET', '/admin/territories/:nodeId/boundary', (req) => {
      const c = need(req, 'territoryView');
      territoryNodeOr(c, req.params.nodeId);
      return boundaryDto(c, req.params.nodeId);
    })
    .on('PUT', '/admin/territories/:nodeId/boundary', (req) => {
      const c = need(req, 'territoryManage');
      const n = territoryNodeOr(c, req.params.nodeId);
      const b = body(req);
      const reason = reasonOf(b);
      const format = str(b.format) as MBoundary['source'];
      if (!['GEOJSON', 'KML', 'DRAWN'].includes(format)) throw vIssues([{ path: 'format', code: 'NOT_IN_LIST' }]);
      const cur = c.t.boundaries[n.id];
      if (cur && b.version !== cur.version) throw err('CONFLICT', 'The boundary was changed by someone else', 409, { reason: 'VERSION_CONFLICT', currentVersion: cur.version });
      if (!cur && b.version !== undefined && b.version !== null) throw err('CONFLICT', 'The boundary was changed by someone else', 409, { reason: 'VERSION_CONFLICT', currentVersion: null });
      const g = areaOf(c, { geometry: b.geometry, kml: b.kml, format });
      const warnings = boundaryWarnings(c, n.id, g);
      saveBoundary(c, n.id, g, format, reason);
      save();
      return { ...boundaryDto(c, n.id)!, warnings };
    })
    .on('DELETE', '/admin/territories/:nodeId/boundary', (req) => {
      const c = need(req, 'territoryManage');
      const n = territoryNodeOr(c, req.params.nodeId);
      const cur = c.t.boundaries[n.id];
      if (!cur) throw notFound('Boundary');
      const b = body(req);
      checkVersion(b, cur.version);
      const reason = reasonOf(b);
      delete c.t.boundaries[n.id];
      c.t.boundaryHistory.push({ id: uuid(), nodeId: n.id, version: cur.version + 1, action: 'REMOVED', vertexCount: null, reason, actorUserId: c.userId, at: nowIso(), geometry: null });
      mockSetNodeBoundary(c.tenantId, n.id, false);
      audit(c, 'territory.boundary_removed', 'hierarchy_node', n.id, reason, null, { version: cur.version, vertexCount: vertexCount(cur.geometry) });
      save();
      return { nodeId: n.id, deleted: true };
    })
    .on('GET', '/admin/territories/:nodeId/boundary/history', (req) => {
      const c = need(req, 'territoryView');
      territoryNodeOr(c, req.params.nodeId);
      return c.t.boundaryHistory
        .filter((h) => h.nodeId === req.params.nodeId)
        .slice()
        .reverse()
        .map(({ nodeId: _n, ...h }) => (void _n, h));
    });

  /* geofences: linked to a node → the caller's node scope; unlinked ones are organization-wide */
  const geofenceVisible = (c: Caller) => {
    const inScope = territoryScope(c);
    return (g: MGeofence) => !g.territoryNodeId || inScope(g.territoryNodeId);
  };
  const geofenceDto = (g: MGeofence) => {
    const { deleted: _d, ...rest } = g;
    void _d;
    const shape = g.shape === 'CIRCLE' && g.centerLat !== null && g.centerLng !== null && g.radiusM !== null ? circleBox(g.centerLat, g.centerLng, g.radiusM) : bboxOf(g.geometry);
    return { ...rest, bbox: shape };
  };
  const circleBox = (lat: number, lng: number, r: number) => {
    const dLat = r / 111_320;
    const dLng = r / (111_320 * Math.cos((lat * Math.PI) / 180));
    return { minLat: lat - dLat, minLng: lng - dLng, maxLat: lat + dLat, maxLng: lng + dLng };
  };
  const geofenceFields = (c: Caller, b: Record<string, unknown>, cur?: MGeofence) => {
    const shape = (b.shape ?? cur?.shape) as MGeofence['shape'];
    if (shape !== 'CIRCLE' && shape !== 'POLYGON') throw vIssues([{ path: 'shape', code: 'NOT_IN_LIST' }]);
    const name = b.name !== undefined ? str(b.name) : (cur?.name ?? '');
    if (!name) throw vIssues([{ path: 'name', code: 'REQUIRED' }]);
    const territoryNodeId = b.territoryNodeId !== undefined ? nstr(b.territoryNodeId) : (cur?.territoryNodeId ?? null);
    if (territoryNodeId) territoryNodeOr(c, territoryNodeId, 'territoryNodeId');
    const customerId = b.customerId !== undefined ? nstr(b.customerId) : (cur?.customerId ?? null);
    if (customerId && !c.t.customers.some((x) => x.id === customerId && !x.deleted)) throw vIssues([{ path: 'customerId', code: 'NOT_FOUND' }]);
    let centerLat: number | null = null;
    let centerLng: number | null = null;
    let radiusM: number | null = null;
    let geometry: Geometry | null = null;
    if (shape === 'CIRCLE') {
      centerLat = Number(b.centerLat ?? cur?.centerLat);
      centerLng = Number(b.centerLng ?? cur?.centerLng);
      if (!Number.isFinite(centerLat) || Math.abs(centerLat) > 90) throw vIssues([{ path: 'centerLat', code: 'OUT_OF_RANGE' }]);
      if (!Number.isFinite(centerLng) || Math.abs(centerLng) > 180) throw vIssues([{ path: 'centerLng', code: 'OUT_OF_RANGE' }]);
      radiusM = Number(b.radiusM ?? cur?.radiusM);
      if (!Number.isInteger(radiusM) || radiusM < GEOFENCE_RADIUS_M.min || radiusM > GEOFENCE_RADIUS_M.max) throw vIssues([{ path: 'radiusM', code: 'OUT_OF_RANGE', params: { ...GEOFENCE_RADIUS_M } }]);
    } else geometry = areaOf(c, { geometry: b.geometry ?? cur?.geometry, format: 'GEOJSON' });
    return { name, shape, centerLat, centerLng, radiusM, geometry, customerId, territoryNodeId, active: typeof b.active === 'boolean' ? b.active : (cur?.active ?? true) };
  };
  const geofenceOr404 = (c: Caller, id: string) => {
    const g = c.t.geofences.find((x) => x.id === id && !x.deleted);
    if (!g || !geofenceVisible(c)(g)) throw notFound('Geofence');
    return g;
  };
  server
    .on('GET', '/admin/geofences', (req) => {
      const c = need(req, 'geofenceView');
      const q = (req.query.get('search') ?? '').toLowerCase();
      const customerId = req.query.get('customerId');
      const node = req.query.get('territoryNodeId');
      const active = req.query.get('active');
      const rows = c.t.geofences
        .filter((g) => !g.deleted && geofenceVisible(c)(g))
        .filter((g) => !q || `${g.code} ${g.name}`.toLowerCase().includes(q))
        .filter((g) => !customerId || g.customerId === customerId)
        .filter((g) => !node || g.territoryNodeId === node)
        .filter((g) => !active || String(g.active) === active)
        .sort((a, b) => a.code.localeCompare(b.code))
        .map(geofenceDto);
      return mockPage(rows, Number(req.query.get('page') ?? 1), Math.min(200, Number(req.query.get('pageSize') ?? 50)));
    })
    .on('POST', '/admin/geofences', (req) => {
      const c = need(req, 'geofenceManage');
      const b = body(req);
      const reason = reasonOf(b);
      const code = str(b.code).toUpperCase();
      if (!CODE_RE.test(code)) throw vIssues([{ path: 'code', code: 'INVALID_FORMAT' }]);
      if (c.t.geofences.some((x) => !x.deleted && x.code === code)) throw err('DUPLICATE', 'A geofence with this code exists', 409, { field: 'code' });
      const g: MGeofence = { id: uuid(), code, ...geofenceFields(c, b), version: 1, updatedAt: nowIso() };
      c.t.geofences.push(g);
      audit(c, 'geofence.created', 'geofence', g.id, reason, geofenceDto(g));
      save();
      return geofenceDto(g);
    })
    .on('GET', '/admin/geofences/:id', (req) => geofenceDto(geofenceOr404(need(req, 'geofenceView'), req.params.id)))
    .on('PATCH', '/admin/geofences/:id', (req) => {
      const c = need(req, 'geofenceManage');
      const g = geofenceOr404(c, req.params.id);
      const b = body(req);
      checkVersion(b, g.version);
      const reason = reasonOf(b);
      const before = geofenceDto(g);
      Object.assign(g, geofenceFields(c, b, g));
      g.version++;
      g.updatedAt = nowIso();
      audit(c, 'geofence.updated', 'geofence', g.id, reason, geofenceDto(g), before);
      save();
      return geofenceDto(g);
    })
    .on('DELETE', '/admin/geofences/:id', (req) => {
      const c = need(req, 'geofenceManage');
      const g = geofenceOr404(c, req.params.id);
      const b = body(req);
      checkVersion(b, g.version);
      const reason = reasonOf(b);
      g.deleted = true;
      audit(c, 'geofence.deleted', 'geofence', g.id, reason, null, geofenceDto(g));
      save();
      return { id: g.id, deleted: true };
    });

  /* organization profile (§11.4): the platform's organization record + tax ID / website kept here */
  const orgProfileDto = (c: Caller) => {
    const tn = mockTenantRecord(c.tenantId);
    if (!tn) throw notFound('Organization');
    return {
      orgCode: tn.code,
      name: tn.name,
      legalName: tn.legalName,
      industry: tn.industry,
      country: tn.country,
      timezone: tn.timezone,
      address: tn.address,
      contactName: tn.contactName,
      contactEmail: tn.contactEmail,
      contactPhone: tn.contactPhone,
      taxId: c.t.orgProfile.taxId,
      website: c.t.orgProfile.website,
      defaultLanguage: c.t.settings.defaultLanguage,
      branding: { primaryColor: tn.branding.primaryColor, secondaryColor: tn.branding.secondaryColor ?? null, logoUrl: tn.branding.logoUrl ?? null, appName: tn.branding.appName ?? null },
      status: tn.status,
      version: c.t.orgProfile.version,
    };
  };
  server
    .on('GET', '/admin/org-profile', (req) => orgProfileDto(need(req, 'settingsView')))
    .on('PATCH', '/admin/org-profile', (req) => {
      const c = need(req, 'settingsManage');
      const b = body(req);
      checkVersion(b, c.t.orgProfile.version);
      const reason = reasonOf(b);
      const before = orgProfileDto(c);
      const issues: { path: string; code: string; params?: Record<string, unknown> }[] = [];
      const text = (k: string, max: number) => {
        if (b[k] === undefined) return undefined;
        const v = nstr(b[k]);
        if (v && v.length > max) issues.push({ path: k, code: 'TOO_LONG', params: { max } });
        return v;
      };
      const name = b.name === undefined ? undefined : str(b.name);
      if (name !== undefined && !name) issues.push({ path: 'name', code: 'REQUIRED' });
      const patch = { legalName: text('legalName', 200), address: text('address', 500), contactName: text('contactName', 120), contactEmail: text('contactEmail', 200), contactPhone: text('contactPhone', 20) };
      if (patch.contactEmail && !emailOk(patch.contactEmail)) issues.push({ path: 'contactEmail', code: 'INVALID_FORMAT' });
      const taxId = b.taxId === undefined ? undefined : nstr(b.taxId)?.toUpperCase() ?? null;
      if (taxId && !/^[A-Z0-9/-]{4,30}$/.test(taxId)) issues.push({ path: 'taxId', code: 'INVALID_FORMAT' });
      const website = text('website', 300);
      if (website && !/^https?:\/\/\S+$/i.test(website)) issues.push({ path: 'website', code: 'INVALID_FORMAT' });
      if (issues.length) throw vIssues(issues);
      mockUpdateTenantRecord(c.tenantId, { ...(name !== undefined ? { name } : {}), ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) });
      if (taxId !== undefined) c.t.orgProfile.taxId = taxId;
      if (website !== undefined) c.t.orgProfile.website = website;
      c.t.orgProfile.version++;
      c.t.settings.version++;
      const after = orgProfileDto(c);
      audit(c, 'org.profile_updated', 'tenant', c.tenantId, reason, after, before);
      save();
      return after;
    });

  /* ---------- §11.5 customers ---------- */
  const statusValues = (c: Caller) => mockMasterValues(c.tenantId, 'customer_status');
  /** customer_status metadata.active (a code without metadata counts as active). */
  const statusActive = (c: Caller, code: string) => statusValues(c).find((v) => v.code === code)?.metadata.active !== false;
  const firstStatus = (c: Caller, active: boolean) => statusValues(c).find((v) => v.active && (v.metadata.active !== false) === active)?.code ?? (active ? 'ACTIVE' : 'INACTIVE');
  /** The customer_verification workflow's states (labels / category as the server's workflow seed). */
  const VERIFICATION: Record<string, { labels: Labels; category: string }> = {
    PENDING_VERIFICATION: { labels: { en: 'Pending verification', hi: 'सत्यापन लंबित', mr: 'पडताळणी प्रलंबित' }, category: 'OPEN' },
    VERIFIED: { labels: { en: 'Verified', hi: 'सत्यापित', mr: 'पडताळलेले' }, category: 'DONE' },
    REJECTED: { labels: { en: 'Rejected', hi: 'अस्वीकृत', mr: 'नाकारले' }, category: 'CANCELLED' },
  };
  /** Scope of customer.record.view: ORG → all; else assigned to someone visible, or (TERRITORY_SUBTREE) in the caller's territory subtree. */
  const customerScope = (c: Caller) => {
    const v = mockVisibleUsers(c.tenantId, c.userId, PERMS7.customerView);
    if (v === 'ALL') return (x: MCustomer) => !x.deleted;
    const scope = authzOf(c.tenantId, c.userId).scopesByPermission?.['customer.record.view']?.dataScope;
    const nodes = new Set<string>();
    if (scope === 'TERRITORY_SUBTREE') for (const x of currentTerritories(c.t, c.userId)) for (const id of mockSubtreeNodeIds(c.tenantId, x.nodeId)) nodes.add(id);
    return (x: MCustomer) => !x.deleted && ((x.assignedUserId !== null && (v.has(x.assignedUserId) || x.assignedUserId === c.userId)) || (x.territoryNodeId !== null && nodes.has(x.territoryNodeId)));
  };
  /** §11.9.6 a customer's notes, newest first. */
  const notesOf = (c: Caller, customerId: string) =>
    (c.t.notes ?? [])
      .filter((n) => n.customerId === customerId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
      .map((n) => ({ id: n.id, customerId: n.customerId, text: n.text, author: { id: n.authorId, name: userName(c.tenantId, n.authorId) ?? n.authorId }, createdAt: n.createdAt }));
  const customerOr404 = (c: Caller, id: string) => {
    const x = c.t.customers.find((y) => y.id === id);
    if (!x || !customerScope(c)(x)) throw notFound('Customer');
    return x;
  };
  /** §11.5 CustomerRow. */
  const customerRow = (c: Caller, x: MCustomer, nodes = nodeIndex(c.tenantId)) => {
    const ver = x.verificationStatus ? VERIFICATION[x.verificationStatus] : undefined;
    return {
      id: x.id,
      code: x.code,
      name: x.name,
      type: x.type,
      category: x.category,
      customerClass: x.customerClass,
      priority: x.priority,
      visitFrequency: x.visitFrequency,
      visitEveryDays: x.visitEveryDays,
      parentCustomerId: x.parentCustomerId,
      territoryNodeId: x.territoryNodeId,
      territoryName: x.territoryNodeId ? (nodes.get(x.territoryNodeId)?.name ?? null) : null,
      assignedUserId: x.assignedUserId,
      assignedUserName: userName(c.tenantId, x.assignedUserId),
      status: x.status,
      statusLabels: statusValues(c).find((v) => v.code === x.status)?.labels ?? null,
      verificationStatus: x.verificationStatus,
      verificationLabels: ver?.labels ?? null,
      verificationCategory: ver?.category ?? null,
      phone: x.phone,
      email: x.email,
      taxId: x.taxId,
      address: x.address,
      addressLine2: x.addressLine2,
      city: x.city,
      district: x.district,
      state: x.state,
      pinCode: x.pinCode,
      pincode: x.pinCode,
      lat: x.lat,
      lng: x.lng,
      locationAccuracyM: x.locationAccuracyM,
      locationCapturedAt: x.locationCapturedAt,
      source: x.source,
      version: x.version,
      createdAt: x.createdAt,
      updatedAt: x.updatedAt,
      active: statusActive(c, x.status),
    };
  };
  const customerDetail = (c: Caller, x: MCustomer) => ({
    ...customerRow(c, x),
    parentName: x.parentCustomerId ? (c.t.customers.find((y) => y.id === x.parentCustomerId)?.name ?? null) : null,
    contacts: x.contacts,
    customData: x.customData,
    beats: c.t.beatCustomers
      .filter((bc) => bc.customerId === x.id)
      .map((bc) => ({ bc, b: c.t.beats.find((b) => b.id === bc.beatId) }))
      .filter((r) => r.b?.active)
      .map(({ bc, b }) => ({ id: b!.id, code: b!.code, name: b!.name, sequence: bc.sequence })),
    openDuplicates: c.t.duplicates.filter((d) => d.status === 'OPEN' && (d.customerId === x.id || d.candidateId === x.id)).length,
  });
  const customerHist = (c: Caller, x: MCustomer, action: MCustomerHist['action'], changes: MCustomerHist['changes'], reason: string | null, source = 'WEB') =>
    c.t.customerHistory.push({ id: uuid(), customerId: x.id, at: nowIso(), version: x.version, action, changes, reason, source, actorUserId: c.userId });
  /** Assignee / territory change: closes the open customer_assignments row the day before `from` and opens a new one. */
  const moveCustomerAssignment = (c: Caller, x: MCustomer, from: string, reason: string | null) => {
    for (const a of c.t.customerAssignments.filter((y) => y.customerId === x.id && y.validTo === null)) a.validTo = a.validFrom >= from ? a.validFrom : addDays(from, -1);
    if (x.assignedUserId || x.territoryNodeId) c.t.customerAssignments.push({ id: uuid(), customerId: x.id, userId: x.assignedUserId, territoryNodeId: x.territoryNodeId, validFrom: from, validTo: null, reason });
  };
  type DupProbe = { id?: string | null; name: string; code?: string | null; phone?: string | null; taxId?: string | null; lat?: number | null; lng?: number | null };
  const dupRules = (c: Caller) => {
    const p = mockOrgPolicyValues(c.tenantId);
    return {
      radiusM: typeof p['customer.duplicateRadiusM'] === 'number' ? (p['customer.duplicateRadiusM'] as number) : FUZZY_RADIUS_M,
      nameThreshold: typeof p['customer.duplicateNameThreshold'] === 'number' ? (p['customer.duplicateNameThreshold'] as number) : DEFAULT_NAME_THRESHOLD,
      fuzzyName: p['customer.fuzzyNameMatch'] !== false,
    };
  };
  /** §11.5 duplicate detection: exact phone / taxId / code (score 1); fuzzy name within the radius. Active, live customers only. */
  const duplicateCandidates = (c: Caller, x: DupProbe, pool: MCustomer[] = c.t.customers) => {
    const rules = dupRules(c);
    const out: { id: string; name: string; code: string; distanceM: number | null; score: number; matchedOn: string[] }[] = [];
    const phone = normPhone(x.phone);
    for (const y of pool) {
      if (y.id === x.id || y.deleted || !statusActive(c, y.status)) continue;
      const on: string[] = [];
      if (phone.length >= 6 && normPhone(y.phone) === phone) on.push('phone');
      if (x.taxId && normTaxId(x.taxId) && normTaxId(y.taxId) === normTaxId(x.taxId)) on.push('taxId');
      if (x.code && normCode(y.code) === normCode(x.code)) on.push('code');
      let distanceM: number | null = null;
      let score = on.length ? 1 : 0;
      if (x.lat != null && x.lng != null && y.lat !== null && y.lng !== null) distanceM = Math.round(haversineM({ lat: x.lat, lng: x.lng }, { lat: y.lat, lng: y.lng }));
      if (rules.fuzzyName && distanceM !== null && distanceM <= rules.radiusM) {
        const sim = Math.round(nameSimilarity(x.name, y.name) * 1000) / 1000;
        if (sim >= rules.nameThreshold) {
          on.push('name');
          if (!score) score = sim;
        }
      }
      if (on.length) out.push({ id: y.id, name: y.name, code: y.code, distanceM, score, matchedOn: on });
    }
    const exact = (k: (typeof out)[number]) => (k.matchedOn.some((m) => m !== 'name') ? 0 : 1);
    return out.sort((a, b) => exact(a) - exact(b) || b.score - a.score || (a.distanceM ?? 1e12) - (b.distanceM ?? 1e12)).slice(0, 20);
  };
  /** §11.8.1: candidates outside the caller's customer.record.view scope are redacted (the match still counts). */
  const redactCandidates = (c: Caller, candidates: ReturnType<typeof duplicateCandidates>) => {
    const scope = customerScope(c);
    const visible = (id: string) => {
      const y = c.t.customers.find((x) => x.id === id);
      return Boolean(y && scope(y));
    };
    const out = candidates.map((k) => (visible(k.id) ? { ...k, outOfScope: false } : { id: null, name: null, code: null, distanceM: null, score: null, matchedOn: k.matchedOn, outOfScope: true }));
    return { candidates: out, hiddenMatches: out.filter((k) => k.outOfScope).length };
  };
  /** 409 DUPLICATE_SUSPECTED unless `duplicateOverride.reason` is a duplicate_override_reason code. */
  const duplicateGate = (c: Caller, b: Record<string, unknown>, x: DupProbe) => {
    const candidates = duplicateCandidates(c, x);
    if (!candidates.length) return { candidates, override: null as null | { reason: string; remark: string | null; candidateIds: string[] | null } };
    const o = b.duplicateOverride as { reason?: unknown; remark?: unknown; candidateIds?: unknown } | null | undefined;
    if (!o) throw err('DUPLICATE_SUSPECTED', 'This looks like an existing customer', 409, redactCandidates(c, candidates));
    const reason = nstr(o.reason);
    if (!reason) throw vIssues([{ path: 'duplicateOverride.reason', code: 'REQUIRED' }]);
    if (!masterCodes(c.tenantId, 'duplicate_override_reason').has(reason)) throw vIssues([{ path: 'duplicateOverride.reason', code: 'NOT_IN_LIST', params: { list: 'duplicate_override_reason' } }]);
    return { candidates, override: { reason, remark: nstr(o.remark), candidateIds: Array.isArray(o.candidateIds) ? o.candidateIds.map(String) : null } };
  };
  const recordDuplicates = (c: Caller, customerId: string, candidates: ReturnType<typeof duplicateCandidates>, o: { reason: string; remark: string | null; candidateIds: string[] | null }, source: string) => {
    for (const k of candidates.filter((k) => !o.candidateIds || o.candidateIds.includes(k.id)))
      c.t.duplicates.push({ id: uuid(), customerId, candidateId: k.id, matchedOn: k.matchedOn, score: k.score, distanceM: k.distanceM, overrideReasonCode: o.reason, remark: o.remark, source, status: 'OPEN', resolution: null, deactivatedId: null, resolutionReason: null, createdAt: nowIso(), createdBy: c.userId, resolvedAt: null });
  };
  type Iss = { path: string; code: string; params?: Record<string, unknown> };
  const numOrNull = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));
  /** Validated writeable fields (create: all; update: `cur` + the given ones). Collects every issue, then throws once. */
  const customerFields = (c: Caller, b: Record<string, unknown>, cur?: MCustomer) => {
    const issues: Iss[] = [];
    const pick = <T,>(k: string, f: (v: unknown) => T, fallback: T): T => (b[k] !== undefined ? f(b[k]) : cur ? (cur as unknown as Record<string, T>)[k] : fallback);
    const text = (k: string, max: number) =>
      pick(
        k,
        (v) => {
          const s = nstr(v);
          if (s && s.length > max) issues.push({ path: k, code: 'TOO_LONG', params: { max } });
          return s;
        },
        null as string | null,
      );
    const master = (k: string, list: string) =>
      pick(
        k,
        (v) => {
          const s = nstr(v);
          if (s && !masterCodes(c.tenantId, list).has(s)) issues.push({ path: k, code: 'NOT_IN_LIST', params: { list } });
          return s;
        },
        null as string | null,
      );
    const name = pick('name', (v) => str(v), '');
    if (!name) issues.push({ path: 'name', code: 'REQUIRED' });
    else if (name.length > 200) issues.push({ path: 'name', code: 'TOO_LONG', params: { max: 200 } });
    let visitFrequency = master('visitFrequency', 'visit_frequency');
    // §11.9.4 create / import without a frequency: the class's `metadata.visitFrequency` when it is a live code.
    if (!cur && b.visitFrequency === undefined && nstr(b.customerClass)) {
      const suggested = mockMasterValues(c.tenantId, 'customer_class').find((v) => v.code === nstr(b.customerClass))?.metadata?.visitFrequency;
      if (typeof suggested === 'string' && masterCodes(c.tenantId, 'visit_frequency').has(suggested)) visitFrequency = suggested;
    }
    const every = pick('visitEveryDays', numOrNull, null as number | null);
    if (visitFrequency === 'CUSTOM' && every === null) issues.push({ path: 'visitEveryDays', code: 'REQUIRED' });
    else if (every !== null && (!Number.isInteger(every) || every < 1 || every > 365)) issues.push({ path: 'visitEveryDays', code: 'OUT_OF_RANGE', params: { min: 1, max: 365 } });
    const parent = pick('parentCustomerId', (v) => nstr(v), null as string | null);
    if (parent && b.parentCustomerId !== undefined) {
      if (!c.t.customers.some((y) => y.id === parent && !y.deleted)) issues.push({ path: 'parentCustomerId', code: 'NOT_FOUND' });
      else
        for (let p: string | null = parent, i = 0; p && i < 100; i++) {
          if (p === cur?.id) {
            issues.push({ path: 'parentCustomerId', code: 'CYCLE' });
            break;
          }
          p = c.t.customers.find((y) => y.id === p)?.parentCustomerId ?? null;
        }
    }
    let assigned = pick('assignedUserId', (v) => nstr(v), null as string | null);
    if (assigned && b.assignedUserId !== undefined) {
      const vis = mockVisibleUsers(c.tenantId, c.userId, PERMS7.customerView);
      if (userRow(c.tenantId, assigned)?.status !== 'ACTIVE' || (vis !== 'ALL' && !vis.has(assigned) && assigned !== c.userId)) issues.push({ path: 'assignedUserId', code: 'NOT_FOUND' });
    }
    let node = pick('territoryNodeId', (v) => nstr(v), null as string | null);
    if (node && b.territoryNodeId !== undefined && !nodeIndex(c.tenantId).has(node)) issues.push({ path: 'territoryNodeId', code: 'NOT_FOUND' });
    // Territory defaults to the assignee's primary TERRITORY node.
    if (!node && b.territoryNodeId === undefined && assigned && (!cur || b.assignedUserId !== undefined)) node = currentTerritories(c.t, assigned).find((x) => x.isPrimary)?.nodeId ?? null;
    const lat = pick('lat', numOrNull, null as number | null);
    const lng = pick('lng', numOrNull, null as number | null);
    if ((lat === null) !== (lng === null)) issues.push({ path: lat === null ? 'lat' : 'lng', code: 'LOCATION_INCOMPLETE' });
    if (lat !== null && (!Number.isFinite(lat) || Math.abs(lat) > 90)) issues.push({ path: 'lat', code: 'OUT_OF_RANGE', params: { min: -90, max: 90 } });
    if (lng !== null && (!Number.isFinite(lng) || Math.abs(lng) > 180)) issues.push({ path: 'lng', code: 'OUT_OF_RANGE', params: { min: -180, max: 180 } });
    const email = text('email', 200);
    if (email && !emailOk(email)) issues.push({ path: 'email', code: 'INVALID_FORMAT' });
    let contacts = cur?.contacts ?? [];
    if (b.contacts !== undefined) {
      const raw = Array.isArray(b.contacts) ? (b.contacts as Record<string, unknown>[]) : [];
      if (raw.length > 20) issues.push({ path: 'contacts', code: 'TOO_MANY', params: { max: 20 } });
      contacts = raw.map((o, i) => {
        if (!str(o?.name)) issues.push({ path: `contacts.${i}.name`, code: 'REQUIRED' });
        if (!emailOk(nstr(o?.email))) issues.push({ path: `contacts.${i}.email`, code: 'INVALID_FORMAT' });
        return { id: nstr(o?.id) ?? uuid(), name: str(o?.name), designation: nstr(o?.designation), phone: nstr(o?.phone), email: nstr(o?.email), isPrimary: o?.isPrimary === true };
      });
      if (contacts.filter((x) => x.isPrimary).length > 1) issues.push({ path: 'contacts', code: 'MULTIPLE_PRIMARY' });
      if (contacts.length && !contacts.some((x) => x.isPrimary)) contacts[0].isPrimary = true;
    }
    const fields = {
      name,
      type: master('type', 'customer_type'),
      category: master('category', 'customer_category'),
      customerClass: master('customerClass', 'customer_class'),
      priority: master('priority', 'priority'),
      visitFrequency,
      visitEveryDays: visitFrequency === 'CUSTOM' ? every : null,
      parentCustomerId: parent,
      territoryNodeId: node,
      assignedUserId: assigned,
      phone: text('phone', 20),
      email,
      taxId: pick('taxId', (v) => nstr(v)?.toUpperCase() ?? null, null as string | null),
      address: text('address', 500),
      addressLine2: text('addressLine2', 500),
      city: text('city', 120),
      district: text('district', 120),
      state: text('state', 120),
      pinCode: b.pinCode !== undefined || b.pincode !== undefined ? nstr(b.pinCode ?? b.pincode) : (cur?.pinCode ?? null),
      lat,
      lng,
      locationAccuracyM: pick('locationAccuracyM', numOrNull, null as number | null),
      locationCapturedAt: lat !== null && (b.lat !== undefined || !cur) ? nowIso() : lat === null ? null : (cur?.locationCapturedAt ?? null),
      contacts,
    };
    if (issues.length) throw vIssues(issues);
    assigned = fields.assignedUserId;
    return { ...fields, customData: b.customData !== undefined ? checkCustom(c.tenantId, 'customer', b.customData) : (cur?.customData ?? checkCustom(c.tenantId, 'customer', {})) };
  };
  const nextCustomerCode = (c: Caller) => {
    const cfg = c.t.settings.customerCode;
    let code = '';
    do code = formatIdPattern(cfg.pattern, cfg.prefix, nextSeq(c.t, 'customer'), today()).toUpperCase();
    while (c.t.customers.some((y) => normCode(y.code) === code));
    return code;
  };
  const CHANGE_KEYS = ['name', 'type', 'category', 'customerClass', 'priority', 'visitFrequency', 'visitEveryDays', 'parentCustomerId', 'territoryNodeId', 'assignedUserId', 'phone', 'email', 'taxId', 'address', 'addressLine2', 'city', 'district', 'state', 'pinCode', 'lat', 'lng', 'contacts', 'customData'] as const;
  const changesOf = (before: MCustomer, after: MCustomer): MCustomerHist['changes'] =>
    CHANGE_KEYS.filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k])).map((k) => ({ field: k, from: before[k] as unknown, to: after[k] as unknown }));
  const filterCustomers = (c: Caller, q: URLSearchParams) => {
    const scope = customerScope(c);
    const text = (q.get('search') ?? q.get('q') ?? '').toLowerCase();
    const eq = (k: string) => q.get(k);
    const node = q.get('territoryNodeId');
    const sub = node ? mockSubtreeNodeIds(c.tenantId, node) : null;
    const beatId = q.get('beatId');
    const inBeat = beatId ? new Set(c.t.beatCustomers.filter((x) => x.beatId === beatId).map((x) => x.customerId)) : null;
    const ver = eq('verificationStatus');
    const sort = q.get('sort') ?? 'name';
    return c.t.customers
      .filter(scope)
      .filter((x) => !text || `${x.name} ${x.code} ${x.phone ?? ''} ${x.city ?? ''}`.toLowerCase().includes(text))
      .filter((x) => !eq('status') || x.status === eq('status'))
      // PHASE8 §11.7: active=true|false by customer_status metadata.active.
      .filter((x) => !eq('active') || statusActive(c, x.status) === (eq('active') === 'true'))
      .filter((x) => !ver || (ver === 'NONE' ? x.verificationStatus === null : x.verificationStatus === ver))
      .filter((x) => !eq('type') || x.type === eq('type'))
      .filter((x) => !eq('category') || x.category === eq('category'))
      .filter((x) => !eq('customerClass') || x.customerClass === eq('customerClass'))
      .filter((x) => !eq('priority') || x.priority === eq('priority'))
      .filter((x) => !sub || (x.territoryNodeId !== null && sub.has(x.territoryNodeId)))
      .filter((x) => !eq('assignedUserId') || x.assignedUserId === eq('assignedUserId'))
      .filter((x) => q.get('unassigned') !== 'true' || x.assignedUserId === null)
      .filter((x) => !inBeat || inBeat.has(x.id))
      .sort((a, b) => (sort === 'code' ? a.code.localeCompare(b.code) : sort === 'updatedAt' ? b.updatedAt.localeCompare(a.updatedAt) : a.name.localeCompare(b.name)));
  };
  /** §11.5 CustomerImpact: open visits from today, plan items (Phase 8: 0), active beats. */
  const customerImpact = (c: Caller, ids: Set<string>) => {
    const d = today();
    const visits = c.t.visits.filter((v) => ids.has(v.customerId) && v.date >= d && v.status === 'PLANNED');
    const beats = new Set(c.t.beatCustomers.filter((bc) => ids.has(bc.customerId) && c.t.beats.find((b) => b.id === bc.beatId)?.active).map((bc) => bc.beatId));
    return {
      futureVisits: visits.length,
      planItems: 0,
      beats: beats.size,
      customers: ids.size,
      affected: [...beats].slice(0, 10).map((id) => ({ kind: 'BEAT', id, label: c.t.beats.find((b) => b.id === id)?.name ?? id })),
    };
  };
  /** §11.9.5 visits a deactivation cancels: OPEN-category (PLANNED) today or later; in-progress ones are kept. */
  const FUTURE_OPEN = new Set(['PLANNED', 'IN_PROGRESS']);
  const cancellable = (v: MVisit) => v.status === 'PLANNED';
  /**
   * §11.9.9 (SEC2-M2) open (PLANNED) visits the caller's deactivation cancels — the owner must be inside the caller's
   * visit.record.view / customer.record.deactivate scope; the rest are kept. In-progress visits are never counted.
   */
  const visitFate = (c: Caller, visits: MVisit[]) => {
    const vis = mockVisibleUsers(c.tenantId, c.userId, ['visit.record.view', 'customer.record.deactivate']);
    const mine = (v: MVisit) => vis === 'ALL' || v.employeeId === null || v.employeeId === c.userId || vis.has(v.employeeId);
    const open = visits.filter(cancellable);
    const cancel = open.filter(mine);
    return { cancel, kept: open.length - cancel.length };
  };
  const dupDto = (c: Caller, d: MDup) => {
    const cu = (id: string) => c.t.customers.find((x) => x.id === id);
    // §11.8.1: the other customer outside the caller's scope is redacted (id / name / code null).
    const other = cu(d.candidateId);
    const visible = Boolean(other && customerScope(c)(other));
    return { ...d, customerName: cu(d.customerId)?.name ?? '', customerCode: cu(d.customerId)?.code ?? '', candidateId: visible ? d.candidateId : null, candidateName: visible ? (other?.name ?? null) : null, candidateCode: visible ? (other?.code ?? null) : null, candidateOutOfScope: !visible, createdByName: userName(c.tenantId, d.createdBy) };
  };
  const EXPORT_COLS = ['customer_code', 'name', 'type', 'category', 'class', 'priority', 'visit_frequency', 'visit_every_days', 'status', 'phone', 'email', 'tax_id', 'address', 'address_line2', 'city', 'district', 'state', 'pin_code', 'lat', 'lng', 'territory_code', 'assigned_employee_code'];
  // Phase 11 (W4): the background export of the exports mock reads the same rows, in the same scope (§13.B7b 3).
  customerExportHook = (tenantId, userId, q) => {
    const c: Caller = { tenantId, userId, t: tenant(tenantId), perms: new Set(authzOf(tenantId, userId).permissions), name: userName(tenantId, userId) };
    const rows = filterCustomers(c, q);
    const nodes = nodeIndex(tenantId);
    return {
      count: rows.length,
      rows: () => rows.map((x) => ({ ...x, territoryName: x.territoryNodeId ? (nodes.get(x.territoryNodeId)?.name ?? null) : null })),
      csv: () =>
        toCsv(
          EXPORT_COLS,
          rows.map((x) => [x.code, x.name, x.type, x.category, x.customerClass, x.priority, x.visitFrequency, x.visitEveryDays, x.status, x.phone, x.email, x.taxId, x.address, x.addressLine2, x.city, x.district, x.state, x.pinCode, x.lat, x.lng, x.territoryNodeId ? nodes.get(x.territoryNodeId)?.code : '', userRow(tenantId, x.assignedUserId ?? '')?.employeeCode ?? '']),
        ),
    };
  };
  const exportCustomers = (req: MockRequest) => {
    const c = need(req, 'customerExport');
    const rows = filterCustomers(c, req.query);
    if (rows.length > 100_000) throw err('EXPORT_TOO_LARGE', 'Narrow the filters (at most 100,000 rows)', 400, { limit: 100_000 });
    const format = req.query.get('format') === 'xlsx' ? 'xlsx' : 'csv';
    const nodes = nodeIndex(c.tenantId);
    const csv = toCsv(
      EXPORT_COLS,
      rows.map((x) => [x.code, x.name, x.type, x.category, x.customerClass, x.priority, x.visitFrequency, x.visitEveryDays, x.status, x.phone, x.email, x.taxId, x.address, x.addressLine2, x.city, x.district, x.state, x.pinCode, x.lat, x.lng, x.territoryNodeId ? nodes.get(x.territoryNodeId)?.code : '', userRow(c.tenantId, x.assignedUserId ?? '')?.employeeCode ?? '']),
    );
    audit(c, 'customer.exported', 'customer', null, null, { rows: rows.length, format, filters: Object.fromEntries(req.query.entries()) });
    save();
    // The mock writes CSV for both formats (the browser has no XLSX writer); the server sends a real workbook for xlsx.
    return new Response(csv, { status: 200, headers: { 'Content-Type': format === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="customers-${today()}.${format}"` } });
  };
  const setCustomerStatus = (c: Caller, x: MCustomer, status: string, reason: string) => {
    const was = x.status;
    const wasActive = statusActive(c, was);
    const nowActive = statusActive(c, status);
    x.status = status;
    x.version++;
    x.updatedAt = nowIso();
    const d = today();
    let cancelled = 0;
    let kept = 0;
    const beats: string[] = [];
    if (wasActive !== nowActive) {
      // §11.9.5 the customer stays on its beats (flagged `active: false` in the beat detail; the phone's beat leaves it
      // out); the beats' updated_at moves so the delta pull sees it.
      for (const bc of c.t.beatCustomers.filter((y) => y.customerId === x.id)) beats.push(bc.beatId);
      for (const beatId of new Set(beats)) {
        const beat = c.t.beats.find((b) => b.id === beatId);
        if (beat) beat.updatedAt = nowIso();
      }
    }
    if (wasActive && !nowActive) {
      // Future open visits are cancelled; in-progress ones are kept. Activating again reopens nothing.
      const fate = visitFate(c, c.t.visits.filter((y) => y.customerId === x.id && y.date >= d && FUTURE_OPEN.has(y.status)));
      for (const v of fate.cancel) v.status = 'CANCELLED';
      cancelled = fate.cancel.length;
      kept = fate.kept;
    }
    customerHist(c, x, nowActive ? 'ACTIVATED' : 'DEACTIVATED', [{ field: 'status', from: was, to: status }], reason);
    audit(c, nowActive ? 'customer.activated' : 'customer.deactivated', 'customer', x.id, reason, { status, beats: beats.length, futureVisits: cancelled }, { status: was });
    return { visitsCancelled: cancelled, visitsKept: kept, beatsUpdated: new Set(beats).size };
  };
  const reassignTargets = (c: Caller, b: Record<string, unknown>) => {
    const ids = Array.isArray(b.customerIds) ? b.customerIds.map(String) : [];
    if (!ids.length) throw vIssues([{ path: 'customerIds', code: 'REQUIRED' }]);
    if (ids.length > 5000) throw vIssues([{ path: 'customerIds', code: 'TOO_MANY', params: { max: 5000 } }]);
    if (b.assignedUserId === undefined && b.territoryNodeId === undefined) throw vIssues([{ path: 'assignedUserId', code: 'REQUIRED' }]);
    const to = nstr(b.assignedUserId);
    const vis = mockVisibleUsers(c.tenantId, c.userId, PERMS7.customerView);
    if (to && (userRow(c.tenantId, to)?.status !== 'ACTIVE' || (vis !== 'ALL' && !vis.has(to) && to !== c.userId))) throw vIssues([{ path: 'assignedUserId', code: 'NOT_FOUND' }]);
    const node = nstr(b.territoryNodeId);
    if (node && !nodeIndex(c.tenantId).has(node)) throw vIssues([{ path: 'territoryNodeId', code: 'NOT_FOUND' }]);
    const scope = customerScope(c);
    const list = ids.map((id) => {
      const x = c.t.customers.find((y) => y.id === id);
      if (!x || !scope(x)) throw notFound('Customer');
      return x;
    });
    const changes = (x: MCustomer) => (b.assignedUserId !== undefined && x.assignedUserId !== to) || (b.territoryNodeId !== undefined && x.territoryNodeId !== node);
    return { list, changing: list.filter(changes), to, node };
  };
  server
    .on('GET', '/admin/customers', (req) => {
      const c = need(req, 'customerView');
      const nodes = nodeIndex(c.tenantId);
      const rows = filterCustomers(c, req.query);
      return mockPage(
        rows.map((x) => customerRow(c, x, nodes)),
        Number(req.query.get('page') ?? 1),
        Math.min(200, Number(req.query.get('pageSize') ?? 25)),
      );
    })
    .on('GET', '/admin/customers/verification-states', (req) => {
      need(req, 'customerView');
      return Object.entries(VERIFICATION).map(([code, v], i) => ({ code, labels: v.labels, category: v.category, sort: i + 1 }));
    })
    .on('GET', '/admin/customers/export', exportCustomers)
    .on('GET', '/admin/customers/export.csv', exportCustomers)
    .on('POST', '/admin/customers/duplicates/check', (req) => {
      // §11.8.1: create or edit (not view), rate-limited per session (PROBE_RATE_LIMIT_MAX in PROBE_RATE_LIMIT_TTL_SECONDS).
      const c = need(req, 'customerCreate', 'customerEdit');
      const now = Date.now();
      const hits = (probeHits.get(c.userId) ?? []).filter((at) => now - at < PROBE_TTL_MS);
      if (hits.length >= PROBE_MAX) throw err('RATE_LIMITED', 'Too many requests. Please wait a moment and try again.', 429, { retryAfterSeconds: Math.ceil((PROBE_TTL_MS - (now - hits[0])) / 1000) });
      probeHits.set(c.userId, [...hits, now]);
      const b = body(req);
      if (nstr(b.id)) customerOr404(c, str(b.id));
      const name = str(b.name);
      if (!name) throw vIssues([{ path: 'name', code: 'REQUIRED' }]);
      return { ...redactCandidates(c, duplicateCandidates(c, { id: nstr(b.id), name, phone: nstr(b.phone), taxId: nstr(b.taxId), code: nstr(b.code), lat: numOrNull(b.lat), lng: numOrNull(b.lng) })), rules: dupRules(c) };
    })
    .on('GET', '/admin/customers/duplicates', (req) => {
      const c = need(req, 'customerDuplicateReview');
      const status = req.query.get('status') || 'OPEN';
      const customerId = req.query.get('customerId');
      const rows = c.t.duplicates
        .filter((d) => status === 'ALL' || d.status === status)
        .filter((d) => !customerId || d.customerId === customerId || d.candidateId === customerId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((d) => dupDto(c, d));
      return mockPage(rows, Number(req.query.get('page') ?? 1), Math.min(200, Number(req.query.get('pageSize') ?? 25)));
    })
    .on('POST', '/admin/customers/duplicates/:id/resolve', (req) => {
      const c = need(req, 'customerDuplicateReview');
      const d = c.t.duplicates.find((x) => x.id === req.params.id);
      if (!d) throw notFound('Duplicate review');
      if (d.status !== 'OPEN') throw err('CONFLICT', 'Already resolved', 409, { reason: 'ALREADY_RESOLVED' });
      const b = body(req);
      const reason = reasonOf(b);
      const resolution = str(b.resolution);
      if (resolution !== 'NOT_DUPLICATE' && resolution !== 'DEACTIVATE') throw vIssues([{ path: 'resolution', code: 'NOT_IN_LIST' }]);
      if (resolution === 'DEACTIVATE') {
        const pair = [d.customerId, d.candidateId].map((id) => c.t.customers.find((x) => x.id === id)!);
        const newer = pair.slice().sort((a, z) => z.createdAt.localeCompare(a.createdAt))[0];
        const id = nstr(b.deactivateCustomerId) ?? newer.id;
        if (id !== d.customerId && id !== d.candidateId) throw vIssues([{ path: 'deactivateCustomerId', code: 'NOT_FOUND' }]);
        const x = customerOr404(c, id);
        if (statusActive(c, x.status)) setCustomerStatus(c, x, firstStatus(c, false), reason);
        d.deactivatedId = x.id;
        d.status = 'RESOLVED';
      } else d.status = 'NOT_DUPLICATE';
      d.resolution = resolution;
      d.resolutionReason = reason;
      d.resolvedAt = nowIso();
      audit(c, 'customer.duplicate_resolved', 'customer', d.customerId, reason, { resolution, candidateId: d.candidateId, deactivatedId: d.deactivatedId });
      save();
      return dupDto(c, d);
    })
    .on('POST', '/admin/customers/reassign/preview', (req) => {
      const c = need(req, 'customerReassign');
      const r = reassignTargets(c, body(req));
      const ids = new Set(r.changing.map((x) => x.id));
      const fate = visitFate(c, c.t.visits.filter((v) => ids.has(v.customerId) && v.date >= today() && FUTURE_OPEN.has(v.status)));
      return { ...customerImpact(c, ids), cancellableVisits: fate.cancel.length, keptVisits: fate.kept, changing: r.changing.length, unchanged: r.list.length - r.changing.length };
    })
    .on('POST', '/admin/customers/reassign', (req) => {
      const c = need(req, 'customerReassign');
      return idempotent(c, req, () => {
        const b = body(req);
        const reason = reasonOf(b);
        const r = reassignTargets(c, b);
        for (const x of r.changing) {
          const before = structuredClone(x);
          if (b.assignedUserId !== undefined) x.assignedUserId = r.to;
          if (b.territoryNodeId !== undefined) x.territoryNodeId = r.node;
          x.version++;
          x.updatedAt = nowIso();
          moveCustomerAssignment(c, x, today(), reason);
          customerHist(c, x, 'REASSIGNED', changesOf(before, x), reason);
        }
        audit(c, 'customer.bulk_reassigned', 'customer', null, reason, { count: r.changing.length, assignedUserId: b.assignedUserId ?? undefined, territoryNodeId: b.territoryNodeId ?? undefined });
        save();
        return { updated: r.changing.length, skipped: r.list.length - r.changing.length };
      });
    })
    .on('GET', '/admin/customers/:id', (req) => {
      const c = need(req, 'customerView');
      return customerDetail(c, customerOr404(c, req.params.id));
    })
    .on('GET', '/admin/customers/:id/history', (req) => {
      const c = need(req, 'customerView');
      const x = customerOr404(c, req.params.id);
      return c.t.customerHistory
        .filter((h) => h.customerId === x.id)
        .slice()
        .reverse()
        .map(({ customerId: _c, ...h }) => (void _c, { ...h, ...storedReason(h.reason), actorName: userName(c.tenantId, h.actorUserId) }));
    })
    .on('GET', '/admin/customers/:id/360', (req) => {
      const c = need(req, 'customerView');
      const x = customerOr404(c, req.params.id);
      const d = today();
      const vs = c.t.visits.filter((v) => v.customerId === x.id);
      const lite = (v: MVisit) => ({ id: v.id, date: v.date, status: v.status, employeeId: v.employeeId, employeeName: userName(c.tenantId, v.employeeId), outcome: v.outcome });
      const timeline = [
        ...c.t.customerHistory
          .filter((h) => h.customerId === x.id)
          .map((h) => ({ id: h.id, at: h.at, kind: 'HISTORY' as const, title: h.action, actorName: userName(c.tenantId, h.actorUserId), ...(h.changes.length ? { detail: h.changes.map((k) => k.field).join(', ') } : { detail: storedReason(h.reason).reason, systemReason: storedReason(h.reason).systemReason }) })),
        ...vs.filter((v) => v.date < d).map((v) => ({ id: `v-${v.id}`, at: `${v.date}T12:00:00.000Z`, kind: 'VISIT' as const, title: v.status, actorName: userName(c.tenantId, v.employeeId), detail: v.outcome })),
        ...notesOf(c, x.id).map((n) => ({ id: `n:${n.id}`, at: n.createdAt, kind: 'NOTE' as const, title: 'NOTE', actorName: n.author.name, detail: n.text })),
      ]
        .sort((a, b) => b.at.localeCompare(a.at))
        .slice(0, 50);
      const st = mockStudioState().tenants[c.tenantId];
      const records = (st?.records ?? [])
        .filter((r) => !r.deleted && Object.values(r.data ?? {}).includes(x.id) && c.perms.has(`entity.${r.entityKey}.view`))
        .slice(0, 20)
        .map((r) => ({ entityKey: r.entityKey, id: r.id, title: String((r.data as Record<string, unknown>).name ?? (r.data as Record<string, unknown>).title ?? r.id.slice(0, 8)), state: r.stateKey }));
      return {
        customer: customerDetail(c, x),
        visits: {
          recent: vs.filter((v) => v.date < d).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 10).map(lite),
          upcoming: vs.filter((v) => v.date >= d && v.status === 'PLANNED').sort((a, b) => a.date.localeCompare(b.date)).slice(0, 10).map(lite),
          total: vs.length,
        },
        records,
        assignments: c.t.customerAssignments
          .filter((a) => a.customerId === x.id)
          .sort((a, b) => b.validFrom.localeCompare(a.validFrom))
          .map((a) => ({ id: a.id, userId: a.userId, userName: userName(c.tenantId, a.userId), territoryNodeId: a.territoryNodeId, territoryName: a.territoryNodeId ? (nodeIndex(c.tenantId).get(a.territoryNodeId)?.name ?? null) : null, validFrom: a.validFrom, validTo: a.validTo, ...storedReason(a.reason) })),
        timeline,
        notes: notesOf(c, x.id).slice(0, 20),
        modules: { orders: false, collections: false },
        tasks: [],
      };
    })
    .on('GET', '/admin/customers/:id/notes', (req) => {
      const c = need(req, 'customerView');
      const x = customerOr404(c, req.params.id);
      return notesOf(c, x.id).slice(0, 500);
    })
    .on('POST', '/admin/customers/:id/notes', (req) => {
      const c = need(req, 'customerView');
      const x = customerOr404(c, req.params.id);
      if (!has(c, 'customerNote')) throw err('FORBIDDEN', 'You do not have access to this function', 403, { permission: 'customer.note.create' });
      const b = body(req);
      for (const k of Object.keys(b)) if (k !== 'text') throw invalid(k, 'Unrecognized key');
      const text = str(b.text);
      if (!text) throw vIssues([{ path: 'text', code: 'REQUIRED' }]);
      if (text.length > 2000) throw vIssues([{ path: 'text', code: 'TOO_LONG', params: { max: 2000 } }]);
      const n = { id: uuid(), customerId: x.id, text, authorId: c.userId, createdAt: nowIso() };
      (c.t.notes ??= []).push(n);
      audit(c, 'customer.note_added', 'customer', x.id, null, { noteId: n.id });
      save();
      return notesOf(c, x.id).find((y) => y.id === n.id);
    })
    .on('POST', '/admin/customers', (req) => {
      const c = need(req, 'customerCreate');
      return idempotent(c, req, () => {
        const b = body(req);
        const fields = customerFields(c, b);
        const code = str(b.code) ? str(b.code).toUpperCase() : nextCustomerCode(c);
        if (code.length > 40) throw vIssues([{ path: 'code', code: 'TOO_LONG', params: { max: 40 } }]);
        if (c.t.customers.some((y) => !y.deleted && normCode(y.code) === normCode(code))) throw err('DUPLICATE', 'This code is used by another customer', 409, { field: 'code' });
        const id = uuid();
        const gate = duplicateGate(c, b, { id, ...fields, code: str(b.code) ? code : null });
        const pending = mockOrgPolicyValues(c.tenantId)['customer.onboardingNeedsVerification'] === true && !has(c, 'customerVerify');
        const at = nowIso();
        const x: MCustomer = { id, code, ...fields, status: firstStatus(c, true), verificationStatus: pending ? 'PENDING_VERIFICATION' : null, source: 'WEB', version: 1, createdAt: at, updatedAt: at };
        c.t.customers.push(x);
        moveCustomerAssignment(c, x, today(), nstr(b.reason));
        if (gate.override) recordDuplicates(c, x.id, gate.candidates, gate.override, 'WEB');
        customerHist(c, x, 'CREATED', [], nstr(b.reason));
        audit(c, 'customer.created', 'customer', x.id, nstr(b.reason), customerDetail(c, x), null, gate.override ? { duplicateOverride: gate.override.reason, candidates: gate.candidates.map((k) => k.id) } : undefined);
        save();
        return customerDetail(c, x);
      });
    })
    .on('PATCH', '/admin/customers/:id', (req) => {
      const c = need(req, 'customerEdit');
      const x = customerOr404(c, req.params.id);
      const b = body(req);
      checkVersion(b, x.version);
      const reason = reasonOf(b);
      const fields = customerFields(c, b, x);
      let code = x.code;
      if (b.code !== undefined && str(b.code).toUpperCase() !== x.code) {
        code = str(b.code).toUpperCase();
        if (!code) throw vIssues([{ path: 'code', code: 'REQUIRED' }]);
        if (c.t.customers.some((y) => y.id !== x.id && !y.deleted && normCode(y.code) === normCode(code))) throw err('DUPLICATE', 'This code is used by another customer', 409, { field: 'code' });
      }
      const identity = ['name', 'code', 'phone', 'taxId', 'lat', 'lng'].some((k) => b[k] !== undefined);
      const gate = identity ? duplicateGate(c, b, { id: x.id, ...fields, code: b.code !== undefined ? code : null }) : { candidates: [], override: null };
      const before = structuredClone(x);
      Object.assign(x, fields, { code });
      const changes = changesOf(before, x);
      if (before.code !== code) changes.unshift({ field: 'code', from: before.code, to: code });
      x.version++;
      x.updatedAt = nowIso();
      if (before.assignedUserId !== x.assignedUserId || before.territoryNodeId !== x.territoryNodeId) moveCustomerAssignment(c, x, today(), reason);
      if (gate.override) recordDuplicates(c, x.id, gate.candidates, gate.override, 'WEB');
      customerHist(c, x, 'UPDATED', changes, reason);
      audit(c, 'customer.updated', 'customer', x.id, reason, customerDetail(c, x), before);
      save();
      return customerDetail(c, x);
    })
    .on('POST', '/admin/customers/:id/deactivate/preview', (req) => {
      const c = need(req, 'customerDeactivate');
      const x = customerOr404(c, req.params.id);
      const impact = customerImpact(c, new Set([x.id]));
      const d = today();
      const future = c.t.visits.filter((v) => v.customerId === x.id && v.date >= d && FUTURE_OPEN.has(v.status));
      const fate = visitFate(c, future);
      return { ...impact, futureVisits: future.length, cancellableVisits: fate.cancel.length, keptVisits: fate.kept };
    })
    .on('POST', '/admin/customers/:id/deactivate', (req) => {
      const c = need(req, 'customerDeactivate');
      const x = customerOr404(c, req.params.id);
      const b = body(req);
      checkVersion(b, x.version);
      const reason = reasonOf(b);
      const status = nstr(b.status) ?? firstStatus(c, false);
      if (!masterCodes(c.tenantId, 'customer_status').has(status) || statusActive(c, status)) throw vIssues([{ path: 'status', code: 'NOT_IN_LIST', params: { list: 'customer_status' } }]);
      if (!statusActive(c, x.status)) throw err('INVALID_TRANSITION', 'Already inactive', 409, { from: x.status });
      const effects = setCustomerStatus(c, x, status, reason);
      save();
      return { ...customerDetail(c, x), effects };
    })
    .on('POST', '/admin/customers/:id/activate', (req) => {
      const c = need(req, 'customerDeactivate');
      const x = customerOr404(c, req.params.id);
      const b = body(req);
      checkVersion(b, x.version);
      const reason = reasonOf(b);
      const status = nstr(b.status) ?? firstStatus(c, true);
      if (!masterCodes(c.tenantId, 'customer_status').has(status) || !statusActive(c, status)) throw vIssues([{ path: 'status', code: 'NOT_IN_LIST', params: { list: 'customer_status' } }]);
      if (statusActive(c, x.status)) throw err('INVALID_TRANSITION', 'Already active', 409, { from: x.status });
      const effects = setCustomerStatus(c, x, status, reason);
      save();
      return { ...customerDetail(c, x), effects };
    })
    .on('POST', '/admin/customers/:id/verify', (req) => {
      const c = need(req, 'customerVerify');
      const x = customerOr404(c, req.params.id);
      const b = body(req);
      if (b.version !== undefined && b.version !== null) checkVersion(b, x.version);
      if (x.verificationStatus !== 'PENDING_VERIFICATION') throw err('INVALID_TRANSITION', 'This customer is not waiting for verification', 409, { from: x.verificationStatus });
      const decision = str(b.decision);
      if (decision !== 'APPROVE' && decision !== 'REJECT') throw vIssues([{ path: 'decision', code: 'NOT_IN_LIST' }]);
      const reasonCode = nstr(b.reasonCode);
      if (decision === 'REJECT' && !reasonCode) throw vIssues([{ path: 'reasonCode', code: 'REQUIRED' }]);
      if (reasonCode && !masterCodes(c.tenantId, 'verification_reason').has(reasonCode)) throw vIssues([{ path: 'reasonCode', code: 'NOT_IN_LIST', params: { list: 'verification_reason' } }]);
      const comment = nstr(b.comment);
      const was = x.verificationStatus;
      x.verificationStatus = decision === 'APPROVE' ? 'VERIFIED' : 'REJECTED';
      x.version++;
      x.updatedAt = nowIso();
      customerHist(c, x, decision === 'APPROVE' ? 'VERIFIED' : 'REJECTED', [{ field: 'verificationStatus', from: was, to: x.verificationStatus }], comment ?? reasonCode);
      audit(c, decision === 'APPROVE' ? 'customer.verified' : 'customer.verification_rejected', 'customer', x.id, comment, { verificationStatus: x.verificationStatus, reasonCode });
      save();
      return customerDetail(c, x);
    });

  /* ---------- §11.6 beats ---------- */
  const beatHistPush = (c: Caller, beat: MBeat, action: MBeatHist['action'], changes: Record<string, unknown>, reason: string | null) =>
    c.t.beatHistory.push({ id: uuid(), beatId: beat.id, at: nowIso(), version: beat.version, action, changes, reason, actorUserId: c.userId });
  const assigneeName = (c: Caller, a: MBeatAssign) => (a.kind === 'USER' ? userName(c.tenantId, a.targetId) : (c.t.teams.find((x) => x.id === a.targetId)?.name ?? null));
  const assigneeDto = (c: Caller, a: MBeatAssign) => ({ id: a.id, kind: a.kind, targetId: a.targetId, name: assigneeName(c, a), effectiveFrom: a.effectiveFrom, effectiveTo: a.effectiveTo, ...storedReason(a.reason) });
  /** Users an assignment covers (a TEAM → its members on `day`). */
  const coveredUsers = (c: Caller, a: MBeatAssign, day = today()) => (a.kind === 'USER' ? [a.targetId] : c.t.members.filter((m) => m.teamId === a.targetId && validOn(m, day)).map((m) => m.userId));
  /** Scope: ORG all; else created by the caller, or a current / future assignee visible; TERRITORY_SUBTREE also by node. */
  const beatScope = (c: Caller) => {
    const v = mockVisibleUsers(c.tenantId, c.userId, PERMS7.beatView);
    if (v === 'ALL') return () => true;
    const scope = authzOf(c.tenantId, c.userId).scopesByPermission?.['beat.record.view']?.dataScope;
    const nodes = new Set<string>();
    if (scope === 'TERRITORY_SUBTREE') for (const x of currentTerritories(c.t, c.userId)) for (const id of mockSubtreeNodeIds(c.tenantId, x.nodeId)) nodes.add(id);
    const d = today();
    return (b: MBeat) =>
      b.createdBy === c.userId ||
      (b.territoryNodeId !== null && nodes.has(b.territoryNodeId)) ||
      c.t.beatAssignments.some((a) => a.beatId === b.id && (a.effectiveTo === null || a.effectiveTo >= d) && coveredUsers(c, a).some((u) => u === c.userId || v.has(u)));
  };
  const beatOr404 = (c: Caller, id: string) => {
    const b = c.t.beats.find((x) => x.id === id);
    if (!b || !beatScope(c)(b)) throw notFound('Beat');
    return b;
  };
  const beatRow = (c: Caller, b: MBeat) => {
    const d = today();
    return {
      id: b.id,
      code: b.code,
      name: b.name,
      labels: b.labels,
      description: b.description,
      territoryNodeId: b.territoryNodeId,
      territoryName: b.territoryNodeId ? (nodeIndex(c.tenantId).get(b.territoryNodeId)?.name ?? null) : null,
      preferredDays: b.preferredDays,
      frequencyCode: b.frequencyCode,
      frequency: b.frequencyCode,
      priorityCode: b.priorityCode,
      priority: b.priorityCode,
      active: b.active,
      customerCount: c.t.beatCustomers.filter((x) => x.beatId === b.id).length,
      assignees: c.t.beatAssignments
        .filter((a) => a.beatId === b.id && (a.effectiveTo === null || a.effectiveTo >= d) && a.effectiveTo !== addDays(a.effectiveFrom, -1))
        .sort((a, z) => a.effectiveFrom.localeCompare(z.effectiveFrom))
        .map((a) => assigneeDto(c, a)),
      version: b.version,
      createdAt: b.createdAt,
      updatedAt: b.updatedAt,
    };
  };
  const beatHistoryDto = (c: Caller, beatId: string) =>
    c.t.beatHistory
      .filter((h) => h.beatId === beatId)
      .slice()
      .reverse()
      .map(({ beatId: _b, ...h }) => (void _b, { ...h, ...storedReason(h.reason), actorName: userName(c.tenantId, h.actorUserId) }));
  const beatDetail = (c: Caller, b: MBeat) => {
    const inScope = customerScope(c);
    // §11.8.6: members outside the caller's customer scope keep their place but every other field is null.
    const customers = c.t.beatCustomers
      .filter((x) => x.beatId === b.id && !c.t.customers.find((y) => y.id === x.customerId)?.deleted)
      .sort((a, z) => a.sequence - z.sequence)
      .map((x) => {
        const cu = c.t.customers.find((y) => y.id === x.customerId);
        if (!cu || !inScope(cu)) return { customerId: x.customerId, sequence: x.sequence, code: null, name: null, status: null, lat: null, lng: null, assignedUserId: null, outOfScope: true, active: null };
        return { customerId: x.customerId, sequence: x.sequence, code: cu.code ?? null, name: cu.name, status: cu.status, lat: cu.lat ?? null, lng: cu.lng ?? null, assignedUserId: cu.assignedUserId ?? null, outOfScope: false, active: statusActive(c, cu.status) };
      });
    return {
    ...beatRow(c, b),
    customers,
    hiddenCustomers: customers.filter((x) => x.outOfScope).length,
    assignmentHistory: c.t.beatAssignments
      .filter((a) => a.beatId === b.id)
      .sort((a, z) => z.effectiveFrom.localeCompare(a.effectiveFrom))
      .map((a) => assigneeDto(c, a)),
    history: beatHistoryDto(c, b.id),
    };
  };
  const WEEKDAY_ISO: Weekday[] = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
  const beatFields = (c: Caller, b: Record<string, unknown>, cur?: MBeat) => {
    const issues: Iss[] = [];
    const name = b.name !== undefined ? str(b.name) : (cur?.name ?? '');
    if (!name) issues.push({ path: 'name', code: 'REQUIRED' });
    else if (name.length > 120) issues.push({ path: 'name', code: 'TOO_LONG', params: { max: 120 } });
    const node = b.territoryNodeId !== undefined ? nstr(b.territoryNodeId) : (cur?.territoryNodeId ?? null);
    if (node && b.territoryNodeId !== undefined && !nodeIndex(c.tenantId).has(node)) issues.push({ path: 'territoryNodeId', code: 'NOT_FOUND' });
    const master = (k: 'frequencyCode' | 'priorityCode', list: string) => {
      if (b[k] === undefined) return cur?.[k] ?? null;
      const v = nstr(b[k]);
      if (v && !masterCodes(c.tenantId, list).has(v)) issues.push({ path: k, code: 'NOT_IN_LIST', params: { list } });
      return v;
    };
    let days = cur?.preferredDays ?? [];
    if (b.preferredDays !== undefined) {
      const raw = Array.isArray(b.preferredDays) ? b.preferredDays : [];
      const out: Weekday[] = [];
      raw.forEach((d, i) => {
        const w = typeof d === 'number' && d >= 1 && d <= 7 ? WEEKDAY_ISO[d - 1] : WEEKDAYS.includes(d as Weekday) ? (d as Weekday) : null;
        if (!w) issues.push({ path: `preferredDays.${i}`, code: 'NOT_IN_LIST' });
        else out.push(w);
      });
      days = WEEKDAY_ISO.filter((d) => out.includes(d));
    }
    const labels = b.labels !== undefined && b.labels && typeof b.labels === 'object' ? (b.labels as Labels) : cur ? (b.name !== undefined ? { ...cur.labels, en: name } : cur.labels) : { en: name };
    const fields = {
      name,
      labels,
      description: b.description !== undefined ? nstr(b.description) : (cur?.description ?? null),
      territoryNodeId: node,
      preferredDays: days,
      frequencyCode: master('frequencyCode', 'visit_frequency'),
      priorityCode: master('priorityCode', 'priority'),
      active: typeof b.active === 'boolean' ? b.active : (cur?.active ?? true),
    };
    if (issues.length) throw vIssues(issues);
    return fields;
  };
  const beatCustomerIds = (c: Caller, v: unknown, beat?: MBeat) => {
    const ids = Array.isArray(v) ? v.map(String) : [];
    if (new Set(ids).size !== ids.length) throw vIssues([{ path: 'customerIds', code: 'DUPLICATE' }]);
    if (ids.length > 500) throw vIssues([{ path: 'customerIds', code: 'TOO_MANY', params: { max: 500 } }]);
    const scope = customerScope(c);
    const current = new Set(beat ? c.t.beatCustomers.filter((x) => x.beatId === beat.id).map((x) => x.customerId) : []);
    const issues: Iss[] = [];
    ids.forEach((id, i) => {
      if (current.has(id)) return; // kept members are not re-checked
      const x = c.t.customers.find((y) => y.id === id);
      if (!x || !scope(x) || !statusActive(c, x.status)) issues.push({ path: `customerIds.${i}`, code: 'NOT_FOUND' });
    });
    if (issues.length) throw vIssues(issues);
    return ids;
  };
  /** §11.6 BeatImpact: open visits planned from today (or the day after an unassignment) for the affected customers by the covering employees. */
  const beatImpact = (c: Caller, beat: MBeat, change: Record<string, unknown>) => {
    const d = today();
    const members = c.t.beatCustomers.filter((x) => x.beatId === beat.id).sort((a, b) => a.sequence - b.sequence);
    const custName = (id: string) => c.t.customers.find((x) => x.id === id)?.name ?? id;
    const covering = new Set(c.t.beatAssignments.filter((a) => a.beatId === beat.id && (a.effectiveTo === null || a.effectiveTo >= d)).flatMap((a) => coveredUsers(c, a)));
    const affected: { kind: string; id: string; label: string }[] = [];
    let customers = new Set<string>();
    let from = d;
    let users = covering;
    let added = 0;
    let removed = 0;
    let assigneesAffected = 0;
    const op = str(change.op);
    if (op === 'UPDATE') {
      const p = (change.patch ?? {}) as Record<string, unknown>;
      const touches = p.active === false || (p.preferredDays !== undefined && JSON.stringify(p.preferredDays) !== JSON.stringify(beat.preferredDays)) || (p.territoryNodeId !== undefined && p.territoryNodeId !== beat.territoryNodeId);
      if (touches) customers = new Set(members.map((x) => x.customerId));
    } else if (op === 'DEACTIVATE') customers = new Set(members.map((x) => x.customerId));
    else if (op === 'SEQUENCE') {
      const ids = Array.isArray(change.customerIds) ? change.customerIds.map(String) : [];
      const gone = members.filter((x) => !ids.includes(x.customerId)).map((x) => x.customerId);
      const fresh = ids.filter((id) => !members.some((x) => x.customerId === id));
      const moved = members.filter((x, i) => ids.includes(x.customerId) && ids.indexOf(x.customerId) !== i).map((x) => x.customerId);
      added = fresh.length;
      removed = gone.length;
      customers = new Set([...gone, ...moved]);
      gone.forEach((id) => affected.push({ kind: 'CUSTOMER_REMOVED', id, label: custName(id) }));
      fresh.forEach((id) => affected.push({ kind: 'CUSTOMER_ADDED', id, label: custName(id) }));
    } else if (op === 'ASSIGN') {
      const kind = str(change.kind) === 'TEAM' ? 'TEAM' : 'USER';
      const target = str(change.targetId);
      assigneesAffected = 1;
      customers = new Set(members.map((x) => x.customerId));
      from = change.effectiveFrom ? str(change.effectiveFrom) : d;
      affected.push({ kind: 'ASSIGNEE_ADDED', id: target, label: kind === 'TEAM' ? (c.t.teams.find((x) => x.id === target)?.name ?? '') : (userName(c.tenantId, target) ?? '') });
    } else if (op === 'UNASSIGN') {
      const a = c.t.beatAssignments.find((x) => x.id === change.assignmentId && x.beatId === beat.id);
      if (!a) throw notFound('Assignment');
      const to = change.effectiveTo ? str(change.effectiveTo) : d;
      from = addDays(to, 1);
      users = new Set(coveredUsers(c, a));
      assigneesAffected = 1;
      customers = new Set(members.map((x) => x.customerId));
      affected.push({ kind: 'ASSIGNEE_REMOVED', id: a.targetId, label: assigneeName(c, a) ?? a.targetId });
    } else throw vIssues([{ path: 'op', code: 'NOT_IN_LIST' }]);
    const touched = op === 'ASSIGN' ? [] : c.t.visits.filter((v) => customers.has(v.customerId) && v.date >= from && v.status === 'PLANNED' && (v.beatId === beat.id || (v.employeeId !== null && users.has(v.employeeId))));
    return { futureVisits: touched.length, planItems: 0, beats: 1, customers: customers.size, customersAdded: added, customersRemoved: removed, assigneesAffected, affected };
  };
  /** Changes never silently alter planned work: an impact needs `confirmImpact: true` (409 IMPACT_CONFIRMATION_REQUIRED). */
  const confirmGate = (c: Caller, beat: MBeat, change: Record<string, unknown>, b: Record<string, unknown>) => {
    const impact = beatImpact(c, beat, change);
    if ((impact.futureVisits > 0 || impact.planItems > 0) && b.confirmImpact !== true) throw err('IMPACT_CONFIRMATION_REQUIRED', 'This change affects planned work. Review the impact and confirm.', 409, { impact });
    return impact;
  };
  const nextBeatCode = (c: Caller) => {
    let code = '';
    do code = formatIdPattern(c.t.settings.beatCode.pattern, c.t.settings.beatCode.prefix, nextSeq(c.t, 'beat'), today()).toUpperCase();
    while (c.t.beats.some((y) => y.code.toUpperCase() === code));
    return code;
  };
  server
    .on('GET', '/admin/beats', (req) => {
      const c = need(req, 'beatView');
      const q = (req.query.get('search') ?? req.query.get('q') ?? '').toLowerCase();
      const active = req.query.get('active');
      const node = req.query.get('territoryNodeId');
      const assignee = req.query.get('assigneeId') ?? req.query.get('assignedUserId');
      const customerId = req.query.get('customerId');
      const sub = node ? mockSubtreeNodeIds(c.tenantId, node) : null;
      const scope = beatScope(c);
      const d = today();
      const rows = c.t.beats
        .filter(scope)
        .filter((b) => !q || `${b.name} ${b.code}`.toLowerCase().includes(q))
        .filter((b) => !active || String(b.active) === active)
        .filter((b) => !sub || (b.territoryNodeId !== null && sub.has(b.territoryNodeId)))
        .filter((b) => !assignee || c.t.beatAssignments.some((a) => a.beatId === b.id && (a.effectiveTo === null || a.effectiveTo >= d) && (a.targetId === assignee || coveredUsers(c, a).includes(assignee))))
        .filter((b) => !customerId || c.t.beatCustomers.some((x) => x.beatId === b.id && x.customerId === customerId))
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((b) => beatRow(c, b));
      return mockPage(rows, Number(req.query.get('page') ?? 1), Math.min(200, Number(req.query.get('pageSize') ?? 25)));
    })
    .on('GET', '/admin/beats/:id', (req) => {
      const c = need(req, 'beatView');
      return beatDetail(c, beatOr404(c, req.params.id));
    })
    .on('GET', '/admin/beats/:id/history', (req) => {
      const c = need(req, 'beatView');
      return beatHistoryDto(c, beatOr404(c, req.params.id).id);
    })
    .on('POST', '/admin/beats', (req) => {
      const c = need(req, 'beatManage');
      return idempotent(c, req, () => {
        const b = body(req);
        const reason = nstr(b.reason);
        const fields = beatFields(c, b);
        // §11.8.6: with automatic beat codes off a code is required.
        if (!str(b.code) && !c.t.settings.beatCode.enabled) throw vIssues([{ path: 'code', code: 'REQUIRED' }]);
        const code = str(b.code) ? str(b.code).toUpperCase() : nextBeatCode(c);
        if (c.t.beats.some((x) => x.code.toUpperCase() === code)) throw err('DUPLICATE', 'A beat with this code exists', 409, { field: 'code' });
        const ids = b.customerIds !== undefined ? beatCustomerIds(c, b.customerIds) : [];
        const at = nowIso();
        const beat: MBeat = { id: uuid(), code, ...fields, createdBy: c.userId, version: 1, createdAt: at, updatedAt: at };
        c.t.beats.push(beat);
        ids.forEach((customerId, i) => c.t.beatCustomers.push({ beatId: beat.id, customerId, sequence: i + 1 }));
        beatHistPush(c, beat, 'CREATED', { name: beat.name, customers: ids.length }, reason);
        audit(c, 'beat.created', 'beat', beat.id, reason, { ...beat, customerIds: ids });
        save();
        return beatDetail(c, beat);
      });
    })
    .on('POST', '/admin/beats/:id/impact', (req) => {
      const c = need(req, 'beatImpact');
      return beatImpact(c, beatOr404(c, req.params.id), body(req));
    })
    .on('PATCH', '/admin/beats/:id', (req) => {
      const c = need(req, 'beatManage');
      const beat = beatOr404(c, req.params.id);
      const b = body(req);
      checkVersion(b, beat.version);
      const reason = reasonOf(b);
      let code = beat.code;
      if (b.code !== undefined && str(b.code).toUpperCase() !== beat.code) {
        code = str(b.code).toUpperCase();
        if (!code) throw vIssues([{ path: 'code', code: 'REQUIRED' }]);
        if (c.t.beats.some((x) => x.id !== beat.id && x.code.toUpperCase() === code)) throw err('DUPLICATE', 'A beat with this code exists', 409, { field: 'code' });
      }
      const fields = beatFields(c, b, beat);
      const impact = confirmGate(c, beat, b.active === false && beat.active ? { op: 'DEACTIVATE' } : { op: 'UPDATE', patch: b }, b);
      const before = { ...beat };
      Object.assign(beat, fields, { code });
      beat.version++;
      beat.updatedAt = nowIso();
      const changes: Record<string, unknown> = {};
      for (const k of ['code', 'name', 'labels', 'description', 'territoryNodeId', 'preferredDays', 'frequencyCode', 'priorityCode', 'active'] as const)
        if (JSON.stringify(before[k]) !== JSON.stringify(beat[k])) changes[k] = { from: before[k], to: beat[k] };
      beatHistPush(c, beat, before.active && !beat.active ? 'DEACTIVATED' : !before.active && beat.active ? 'ACTIVATED' : 'UPDATED', changes, reason);
      audit(c, 'beat.updated', 'beat', beat.id, reason, beat, before, { impact });
      save();
      return beatDetail(c, beat);
    })
    .on('PUT', '/admin/beats/:id/customers', (req) => {
      const c = need(req, 'beatManage');
      const beat = beatOr404(c, req.params.id);
      const b = body(req);
      checkVersion(b, beat.version);
      const reason = reasonOf(b);
      const ids = beatCustomerIds(c, b.customerIds, beat);
      const impact = confirmGate(c, beat, { op: 'SEQUENCE', customerIds: ids }, b);
      const before = c.t.beatCustomers.filter((x) => x.beatId === beat.id).sort((a, z) => a.sequence - z.sequence).map((x) => x.customerId);
      c.t.beatCustomers = c.t.beatCustomers.filter((x) => x.beatId !== beat.id);
      ids.forEach((customerId, i) => c.t.beatCustomers.push({ beatId: beat.id, customerId, sequence: i + 1 }));
      beat.version++;
      beat.updatedAt = nowIso();
      beatHistPush(c, beat, 'CUSTOMERS_CHANGED', { added: ids.filter((x) => !before.includes(x)), removed: before.filter((x) => !ids.includes(x)), count: ids.length }, reason);
      audit(c, 'beat.customers_changed', 'beat', beat.id, reason, { customerIds: ids }, { customerIds: before }, { impact });
      save();
      return beatDetail(c, beat);
    })
    .on('POST', '/admin/beats/:id/assignments', (req) => {
      const c = need(req, 'beatAssign');
      return idempotent(c, req, () => {
        const beat = beatOr404(c, req.params.id);
        const b = body(req);
        checkVersion(b, beat.version);
        const reason = reasonOf(b);
        const kind = str(b.kind) as 'USER' | 'TEAM';
        if (kind !== 'USER' && kind !== 'TEAM') throw vIssues([{ path: 'kind', code: 'NOT_IN_LIST' }]);
        const targetId = str(b.targetId);
        if (kind === 'USER' ? userRow(c.tenantId, targetId)?.status !== 'ACTIVE' : !c.t.teams.some((x) => x.id === targetId && x.active)) throw vIssues([{ path: 'targetId', code: 'NOT_FOUND' }]);
        const from = dateOf(b.effectiveFrom, 'effectiveFrom');
        if (from < today()) throw vIssues([{ path: 'effectiveFrom', code: 'IN_PAST' }]);
        const to = b.effectiveTo ? dateOf(b.effectiveTo, 'effectiveTo') : null;
        if (to && to < from) throw vIssues([{ path: 'effectiveTo', code: 'BEFORE_START' }]);
        if (c.t.beatAssignments.some((a) => a.beatId === beat.id && a.kind === kind && a.targetId === targetId && (a.effectiveTo === null || a.effectiveTo >= from) && (to === null || a.effectiveFrom <= to))) throw err('CONFLICT', 'Already assigned for these dates', 409, { reason: 'OVERLAP' });
        const impact = confirmGate(c, beat, { op: 'ASSIGN', kind, targetId, effectiveFrom: from, effectiveTo: to }, b);
        const a: MBeatAssign = { id: uuid(), beatId: beat.id, kind, targetId, effectiveFrom: from, effectiveTo: to, reason };
        c.t.beatAssignments.push(a);
        beat.version++;
        beat.updatedAt = nowIso();
        beatHistPush(c, beat, 'ASSIGNED', { kind, targetId, effectiveFrom: from, effectiveTo: to }, reason);
        audit(c, 'beat.assigned', 'beat', beat.id, reason, a, null, { impact });
        save();
        return beatDetail(c, beat);
      });
    })
    .on('POST', '/admin/beats/:id/assignments/:aid/end', (req) => {
      const c = need(req, 'beatAssign');
      const beat = beatOr404(c, req.params.id);
      const a = c.t.beatAssignments.find((x) => x.id === req.params.aid && x.beatId === beat.id);
      if (!a) throw notFound('Assignment');
      const b = body(req);
      checkVersion(b, beat.version);
      const reason = reasonOf(b);
      const d = today();
      if (a.effectiveTo !== null && a.effectiveTo < d) throw err('CONFLICT', 'This assignment has already ended', 409, { reason: 'ENDED' });
      let to = b.effectiveTo ? dateOf(b.effectiveTo, 'effectiveTo') : d;
      if (to < addDays(d, -1)) throw vIssues([{ path: 'effectiveTo', code: 'IN_PAST' }]);
      // Not started yet → cancelled.
      if (a.effectiveFrom > d) to = addDays(a.effectiveFrom, -1);
      else if (to < a.effectiveFrom) to = addDays(a.effectiveFrom, -1);
      const impact = confirmGate(c, beat, { op: 'UNASSIGN', assignmentId: a.id, effectiveTo: to }, b);
      a.effectiveTo = to;
      beat.version++;
      beat.updatedAt = nowIso();
      beatHistPush(c, beat, 'UNASSIGNED', { kind: a.kind, targetId: a.targetId, effectiveTo: to }, reason);
      audit(c, 'beat.unassigned', 'beat', beat.id, reason, a, null, { impact });
      save();
      return beatDetail(c, beat);
    });

  /* ---------- shared import framework (§11.1) ---------- */
  type Col = { key: string; required?: boolean; en: string; hi?: string; mr?: string; format?: string; example: string };
  const COLS: Record<ImportKind, Col[]> = {
    EMPLOYEE: [
      { key: 'employee_code', required: true, en: 'Employee ID', example: 'EMP0101' },
      { key: 'name', required: true, en: 'Name', hi: 'नाम', mr: 'नाव', example: 'Asha Patil' },
      { key: 'mobile', required: true, en: 'Mobile', hi: 'मोबाइल', mr: 'मोबाइल', format: '10 digits', example: '9800000101' },
      { key: 'email', en: 'Email', example: 'asha@example.com' },
      { key: 'department', en: 'Department', format: 'master:department', example: 'SALES' },
      { key: 'designation', en: 'Designation', format: 'master:designation', example: 'SALES_EXECUTIVE' },
      { key: 'grade', en: 'Grade', format: 'master:grade', example: 'G1' },
      { key: 'employment_type', en: 'Employment type', format: 'master:employment_type', example: 'PERMANENT' },
      { key: 'joining_date', en: 'Joining date', format: 'YYYY-MM-DD', example: '2026-04-01' },
      { key: 'roles', required: true, en: 'Roles', format: 'role keys, comma separated', example: 'FIELD_EMPLOYEE' },
      { key: 'territory_code', en: 'Territory code', example: '' },
      { key: 'reporting_node_code', en: 'Reporting node code', example: '' },
      { key: 'team_code', en: 'Team code', example: '' },
      { key: 'calendar_code', en: 'Calendar code', example: '' },
    ],
    CUSTOMER: [
      { key: 'customer_code', required: true, en: 'Customer code', example: 'CUS-10001' },
      { key: 'name', required: true, en: 'Name', hi: 'नाम', mr: 'नाव', example: 'Shree Medicals' },
      { key: 'type', en: 'Type', format: 'master:customer_type', example: 'RETAILER' },
      { key: 'category', en: 'Category', format: 'master:customer_category', example: '' },
      { key: 'class', en: 'Class', format: 'master:customer_class', example: 'A' },
      { key: 'priority', en: 'Priority', format: 'master:priority', example: 'HIGH' },
      { key: 'visit_frequency', en: 'Visit frequency', format: 'master:visit_frequency', example: 'WEEKLY' },
      { key: 'visit_every_days', en: 'Visit every (days)', format: '1–365 (CUSTOM frequency)', example: '' },
      { key: 'status', en: 'Status', format: 'master:customer_status', example: 'ACTIVE' },
      { key: 'phone', en: 'Phone', example: '9800000201' },
      { key: 'email', en: 'Email', example: '' },
      { key: 'tax_id', en: 'Tax ID', example: '' },
      { key: 'address', en: 'Address', example: 'MG Road' },
      { key: 'address_line2', en: 'Address line 2', example: '' },
      { key: 'city', en: 'City', example: 'Pune' },
      { key: 'district', en: 'District', example: 'Pune' },
      { key: 'state', en: 'State', example: 'Maharashtra' },
      { key: 'pin_code', en: 'PIN code', example: '411001' },
      { key: 'lat', en: 'Latitude', format: 'number', example: '18.5204' },
      { key: 'lng', en: 'Longitude', format: 'number', example: '73.8567' },
      { key: 'territory_code', en: 'Territory code', example: '' },
      { key: 'assigned_employee_code', en: 'Assigned employee ID', example: '' },
      { key: 'duplicate_override_reason', en: 'Duplicate override reason', format: 'master:duplicate_override_reason', example: '' },
    ],
    HOLIDAY: [
      { key: 'date', required: true, en: 'Date', hi: 'तारीख', mr: 'तारीख', format: 'YYYY-MM-DD', example: `${today().slice(0, 4)}-11-01` },
      { key: 'name', required: true, en: 'Name', hi: 'नाम', mr: 'नाव', example: 'Company day' },
      { key: 'type', required: true, en: 'Type', format: 'master:holiday_type', example: 'COMPANY' },
      { key: 'optional', en: 'Optional', format: 'yes/no', example: 'no' },
      { key: 'calendar_code', en: 'Calendar code', example: '' },
      { key: 'territory_code', en: 'Territory code', example: '' },
      { key: 'name_hi', en: 'Name (Hindi)', example: '' },
      { key: 'name_mr', en: 'Name (Marathi)', example: '' },
    ],
    BEAT: [
      { key: 'beat_code', required: true, en: 'Beat code', example: 'BEAT-0101' },
      { key: 'beat_name', en: 'Beat name', format: 'required on the first row of a new beat', example: 'Kothrud Monday' },
      { key: 'customer_code', required: true, en: 'Customer code', example: 'CUS-10001' },
      { key: 'sequence', en: 'Sequence', format: 'number (empty = appended)', example: '1' },
      { key: 'territory_code', en: 'Territory code', example: '' },
      { key: 'preferred_days', en: 'Preferred days', format: 'MON;THU or 1;4', example: 'MON' },
      { key: 'frequency', en: 'Frequency', format: 'master:visit_frequency', example: 'WEEKLY' },
      { key: 'priority', en: 'Priority', format: 'master:priority', example: 'MEDIUM' },
      { key: 'assigned_employee_code', en: 'Assigned employee ID', example: '' },
    ],
  };
  const KEY_COLUMN: Record<ImportKind, string> = { EMPLOYEE: 'employee_code', CUSTOMER: 'customer_code', HOLIDAY: 'date+name+calendar_code+territory_code', BEAT: 'beat_code+customer_code' };
  const templateDto = (kind: ImportKind) => ({
    kind,
    version: TEMPLATE_VERSION,
    columns: COLS[kind].map((x) => ({ key: x.key, required: Boolean(x.required), labels: { en: x.en, ...(x.hi ? { hi: x.hi } : {}), ...(x.mr ? { mr: x.mr } : {}) }, format: x.format ?? null, example: x.example })),
    keyColumn: KEY_COLUMN[kind],
    maxRows: MAX_IMPORT_ROWS,
    permission: PERMS7[IMPORT_PERM[kind]][0],
  });
  const jobDto = (j: MJob) => {
    advance(j);
    const count = (...st: ImportRow['status'][]) => j.rows.filter((r) => st.includes(r.status)).length;
    const pending = j.status === 'QUEUED' || j.status === 'VALIDATING';
    const { rows: _r, stageAt: _s, ...rest } = j;
    void _r;
    void _s;
    return {
      ...rest,
      committedBy: j.committedBy ?? null,
      templateVersion: TEMPLATE_VERSION,
      totalRows: j.rows.length,
      validRows: pending ? 0 : count('VALID', 'CREATED', 'UPDATED', 'UNCHANGED'),
      invalidRows: pending ? 0 : count('INVALID'),
      createdCount: count('CREATED'),
      updatedCount: count('UPDATED'),
      unchangedCount: count('UNCHANGED'),
      failedCount: count('FAILED'),
      processedRows: j.status === 'VALIDATING' || j.status === 'IMPORTING' ? Math.min(j.rows.length, Math.round((j.rows.length * (Date.now() - (j.stageAt ?? Date.now()))) / Math.max(1, stageMs(j)))) : j.status === 'QUEUED' ? 0 : j.rows.length,
    };
  };
  /** The server validates and imports in BullMQ; the mock runs each stage after a short delay (longer for big files). */
  const stageMs = (j: MJob) => (importDelayMs === null ? (j.rows.length > BACKGROUND_ROWS ? 1500 : 250) : importDelayMs);
  const stages = new Map<string, () => void>();
  function advance(j: MJob) {
    if (j.stageAt !== null && Date.now() - j.stageAt >= stageMs(j)) stages.get(j.id)?.();
  }
  const rowErr = (column: string | null, code: string, message: string) => ({ column, code, message });
  const BOOL: Record<string, boolean> = { yes: true, true: true, '1': true, no: false, false: false, '0': false };
  /** Dates: YYYY-MM-DD, DD/MM/YYYY or Excel serial days. */
  const importDate = (v: string): string | null => {
    if (isRealDate(v)) return v;
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v);
    if (m) {
      const d = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
      return isRealDate(d) ? d : null;
    }
    if (/^\d{4,6}$/.test(v)) return new Date(Date.UTC(1899, 11, 30) + Number(v) * 86400000).toISOString().slice(0, 10);
    return null;
  };
  /**
   * §13.B0 (server import-handler `parseDay` / `dayCellError`): a real date whose year is outside the range is the
   * row error DATE_OUT_OF_RANGE "Use a year from 1900 to 2199"; anything else that is no date stays INVALID_DATE.
   */
  const importDayError = (column: string, v: string, invalidMessage: string): ImportRow['errors'][number] | null => {
    const s = v.trim();
    const day = importDate(s);
    const year = /^(\d{4})-/.exec(day ?? s)?.[1] ?? /[/.-](\d{4})$/.exec(s)?.[1];
    if (year && outOfYearRange(`${year}-01-01`)) return rowErr(column, 'DATE_OUT_OF_RANGE', `Use a year from ${MOCK_YEAR_RANGE.minYear} to ${MOCK_YEAR_RANGE.maxYear}`);
    return day ? null : rowErr(column, 'INVALID_DATE', invalidMessage);
  };
  const rowKeyOf = (kind: ImportKind, d: Record<string, string>) =>
    kind === 'EMPLOYEE' ? (d.employee_code || d.mobile).toUpperCase() : kind === 'HOLIDAY' ? [importDate(d.date) ?? d.date, d.name.toLowerCase(), d.calendar_code.toUpperCase(), d.territory_code.toUpperCase()].join('|') : kind === 'CUSTOMER' ? d.customer_code.trim().toUpperCase() : `${d.beat_code.trim().toUpperCase()}|${d.customer_code.trim().toUpperCase()}`;
  /** Import days: MON;THU or ISO numbers 1;4. */
  const importDays = (v: string): Weekday[] | null => {
    const out: Weekday[] = [];
    for (const p of v.split(/[ ;,|]+/).filter(Boolean)) {
      const u = p.toUpperCase();
      const w = /^[1-7]$/.test(u) ? WEEKDAY_ISO[Number(u) - 1] : WEEKDAYS.includes(u as Weekday) ? (u as Weekday) : null;
      if (!w) return null;
      out.push(w);
    }
    return WEEKDAY_ISO.filter((d) => out.includes(d));
  };
  const employeeByCode = (c: Caller, code: string) => mockTenantUsers(c.tenantId).find((u) => u.employeeCode.toUpperCase() === code.toUpperCase() && u.status === 'ACTIVE');
  const customerByCode = (c: Caller, code: string) => c.t.customers.find((x) => !x.deleted && normCode(x.code) === normCode(code));
  /** Validates one data row; errors make it INVALID. */
  let fileCustomers: MCustomer[] = [];
  const namedBeats = new Set<string>();
  const validateRow = (c: Caller, kind: ImportKind, data: Record<string, string>, seen: Set<string>): ImportRow['errors'] => {
    const errors: ImportRow['errors'] = [];
    if (!seen.size) {
      fileCustomers = [];
      namedBeats.clear();
    }
    for (const col of COLS[kind]) if (col.required && !data[col.key]) errors.push(rowErr(col.key, 'REQUIRED', 'Required'));
    const code = (col: string, list: string) => {
      if (data[col] && !masterCodes(c.tenantId, list).has(data[col])) errors.push(rowErr(col, 'NOT_IN_LIST', `Unknown ${list} code ${data[col]}`));
    };
    const terrByCode = (col: string) => {
      if (data[col] && !mockTreeNodes(c.tenantId, TERRITORY_TREE).some((n) => n.code.toUpperCase() === data[col].toUpperCase())) errors.push(rowErr(col, 'UNKNOWN_TERRITORY', `Unknown territory code ${data[col]}`));
    };
    if (kind === 'EMPLOYEE') {
      if (data.mobile && !/^[6-9]\d{9}$/.test(data.mobile)) errors.push(rowErr('mobile', 'INVALID_MOBILE', 'A 10-digit mobile number'));
      if (data.email && !emailOk(data.email)) errors.push(rowErr('email', 'INVALID_EMAIL', 'Not an e-mail address'));
      const joining = data.joining_date ? importDayError('joining_date', data.joining_date, 'YYYY-MM-DD or DD/MM/YYYY') : null;
      if (joining) errors.push(joining);
      code('department', 'department');
      code('designation', 'designation');
      code('grade', 'grade');
      code('employment_type', 'employment_type');
      terrByCode('territory_code');
      if (data.team_code && !c.t.teams.some((x) => x.active && x.code.toUpperCase() === data.team_code.toUpperCase())) errors.push(rowErr('team_code', 'NOT_FOUND', 'No active team with this code'));
      if (data.calendar_code && !c.t.calendars.some((x) => !x.deleted && x.active && x.code.toUpperCase() === data.calendar_code.toUpperCase())) errors.push(rowErr('calendar_code', 'NOT_FOUND', 'No active calendar with this code'));
      const users = mockTenantUsers(c.tenantId);
      const existing = data.employee_code ? users.find((u) => u.employeeCode.toUpperCase() === data.employee_code.toUpperCase()) : undefined;
      const other = users.find((u) => u.mobile === data.mobile && u.id !== existing?.id && u.status !== 'EXITED');
      if (data.mobile && other) errors.push(rowErr('mobile', 'DUPLICATE_MOBILE', `Used by ${other.employeeCode}`));
    } else if (kind === 'CUSTOMER') {
      code('type', 'customer_type');
      code('category', 'customer_category');
      code('class', 'customer_class');
      code('priority', 'priority');
      code('visit_frequency', 'visit_frequency');
      code('status', 'customer_status');
      code('duplicate_override_reason', 'duplicate_override_reason');
      terrByCode('territory_code');
      if (data.visit_frequency === 'CUSTOM' && !data.visit_every_days && !customerByCode(c, data.customer_code)?.visitEveryDays) errors.push(rowErr('visit_every_days', 'REQUIRED', 'Required for a custom frequency'));
      if (data.visit_every_days && !/^\d+$/.test(data.visit_every_days)) errors.push(rowErr('visit_every_days', 'OUT_OF_RANGE', '1–365'));
      else if (data.visit_every_days && (Number(data.visit_every_days) < 1 || Number(data.visit_every_days) > 365)) errors.push(rowErr('visit_every_days', 'OUT_OF_RANGE', '1–365'));
      if (data.email && !emailOk(data.email)) errors.push(rowErr('email', 'INVALID_FORMAT', 'Not an e-mail address'));
      const lat = data.lat ? Number(data.lat) : null;
      const lng = data.lng ? Number(data.lng) : null;
      if ((lat === null) !== (lng === null)) errors.push(rowErr(lat === null ? 'lat' : 'lng', 'LOCATION_INCOMPLETE', 'Give both latitude and longitude'));
      else if ((lat !== null && (!Number.isFinite(lat) || Math.abs(lat) > 90)) || (lng !== null && (!Number.isFinite(lng) || Math.abs(lng) > 180))) errors.push(rowErr('lat', 'OUT_OF_RANGE', 'Latitude −90…90, longitude −180…180'));
      if (data.assigned_employee_code && !employeeByCode(c, data.assigned_employee_code)) errors.push(rowErr('assigned_employee_code', 'NOT_FOUND', 'No active person with this employee ID'));
      const existing = data.customer_code ? customerByCode(c, data.customer_code) : undefined;
      // §11.9.9 (SEC2-M1): an update moving a customer between active and inactive needs customer.record.deactivate on it.
      if (existing && data.status && masterCodes(c.tenantId, 'customer_status').has(data.status) && statusActive(c, existing.status) !== statusActive(c, data.status) && !(has(c, 'customerDeactivate') && customerScope(c)(existing)))
        errors.push(rowErr('status', 'FORBIDDEN', 'You may not activate or deactivate this customer'));
      if (!errors.length && !existing && !(data.duplicate_override_reason && masterCodes(c.tenantId, 'duplicate_override_reason').has(data.duplicate_override_reason))) {
        // New rows: duplicate check against the organization and the earlier rows of the file.
        const pos = lat !== null ? { lat, lng: lng! } : geocode(data.pin_code, data.city);
        const probe = { id: null, name: data.name, code: data.customer_code, phone: data.phone || null, taxId: data.tax_id || null, lat: pos?.lat ?? null, lng: pos?.lng ?? null };
        const cands = [...duplicateCandidates(c, probe), ...duplicateCandidates(c, probe, fileCustomers)];
        if (cands.length) errors.push(rowErr(null, 'DUPLICATE_SUSPECTED', `Looks like ${cands.map((k) => `${k.name} (${k.code}; ${k.matchedOn.join(', ')})`).join('; ')}`));
        else fileCustomers.push({ ...probe, id: `file-${fileCustomers.length}`, code: data.customer_code, status: firstStatus(c, true), deleted: false } as unknown as MCustomer);
      }
    } else if (kind === 'HOLIDAY') {
      const day = data.date ? importDayError('date', data.date, 'YYYY-MM-DD, DD/MM/YYYY or an Excel date') : null;
      if (day) errors.push(day);
      if (data.optional && !(data.optional.toLowerCase() in BOOL)) errors.push(rowErr('optional', 'INVALID_BOOLEAN', 'yes/no, true/false or 1/0'));
      code('type', 'holiday_type');
      if (data.calendar_code && !liveCalendars(c.t).some((x) => x.code.toUpperCase() === data.calendar_code.toUpperCase())) errors.push(rowErr('calendar_code', 'UNKNOWN_CALENDAR', 'Unknown calendar code'));
      terrByCode('territory_code');
    } else {
      const beat = c.t.beats.find((b) => b.code.toUpperCase() === data.beat_code.trim().toUpperCase());
      const beatKey = data.beat_code.trim().toUpperCase();
      if (data.beat_name) namedBeats.add(beatKey);
      if (!beat && data.beat_code && !namedBeats.has(beatKey)) errors.push(rowErr('beat_name', 'REQUIRED', 'Required on the first row of a new beat'));
      if (data.preferred_days && !importDays(data.preferred_days)) errors.push(rowErr('preferred_days', 'NOT_IN_LIST', 'MON;THU or 1;4'));
      code('frequency', 'visit_frequency');
      code('priority', 'priority');
      terrByCode('territory_code');
      const cu = data.customer_code ? customerByCode(c, data.customer_code) : undefined;
      if (data.customer_code && (!cu || !statusActive(c, cu.status))) errors.push(rowErr('customer_code', 'NOT_FOUND', 'Unknown or inactive customer'));
      if (data.sequence && (!/^\d+$/.test(data.sequence) || Number(data.sequence) < 1)) errors.push(rowErr('sequence', 'OUT_OF_RANGE', 'A whole number from 1'));
      else if (data.sequence && beat && cu && c.t.beatCustomers.some((x) => x.beatId === beat.id && x.sequence === Number(data.sequence) && x.customerId !== cu.id)) errors.push(rowErr('sequence', 'SEQUENCE_TAKEN', 'Another customer of the beat has this sequence'));
      if (data.assigned_employee_code && !employeeByCode(c, data.assigned_employee_code)) errors.push(rowErr('assigned_employee_code', 'NOT_FOUND', 'No active person with this employee ID'));
    }
    const key = rowKeyOf(kind, data);
    if (key && seen.has(key)) errors.push(rowErr(null, 'DUPLICATE_IN_FILE', 'This row repeats an earlier row of the file'));
    seen.add(key);
    return errors;
  };
  /** Mock geocoding adapter (no real keys): a deterministic point from the PIN (accuracy 2 000 m) or the city (5 000 m). */
  const geocode = (pin: string | null | undefined, city: string | null | undefined) => {
    const key = (pin ?? '').trim() || (city ?? '').trim();
    if (!key) return null;
    const h = parseInt(fnv(key.toLowerCase()), 16);
    return { lat: 18.45 + ((h % 1000) / 1000) * 0.15, lng: 73.75 + (((h >>> 10) % 1000) / 1000) * 0.2, accuracyM: (pin ?? '').trim() ? 2000 : 5000 };
  };
  /** Applies a valid row; re-import is idempotent by the kind's key (same data → UNCHANGED, else UPDATED). */
  const applyRow = (c: Caller, kind: ImportKind, row: ImportRow): { status: 'CREATED' | 'UPDATED' | 'UNCHANGED'; entityId: string } => {
    const d = row.data;
    const fp = fnv(JSON.stringify(d));
    const seenKey = `${kind}:${rowKeyOf(kind, d)}`;
    const prior = c.t.importSeen[seenKey];
    const terr = (col: string) => (d[col] ? (mockTreeNodes(c.tenantId, TERRITORY_TREE).find((n) => n.code.toUpperCase() === d[col].toUpperCase())?.id ?? null) : null);
    const done = (status: 'CREATED' | 'UPDATED', entityId: string) => {
      const unchanged = status === 'UPDATED' && prior?.fp === fp && prior.entityId === entityId;
      c.t.importSeen[seenKey] = { fp, entityId };
      return { status: unchanged ? ('UNCHANGED' as const) : status, entityId };
    };
    if (kind === 'EMPLOYEE') {
      const existing = d.employee_code ? mockTenantUsers(c.tenantId).find((u) => u.employeeCode.toUpperCase() === d.employee_code.toUpperCase()) : undefined;
      if (existing && prior?.fp === fp && prior.entityId === existing.id) return { status: 'UNCHANGED', entityId: existing.id };
      const b = { employeeCode: d.employee_code || undefined, name: d.name, mobile: d.mobile, email: d.email || null, departmentCode: d.department || null, designationCode: d.designation || null, gradeCode: d.grade || null, employmentTypeCode: d.employment_type || null, joiningDate: d.joining_date ? importDate(d.joining_date) : null, roleKeys: d.roles ? d.roles.split(/[ ,;|]+/).filter(Boolean) : undefined };
      const r = upsertEmployee(c, b, existing?.id);
      const team = d.team_code ? c.t.teams.find((x) => x.active && x.code.toUpperCase() === d.team_code.toUpperCase()) : undefined;
      if (team && !c.t.members.some((m) => m.teamId === team.id && m.userId === r.id && validOn(m, today()))) {
        for (const m of c.t.members.filter((y) => y.userId === r.id && y.isPrimary !== false && validOn(y, today()))) m.effectiveTo = addDays(today(), -1);
        c.t.members.push({ id: uuid(), teamId: team.id, userId: r.id, isPrimary: true, effectiveFrom: today(), effectiveTo: null });
      }
      const node = terr('territory_code');
      if (node && !currentTerritories(c.t, r.id).some((x) => x.nodeId === node)) {
        for (const x of currentTerritories(c.t, r.id).filter((y) => y.isPrimary)) x.effectiveTo = addDays(today(), -1) < x.effectiveFrom ? x.effectiveFrom : addDays(today(), -1);
        c.t.empTerritories.push({ id: uuid(), userId: r.id, nodeId: node, isPrimary: true, effectiveFrom: today(), effectiveTo: null });
      }
      return done(r.created ? 'CREATED' : 'UPDATED', r.id);
    }
    if (kind === 'CUSTOMER') {
      const existing = customerByCode(c, d.customer_code);
      // Empty cells never clear: only the given cells go into the change.
      const b: Record<string, unknown> = {};
      const put = (k: string, v: unknown) => {
        if (v !== '' && v !== undefined) b[k] = v;
      };
      put('name', d.name);
      put('type', d.type);
      put('category', d.category);
      put('customerClass', d.class);
      put('priority', d.priority);
      put('visitFrequency', d.visit_frequency);
      put('visitEveryDays', d.visit_every_days ? Number(d.visit_every_days) : '');
      put('phone', d.phone);
      put('email', d.email);
      put('taxId', d.tax_id);
      put('address', d.address);
      put('addressLine2', d.address_line2);
      put('city', d.city);
      put('district', d.district);
      put('state', d.state);
      put('pinCode', d.pin_code);
      put('territoryNodeId', terr('territory_code') ?? '');
      put('assignedUserId', d.assigned_employee_code ? (employeeByCode(c, d.assigned_employee_code)?.id ?? '') : '');
      if (d.lat) Object.assign(b, { lat: Number(d.lat), lng: Number(d.lng), locationAccuracyM: null });
      else if (!existing) {
        const pos = geocode(d.pin_code, d.city);
        if (pos) Object.assign(b, { lat: pos.lat, lng: pos.lng, locationAccuracyM: pos.accuracyM });
      }
      if (existing) {
        const before = structuredClone(existing);
        Object.assign(existing, customerFields(c, b, existing));
        if (d.status && d.status !== existing.status) existing.status = d.status;
        const changes = changesOf(before, existing);
        if (before.status !== existing.status) changes.push({ field: 'status', from: before.status, to: existing.status });
        if (!changes.length) {
          Object.assign(existing, before);
          return { status: 'UNCHANGED', entityId: existing.id };
        }
        existing.version++;
        existing.updatedAt = nowIso();
        if (before.assignedUserId !== existing.assignedUserId || before.territoryNodeId !== existing.territoryNodeId) moveCustomerAssignment(c, existing, today(), 'Import');
        customerHist(c, existing, 'UPDATED', changes, 'Import', 'IMPORT');
        c.t.importSeen[seenKey] = { fp, entityId: existing.id };
        return { status: 'UPDATED', entityId: existing.id };
      }
      const at = nowIso();
      const x: MCustomer = { id: uuid(), code: d.customer_code.trim().toUpperCase(), ...customerFields(c, b), status: d.status || firstStatus(c, true), verificationStatus: null, source: 'IMPORT', version: 1, createdAt: at, updatedAt: at };
      c.t.customers.push(x);
      moveCustomerAssignment(c, x, today(), 'Import');
      if (d.duplicate_override_reason) recordDuplicates(c, x.id, duplicateCandidates(c, x), { reason: d.duplicate_override_reason, remark: null, candidateIds: null }, 'IMPORT');
      customerHist(c, x, 'CREATED', [], 'Import', 'IMPORT');
      return done('CREATED', x.id);
    }
    if (kind === 'HOLIDAY') {
      const date = importDate(d.date)!;
      const calendarId = d.calendar_code ? (liveCalendars(c.t).find((x) => x.code.toUpperCase() === d.calendar_code.toUpperCase())?.id ?? null) : null;
      const territoryNodeId = terr('territory_code');
      const labels: Labels = { en: d.name, ...(d.name_hi ? { hi: d.name_hi } : {}), ...(d.name_mr ? { mr: d.name_mr } : {}) };
      const optional = BOOL[(d.optional || 'no').toLowerCase()] ?? false;
      const existing = c.t.holidays.find((h) => !h.deleted && h.date === date && h.name.toLowerCase() === d.name.toLowerCase() && h.calendarId === calendarId && h.territoryNodeId === territoryNodeId);
      if (existing) {
        if (existing.typeCode === d.type && existing.optional === optional && JSON.stringify(existing.labels) === JSON.stringify(labels)) return done('UPDATED', existing.id);
        Object.assign(existing, { typeCode: d.type, optional, labels });
        existing.version++;
        c.t.importSeen[seenKey] = { fp, entityId: existing.id };
        return { status: 'UPDATED', entityId: existing.id };
      }
      const h: MHoliday = { id: uuid(), date, name: d.name, labels, typeCode: d.type, optional, calendarId, territoryNodeId, version: 1 };
      c.t.holidays.push(h);
      return done('CREATED', h.id);
    }
    const code = d.beat_code.trim().toUpperCase();
    const existing = c.t.beats.find((b) => b.code.toUpperCase() === code);
    const patch: Record<string, unknown> = {};
    if (d.beat_name) patch.name = d.beat_name;
    if (d.territory_code) patch.territoryNodeId = terr('territory_code');
    if (d.preferred_days) patch.preferredDays = importDays(d.preferred_days);
    if (d.frequency) patch.frequencyCode = d.frequency;
    if (d.priority) patch.priorityCode = d.priority;
    const fields = beatFields(c, patch, existing);
    const at = nowIso();
    const beat: MBeat = existing ?? { id: uuid(), code, ...fields, createdBy: c.userId, version: 0, createdAt: at, updatedAt: at };
    const changed: Record<string, unknown> = {};
    for (const k of Object.keys(fields) as (keyof typeof fields)[]) if (JSON.stringify(beat[k]) !== JSON.stringify(fields[k])) changed[k] = { from: beat[k], to: fields[k] };
    Object.assign(beat, fields);
    if (!existing) c.t.beats.push(beat);
    const cu = customerByCode(c, d.customer_code)!;
    const members = c.t.beatCustomers.filter((x) => x.beatId === beat.id).sort((a, z) => a.sequence - z.sequence);
    const cur = members.find((x) => x.customerId === cu.id);
    const seq = d.sequence ? Number(d.sequence) : null;
    if (!cur) {
      c.t.beatCustomers.push({ beatId: beat.id, customerId: cu.id, sequence: seq ?? (members.length ? members[members.length - 1].sequence + 1 : 1) });
      changed.customers = { added: [cu.id] };
    } else if (seq !== null && cur.sequence !== seq) {
      changed.sequence = { customerId: cu.id, from: cur.sequence, to: seq };
      cur.sequence = seq;
    }
    const emp = d.assigned_employee_code ? employeeByCode(c, d.assigned_employee_code) : undefined;
    const day = today();
    if (emp && !c.t.beatAssignments.some((a) => a.beatId === beat.id && (a.effectiveTo === null || a.effectiveTo >= day) && a.effectiveFrom <= day && coveredUsers(c, a).includes(emp.id))) {
      c.t.beatAssignments.push({ id: uuid(), beatId: beat.id, kind: 'USER', targetId: emp.id, effectiveFrom: day, effectiveTo: null, reason: 'Import' });
      changed.assigned = emp.id;
    }
    if (existing && !Object.keys(changed).length) return { status: 'UNCHANGED', entityId: beat.id };
    beat.version++;
    beat.updatedAt = nowIso();
    beatHistPush(c, beat, existing ? 'IMPORTED' : 'CREATED', changed, 'Import');
    c.t.importSeen[seenKey] = { fp, entityId: beat.id };
    return { status: existing ? 'UPDATED' : 'CREATED', entityId: beat.id };
  };
  const jobOr404 = (c: Caller, id: string) => {
    const j = c.t.jobs.find((x) => x.id === id);
    if (!j) throw notFound('Import job');
    if (!PERMS7[IMPORT_PERM[j.kind]].some((k) => c.perms.has(k))) throw notFound('Import job');
    return j;
  };
  const kindOf = (v: unknown, path = 'kind'): ImportKind => {
    const k = str(v).toUpperCase() as ImportKind;
    if (!IMPORT_KINDS.includes(k)) throw invalid(path, `One of ${IMPORT_KINDS.join(', ')}`);
    return k;
  };
  const anyImport = IMPORT_KINDS.map((k) => IMPORT_PERM[k]);
  const norm = (h: string) => h.replace(/^\uFEFF/, '').toLowerCase().replace(/[\s_-]+/g, '');
  /** Header cells = column keys or any label (case / space-insensitive). */
  const mapHeader = (kind: ImportKind, header: string[]) => {
    const byName = new Map<string, string>();
    for (const col of COLS[kind]) for (const n of [col.key, col.en, col.hi, col.mr]) if (n) byName.set(norm(n), col.key);
    const keys = header.map((h) => byName.get(norm(h)) ?? null);
    const unknownColumns = header.filter((h, i) => h && !keys[i]);
    const counts = new Map<string, number>();
    for (const k of keys) if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
    const duplicateColumns = [...counts].filter(([, n]) => n > 1).map(([k]) => k);
    const missingColumns = COLS[kind].filter((x) => x.required && !keys.includes(x.key)).map((x) => x.key);
    return { keys, unknownColumns, duplicateColumns, missingColumns };
  };
  const runValidation = (c: Caller, j: MJob) => {
    j.status = 'VALIDATING';
    j.startedAt ??= nowIso();
    j.stageAt = Date.now();
    stages.set(j.id, () => {
      stages.delete(j.id);
      const seen = new Set<string>();
      for (const r of j.rows) {
        r.errors = validateRow(c, j.kind, r.data, seen);
        r.status = r.errors.length ? 'INVALID' : 'VALID';
      }
      j.validatedAt = nowIso();
      j.status = 'PREVIEW_READY';
      j.stageAt = null;
      if (j.mode === 'COMMIT') runImport(c, j);
      save();
    });
    advance(j);
  };
  const runImport = (c: Caller, j: MJob) => {
    const invalidRows = j.rows.filter((r) => r.status === 'INVALID').length;
    if (!j.partial && invalidRows) {
      j.status = 'FAILED';
      j.error = 'INVALID_ROWS';
      j.finishedAt = nowIso();
      audit(c, 'import.failed', 'import_job', j.id, null, { kind: j.kind, error: j.error, invalidRows });
      return;
    }
    j.status = 'IMPORTING';
    j.stageAt = Date.now();
    stages.set(j.id, () => {
      stages.delete(j.id);
      // Rows are re-validated at import time (data may have changed since the preview).
      const seen = new Set<string>();
      for (const r of j.rows) {
        if (r.status !== 'VALID') continue;
        const again = validateRow(c, j.kind, r.data, seen);
        if (again.length) {
          r.status = 'FAILED';
          r.errors = again;
          continue;
        }
        try {
          const out = applyRow(c, j.kind, r);
          r.status = out.status;
          r.entityId = out.entityId;
        } catch (e) {
          r.status = 'FAILED';
          const ae = e as ApiError;
          const det = Array.isArray(ae.details) ? (ae.details as { path?: string; message?: string }[])[0] : (ae.details as { path?: string } | undefined);
          r.errors.push(rowErr(det?.path ?? null, String(ae.code ?? 'ERROR'), (det as { message?: string } | undefined)?.message ?? ae.message));
        }
      }
      j.status = 'DONE';
      j.stageAt = null;
      j.finishedAt = nowIso();
      const n = (s: string) => j.rows.filter((r) => r.status === s).length;
      audit(c, 'import.completed', 'import_job', j.id, null, { kind: j.kind, fileHash: j.fileHash, created: n('CREATED'), updated: n('UPDATED'), unchanged: n('UNCHANGED'), failed: n('FAILED') });
      save();
    });
    advance(j);
  };
  server
    .on('GET', '/admin/imports/templates', (req) => {
      const c = need(req, ...anyImport);
      return IMPORT_KINDS.filter((k) => has(c, IMPORT_PERM[k])).map(templateDto);
    })
    .on('GET', '/admin/imports/templates/:kind', (req) => {
      const kind = kindOf(req.params.kind);
      need(req, IMPORT_PERM[kind]);
      return templateDto(kind);
    })
    .on('GET', '/admin/imports/templates/:kind/file', (req) => {
      const kind = kindOf(req.params.kind);
      need(req, IMPORT_PERM[kind]);
      if ((req.query.get('format') ?? 'csv') !== 'csv') throw err('XLSX_INVALID', 'The demo server writes CSV templates only; the real server also writes XLSX.', 400, { format: req.query.get('format') });
      const csv = toCsv(COLS[kind].map((x) => x.key), [COLS[kind].map((x) => x.example)]);
      return new Response(csv, { status: 200, headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${kind.toLowerCase()}-template-v${TEMPLATE_VERSION}.csv"` } });
    })
    .on('GET', '/admin/imports', (req) => {
      const kind = req.query.get('kind') ? kindOf(req.query.get('kind')) : null;
      const caller = need(req, ...(kind ? [IMPORT_PERM[kind]] : anyImport));
      const rows = caller.t.jobs
        .filter((j) => (!kind || j.kind === kind) && has(caller, IMPORT_PERM[j.kind]))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map(jobDto);
      return mockPage(rows, Number(req.query.get('page') ?? 1), Math.min(100, Number(req.query.get('pageSize') ?? 20)));
    })
    .on('POST', '/admin/imports/:kind', async (req) => {
      const kind = kindOf(req.params.kind);
      const c = need(req, IMPORT_PERM[kind]);
      const fileName = str(req.query.get('fileName'));
      if (!fileName || fileName.length > 200) throw invalid('fileName', 'Required, up to 200 characters');
      const mode = (req.query.get('mode') ?? 'PREVIEW') as MJob['mode'];
      if (!['PREVIEW', 'COMMIT'].includes(mode)) throw invalid('mode', 'PREVIEW or COMMIT');
      const partial = (req.query.get('partial') ?? 'true') !== 'false';
      const ctype = req.headers.get('Content-Type') ?? '';
      // §11.8.2: text/csv, application/csv or the .xlsx type only (application/octet-stream is refused).
      if (!/^(text\/csv|application\/csv|application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet)\b/i.test(ctype)) throw err('VALIDATION_FAILED', 'Upload a CSV or XLSX file', 415, [{ path: 'file', code: 'INVALID_FORMAT' }]);
      const isXlsx = /spreadsheetml/.test(ctype) || /\.xlsx$/i.test(fileName);
      if (isXlsx) throw err('XLSX_INVALID', 'The demo server reads CSV files only; the real server also reads XLSX. Save the sheet as CSV.', 400, { fileName });
      const raw = req.body instanceof Blob ? await req.body.text() : typeof req.body === 'string' ? req.body : '';
      if (raw.length > 30 * 1024 * 1024) throw err('VALIDATION_FAILED', 'The file is larger than 30 MB', 413, [{ path: 'file', code: 'FILE_TOO_LARGE', params: { maxBytes: 30 * 1024 * 1024 } }]);
      if (!raw.replace(/^\uFEFF/, '').trim()) throw err('FILE_EMPTY', 'The file is empty', 400);
      const { header, rows } = csvObjects(raw.replace(/^\uFEFF/, ''));
      const m = mapHeader(kind, header);
      if (m.unknownColumns.length || m.missingColumns.length || m.duplicateColumns.length) throw err('IMPORT_TEMPLATE_MISMATCH', 'The columns do not match the template', 400, { templateVersion: TEMPLATE_VERSION, unknownColumns: m.unknownColumns, missingColumns: m.missingColumns, duplicateColumns: m.duplicateColumns });
      if (!rows.length) throw err('FILE_EMPTY', 'The file has no data rows', 400);
      if (rows.length > MAX_IMPORT_ROWS) throw err('TOO_MANY_ROWS', `At most ${MAX_IMPORT_ROWS} rows per file`, 400, { maxRows: MAX_IMPORT_ROWS });
      const out: ImportRow[] = rows.map((r, i) => {
        const data: Record<string, string> = Object.fromEntries(COLS[kind].map((col) => [col.key, '']));
        header.forEach((h, k) => {
          if (m.keys[k]) data[m.keys[k]!] = r[h] ?? '';
        });
        return { rowNo: i + 2, status: 'PENDING', data, errors: [], rowKey: rowKeyOf(kind, data) || null, entityId: null };
      });
      const j: MJob = { id: uuid(), kind, status: 'QUEUED', mode, format: 'CSV', fileName, fileHash: fnv(raw), partial, rows: out, error: null, stageAt: null, createdAt: nowIso(), startedAt: null, validatedAt: null, finishedAt: null, createdBy: { id: c.userId, name: c.name ?? '' } };
      c.t.jobs.push(j);
      c.t.jobs = c.t.jobs.slice(-50);
      audit(c, 'import.uploaded', 'import_job', j.id, null, { kind, fileName, fileHash: j.fileHash, rows: rows.length, mode, partial });
      const queued = jobDto(j);
      runValidation(c, j);
      save();
      return queued;
    })
    .on('GET', '/admin/imports/:id', (req) => {
      const c = need(req, ...anyImport);
      return jobDto(jobOr404(c, req.params.id));
    })
    .on('GET', '/admin/imports/:id/rows', (req) => {
      const c = need(req, ...anyImport);
      const j = jobOr404(c, req.params.id);
      advance(j);
      const status = req.query.get('status');
      const cursor = Number(req.query.get('cursor') ?? 0);
      const limit = Math.min(500, Math.max(1, Number(req.query.get('limit') ?? 100)));
      const all = j.rows.filter((r) => r.rowNo > cursor && (!status || r.status === status));
      const items = all.slice(0, limit);
      return mockCursorPage(items, all.length > limit ? String(items[items.length - 1].rowNo) : null);
    })
    .on('GET', '/admin/imports/:id/errors.csv', (req) => {
      const c = need(req, ...anyImport);
      const j = jobOr404(c, req.params.id);
      advance(j);
      const cols = COLS[j.kind].map((x) => x.key);
      const lines = j.rows.flatMap((r) => r.errors.map((e) => [r.rowNo, r.rowKey ?? '', e.column ?? '', e.code, e.message, ...cols.map((k) => r.data[k] ?? '')]));
      audit(c, 'import.errors.downloaded', 'import_job', j.id, null, { lines: lines.length });
      return new Response(toCsv(['row', 'key', 'column', 'code', 'message', ...cols], lines), { status: 200, headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${j.kind.toLowerCase()}-errors-${j.id.slice(0, 8)}.csv"` } });
    })
    .on('POST', '/admin/imports/:id/cancel', (req) => {
      const c = need(req, ...anyImport);
      const j = jobOr404(c, req.params.id);
      need(req, IMPORT_PERM[j.kind]);
      advance(j);
      if (!['QUEUED', 'PREVIEW_READY'].includes(j.status)) throw err('CONFLICT', 'Only a queued job or a preview can be cancelled', 409, { reason: 'INVALID_TRANSITION', status: j.status });
      stages.delete(j.id);
      j.status = 'CANCELLED';
      j.stageAt = null;
      j.finishedAt = nowIso();
      audit(c, 'import.cancelled', 'import_job', j.id, null);
      save();
      return jobDto(j);
    })
    .on('POST', '/admin/imports/:id/commit', (req) => {
      const c = need(req, ...anyImport);
      const j = jobOr404(c, req.params.id);
      need(req, IMPORT_PERM[j.kind]);
      advance(j);
      if (j.status !== 'PREVIEW_READY') throw err('CONFLICT', 'This import is not waiting for a commit', 409, { reason: 'INVALID_TRANSITION', status: j.status });
      const b = body(req);
      if (typeof b.partial === 'boolean') j.partial = b.partial;
      j.mode = 'COMMIT';
      j.status = 'QUEUED';
      j.committedBy = { id: c.userId, name: c.name ?? '' };
      audit(c, 'import.committed', 'import_job', j.id, null, { partial: j.partial });
      const queued = jobDto(j);
      runImport(c, j);
      save();
      return queued;
    });
}

let importDelayMs: number | null = null;
/** Test hook: stage delay of the mock import worker (null = default; 0 = the next read sees the stage finished). */
export function setMockImportDelay(ms: number | null) {
  importDelayMs = ms;
}

/** Test hook: points in a territory (the shared geo module drives the server's TERRITORY checks). */
export function mockCustomersInBoundary(tenantId: string, nodeId: string): string[] {
  const t = state.tenants[tenantId];
  const g = t?.boundaries[nodeId];
  if (!t || !g) return [];
  return t.customers.filter((c) => c.lat !== null && c.lng !== null && pointInGeometry({ lat: c.lat, lng: c.lng }, g.geometry)).map((c) => c.id);
}
