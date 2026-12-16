/**
 * In-browser mock of the Phase 7 contract (PHASE7_CONTRACT §1–§5; ./api for the paths) for VITE_API_MODE=mock:
 * organization settings, calendars / shifts / weekly offs / holidays, the shared import framework (template →
 * upload → validated preview → commit, background jobs, error report, idempotent re-import by code), employee profiles
 * with territories, teams, transfer and exit wizards (dependents preview + reassignment + history), territory
 * boundaries (validated GeoJSON / KML) and geofences, customers (scope, duplicate detection exact + fuzzy within
 * 200 m, override with a master reason, verification, review queue, bulk reassignment, deactivation impact, history,
 * Customer 360, scope-limited CSV export) and beats (sequence, assignments, impact preview + confirmation, history).
 *
 * Server rules mirrored here (a permissive mock hides bugs): every route needs its permission set (./perms) on the
 * WEB channel; writes carry `version` (409 CONFLICT VERSION_CONFLICT) and `reason` where the contract says so;
 * required custom fields are enforced with the shared form engine. State per organization lives in localStorage
 * (`mockOrgCore.v2`), seeded from the sample workspace of a sample organization.
 */
import { ApiError, mockCursorPage, mockPage, type MockRequest, type MockServer } from '@/api';
import { loadJSON, saveJSON } from '@/store/persist';
import { usePlatform } from '@/store/platform';
import { ensureWorkspace } from '@/store/workspaces';
import { uuid } from '@/lib/utils';
import { addDays, orgDayOf } from '@/lib/time';
import { mockAddTenantUser, mockTenantUsers, mockUpdateTenantUser } from '@/features/platform/mock';
import { addMockNavRows, authzOf, mockAppendAudit, mockVisibleUsers } from '@/features/rbac/mock';
import type { SeedNavItem } from '@/features/rbac/seed';
import { mockEndPlacements, mockPrimaryNodeOf, mockSetNodeBoundary, mockSubtreeNodeIds, mockTransferPlacement, mockTreeNodes } from '@/features/hierarchy/mock';
import { mockCustomFieldSchema, mockMasterCodes, mockStudioState } from '@/features/studio/mock';
import { REPORTING_TREE, TERRITORY_TREE } from '@/features/hierarchy/schemas';
import { validate as validateForm } from '@/features/forms/engine';
import { csvObjects, toCsv } from '@/features/studio/csv';
import { PERMS7, IMPORT_KINDS, IMPORT_PERM, type ImportKind, type Perm7 } from './perms';
import { checkGeometry, DEFAULT_MAX_VERTICES, DEFAULT_NAME_THRESHOLD, FUZZY_RADIUS_M, haversineM, nameSimilarity, normCode, normPhone, parseBoundaryFile, pointInGeometry, polygonFromPoints, vertexCount } from './geo';
import { DATE_FORMATS, TIME_FORMATS, WEEKDAYS, type Geometry, type HistoryRow, type ImportRow, type ImportStatus, type Labels, type ReassignOption, type Weekday } from './schemas';

const KEY = 'mockOrgCore.v2';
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
  name: string;
  kind: 'CIRCLE' | 'POLYGON';
  center: { lat: number; lng: number } | null;
  radiusM: number | null;
  polygon: Geometry | null;
  nodeId: string | null;
  customerId: string | null;
  active: boolean;
  version: number;
  deleted?: boolean;
}
interface MContact {
  id: string;
  name: string;
  role: string | null;
  phone: string | null;
  email: string | null;
  isPrimary: boolean;
}
interface MCustomer {
  id: string;
  code: string;
  name: string;
  typeCode: string | null;
  categoryCode: string | null;
  customerClass: string | null;
  priorityCode: string | null;
  visitFrequency: string | null;
  visitEveryDays: number | null;
  parentCustomerId: string | null;
  territoryNodeId: string | null;
  assignedUserId: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  verificationStatus: 'NOT_REQUIRED' | 'PENDING' | 'VERIFIED' | 'REJECTED';
  phone: string | null;
  email: string | null;
  taxId: string | null;
  address: Record<string, string | null>;
  lat: number | null;
  lng: number | null;
  locationAccuracyM: number | null;
  locationCapturedAt: string | null;
  contacts: MContact[];
  customData: Record<string, unknown>;
  version: number;
  updatedAt: string;
}
interface MDup {
  id: string;
  customerId: string;
  candidateId: string;
  matchedOn: string[];
  score: number | null;
  distanceM: number | null;
  overrideReasonCode: string | null;
  status: 'OPEN' | 'NOT_DUPLICATE' | 'RESOLVED';
  createdAt: string;
  createdBy: string | null;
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
  territoryNodeId: string | null;
  preferredDays: Weekday[];
  frequencyCode: string | null;
  priorityCode: string | null;
  active: boolean;
  version: number;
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
  boundaries: Record<string, Geometry>;
  geofences: MGeofence[];
  customers: MCustomer[];
  customerHistory: MHist[];
  duplicates: MDup[];
  visits: MVisit[];
  beats: MBeat[];
  beatCustomers: MBeatCustomer[];
  beatAssignments: MBeatAssign[];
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
  geo: { maxVertices: DEFAULT_MAX_VERTICES },
  version: 0,
  updatedAt: null,
  verificationRequired: true,
  duplicateNameThreshold: DEFAULT_NAME_THRESHOLD,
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
  const t: TOrg = { settings: DEFAULT_SETTINGS(), calendars: [], holidays: [], jobs: [], profiles: {}, history: [], empTerritories: [], teams: [], members: [], boundaries: {}, geofences: [], customers: [], customerHistory: [], duplicates: [], visits: [], beats: [], beatCustomers: [], beatAssignments: [], calendarAssignments: [], importSeen: {}, seq: {} };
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
    t.boundaries[n.id] = n.boundary.type === 'POLYGON' ? polygonFromPoints(n.boundary.points.map(([lat, lng]) => ({ lat, lng }))) : circlePolygon(n.boundary.center[0], n.boundary.center[1], n.boundary.radiusM);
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
    t.customers.push({
      id: c.id,
      code: c.code,
      name: c.name,
      typeCode: null,
      categoryCode: c.category ?? null,
      customerClass: c.category ?? null,
      priorityCode: c.category === 'A' ? 'HIGH' : c.category === 'B' ? 'MEDIUM' : 'LOW',
      visitFrequency: c.category === 'A' ? 'WEEKLY' : c.category === 'B' ? 'FORTNIGHTLY' : 'MONTHLY',
      visitEveryDays: null,
      parentCustomerId: null,
      territoryNodeId: terrNodes.has(c.territoryNodeId) ? c.territoryNodeId : null,
      assignedUserId: c.ownerUserId && users.has(c.ownerUserId) ? c.ownerUserId : null,
      status: c.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
      verificationStatus: c.status === 'PENDING_VERIFICATION' ? 'PENDING' : 'VERIFIED',
      phone: c.phone || null,
      email: c.email ?? null,
      taxId: null,
      address: { line1: c.address || null, city: c.city || null, postalCode: c.pincode || null, country: 'IN' },
      lat: c.location?.lat ?? null,
      lng: c.location?.lng ?? null,
      locationAccuracyM: c.location ? 12 : null,
      locationCapturedAt: c.location ? c.createdAt : null,
      contacts: c.contactPerson ? [{ id: uuid(), name: c.contactPerson, role: 'Owner', phone: c.phone || null, email: c.email ?? null, isPrimary: true }] : [],
      customData: { ...(c.data ?? {}) },
      version: 1,
      updatedAt: c.createdAt ?? at,
    });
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
      const b: MBeat = { id: uuid(), code: `BEAT-${String(i + 1).padStart(3, '0')}`, name: `${nodeNames.get(nodeId) ?? 'Beat'} ${days[0]}`, territoryNodeId: nodeId, preferredDays: days, frequencyCode: 'WEEKLY', priorityCode: 'MEDIUM', active: true, version: 1, updatedAt: at };
      t.beats.push(b);
      const members = [...cs].sort((a, z) => (a.lng ?? 0) - (z.lng ?? 0)).slice(0, 12);
      members.forEach((c, k) => t.beatCustomers.push({ beatId: b.id, customerId: c.id, sequence: k + 1 }));
      const owner = members.find((c) => c.assignedUserId)?.assignedUserId ?? null;
      if (owner) t.beatAssignments.push({ id: uuid(), beatId: b.id, kind: 'USER', targetId: owner, effectiveFrom: '2020-01-01', effectiveTo: null });
      for (const d of nextDays(day, days, 2)) for (const c of members) t.visits.push({ id: uuid(), customerId: c.id, date: d, status: 'PLANNED', employeeId: owner, outcome: null, beatId: b.id });
    });
  t.seq.customer = t.customers.length;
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

  const userName = (tenantId: string, id: string | null | undefined) => (id ? (mockTenantUsers(tenantId).find((u) => u.id === id)?.name ?? null) : null);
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
  const SETTINGS_KEYS = new Set(['languages', 'defaultLanguage', 'currency', 'dateFormat', 'timeFormat', 'distanceUnit', 'weekStart', 'workingDays', 'privacyText', 'planning', 'employeeId', 'geo', 'version', 'reason']);
  server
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
      if (b.employeeId && typeof b.employeeId === 'object') {
        const p = b.employeeId as Record<string, unknown>;
        if (p.enabled !== undefined) next.employeeId.enabled = p.enabled === true;
        if (p.pattern !== undefined) {
          const pat = str(p.pattern);
          if (!pat || pat.length > 64 || !/\{SEQ:\d\}/.test(pat)) throw invalid('employeeId.pattern', 'The pattern needs a {SEQ:n} token');
          next.employeeId.pattern = pat;
        }
        if (p.prefix !== undefined) {
          if (str(p.prefix).length > 16) throw invalid('employeeId.prefix', 'At most 16 characters');
          next.employeeId.prefix = nstr(p.prefix);
        }
        if (p.reset !== undefined) {
          if (!['NEVER', 'YEARLY', 'MONTHLY'].includes(str(p.reset))) throw invalid('employeeId.reset', 'NEVER, YEARLY or MONTHLY');
          next.employeeId.reset = str(p.reset) as MSettings['employeeId']['reset'];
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
  /** §11.2 EmployeeDetail (+ status / transfer history, which module 3 adds). */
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
      statusHistory: c.t.history.filter((h) => h.subjectId === id && h.action.startsWith('status')).reverse(),
      transferHistory: c.t.history.filter((h) => h.subjectId === id && !h.action.startsWith('status')).reverse(),
      version: p.version,
    };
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

  /* ---------- transfer / exit wizards ---------- */
  const dependents = (c: Caller, userId: string, from: string, mode: 'TRANSFER' | 'EXIT') => {
    const exit = mode === 'EXIT';
    const label = (k: string, items: { id: string; label: string }[], options: ReassignOption[], def: ReassignOption) => ({ key: k, count: items.length, sample: items.slice(0, 5), options, defaultOption: def });
    const cust = c.t.customers.filter((x) => x.assignedUserId === userId && x.status === 'ACTIVE').map((x) => ({ id: x.id, label: `${x.name} (${x.code})` }));
    const beats = c.t.beatAssignments.filter((a) => a.kind === 'USER' && a.targetId === userId && (a.effectiveTo === null || a.effectiveTo >= from)).map((a) => ({ id: a.beatId, label: c.t.beats.find((b) => b.id === a.beatId)?.name ?? a.beatId }));
    const visits = c.t.visits.filter((v) => v.employeeId === userId && v.date >= from && v.status === 'PLANNED').map((v) => ({ id: v.id, label: `${v.date} · ${c.t.customers.find((x) => x.id === v.customerId)?.name ?? ''}` }));
    const teams = c.t.members.filter((m) => m.userId === userId && (m.effectiveTo === null || m.effectiveTo >= from)).map((m) => ({ id: m.id, label: c.t.teams.find((x) => x.id === m.teamId)?.name ?? '' }));
    const terr = c.t.empTerritories.filter((x) => x.userId === userId && (x.effectiveTo === null || x.effectiveTo >= from)).map((x) => ({ id: x.id, label: nodeIndex(c.tenantId).get(x.nodeId)?.name ?? x.nodeId }));
    const records = (mockStudioState().tenants[c.tenantId]?.records ?? []).filter((r) => r.ownerUserId === userId && !r.deleted).map((r) => ({ id: r.id, label: `${r.entityKey} ${r.id.slice(0, 8)}` }));
    const approvals = (mockStudioState().tenants[c.tenantId]?.requests ?? []).filter((r) => r.status === 'PENDING' && r.steps.some((s) => s.status === 'PENDING' && s.approvers.some((a) => a.userId === userId && !a.decidedAt))).map((r) => ({ id: r.id, label: `${r.entityKey} · ${r.action}` }));
    const placed = mockPrimaryNodeOf(c.tenantId, userId, REPORTING_TREE, from);
    const placement = placed ? [{ id: placed, label: reportingIndex(c.tenantId).get(placed)?.name ?? placed }] : [];
    const groups = [
      label('customers', cust, exit ? ['MOVE_TO_USER', 'UNASSIGN'] : ['KEEP', 'MOVE_TO_USER', 'UNASSIGN'], exit ? 'MOVE_TO_USER' : 'KEEP'),
      label('beats', beats, exit ? ['MOVE_TO_USER', 'UNASSIGN'] : ['KEEP', 'MOVE_TO_USER', 'UNASSIGN'], exit ? 'MOVE_TO_USER' : 'KEEP'),
      label('futureVisits', visits, exit ? ['MOVE_TO_USER', 'UNASSIGN'] : ['KEEP', 'MOVE_TO_USER', 'UNASSIGN'], exit ? 'MOVE_TO_USER' : 'KEEP'),
      label('records', records, exit ? ['MOVE_TO_USER'] : ['KEEP', 'MOVE_TO_USER'], exit ? 'MOVE_TO_USER' : 'KEEP'),
      label('approvalsAsApprover', approvals, ['REROUTE'], 'REROUTE'),
      label('teams', teams, exit ? ['END'] : ['KEEP', 'END'], exit ? 'END' : 'KEEP'),
      label('territories', terr, exit ? ['END'] : ['KEEP', 'END'], exit ? 'END' : 'KEEP'),
      label('placements', placement, exit ? ['END'] : ['MOVE_TO_NODE'], exit ? 'END' : 'MOVE_TO_NODE'),
    ].filter((g) => g.count > 0 || g.key === 'placements');
    return { groups, effectiveDate: from };
  };
  type Choice = { option: ReassignOption; targetUserId?: string | null; targetNodeId?: string | null };
  const choicesOf = (c: Caller, userId: string, b: Record<string, unknown>, preview: ReturnType<typeof dependents>): Record<string, Choice> => {
    const raw = (b.reassign && typeof b.reassign === 'object' ? b.reassign : {}) as Record<string, Choice>;
    const out: Record<string, Choice> = {};
    for (const g of preview.groups) {
      const ch = raw[g.key] ?? { option: g.defaultOption };
      if (!g.options.includes(ch.option)) throw invalid(`reassign.${g.key}.option`, `One of ${g.options.join(', ')}`);
      if (ch.option === 'MOVE_TO_USER') {
        const target = ch.targetUserId ? userRow(c.tenantId, ch.targetUserId) : null;
        if (!target || target.status !== 'ACTIVE' || target.id === userId) throw invalid(`reassign.${g.key}.targetUserId`, 'Choose another active person');
      }
      out[g.key] = ch;
    }
    return out;
  };
  /** Applies the reassignment choices from `from` (one transaction in the server). Returns moved counts. */
  const applyChoices = (c: Caller, userId: string, from: string, ch: Record<string, Choice>, mode: 'TRANSFER' | 'EXIT') => {
    const moved: Record<string, number> = {};
    const lastDay = addDays(from, -1);
    const tgt = (k: string) => ch[k]?.targetUserId ?? null;
    if (ch.customers && ch.customers.option !== 'KEEP') {
      const to = ch.customers.option === 'MOVE_TO_USER' ? tgt('customers') : null;
      const list = c.t.customers.filter((x) => x.assignedUserId === userId && x.status === 'ACTIVE');
      for (const x of list) {
        hist(c.t.customerHistory, c, x.id, 'reassigned', { fromValue: userName(c.tenantId, userId), toValue: userName(c.tenantId, to), effectiveDate: from, reason: mode === 'EXIT' ? 'Employee exit' : 'Employee transfer' });
        x.assignedUserId = to;
        x.version++;
      }
      moved.customers = list.length;
    }
    if (ch.beats && ch.beats.option !== 'KEEP') {
      const list = c.t.beatAssignments.filter((a) => a.kind === 'USER' && a.targetId === userId && (a.effectiveTo === null || a.effectiveTo >= from));
      for (const a of list) {
        a.effectiveTo = lastDay < a.effectiveFrom ? a.effectiveFrom : lastDay;
        if (ch.beats.option === 'MOVE_TO_USER') c.t.beatAssignments.push({ id: uuid(), beatId: a.beatId, kind: 'USER', targetId: tgt('beats')!, effectiveFrom: from, effectiveTo: null });
        const beat = c.t.beats.find((b) => b.id === a.beatId);
        if (beat) beat.version++;
      }
      moved.beats = list.length;
    }
    if (ch.futureVisits && ch.futureVisits.option !== 'KEEP') {
      const list = c.t.visits.filter((v) => v.employeeId === userId && v.date >= from && v.status === 'PLANNED');
      for (const v of list) v.employeeId = ch.futureVisits.option === 'MOVE_TO_USER' ? tgt('futureVisits') : null;
      moved.futureVisits = list.length;
    }
    if (ch.records && ch.records.option === 'MOVE_TO_USER') {
      const list = (mockStudioState().tenants[c.tenantId]?.records ?? []).filter((r) => r.ownerUserId === userId && !r.deleted);
      for (const r of list) r.ownerUserId = tgt('records');
      moved.records = list.length;
    }
    if (ch.teams && ch.teams.option === 'END') {
      const list = c.t.members.filter((m) => m.userId === userId && (m.effectiveTo === null || m.effectiveTo >= from));
      for (const m of list) m.effectiveTo = lastDay < m.effectiveFrom ? m.effectiveFrom : lastDay;
      moved.teams = list.length;
    }
    if (ch.territories && ch.territories.option === 'END') {
      const list = c.t.empTerritories.filter((x) => x.userId === userId && (x.effectiveTo === null || x.effectiveTo >= from));
      for (const x of list) x.effectiveTo = lastDay < x.effectiveFrom ? x.effectiveFrom : lastDay;
      moved.territories = list.length;
    }
    return moved;
  };
  server
    .on('POST', '/admin/employees/:id/transfer/preview', (req) => {
      const c = need(req, 'employeeTransfer');
      visibleEmployee(c, req.params.id);
      if (!userRow(c.tenantId, req.params.id)) throw notFound('Employee');
      const b = body(req);
      if (!reportingIndex(c.tenantId).has(str(b.toNodeId))) throw invalid('toNodeId', 'Unknown node');
      return dependents(c, req.params.id, dateOf(b.effectiveFrom, 'effectiveFrom'), 'TRANSFER');
    })
    .on('POST', '/admin/employees/:id/transfer', (req) => {
      const c = need(req, 'employeeTransfer');
      visibleEmployee(c, req.params.id);
      const u = userRow(c.tenantId, req.params.id);
      if (!u) throw notFound('Employee');
      if (u.status === 'EXITED') throw err('CONFLICT', 'This person has left the organization', 409, { reason: 'EMPLOYEE_EXITED' });
      const b = body(req);
      const reason = reasonOf(b);
      const toNodeId = str(b.toNodeId);
      const nodes = reportingIndex(c.tenantId);
      if (!nodes.has(toNodeId)) throw invalid('toNodeId', 'Unknown node');
      const from = dateOf(b.effectiveFrom, 'effectiveFrom');
      const fromNode = mockPrimaryNodeOf(c.tenantId, u.id, REPORTING_TREE, from);
      if (fromNode === toNodeId) throw invalid('toNodeId', 'The person is already on this node');
      const preview = dependents(c, u.id, from, 'TRANSFER');
      const ch = choicesOf(c, u.id, b, preview);
      const moved = applyChoices(c, u.id, from, ch, 'TRANSFER');
      mockTransferPlacement(c.tenantId, u.id, REPORTING_TREE, toNodeId, from);
      hist(c.t.history, c, u.id, 'transfer', { fromValue: fromNode ? (nodes.get(fromNode)?.name ?? fromNode) : null, toValue: nodes.get(toNodeId)?.name ?? toNodeId, effectiveDate: from, reason, details: { moved } });
      profileOf(c.t, u.id).version++;
      audit(c, 'employee.transferred', 'user', u.id, reason, { toNodeId, effectiveFrom: from, moved }, { fromNodeId: fromNode });
      save();
      return { employee: employeeDetail(c, u.id), moved };
    })
    .on('POST', '/admin/employees/:id/exit/preview', (req) => {
      const c = need(req, 'employeeDeactivate');
      visibleEmployee(c, req.params.id);
      if (!userRow(c.tenantId, req.params.id)) throw notFound('Employee');
      return dependents(c, req.params.id, dateOf(body(req).effectiveDate, 'effectiveDate'), 'EXIT');
    })
    .on('POST', '/admin/employees/:id/exit', (req) => {
      const c = need(req, 'employeeDeactivate');
      visibleEmployee(c, req.params.id);
      const u = userRow(c.tenantId, req.params.id);
      if (!u) throw notFound('Employee');
      if (u.id === c.userId) throw err('FORBIDDEN', 'You cannot end your own employment', 403, { reason: 'SELF_EXIT' });
      if (u.status === 'EXITED') throw err('CONFLICT', 'This person has already left', 409, { reason: 'EMPLOYEE_EXITED' });
      const b = body(req);
      const reason = reasonOf(b);
      const day = dateOf(b.effectiveDate, 'effectiveDate');
      const exitReasonCode = masterCode(c.tenantId, 'exit_reason', b.exitReasonCode, 'exitReasonCode');
      const preview = dependents(c, u.id, day, 'EXIT');
      const ch = choicesOf(c, u.id, b, preview);
      const moved = applyChoices(c, u.id, day, ch, 'EXIT');
      moved.placements = mockEndPlacements(c.tenantId, u.id, day);
      const before = u.status;
      mockUpdateTenantUser(c.tenantId, u.id, { status: 'EXITED' });
      hist(c.t.history, c, u.id, 'status.exit', { fromValue: before, toValue: 'EXITED', effectiveDate: day, reason, details: { exitReasonCode, moved, sessionsRevoked: true, devicesRevoked: true } });
      profileOf(c.t, u.id).version++;
      audit(c, 'employee.exited', 'user', u.id, reason, { status: 'EXITED', effectiveDate: day, exitReasonCode, moved }, { status: before });
      save();
      return { employee: employeeDetail(c, u.id), moved };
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

  /* ---------- §3 territory boundaries, geofences ---------- */
  const geometryOf = (v: unknown, path: string, max: number): Geometry => {
    const g = v as Geometry;
    if (!g || typeof g !== 'object' || !['Polygon', 'MultiPolygon'].includes((g as { type?: string }).type ?? '') || !Array.isArray(g.coordinates)) throw invalid(path, 'A GeoJSON Polygon or MultiPolygon', 'INVALID_GEOMETRY');
    const issues = checkGeometry(g, max);
    if (issues.length) throw err('VALIDATION_FAILED', 'Invalid request', 400, issues.map((i) => ({ path: i.path ? `${path}.${i.path}` : path, code: i.code, message: i.message })));
    return g;
  };
  const customerCountIn = (c: Caller, nodeId: string) => {
    const sub = mockSubtreeNodeIds(c.tenantId, nodeId);
    return c.t.customers.filter((x) => x.status === 'ACTIVE' && x.territoryNodeId && sub.has(x.territoryNodeId)).length;
  };
  server
    .on('GET', '/admin/territories/nodes', (req) => {
      const c = need(req, 'territoryView');
      const parent = req.query.get('parentId') || null;
      const all = mockTreeNodes(c.tenantId, TERRITORY_TREE);
      if (parent && !all.some((n) => n.id === parent)) throw notFound('Territory');
      return all
        .filter((n) => n.parentId === parent)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((n) => ({ id: n.id, name: n.name, code: n.code, parentId: n.parentId, levelName: n.levelName, status: n.status, hasChildren: all.some((x) => x.parentId === n.id), boundary: c.t.boundaries[n.id] ?? null, customerCount: customerCountIn(c, n.id), version: n.version }));
    })
    .on('PUT', '/admin/territories/nodes/:id/boundary', (req) => {
      const c = need(req, 'territoryManage');
      const n = mockTreeNodes(c.tenantId, TERRITORY_TREE).find((x) => x.id === req.params.id);
      if (!n) throw notFound('Territory');
      const b = body(req);
      checkVersion(b, n.version);
      const reason = reasonOf(b);
      const before = c.t.boundaries[n.id] ?? null;
      if (b.boundary === null) delete c.t.boundaries[n.id];
      else c.t.boundaries[n.id] = geometryOf(b.boundary, 'boundary', c.t.settings.geo.maxVertices);
      const version = mockSetNodeBoundary(c.tenantId, n.id, b.boundary !== null) ?? n.version + 1;
      audit(c, 'territory.boundary_updated', 'hierarchy_node', n.id, reason, { vertexCount: vertexCount(c.t.boundaries[n.id]) }, { vertexCount: vertexCount(before) });
      save();
      return { id: n.id, name: n.name, code: n.code, parentId: n.parentId, levelName: n.levelName, status: n.status, hasChildren: mockTreeNodes(c.tenantId, TERRITORY_TREE).some((x) => x.parentId === n.id), boundary: c.t.boundaries[n.id] ?? null, customerCount: customerCountIn(c, n.id), version };
    })
    .on('POST', '/admin/territories/boundary/validate', (req) => {
      const c = need(req, 'territoryView');
      const b = body(req);
      const format = str(b.format);
      if (!['GEOJSON', 'KML'].includes(format)) throw invalid('format', 'GEOJSON or KML');
      const content = typeof b.content === 'string' ? b.content : '';
      if (!content) throw invalid('content', 'Required');
      if (content.length > 2_000_000) throw invalid('content', 'At most 2 MB');
      const r = parseBoundaryFile(format === 'KML' ? 'x.kml' : 'x.geojson', content);
      const issues = r.geometry ? checkGeometry(r.geometry, c.t.settings.geo.maxVertices) : r.issues;
      return { valid: Boolean(r.geometry) && issues.length === 0, geometry: r.geometry, vertexCount: vertexCount(r.geometry), maxVertices: c.t.settings.geo.maxVertices, issues };
    });

  const geofenceDto = (c: Caller, g: MGeofence) => ({ ...g, targetName: g.nodeId ? (nodeIndex(c.tenantId).get(g.nodeId)?.name ?? null) : g.customerId ? (c.t.customers.find((x) => x.id === g.customerId)?.name ?? null) : null });
  const geofenceFields = (c: Caller, b: Record<string, unknown>, cur?: MGeofence) => {
    const kind = (b.kind ?? cur?.kind) as MGeofence['kind'];
    if (!['CIRCLE', 'POLYGON'].includes(kind)) throw invalid('kind', 'CIRCLE or POLYGON');
    const name = b.name !== undefined ? str(b.name) : cur!.name;
    if (!name) throw invalid('name', 'Required');
    const nodeId = b.nodeId !== undefined ? nstr(b.nodeId) : (cur?.nodeId ?? null);
    const customerId = b.customerId !== undefined ? nstr(b.customerId) : (cur?.customerId ?? null);
    if (Boolean(nodeId) === Boolean(customerId)) throw invalid('nodeId', 'Link the geofence to one territory or one customer');
    if (nodeId && !nodeIndex(c.tenantId).has(nodeId)) throw invalid('nodeId', 'Unknown territory');
    if (customerId && !c.t.customers.some((x) => x.id === customerId)) throw invalid('customerId', 'Unknown customer');
    let center = null;
    let radiusM = null;
    let polygon = null;
    if (kind === 'CIRCLE') {
      const ce = (b.center ?? cur?.center) as { lat?: unknown; lng?: unknown } | null;
      const lat = Number(ce?.lat);
      const lng = Number(ce?.lng);
      if (!ce || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) throw invalid('center', 'A latitude and longitude');
      center = { lat, lng };
      radiusM = Number(b.radiusM ?? cur?.radiusM);
      if (!Number.isFinite(radiusM) || radiusM < 50 || radiusM > 5000) throw invalid('radiusM', 'Between 50 and 5,000 m', 'RADIUS_OUT_OF_RANGE');
    } else polygon = geometryOf(b.polygon ?? cur?.polygon, 'polygon', c.t.settings.geo.maxVertices);
    return { name, kind, nodeId, customerId, center, radiusM, polygon, active: typeof b.active === 'boolean' ? b.active : (cur?.active ?? true) };
  };
  server
    .on('GET', '/admin/geofences', (req) => {
      const c = need(req, 'territoryView');
      const nodeId = req.query.get('nodeId');
      const customerId = req.query.get('customerId');
      return c.t.geofences.filter((g) => !g.deleted && (!nodeId || g.nodeId === nodeId) && (!customerId || g.customerId === customerId)).map((g) => geofenceDto(c, g));
    })
    .on('POST', '/admin/geofences', (req) => {
      const c = need(req, 'geofenceManage');
      const b = body(req);
      const reason = reasonOf(b);
      const g: MGeofence = { id: uuid(), ...geofenceFields(c, b), version: 1 };
      c.t.geofences.push(g);
      audit(c, 'geofence.created', 'geofence', g.id, reason, g);
      save();
      return geofenceDto(c, g);
    })
    .on('PATCH', '/admin/geofences/:id', (req) => {
      const c = need(req, 'geofenceManage');
      const g = c.t.geofences.find((x) => x.id === req.params.id && !x.deleted);
      if (!g) throw notFound('Geofence');
      const b = body(req);
      checkVersion(b, g.version);
      const reason = reasonOf(b);
      const before = { ...g };
      Object.assign(g, geofenceFields(c, b, g));
      g.version++;
      audit(c, 'geofence.updated', 'geofence', g.id, reason, g, before);
      save();
      return geofenceDto(c, g);
    })
    .on('DELETE', '/admin/geofences/:id', (req) => {
      const c = need(req, 'geofenceManage');
      const g = c.t.geofences.find((x) => x.id === req.params.id && !x.deleted);
      if (!g) throw notFound('Geofence');
      const b = body(req);
      checkVersion(b, g.version);
      const reason = reasonOf(b);
      g.deleted = true;
      audit(c, 'geofence.deleted', 'geofence', g.id, reason, null, g);
      save();
      return { ok: true };
    });

  /* ---------- §4 customers ---------- */
  /** Scope of customer.record.view: ORG → all; else assigned to someone visible, or in the caller's territory subtree. */
  const customerScope = (c: Caller) => {
    const v = mockVisibleUsers(c.tenantId, c.userId, PERMS7.customerView);
    if (v === 'ALL') return () => true;
    const scope = authzOf(c.tenantId, c.userId).scopesByPermission?.['customer.record.view']?.dataScope;
    const nodes = new Set<string>();
    if (scope === 'TERRITORY_SUBTREE') for (const x of currentTerritories(c.t, c.userId)) for (const id of mockSubtreeNodeIds(c.tenantId, x.nodeId)) nodes.add(id);
    return (x: MCustomer) => (x.assignedUserId !== null && (v.has(x.assignedUserId) || x.assignedUserId === c.userId)) || (x.territoryNodeId !== null && nodes.has(x.territoryNodeId));
  };
  const customerOr404 = (c: Caller, id: string) => {
    const x = c.t.customers.find((y) => y.id === id);
    if (!x || !customerScope(c)(x)) throw notFound('Customer');
    return x;
  };
  const customerRow = (c: Caller, x: MCustomer, nodes = nodeIndex(c.tenantId)) => ({
    id: x.id,
    code: x.code,
    name: x.name,
    typeCode: x.typeCode,
    categoryCode: x.categoryCode,
    customerClass: x.customerClass,
    priorityCode: x.priorityCode,
    visitFrequency: x.visitFrequency,
    visitEveryDays: x.visitEveryDays,
    territoryNodeId: x.territoryNodeId,
    territoryName: x.territoryNodeId ? (nodes.get(x.territoryNodeId)?.name ?? null) : null,
    assignedUserId: x.assignedUserId,
    assignedUserName: userName(c.tenantId, x.assignedUserId),
    status: x.status,
    verificationStatus: x.verificationStatus,
    phone: x.phone,
    email: x.email,
    taxId: x.taxId,
    city: x.address.city ?? null,
    lat: x.lat,
    lng: x.lng,
    version: x.version,
    updatedAt: x.updatedAt,
  });
  const customerDetail = (c: Caller, x: MCustomer) => ({
    ...customerRow(c, x),
    address: x.address,
    locationAccuracyM: x.locationAccuracyM,
    locationCapturedAt: x.locationCapturedAt,
    parentCustomerId: x.parentCustomerId,
    parentName: x.parentCustomerId ? (c.t.customers.find((y) => y.id === x.parentCustomerId)?.name ?? null) : null,
    contacts: x.contacts,
    customData: x.customData,
    beats: c.t.beatCustomers.filter((bc) => bc.customerId === x.id).map((bc) => ({ id: bc.beatId, name: c.t.beats.find((b) => b.id === bc.beatId)?.name ?? '' })),
    approvalRequestId: null,
  });
  /** Exact (phone / tax ID / normalized code) and fuzzy (name similarity within 200 m) candidates among active customers. */
  const duplicateCandidates = (c: Caller, x: Pick<MCustomer, 'id' | 'name' | 'code' | 'phone' | 'taxId' | 'lat' | 'lng'>) => {
    const out: { id: string; name: string; code: string; distanceM: number | null; score: number | null; matchedOn: string[] }[] = [];
    const threshold = c.t.settings.duplicateNameThreshold;
    for (const y of c.t.customers) {
      if (y.id === x.id || y.status !== 'ACTIVE') continue;
      const on: string[] = [];
      if (x.phone && normPhone(y.phone) && normPhone(y.phone) === normPhone(x.phone)) on.push('PHONE');
      if (x.taxId && y.taxId && normCode(y.taxId) === normCode(x.taxId)) on.push('TAX_ID');
      if (x.code && normCode(y.code) === normCode(x.code)) on.push('CODE');
      let distanceM: number | null = null;
      let score: number | null = null;
      if (x.lat !== null && x.lng !== null && y.lat !== null && y.lng !== null) {
        distanceM = Math.round(haversineM({ lat: x.lat, lng: x.lng }, { lat: y.lat, lng: y.lng }));
        if (distanceM <= FUZZY_RADIUS_M) {
          score = Math.round(nameSimilarity(x.name, y.name) * 100) / 100;
          if (score >= threshold) on.push('NAME_NEAR');
        }
      }
      if (on.length) out.push({ id: y.id, name: y.name, code: y.code, distanceM, score, matchedOn: on });
    }
    return out.sort((a, b) => b.matchedOn.length - a.matchedOn.length || (a.distanceM ?? 1e9) - (b.distanceM ?? 1e9)).slice(0, 10);
  };
  const ADDRESS_KEYS = ['line1', 'line2', 'city', 'district', 'state', 'postalCode', 'country'];
  /** Validated customer fields of a create / update body (the update starts from `cur`). */
  const customerFields = (c: Caller, b: Record<string, unknown>, cur?: MCustomer): Omit<MCustomer, 'id' | 'version' | 'updatedAt' | 'status' | 'verificationStatus'> => {
    const pick = <K extends keyof MCustomer>(k: K, f: (v: unknown) => MCustomer[K]): MCustomer[K] => (b[k] !== undefined ? f(b[k]) : cur ? cur[k] : f(undefined));
    const name = pick('name', (v) => str(v));
    if (!name || name.length > 200) throw invalid('name', 'Required (at most 200 characters)');
    let code = pick('code', (v) => str(v).toUpperCase());
    if (code && !CODE_RE.test(code)) throw invalid('code', 'Letters, digits, - or _');
    if (!code) code = `CUS-${String(nextSeq(c.t, 'customer')).padStart(5, '0')}`;
    if (c.t.customers.some((y) => y.id !== cur?.id && y.code === code)) throw err('CONFLICT', 'This code is used by another customer', 409, { reason: 'DUPLICATE_CODE', path: 'code' });
    const phone = pick('phone', (v) => nstr(v));
    if (phone && normPhone(phone).length < 10) throw invalid('phone', 'A 10-digit phone number');
    const email = pick('email', (v) => nstr(v));
    if (!emailOk(email)) throw invalid('email', 'Not an e-mail address');
    const freq = pick('visitFrequency', (v) => masterCode(c.tenantId, 'visit_frequency', v, 'visitFrequency'));
    const every = pick('visitEveryDays', (v) => (v === null || v === undefined || v === '' ? null : Number(v)));
    if (freq === 'CUSTOM' && (every === null || !Number.isInteger(every) || every < 1 || every > 365)) throw invalid('visitEveryDays', 'Every 1–365 days for a custom frequency');
    const parent = pick('parentCustomerId', (v) => nstr(v));
    if (parent) {
      if (!c.t.customers.some((y) => y.id === parent)) throw invalid('parentCustomerId', 'Unknown customer');
      // No cycles: walk up from the parent.
      let p: string | null = parent;
      for (let i = 0; p && i < 100; i++) {
        if (p === cur?.id) throw invalid('parentCustomerId', 'This would make a loop of parent customers', 'PARENT_CYCLE');
        p = c.t.customers.find((y) => y.id === p)?.parentCustomerId ?? null;
      }
    }
    const node = pick('territoryNodeId', (v) => nstr(v));
    if (node && !nodeIndex(c.tenantId).has(node)) throw invalid('territoryNodeId', 'Unknown territory');
    const assigned = pick('assignedUserId', (v) => nstr(v));
    if (assigned && b.assignedUserId !== undefined && userRow(c.tenantId, assigned)?.status !== 'ACTIVE') throw invalid('assignedUserId', 'Choose an active person');
    const lat = pick('lat', (v) => (v === null || v === undefined || v === '' ? null : Number(v)));
    const lng = pick('lng', (v) => (v === null || v === undefined || v === '' ? null : Number(v)));
    if ((lat === null) !== (lng === null)) throw invalid('lat', 'Give both latitude and longitude');
    if (lat !== null && (!Number.isFinite(lat) || Math.abs(lat) > 90)) throw invalid('lat', 'Latitude −90…90');
    if (lng !== null && (!Number.isFinite(lng) || Math.abs(lng) > 180)) throw invalid('lng', 'Longitude −180…180');
    const address = b.address !== undefined ? Object.fromEntries(ADDRESS_KEYS.map((k) => [k, nstr((b.address as Record<string, unknown> | null)?.[k])])) : (cur?.address ?? {});
    const contacts = b.contacts !== undefined ? contactsOf(b.contacts) : (cur?.contacts ?? []);
    return {
      code,
      name,
      typeCode: pick('typeCode', (v) => masterCode(c.tenantId, 'customer_type', v, 'typeCode')),
      categoryCode: pick('categoryCode', (v) => masterCode(c.tenantId, 'customer_category', v, 'categoryCode')),
      customerClass: pick('customerClass', (v) => masterCode(c.tenantId, 'customer_class', v, 'customerClass')),
      priorityCode: pick('priorityCode', (v) => masterCode(c.tenantId, 'priority', v, 'priorityCode')),
      visitFrequency: freq,
      visitEveryDays: freq === 'CUSTOM' ? every : null,
      parentCustomerId: parent,
      territoryNodeId: node,
      assignedUserId: assigned,
      phone,
      email,
      taxId: pick('taxId', (v) => nstr(v)),
      address,
      lat,
      lng,
      locationAccuracyM: pick('locationAccuracyM', (v) => (v === null || v === undefined || v === '' ? null : Number(v))),
      locationCapturedAt: lat !== null && (b.lat !== undefined || !cur) ? nowIso() : (cur?.locationCapturedAt ?? null),
      contacts,
      customData: b.customData !== undefined ? checkCustom(c.tenantId, 'customer', b.customData) : (cur?.customData ?? checkCustom(c.tenantId, 'customer', {})),
    };
  };
  const contactsOf = (v: unknown): MContact[] => {
    if (!Array.isArray(v)) throw invalid('contacts', 'A list');
    if (v.length > 20) throw invalid('contacts', 'At most 20 contacts');
    const list = v.map((raw, i) => {
      const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
      if (!str(o.name)) throw invalid(`contacts[${i}].name`, 'Required');
      if (!emailOk(nstr(o.email))) throw invalid(`contacts[${i}].email`, 'Not an e-mail address');
      return { id: str(o.id) || uuid(), name: str(o.name), role: nstr(o.role), phone: nstr(o.phone), email: nstr(o.email), isPrimary: o.isPrimary === true };
    });
    if (list.filter((x) => x.isPrimary).length > 1) throw invalid('contacts', 'Only one primary contact');
    return list;
  };
  /** 409 DUPLICATE_SUSPECTED unless `duplicateOverride.reason` is a code of the override-reason master. */
  const duplicateGate = (c: Caller, b: Record<string, unknown>, x: Pick<MCustomer, 'id' | 'name' | 'code' | 'phone' | 'taxId' | 'lat' | 'lng'>) => {
    const candidates = duplicateCandidates(c, x);
    if (!candidates.length) return { candidates, override: null };
    const o = b.duplicateOverride as { reason?: unknown; remark?: unknown } | null | undefined;
    if (!o) throw err('DUPLICATE_SUSPECTED', 'This looks like an existing customer', 409, { candidates });
    const reasonCode = masterCode(c.tenantId, 'duplicate_override_reason', o.reason, 'duplicateOverride.reason');
    if (!reasonCode) throw invalid('duplicateOverride.reason', 'Choose a reason');
    if (reasonCode === 'OTHER' && !str(o.remark)) throw invalid('duplicateOverride.remark', 'A remark is required for "Other"');
    return { candidates, override: reasonCode };
  };
  const recordDuplicates = (c: Caller, customerId: string, candidates: ReturnType<typeof duplicateCandidates>, reasonCode: string | null) => {
    for (const k of candidates) c.t.duplicates.push({ id: uuid(), customerId, candidateId: k.id, matchedOn: k.matchedOn, score: k.score, distanceM: k.distanceM, overrideReasonCode: reasonCode, status: 'OPEN', createdAt: nowIso(), createdBy: c.userId });
  };
  const FIELD_KEYS = ['name', 'code', 'typeCode', 'categoryCode', 'customerClass', 'priorityCode', 'visitFrequency', 'visitEveryDays', 'parentCustomerId', 'territoryNodeId', 'assignedUserId', 'phone', 'email', 'taxId', 'lat', 'lng'] as const;
  /** Field-level history (customer_history). */
  const diffHistory = (c: Caller, before: MCustomer, after: MCustomer, reason: string | null) => {
    for (const k of FIELD_KEYS) if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) hist(c.t.customerHistory, c, after.id, `field.${k}`, { fromValue: before[k] === null ? null : String(before[k]), toValue: after[k] === null ? null : String(after[k]), reason });
    if (JSON.stringify(before.address) !== JSON.stringify(after.address)) hist(c.t.customerHistory, c, after.id, 'field.address', { reason });
    if (JSON.stringify(before.contacts) !== JSON.stringify(after.contacts)) hist(c.t.customerHistory, c, after.id, 'field.contacts', { reason });
    if (JSON.stringify(before.customData) !== JSON.stringify(after.customData)) hist(c.t.customerHistory, c, after.id, 'field.customData', { reason });
  };
  const filterCustomers = (c: Caller, q: URLSearchParams) => {
    const scope = customerScope(c);
    const text = (q.get('q') ?? '').toLowerCase();
    const status = q.get('status');
    const ver = q.get('verificationStatus');
    const cls = q.get('customerClass');
    const cat = q.get('categoryCode');
    const node = q.get('territoryNodeId');
    const assignee = q.get('assignedUserId');
    const sub = node ? mockSubtreeNodeIds(c.tenantId, node) : null;
    return c.t.customers
      .filter(scope)
      .filter((x) => !text || `${x.name} ${x.code} ${x.phone ?? ''} ${x.address.city ?? ''}`.toLowerCase().includes(text))
      .filter((x) => !status || x.status === status)
      .filter((x) => !ver || x.verificationStatus === ver)
      .filter((x) => !cls || x.customerClass === cls)
      .filter((x) => !cat || x.categoryCode === cat)
      .filter((x) => !sub || (x.territoryNodeId !== null && sub.has(x.territoryNodeId)))
      .filter((x) => !assignee || (assignee === 'NONE' ? x.assignedUserId === null : x.assignedUserId === assignee))
      .sort((a, b) => a.name.localeCompare(b.name));
  };
  /** Future visits and beats a customer change touches (plans arrive in Phase 8: planItems stays 0). */
  const customerImpact = (c: Caller, ids: Set<string>) => {
    const d = today();
    const visits = c.t.visits.filter((v) => ids.has(v.customerId) && v.date >= d && v.status === 'PLANNED');
    const beats = new Set(c.t.beatCustomers.filter((bc) => ids.has(bc.customerId)).map((bc) => bc.beatId));
    return {
      futureVisits: visits.length,
      planItems: 0,
      beats: beats.size,
      customers: ids.size,
      affected: [...beats].slice(0, 10).map((id) => ({ kind: 'BEAT', id, label: c.t.beats.find((b) => b.id === id)?.name ?? id })),
    };
  };
  server
    .on('GET', '/admin/customers', (req) => {
      const c = need(req, 'customerView');
      const nodes = nodeIndex(c.tenantId);
      const rows = filterCustomers(c, req.query);
      return mockPage(
        rows.map((x) => customerRow(c, x, nodes)),
        Number(req.query.get('page') ?? 1),
        Math.min(100, Number(req.query.get('pageSize') ?? 25)),
      );
    })
    .on('GET', '/admin/customers/export.csv', (req) => {
      const c = need(req, 'customerExport');
      const rows = filterCustomers(c, req.query);
      if (rows.length > 50_000) throw err('EXPORT_TOO_LARGE', 'Narrow the filters (at most 50,000 rows)', 400, { limit: 50_000 });
      const header = ['code', 'name', 'type_code', 'category_code', 'class_code', 'priority_code', 'visit_frequency_code', 'status', 'verification_status', 'phone', 'email', 'tax_id', 'city', 'lat', 'lng', 'territory', 'assigned_employee'];
      const nodes = nodeIndex(c.tenantId);
      const csv = toCsv(
        header,
        rows.map((x) => [x.code, x.name, x.typeCode, x.categoryCode, x.customerClass, x.priorityCode, x.visitFrequency, x.status, x.verificationStatus, x.phone, x.email, x.taxId, x.address.city, x.lat, x.lng, x.territoryNodeId ? nodes.get(x.territoryNodeId)?.code : '', userRow(c.tenantId, x.assignedUserId ?? '')?.employeeCode ?? '']),
      );
      audit(c, 'customer.exported', 'customer', null, null, { rows: rows.length, filters: Object.fromEntries(req.query.entries()) });
      save();
      return new Response(csv, { status: 200, headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="customers-${today()}.csv"` } });
    })
    .on('GET', '/admin/customers/duplicates', (req) => {
      const c = need(req, 'customerDuplicateReview');
      const status = req.query.get('status') || 'OPEN';
      const name = (id: string) => c.t.customers.find((x) => x.id === id)?.name ?? id;
      const rows = c.t.duplicates
        .filter((d) => d.status === status)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((d) => ({ ...d, customerName: name(d.customerId), candidateName: name(d.candidateId), createdByName: userName(c.tenantId, d.createdBy) }));
      return mockPage(rows, Number(req.query.get('page') ?? 1), Math.min(100, Number(req.query.get('pageSize') ?? 25)));
    })
    .on('POST', '/admin/customers/duplicates/:id/resolve', (req) => {
      const c = need(req, 'customerDuplicateReview');
      const d = c.t.duplicates.find((x) => x.id === req.params.id);
      if (!d) throw notFound('Duplicate candidate');
      if (d.status !== 'OPEN') throw err('CONFLICT', 'Already resolved', 409, { reason: 'ALREADY_RESOLVED' });
      const b = body(req);
      const reason = reasonOf(b);
      const resolution = str(b.resolution);
      if (resolution === 'NOT_DUPLICATE') d.status = 'NOT_DUPLICATE';
      else if (resolution === 'DEACTIVATE') {
        const id = str(b.deactivateCustomerId);
        if (id !== d.customerId && id !== d.candidateId) throw invalid('deactivateCustomerId', 'One of the two customers');
        const x = c.t.customers.find((y) => y.id === id)!;
        deactivateCustomer(c, x, reason);
        d.status = 'RESOLVED';
      } else throw invalid('resolution', 'NOT_DUPLICATE or DEACTIVATE');
      audit(c, 'customer.duplicate_resolved', 'customer', d.customerId, reason, { resolution, candidateId: d.candidateId });
      save();
      const name = (id: string) => c.t.customers.find((x) => x.id === id)?.name ?? id;
      return { ...d, customerName: name(d.customerId), candidateName: name(d.candidateId), createdByName: userName(c.tenantId, d.createdBy) };
    })
    .on('POST', '/admin/customers/reassign/preview', (req) => {
      const c = need(req, 'customerReassign');
      const b = body(req);
      const ids = reassignTargets(c, b);
      return customerImpact(c, new Set(ids.map((x) => x.id)));
    })
    .on('POST', '/admin/customers/reassign', (req) => {
      const c = need(req, 'customerReassign');
      const b = body(req);
      const reason = reasonOf(b);
      const list = reassignTargets(c, b);
      let updated = 0;
      for (const x of list) {
        const before = { ...x };
        if (b.assignedUserId !== undefined) x.assignedUserId = nstr(b.assignedUserId);
        if (b.territoryNodeId !== undefined) x.territoryNodeId = nstr(b.territoryNodeId);
        if (JSON.stringify(before) !== JSON.stringify(x)) {
          x.version++;
          x.updatedAt = nowIso();
          diffHistory(c, before, x, reason);
          updated++;
        }
      }
      audit(c, 'customer.bulk_reassigned', 'customer', null, reason, { count: updated, assignedUserId: b.assignedUserId ?? undefined, territoryNodeId: b.territoryNodeId ?? undefined });
      save();
      return { updated, skipped: list.length - updated };
    })
    .on('GET', '/admin/customers/:id', (req) => {
      const c = need(req, 'customerView');
      return customerDetail(c, customerOr404(c, req.params.id));
    })
    .on('GET', '/admin/customers/:id/360', (req) => {
      const c = need(req, 'customerView');
      const x = customerOr404(c, req.params.id);
      const d = today();
      const vs = c.t.visits.filter((v) => v.customerId === x.id);
      const lite = (v: MVisit) => ({ id: v.id, date: v.date, status: v.status, employeeName: userName(c.tenantId, v.employeeId), outcome: v.outcome, beatName: v.beatId ? (c.t.beats.find((b) => b.id === v.beatId)?.name ?? null) : null });
      const timeline = [
        ...c.t.customerHistory.filter((h) => h.subjectId === x.id).map((h) => ({ id: h.id, at: h.at, kind: h.action.startsWith('field.') ? 'CHANGE' : h.action.toUpperCase(), title: h.action, actorName: h.actorName, detail: h.fromValue || h.toValue ? `${h.fromValue ?? '—'} → ${h.toValue ?? '—'}` : (h.reason ?? null) })),
        ...vs.filter((v) => v.date < d).map((v) => ({ id: `v-${v.id}`, at: `${v.date}T12:00:00.000Z`, kind: 'VISIT', title: `visit.${v.status}`, actorName: userName(c.tenantId, v.employeeId), detail: v.outcome })),
      ]
        .sort((a, b) => b.at.localeCompare(a.at))
        .slice(0, 50);
      const records = (mockStudioState().tenants[c.tenantId]?.relations ?? [])
        .filter((r) => (r as { targetType?: string; targetId?: string }).targetId === x.id)
        .slice(0, 20)
        .map((r) => ({ entityKey: String((r as { entityKey?: string }).entityKey ?? ''), id: String((r as { recordId?: string }).recordId ?? ''), title: String((r as { title?: string }).title ?? ''), state: null }));
      return {
        customer: customerDetail(c, x),
        visits: {
          recent: vs.filter((v) => v.date < d).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 10).map(lite),
          upcoming: vs.filter((v) => v.date >= d && v.status === 'PLANNED').sort((a, b) => a.date.localeCompare(b.date)).slice(0, 10).map(lite),
        },
        records,
        timeline,
      };
    })
    .on('POST', '/admin/customers', (req) => {
      const c = need(req, 'customerCreate');
      const b = body(req);
      const fields = customerFields(c, b);
      const id = uuid();
      const gate = duplicateGate(c, b, { id, ...fields });
      const verificationStatus = c.t.settings.verificationRequired && !has(c, 'customerVerify') ? 'PENDING' : 'NOT_REQUIRED';
      const x: MCustomer = { id, ...fields, status: 'ACTIVE', verificationStatus, version: 1, updatedAt: nowIso() };
      c.t.customers.push(x);
      if (gate.override) recordDuplicates(c, x.id, gate.candidates, gate.override);
      hist(c.t.customerHistory, c, x.id, 'created', { toValue: x.name, reason: gate.override ? `Duplicate override: ${gate.override}` : null });
      audit(c, 'customer.created', 'customer', x.id, nstr(b.reason), customerDetail(c, x), null, gate.override ? { duplicateOverride: gate.override, candidates: gate.candidates.map((k) => k.id) } : undefined);
      save();
      return customerDetail(c, x);
    })
    .on('PATCH', '/admin/customers/:id', (req) => {
      const c = need(req, 'customerEdit');
      const x = customerOr404(c, req.params.id);
      const b = body(req);
      checkVersion(b, x.version);
      const reason = reasonOf(b);
      const fields = customerFields(c, b, x);
      const identity = ['name', 'code', 'phone', 'taxId', 'lat', 'lng'].some((k) => b[k] !== undefined);
      const gate = identity ? duplicateGate(c, b, { id: x.id, ...fields }) : { candidates: [], override: null };
      const before = structuredClone(x);
      Object.assign(x, fields);
      x.version++;
      x.updatedAt = nowIso();
      if (gate.override) recordDuplicates(c, x.id, gate.candidates, gate.override);
      diffHistory(c, before, x, reason);
      audit(c, 'customer.updated', 'customer', x.id, reason, customerDetail(c, x), before);
      save();
      return customerDetail(c, x);
    })
    .on('POST', '/admin/customers/:id/deactivate/preview', (req) => {
      const c = need(req, 'customerDeactivate');
      const x = customerOr404(c, req.params.id);
      return customerImpact(c, new Set([x.id]));
    })
    .on('POST', '/admin/customers/:id/deactivate', (req) => {
      const c = need(req, 'customerDeactivate');
      const x = customerOr404(c, req.params.id);
      const b = body(req);
      checkVersion(b, x.version);
      const reason = reasonOf(b);
      if (x.status === 'INACTIVE') throw err('CONFLICT', 'Already inactive', 409, { reason: 'ALREADY_INACTIVE' });
      deactivateCustomer(c, x, reason);
      save();
      return customerDetail(c, x);
    })
    .on('POST', '/admin/customers/:id/activate', (req) => {
      const c = need(req, 'customerDeactivate');
      const x = customerOr404(c, req.params.id);
      const b = body(req);
      checkVersion(b, x.version);
      const reason = reasonOf(b);
      if (x.status === 'ACTIVE') throw err('CONFLICT', 'Already active', 409, { reason: 'ALREADY_ACTIVE' });
      x.status = 'ACTIVE';
      x.version++;
      hist(c.t.customerHistory, c, x.id, 'status.activated', { fromValue: 'INACTIVE', toValue: 'ACTIVE', reason });
      audit(c, 'customer.activated', 'customer', x.id, reason, { status: 'ACTIVE' }, { status: 'INACTIVE' });
      save();
      return customerDetail(c, x);
    })
    .on('POST', '/admin/customers/:id/verify', (req) => {
      const c = need(req, 'customerVerify');
      const x = customerOr404(c, req.params.id);
      if (x.verificationStatus !== 'PENDING') throw err('CONFLICT', 'This customer is not waiting for verification', 409, { reason: 'NOT_PENDING' });
      const b = body(req);
      const decision = str(b.decision);
      if (!['APPROVE', 'REJECT'].includes(decision)) throw invalid('decision', 'APPROVE or REJECT');
      const reasonCode = decision === 'REJECT' ? masterCode(c.tenantId, 'verification_reason', b.reasonCode, 'reasonCode') : null;
      if (decision === 'REJECT' && !reasonCode) throw invalid('reasonCode', 'Choose a reason');
      const comment = nstr(b.comment);
      x.verificationStatus = decision === 'APPROVE' ? 'VERIFIED' : 'REJECTED';
      x.version++;
      hist(c.t.customerHistory, c, x.id, decision === 'APPROVE' ? 'verified' : 'verification_rejected', { fromValue: 'PENDING', toValue: x.verificationStatus, reason: comment ?? reasonCode });
      audit(c, decision === 'APPROVE' ? 'customer.verified' : 'customer.verification_rejected', 'customer', x.id, comment, { verificationStatus: x.verificationStatus, reasonCode });
      save();
      return customerDetail(c, x);
    });

  function reassignTargets(c: Caller, b: Record<string, unknown>) {
    const ids = Array.isArray(b.customerIds) ? b.customerIds.map(String) : [];
    if (!ids.length) throw invalid('customerIds', 'Choose at least one customer');
    if (ids.length > 5000) throw invalid('customerIds', 'At most 5,000 at a time');
    if (b.assignedUserId === undefined && b.territoryNodeId === undefined) throw invalid('assignedUserId', 'Choose a person or a territory');
    const to = nstr(b.assignedUserId);
    if (to && userRow(c.tenantId, to)?.status !== 'ACTIVE') throw invalid('assignedUserId', 'Choose an active person');
    const node = nstr(b.territoryNodeId);
    if (node && !nodeIndex(c.tenantId).has(node)) throw invalid('territoryNodeId', 'Unknown territory');
    const scope = customerScope(c);
    return ids.map((id) => {
      const x = c.t.customers.find((y) => y.id === id);
      if (!x || !scope(x)) throw err('FORBIDDEN', 'A customer is outside your scope', 403, { reason: 'OUT_OF_SCOPE', customerId: id });
      return x;
    });
  }
  function deactivateCustomer(c: Caller, x: MCustomer, reason: string) {
    const d = today();
    x.status = 'INACTIVE';
    x.version++;
    x.updatedAt = nowIso();
    // Drops out of beats (sequence closed up) and future planned visits; history stays.
    const beats = c.t.beatCustomers.filter((bc) => bc.customerId === x.id).map((bc) => bc.beatId);
    c.t.beatCustomers = c.t.beatCustomers.filter((bc) => bc.customerId !== x.id);
    for (const beatId of beats) {
      c.t.beatCustomers
        .filter((bc) => bc.beatId === beatId)
        .sort((a, b) => a.sequence - b.sequence)
        .forEach((bc, i) => (bc.sequence = i + 1));
      const beat = c.t.beats.find((b) => b.id === beatId);
      if (beat) {
        beat.version++;
        hist(beatHist(c.t), c, beatId, 'customer.removed', { fromValue: x.name, reason: `Customer deactivated: ${reason}` });
      }
    }
    const cancelled = c.t.visits.filter((v) => v.customerId === x.id && v.date >= d && v.status === 'PLANNED');
    for (const v of cancelled) v.status = 'CANCELLED';
    hist(c.t.customerHistory, c, x.id, 'status.deactivated', { fromValue: 'ACTIVE', toValue: 'INACTIVE', reason, details: { beats: beats.length, futureVisits: cancelled.length } });
    audit(c, 'customer.deactivated', 'customer', x.id, reason, { status: 'INACTIVE', beats: beats.length, futureVisits: cancelled.length }, { status: 'ACTIVE' });
  }

  /* ---------- §5 beats ---------- */
  const beatHist = (t: TOrg) => ((t as TOrg & { beatHistory?: MHist[] }).beatHistory ??= []);
  const beatOr404 = (c: Caller, id: string) => {
    const b = c.t.beats.find((x) => x.id === id);
    if (!b) throw notFound('Beat');
    return b;
  };
  const assigneeDto = (c: Caller, a: MBeatAssign) => ({ ...a, name: a.kind === 'USER' ? (userName(c.tenantId, a.targetId) ?? a.targetId) : (c.t.teams.find((x) => x.id === a.targetId)?.name ?? a.targetId) });
  const beatRow = (c: Caller, b: MBeat) => {
    const d = today();
    return {
      ...b,
      territoryName: b.territoryNodeId ? (nodeIndex(c.tenantId).get(b.territoryNodeId)?.name ?? null) : null,
      customerCount: c.t.beatCustomers.filter((x) => x.beatId === b.id).length,
      assignees: c.t.beatAssignments.filter((a) => a.beatId === b.id && (a.effectiveTo === null || a.effectiveTo >= d)).map((a) => assigneeDto(c, a)),
    };
  };
  const beatDetail = (c: Caller, b: MBeat) => ({
    ...beatRow(c, b),
    customers: c.t.beatCustomers
      .filter((x) => x.beatId === b.id)
      .sort((a, z) => a.sequence - z.sequence)
      .map((x) => {
        const cu = c.t.customers.find((y) => y.id === x.customerId);
        return { customerId: x.customerId, sequence: x.sequence, name: cu?.name ?? x.customerId, code: cu?.code ?? null, status: cu?.status ?? null, lat: cu?.lat ?? null, lng: cu?.lng ?? null };
      }),
    history: beatHist(c.t)
      .filter((h) => h.subjectId === b.id)
      .slice()
      .reverse(),
  });
  const beatFields = (c: Caller, b: Record<string, unknown>, cur?: MBeat) => {
    const code = b.code !== undefined ? str(b.code).toUpperCase() : cur!.code;
    if (!CODE_RE.test(code)) throw invalid('code', 'Letters, digits, - or _');
    if (c.t.beats.some((x) => x.id !== cur?.id && x.code === code)) throw err('CONFLICT', 'A beat with this code exists', 409, { reason: 'DUPLICATE_CODE', path: 'code' });
    const name = b.name !== undefined ? str(b.name) : cur!.name;
    if (!name || name.length > 120) throw invalid('name', 'Required (at most 120 characters)');
    const node = b.territoryNodeId !== undefined ? nstr(b.territoryNodeId) : (cur?.territoryNodeId ?? null);
    if (node && !nodeIndex(c.tenantId).has(node)) throw invalid('territoryNodeId', 'Unknown territory');
    const days = b.preferredDays !== undefined ? (Array.isArray(b.preferredDays) ? b.preferredDays.filter((d): d is Weekday => WEEKDAYS.includes(d as Weekday)) : []) : (cur?.preferredDays ?? []);
    return {
      code,
      name,
      territoryNodeId: node,
      preferredDays: WEEKDAYS.filter((d) => days.includes(d)),
      frequencyCode: b.frequencyCode !== undefined ? masterCode(c.tenantId, 'visit_frequency', b.frequencyCode, 'frequencyCode') : (cur?.frequencyCode ?? null),
      priorityCode: b.priorityCode !== undefined ? masterCode(c.tenantId, 'priority', b.priorityCode, 'priorityCode') : (cur?.priorityCode ?? null),
      active: typeof b.active === 'boolean' ? b.active : (cur?.active ?? true),
    };
  };
  const beatCustomerIds = (c: Caller, v: unknown) => {
    if (!Array.isArray(v)) throw invalid('customerIds', 'A list');
    const ids = v.map(String);
    if (new Set(ids).size !== ids.length) throw invalid('customerIds', 'A customer can appear only once in a beat', 'DUPLICATE_IN_BEAT');
    if (ids.length > 500) throw invalid('customerIds', 'At most 500 customers in a beat');
    const scope = customerScope(c);
    ids.forEach((id, i) => {
      const x = c.t.customers.find((y) => y.id === id);
      if (!x || !scope(x)) throw invalid(`customerIds[${i}]`, 'Unknown customer');
      if (x.status !== 'ACTIVE') throw invalid(`customerIds[${i}]`, 'Inactive customers cannot join a beat', 'CUSTOMER_INACTIVE');
    });
    return ids;
  };
  /** Future planned visits the change touches (+ the Phase 8 plan-item hook, 0 for now). */
  const beatImpact = (c: Caller, beat: MBeat, change: Record<string, unknown>) => {
    const d = today();
    const future = c.t.visits.filter((v) => v.beatId === beat.id && v.date >= d && v.status === 'PLANNED');
    const op = str(change.op);
    let touched: MVisit[] = [];
    const affected: { kind: string; id: string; label: string }[] = [];
    const custName = (id: string) => c.t.customers.find((x) => x.id === id)?.name ?? id;
    if (op === 'UPDATE') {
      const p = (change.patch ?? {}) as Record<string, unknown>;
      if (p.active === false || (p.preferredDays !== undefined && JSON.stringify(p.preferredDays) !== JSON.stringify(beat.preferredDays)) || (p.territoryNodeId !== undefined && p.territoryNodeId !== beat.territoryNodeId)) touched = future;
    } else if (op === 'SEQUENCE') {
      const ids = Array.isArray(change.customerIds) ? change.customerIds.map(String) : [];
      const cur = c.t.beatCustomers.filter((x) => x.beatId === beat.id).sort((a, b) => a.sequence - b.sequence);
      const removed = cur.filter((x) => !ids.includes(x.customerId)).map((x) => x.customerId);
      const moved = cur.filter((x, i) => ids.includes(x.customerId) && ids.indexOf(x.customerId) !== i).map((x) => x.customerId);
      const added = ids.filter((id) => !cur.some((x) => x.customerId === id));
      touched = future.filter((v) => removed.includes(v.customerId) || moved.includes(v.customerId));
      removed.forEach((id) => affected.push({ kind: 'CUSTOMER_REMOVED', id, label: custName(id) }));
      added.forEach((id) => affected.push({ kind: 'CUSTOMER_ADDED', id, label: custName(id) }));
      if (moved.length) affected.push({ kind: 'SEQUENCE_CHANGED', id: beat.id, label: String(moved.length) });
    } else if (op === 'ASSIGN') {
      touched = future;
      affected.push({ kind: 'ASSIGNEE_ADDED', id: str(change.targetId), label: str(change.kind) === 'TEAM' ? (c.t.teams.find((x) => x.id === change.targetId)?.name ?? '') : (userName(c.tenantId, str(change.targetId)) ?? '') });
    } else if (op === 'UNASSIGN') {
      const a = c.t.beatAssignments.find((x) => x.id === change.assignmentId && x.beatId === beat.id);
      if (!a) throw notFound('Assignment');
      touched = future.filter((v) => a.kind === 'TEAM' || v.employeeId === a.targetId);
      affected.push({ kind: 'ASSIGNEE_REMOVED', id: a.targetId, label: assigneeDto(c, a).name });
    } else throw invalid('op', 'UPDATE, SEQUENCE, ASSIGN or UNASSIGN');
    return { futureVisits: touched.length, planItems: 0, beats: 1, customers: new Set(touched.map((v) => v.customerId)).size, affected };
  };
  /** Changes never silently alter planned work: an impact needs `confirmImpact: true` (409 IMPACT_CONFIRMATION_REQUIRED). */
  const confirmGate = (c: Caller, beat: MBeat, change: Record<string, unknown>, b: Record<string, unknown>) => {
    const impact = beatImpact(c, beat, change);
    if ((impact.futureVisits > 0 || impact.planItems > 0) && b.confirmImpact !== true) throw err('IMPACT_CONFIRMATION_REQUIRED', 'This change affects planned work. Review the impact and confirm.', 409, { impact });
    return impact;
  };
  server
    .on('GET', '/admin/beats', (req) => {
      const c = need(req, 'beatView');
      const q = (req.query.get('q') ?? '').toLowerCase();
      const active = req.query.get('active');
      const node = req.query.get('territoryNodeId');
      const assignee = req.query.get('assigneeId');
      const sub = node ? mockSubtreeNodeIds(c.tenantId, node) : null;
      const d = today();
      const rows = c.t.beats
        .filter((b) => !q || `${b.name} ${b.code}`.toLowerCase().includes(q))
        .filter((b) => !active || String(b.active) === active)
        .filter((b) => !sub || (b.territoryNodeId !== null && sub.has(b.territoryNodeId)))
        .filter((b) => !assignee || c.t.beatAssignments.some((a) => a.beatId === b.id && a.targetId === assignee && validOn(a, d)))
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((b) => beatRow(c, b));
      return mockPage(rows, Number(req.query.get('page') ?? 1), Math.min(100, Number(req.query.get('pageSize') ?? 25)));
    })
    .on('GET', '/admin/beats/:id', (req) => {
      const c = need(req, 'beatView');
      return beatDetail(c, beatOr404(c, req.params.id));
    })
    .on('POST', '/admin/beats', (req) => {
      const c = need(req, 'beatManage');
      const b = body(req);
      const reason = reasonOf(b);
      const beat: MBeat = { id: uuid(), ...beatFields(c, b), version: 1, updatedAt: nowIso() };
      const ids = b.customerIds !== undefined ? beatCustomerIds(c, b.customerIds) : [];
      c.t.beats.push(beat);
      ids.forEach((customerId, i) => c.t.beatCustomers.push({ beatId: beat.id, customerId, sequence: i + 1 }));
      hist(beatHist(c.t), c, beat.id, 'created', { toValue: beat.name, reason });
      audit(c, 'beat.created', 'beat', beat.id, reason, { ...beat, customerIds: ids });
      save();
      return beatDetail(c, beat);
    })
    .on('POST', '/admin/beats/:id/impact', (req) => {
      const c = need(req, 'beatView');
      return beatImpact(c, beatOr404(c, req.params.id), body(req));
    })
    .on('PATCH', '/admin/beats/:id', (req) => {
      const c = need(req, 'beatManage');
      const beat = beatOr404(c, req.params.id);
      const b = body(req);
      checkVersion(b, beat.version);
      const reason = reasonOf(b);
      const fields = beatFields(c, b, beat);
      const impact = confirmGate(c, beat, { op: 'UPDATE', patch: b }, b);
      const before = { ...beat };
      Object.assign(beat, fields);
      beat.version++;
      beat.updatedAt = nowIso();
      for (const k of ['name', 'code', 'territoryNodeId', 'preferredDays', 'frequencyCode', 'priorityCode', 'active'] as const)
        if (JSON.stringify(before[k]) !== JSON.stringify(beat[k])) hist(beatHist(c.t), c, beat.id, `field.${k}`, { fromValue: before[k] === null ? null : String(before[k]), toValue: beat[k] === null ? null : String(beat[k]), reason, details: { futureVisits: impact.futureVisits } });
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
      const ids = beatCustomerIds(c, b.customerIds);
      const impact = confirmGate(c, beat, { op: 'SEQUENCE', customerIds: ids }, b);
      const before = c.t.beatCustomers.filter((x) => x.beatId === beat.id).sort((a, z) => a.sequence - z.sequence).map((x) => x.customerId);
      c.t.beatCustomers = c.t.beatCustomers.filter((x) => x.beatId !== beat.id);
      ids.forEach((customerId, i) => c.t.beatCustomers.push({ beatId: beat.id, customerId, sequence: i + 1 }));
      beat.version++;
      beat.updatedAt = nowIso();
      hist(beatHist(c.t), c, beat.id, 'customers.changed', { fromValue: String(before.length), toValue: String(ids.length), reason, details: { affected: impact.affected, futureVisits: impact.futureVisits } });
      audit(c, 'beat.customers_changed', 'beat', beat.id, reason, { customerIds: ids }, { customerIds: before }, { impact });
      save();
      return beatDetail(c, beat);
    })
    .on('POST', '/admin/beats/:id/assignments', (req) => {
      const c = need(req, 'beatManage');
      const beat = beatOr404(c, req.params.id);
      const b = body(req);
      checkVersion(b, beat.version);
      const reason = reasonOf(b);
      const kind = str(b.kind) as 'USER' | 'TEAM';
      const targetId = str(b.targetId);
      if (kind === 'USER' ? userRow(c.tenantId, targetId)?.status !== 'ACTIVE' : kind === 'TEAM' ? !c.t.teams.some((x) => x.id === targetId && x.active) : true) throw invalid('targetId', 'Choose an active person or team');
      const from = dateOf(b.effectiveFrom, 'effectiveFrom');
      if (c.t.beatAssignments.some((a) => a.beatId === beat.id && a.targetId === targetId && (a.effectiveTo === null || a.effectiveTo >= from))) throw err('CONFLICT', 'Already assigned', 409, { reason: 'ALREADY_ASSIGNED' });
      const impact = confirmGate(c, beat, { op: 'ASSIGN', kind, targetId, effectiveFrom: from }, b);
      const a: MBeatAssign = { id: uuid(), beatId: beat.id, kind, targetId, effectiveFrom: from, effectiveTo: null };
      c.t.beatAssignments.push(a);
      beat.version++;
      hist(beatHist(c.t), c, beat.id, 'assigned', { toValue: assigneeDto(c, a).name, effectiveDate: from, reason });
      audit(c, 'beat.assigned', 'beat', beat.id, reason, a, null, { impact });
      save();
      return beatDetail(c, beat);
    })
    .on('POST', '/admin/beats/:id/assignments/:aid/end', (req) => {
      const c = need(req, 'beatManage');
      const beat = beatOr404(c, req.params.id);
      const a = c.t.beatAssignments.find((x) => x.id === req.params.aid && x.beatId === beat.id);
      if (!a) throw notFound('Assignment');
      const b = body(req);
      checkVersion(b, beat.version);
      const reason = reasonOf(b);
      const to = dateOf(b.effectiveTo, 'effectiveTo');
      if (to < a.effectiveFrom) throw invalid('effectiveTo', 'Cannot end before it starts');
      const impact = confirmGate(c, beat, { op: 'UNASSIGN', assignmentId: a.id, effectiveTo: to }, b);
      a.effectiveTo = to;
      beat.version++;
      hist(beatHist(c.t), c, beat.id, 'unassigned', { fromValue: assigneeDto(c, a).name, effectiveDate: to, reason });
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
      { key: 'code', en: 'Customer code', example: 'CUS-10001' },
      { key: 'name', required: true, en: 'Name', hi: 'नाम', mr: 'नाव', example: 'Shree Medicals' },
      { key: 'customer_type', en: 'Type', format: 'master:customer_type', example: 'RETAILER' },
      { key: 'category', en: 'Category', format: 'master:customer_category', example: 'A' },
      { key: 'customer_class', en: 'Class', format: 'master:customer_class', example: 'A' },
      { key: 'priority', en: 'Priority', format: 'master:priority', example: 'HIGH' },
      { key: 'visit_frequency', en: 'Visit frequency', format: 'master:visit_frequency', example: 'WEEKLY' },
      { key: 'phone', en: 'Phone', example: '9800000201' },
      { key: 'email', en: 'Email', example: '' },
      { key: 'tax_id', en: 'Tax ID', example: '' },
      { key: 'address_line1', en: 'Address', example: 'MG Road' },
      { key: 'city', en: 'City', example: 'Pune' },
      { key: 'state', en: 'State', example: 'Maharashtra' },
      { key: 'pin_code', en: 'PIN code', example: '411001' },
      { key: 'lat', en: 'Latitude', format: 'number', example: '18.5204' },
      { key: 'lng', en: 'Longitude', format: 'number', example: '73.8567' },
      { key: 'territory_code', en: 'Territory code', example: '' },
      { key: 'assigned_employee_code', en: 'Assigned employee ID', example: '' },
    ],
    HOLIDAY: [
      { key: 'date', required: true, en: 'Date', hi: 'तारीख', mr: 'तारीख', format: 'YYYY-MM-DD', example: `${new Date().getFullYear()}-11-01` },
      { key: 'name', required: true, en: 'Name', hi: 'नाम', mr: 'नाव', example: 'Company day' },
      { key: 'type', required: true, en: 'Type', format: 'master:holiday_type', example: 'COMPANY' },
      { key: 'optional', en: 'Optional', format: 'yes/no', example: 'no' },
      { key: 'calendar_code', en: 'Calendar code', example: '' },
      { key: 'territory_code', en: 'Territory code', example: '' },
      { key: 'name_hi', en: 'Name (Hindi)', example: '' },
      { key: 'name_mr', en: 'Name (Marathi)', example: '' },
    ],
    BEAT: [
      { key: 'code', required: true, en: 'Beat code', example: 'BEAT-101' },
      { key: 'name', required: true, en: 'Name', example: 'Kothrud Monday' },
      { key: 'territory_code', en: 'Territory code', example: '' },
      { key: 'preferred_days', en: 'Preferred days', format: 'MON TUE …', example: 'MON' },
      { key: 'frequency', en: 'Frequency', format: 'master:visit_frequency', example: 'WEEKLY' },
      { key: 'priority', en: 'Priority', format: 'master:priority', example: 'MEDIUM' },
      { key: 'customer_codes', en: 'Customer codes', format: 'space separated, in visit order', example: 'CUS-10001' },
    ],
  };
  const KEY_COLUMN: Record<ImportKind, string> = { EMPLOYEE: 'employee_code', CUSTOMER: 'code', HOLIDAY: 'date+name+calendar_code+territory_code', BEAT: 'code' };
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
  const rowKeyOf = (kind: ImportKind, d: Record<string, string>) =>
    kind === 'EMPLOYEE' ? (d.employee_code || d.mobile).toUpperCase() : kind === 'HOLIDAY' ? [importDate(d.date) ?? d.date, d.name.toLowerCase(), d.calendar_code.toUpperCase(), d.territory_code.toUpperCase()].join('|') : (d.code || `${d.name}|${d.phone}`).toUpperCase();
  /** Validates one data row; errors make it INVALID. */
  const validateRow = (c: Caller, kind: ImportKind, data: Record<string, string>, seen: Set<string>): ImportRow['errors'] => {
    const errors: ImportRow['errors'] = [];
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
      if (data.joining_date && !importDate(data.joining_date)) errors.push(rowErr('joining_date', 'INVALID_DATE', 'YYYY-MM-DD or DD/MM/YYYY'));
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
      code('customer_type', 'customer_type');
      code('category', 'customer_category');
      code('customer_class', 'customer_class');
      code('priority', 'priority');
      code('visit_frequency', 'visit_frequency');
      terrByCode('territory_code');
      if (data.email && !emailOk(data.email)) errors.push(rowErr('email', 'INVALID_EMAIL', 'Not an e-mail address'));
      if (data.phone && normPhone(data.phone).length < 10) errors.push(rowErr('phone', 'INVALID_PHONE', 'A 10-digit phone number'));
      const lat = data.lat ? Number(data.lat) : null;
      const lng = data.lng ? Number(data.lng) : null;
      if ((lat === null) !== (lng === null) || (lat !== null && (!Number.isFinite(lat) || Math.abs(lat) > 90)) || (lng !== null && (!Number.isFinite(lng) || Math.abs(lng) > 180))) errors.push(rowErr('lat', 'INVALID_LOCATION', 'Give a valid latitude and longitude'));
      if (data.assigned_employee_code && !mockTenantUsers(c.tenantId).some((u) => u.employeeCode.toUpperCase() === data.assigned_employee_code.toUpperCase() && u.status === 'ACTIVE')) errors.push(rowErr('assigned_employee_code', 'UNKNOWN_EMPLOYEE', 'No active person with this employee ID'));
      const existing = data.code ? c.t.customers.find((x) => x.code === data.code.toUpperCase()) : undefined;
      if (!errors.length && !existing) {
        // Geocoding of addresses (mock adapter, deterministic): rows without lat/lng get a point near the city.
        const pos = lat !== null ? { lat, lng: lng! } : geocode(`${data.address_line1} ${data.city} ${data.pin_code}`);
        const cands = duplicateCandidates(c, { id: '', name: data.name, code: data.code, phone: data.phone || null, taxId: data.tax_id || null, lat: pos?.lat ?? null, lng: pos?.lng ?? null });
        if (cands.length) errors.push(rowErr(null, 'DUPLICATE_SUSPECTED', `Looks like ${cands.map((k) => `${k.name} (${k.code}; ${k.matchedOn.join(', ')})`).join('; ')}`));
      }
    } else if (kind === 'HOLIDAY') {
      if (data.date && !importDate(data.date)) errors.push(rowErr('date', 'INVALID_DATE', 'YYYY-MM-DD, DD/MM/YYYY or an Excel date'));
      if (data.optional && !(data.optional.toLowerCase() in BOOL)) errors.push(rowErr('optional', 'INVALID_BOOLEAN', 'yes/no, true/false or 1/0'));
      code('type', 'holiday_type');
      if (data.calendar_code && !liveCalendars(c.t).some((x) => x.code.toUpperCase() === data.calendar_code.toUpperCase())) errors.push(rowErr('calendar_code', 'UNKNOWN_CALENDAR', 'Unknown calendar code'));
      terrByCode('territory_code');
    } else {
      if (data.code && !CODE_RE.test(data.code)) errors.push(rowErr('code', 'INVALID_CODE', 'Letters, digits, - or _'));
      const days = data.preferred_days ? data.preferred_days.split(/[ ;|]+/).map((x) => x.toUpperCase()) : [];
      if (days.some((d) => !WEEKDAYS.includes(d as Weekday))) errors.push(rowErr('preferred_days', 'INVALID_DAY', 'MON TUE WED THU FRI SAT SUN'));
      code('frequency', 'visit_frequency');
      code('priority', 'priority');
      terrByCode('territory_code');
      const codes = data.customer_codes ? data.customer_codes.split(/[ ;|]+/).filter(Boolean) : [];
      const unknown = codes.filter((k) => !c.t.customers.some((x) => x.code === k.toUpperCase() && x.status === 'ACTIVE'));
      if (unknown.length) errors.push(rowErr('customer_codes', 'UNKNOWN_CUSTOMER', `Unknown or inactive: ${unknown.slice(0, 5).join(', ')}`));
    }
    const key = rowKeyOf(kind, data);
    if (key && seen.has(key)) errors.push(rowErr(null, 'DUPLICATE_IN_FILE', 'This row repeats an earlier row of the file'));
    seen.add(key);
    return errors;
  };
  /** Mock geocoding adapter: a deterministic point for an address (no real keys). */
  const geocode = (address: string) => {
    const a = address.trim();
    if (!a) return null;
    const h = parseInt(fnv(a.toLowerCase()), 16);
    return { lat: 18.45 + ((h % 1000) / 1000) * 0.15, lng: 73.75 + (((h >>> 10) % 1000) / 1000) * 0.2 };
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
      const existing = d.code ? c.t.customers.find((x) => x.code === d.code.toUpperCase()) : undefined;
      if (existing && prior?.fp === fp && prior.entityId === existing.id) return { status: 'UNCHANGED', entityId: existing.id };
      const pos = d.lat ? { lat: Number(d.lat), lng: Number(d.lng) } : existing ? null : geocode(`${d.address_line1} ${d.city} ${d.pin_code}`);
      const assigned = d.assigned_employee_code ? (mockTenantUsers(c.tenantId).find((u) => u.employeeCode.toUpperCase() === d.assigned_employee_code.toUpperCase())?.id ?? null) : undefined;
      const b: Record<string, unknown> = { code: d.code || undefined, name: d.name, typeCode: d.customer_type || null, categoryCode: d.category || null, customerClass: d.customer_class || null, priorityCode: d.priority || null, visitFrequency: d.visit_frequency || null, phone: d.phone || null, email: d.email || null, taxId: d.tax_id || null, address: { line1: d.address_line1, city: d.city, state: d.state, postalCode: d.pin_code, country: 'IN' }, territoryNodeId: terr('territory_code') ?? undefined, ...(assigned !== undefined ? { assignedUserId: assigned } : {}), ...(pos ? { lat: pos.lat, lng: pos.lng, locationAccuracyM: d.lat ? null : 500 } : {}) };
      if (existing) {
        const before = structuredClone(existing);
        Object.assign(existing, customerFields(c, b, existing));
        existing.version++;
        diffHistory(c, before, existing, 'Import');
        return done('UPDATED', existing.id);
      }
      const x: MCustomer = { id: uuid(), ...customerFields(c, b), status: 'ACTIVE', verificationStatus: 'NOT_REQUIRED', version: 1, updatedAt: nowIso() };
      c.t.customers.push(x);
      hist(c.t.customerHistory, c, x.id, 'created', { toValue: x.name, reason: 'Import' });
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
    const existing = c.t.beats.find((b) => b.code === d.code.toUpperCase());
    if (existing && prior?.fp === fp && prior.entityId === existing.id) return { status: 'UNCHANGED', entityId: existing.id };
    const fields = beatFields(c, { code: d.code, name: d.name, territoryNodeId: terr('territory_code'), preferredDays: d.preferred_days ? d.preferred_days.toUpperCase().split(/[ ;|]+/) : [], frequencyCode: d.frequency || null, priorityCode: d.priority || null }, existing);
    const ids = (d.customer_codes ? d.customer_codes.split(/[ ;|]+/).filter(Boolean) : []).map((k) => c.t.customers.find((x) => x.code === k.toUpperCase())!.id);
    const beat = existing ?? { id: uuid(), ...fields, version: 0, updatedAt: nowIso() };
    Object.assign(beat, fields);
    beat.version++;
    if (!existing) c.t.beats.push(beat);
    if (ids.length || !existing) {
      c.t.beatCustomers = c.t.beatCustomers.filter((x) => x.beatId !== beat.id);
      ids.forEach((customerId, i) => c.t.beatCustomers.push({ beatId: beat.id, customerId, sequence: i + 1 }));
    }
    hist(beatHist(c.t), c, beat.id, existing ? 'imported.update' : 'created', { toValue: beat.name, reason: 'Import' });
    return done(existing ? 'UPDATED' : 'CREATED', beat.id);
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
      const isXlsx = /spreadsheetml/.test(ctype) || /\.xlsx$/i.test(fileName);
      if (isXlsx) throw err('XLSX_INVALID', 'The demo server reads CSV files only; the real server also reads XLSX. Save the sheet as CSV.', 400, { fileName });
      const raw = req.body instanceof Blob ? await req.body.text() : typeof req.body === 'string' ? req.body : '';
      if (raw.length > 30 * 1024 * 1024) throw err('FILE_TOO_LARGE', 'At most 30 MB', 413, { limit: 30 * 1024 * 1024 });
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
  return t.customers.filter((c) => c.lat !== null && c.lng !== null && pointInGeometry({ lat: c.lat, lng: c.lng }, g)).map((c) => c.id);
}
