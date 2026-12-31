/**
 * Phase 11 W4: the export routes of the in-browser mock (§6, §13.B7b) — small, and replaced by nothing but the server.
 * The customer list is the one source: the rows are those of the direct export (`mockCustomerExport`, same scope and
 * filters). A job waits about a second, then writes its rows over a few seconds and is READY for `keepDays`; the in-app
 * notice `export.ready` / `export.failed` goes to its person (none after a cancel). Refusals are the server's:
 * strict body, PDF with its own row limit, plan without exports, keys and modules, rows per job, waiting jobs, monthly rows,
 * cancel of a finished job, download of a job that is not ready, expired or whose access changed.
 * `mockExportSet` (tests, e2e) puts a job into any state the server can show.
 */
import { ApiError, mockPage, type MockRequest, type MockServer } from '@/api';
import { loadJSON, saveJSON } from '@/store/persist';
import { uuid } from '@/lib/utils';
import { mockEnabledModules, mockFeatureOn, mockLimit, toCsv } from '@/features/platform/mock';
import { mockQueryFile, mockViewQuestion } from '../builder/builderMock';
import { mockReportFile } from '../reports/reportsMock';
import { authzOf } from '@/features/rbac/mock';
import { mockCustomerExport } from '@/features/orgcore/mock';
import { mockNotify } from '@/features/fieldwork/mock';
import type { ExportFormat, ExportJob, ExportOptions } from './schemas';

/** Server configuration the mock stands in for (EXPORT_JOB_MAX_ROWS, EXPORT_PDF_MAX_ROWS, EXPORT_MAX_ROWS, waiting per person, file days). */
const DEFAULT_CONFIG = { maxRows: 2_000_000, pdfMaxRows: 10_000, syncMaxRows: 10_000, maxWaiting: 10, keepDays: 7 };
/** Server `maxRowsOf`: the job limit, and PDF's own smaller one. */
const maxRowsOf = (format: ExportFormat) => (format === 'PDF' ? Math.min(CONFIG.maxRows, CONFIG.pdfMaxRows) : CONFIG.maxRows);
let CONFIG = { ...DEFAULT_CONFIG };
const CONFIG_KEY = 'mockExportsConfig';
const QUEUE_MS = 1_000;
const WRITE_MS = 3_000;
const LINK_MS = 5 * 60_000;
const LIMIT_KEY = 'export_rows_per_month';
const FILTER_KEYS = [
  'search',
  'q',
  'status',
  'active',
  'verificationStatus',
  'verificationCategory',
  'type',
  'category',
  'customerClass',
  'priority',
  'territoryNodeId',
  'assignedUserId',
  'unassigned',
  'beatId',
];
const KEY = 'mockExports';

interface MJob {
  id: string;
  tenantId: string;
  userId: string;
  source: ExportJob['source'];
  filters: Record<string, unknown>;
  /** Mock only: the whole request of a file of a report, a view or a question (a repeat asks it again). */
  body?: Record<string, unknown>;
  info: { label: string; value: string }[];
  title: string;
  format: ExportFormat;
  locale: string;
  status: ExportJob['status'];
  reason: string | null;
  waiting: string | null;
  rows: number;
  totalRows: number;
  totalEstimated: boolean;
  orderApplied: 'REQUESTED' | 'DEFAULT';
  sizeBytes: number | null;
  fileName: string | null;
  canRepeat: boolean;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  expiresAt: string | null;
  /** Mock only: progress is frozen (a test shows a state without the clock moving it on). */
  hold?: boolean;
  /** Mock only: the next download finds that the person's access changed. */
  scopeChanged?: boolean;
  csv?: string;
}
let jobs: MJob[] = [];
let persist = true;
const save = () => persist && saveJSON(KEY, jobs);
let nowFn = () => Date.now();

const err = (code: string, message: string, status: number, details?: unknown) => new ApiError({ code, message, status, details });
const iso = (ms: number) => new Date(ms).toISOString();
const view = (j: MJob): ExportJob => {
  const { tenantId: _t, userId: _u, hold: _h, scopeChanged: _s, csv: _c, body: _b, ...rest } = j;
  return rest;
};

type Caller = { tenantId: string; userId: string };
const permsOf = (c: Caller) => new Set(authzOf(c.tenantId, c.userId).permissions);

/** §13.B7b 1: report.export.run and the module reports for every route. */
function gate(c: Caller) {
  if (!permsOf(c).has('report.export.run')) throw err('FORBIDDEN', 'You do not have access to this function', 403, { permission: 'report.export.run' });
  const mods = mockEnabledModules(c.tenantId);
  if (mods && !mods.has('reports')) throw err('MODULE_NOT_ENABLED', 'This module is not enabled for your organization', 403, { module: 'reports' });
}

/** §13.B7b 3: the customer list needs customer.record.view and customer.record.export, and the module customers. */
function lists(c: Caller): string[] {
  const p = permsOf(c);
  const mods = mockEnabledModules(c.tenantId);
  return p.has('customer.record.view') && p.has('customer.record.export') && (!mods || mods.has('customers')) ? ['CUSTOMERS'] : [];
}

function monthlyRows(tenantId: string, now: number) {
  const month = iso(now).slice(0, 7);
  const used = jobs
    .filter((j) => j.tenantId === tenantId)
    .reduce((n, j) => n + ((j.status === 'READY' || j.status === 'EXPIRED') && (j.finishedAt ?? '').startsWith(month) ? j.rows : j.status === 'QUEUED' || j.status === 'RUNNING' ? j.totalRows : 0), 0);
  return { used, limit: mockLimit(tenantId, LIMIT_KEY) };
}

/** The clock moves a job on: queued → running → ready (with its file and notice). */
function advance(j: MJob, now: number) {
  if (j.hold) return;
  const created = Date.parse(j.createdAt);
  if (j.status === 'QUEUED' && now - created >= QUEUE_MS) {
    j.status = 'RUNNING';
    j.startedAt = iso(created + QUEUE_MS);
  }
  if (j.status === 'RUNNING') {
    const total = j.totalRows;
    const share = Math.min(1, (now - Date.parse(j.startedAt!)) / WRITE_MS);
    j.rows = Math.floor(total * share);
    if (share >= 1) finish(j, now);
  }
  if (j.status === 'READY' && j.expiresAt && Date.parse(j.expiresAt) <= now) {
    j.status = 'EXPIRED';
    j.reason = 'EXPIRED';
    delete j.csv;
  }
}

type MFile = { title: string; count: number; csv: () => string };
/** The file of a report, a saved view or a question of the builder: its rows, as the person may see them now. */
function fileOf(c: Caller, body: Record<string, unknown>): MFile {
  const source = (body.source ?? {}) as { report?: string; view?: string; query?: unknown };
  const { source: _s, format: _f, locale: _l, ...run } = body;
  const made = (x: { title: string; count: number; header: string[]; rows: unknown[][] }, title = x.title): MFile => ({
    title,
    count: x.count,
    csv: () => toCsv(x.header, x.rows.map((r) => Object.fromEntries(x.header.map((h, i) => [h, r[i]])))),
  });
  if (source.report) return made(mockReportFile(c, source.report, run));
  if (source.view) {
    const v = mockViewQuestion(c, source.view);
    return made(v.report ? mockReportFile(c, v.report, v.query) : mockQueryFile(c, v.query), v.name);
  }
  return made(mockQueryFile(c, source.query));
}

function finish(j: MJob, now: number) {
  const file = j.body ? fileOf(j, j.body) : mockCustomerExport(j.tenantId, j.userId, new URLSearchParams(j.filters as Record<string, string>));
  j.csv = file.csv();
  j.status = 'READY';
  j.rows = file.count;
  j.sizeBytes = new TextEncoder().encode(j.csv).length;
  j.finishedAt = iso(now);
  j.expiresAt = iso(now + CONFIG.keepDays * 86_400_000);
  mockNotify(j.tenantId, j.userId, 'export.ready', { report: j.title, jobId: j.id });
}

function mine(c: Caller, id: string, now: number): MJob {
  const j = jobs.find((x) => x.id === id && x.tenantId === c.tenantId && x.userId === c.userId);
  if (!j) throw err('NOT_FOUND', 'Export not found', 404);
  advance(j, now);
  return j;
}

function create(c: Caller, filters: Record<string, unknown>, format: ExportFormat, title: string, now: number, body?: Record<string, unknown>): MJob {
  if (!mockFeatureOn(c.tenantId, 'data_export')) throw err('FEATURE_NOT_INCLUDED', 'Exports are not included in your plan', 403, { key: 'data_export' });
  if (!body && !lists(c).includes('CUSTOMERS')) throw err('FORBIDDEN', 'You do not have access to this function', 403, { missing: ['customer.record.export'] });
  const file = body ? fileOf(c, body) : null;
  const total = file ? file.count : mockCustomerExport(c.tenantId, c.userId, new URLSearchParams(filters as Record<string, string>)).count;
  const max = maxRowsOf(format);
  if (total > max) throw err('VALIDATION_FAILED', `The export has ${total} rows`, 400, { reason: 'TOO_MANY_ROWS', total, max });
  for (const j of jobs) if (j.tenantId === c.tenantId) advance(j, now);
  const waiting = jobs.filter((j) => j.tenantId === c.tenantId && j.userId === c.userId && j.status === 'QUEUED').length;
  if (waiting >= CONFIG.maxWaiting)
    throw err('RATE_LIMITED', 'Too many of your exports are waiting. Please wait until one is finished', 429, { reason: 'TOO_MANY_WAITING', max: CONFIG.maxWaiting, retryAfterSeconds: 60 });
  const q = monthlyRows(c.tenantId, now);
  if (q.limit !== null && q.used + total > q.limit)
    throw err('QUOTA_EXCEEDED', 'The export rows of this month are used up', 409, { limitKey: LIMIT_KEY, used: q.used, limit: q.limit, requested: total, upgradeHint: true });
  const j: MJob = {
    id: uuid(),
    tenantId: c.tenantId,
    userId: c.userId,
    source: (body?.source as ExportJob['source']) ?? { list: 'CUSTOMERS' },
    filters,
    ...(body ? { body } : {}),
    info: body ? [] : Object.entries(filters).map(([label, value]) => ({ label, value: String(value) })),
    title: file?.title ?? title,
    format,
    locale: 'en',
    status: 'QUEUED',
    reason: null,
    waiting: null,
    rows: 0,
    totalRows: total,
    totalEstimated: false,
    orderApplied: total > 50_000 ? 'DEFAULT' : 'REQUESTED',
    sizeBytes: null,
    fileName: `${file ? file.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') : 'customers'}-${iso(now).slice(0, 10)}.${format === 'XLSX' ? 'xlsx' : format === 'PDF' ? 'pdf' : 'csv'}`,
    canRepeat: true,
    createdAt: iso(now),
    startedAt: null,
    finishedAt: null,
    expiresAt: null,
  };
  jobs.unshift(j);
  save();
  return j;
}

export function installExportsMock(server: MockServer, auth: { tenantCaller(req: MockRequest): Caller }, options: { persist?: boolean } = {}) {
  persist = options.persist ?? true;
  jobs = (persist && loadJSON<MJob[]>(KEY)) || [];
  CONFIG = { ...DEFAULT_CONFIG, ...((persist && loadJSON<Partial<typeof DEFAULT_CONFIG>>(CONFIG_KEY)) || {}) };
  const caller = (req: MockRequest) => {
    const c = auth.tenantCaller(req);
    gate(c);
    return c;
  };
  server
    .on('GET', '/reports/exports/options', (req): ExportOptions => {
      const c = caller(req);
      return {
        available: mockFeatureOn(c.tenantId, 'data_export'),
        lists: lists(c),
        formats: [
          { format: 'CSV', maxRows: maxRowsOf('CSV') },
          { format: 'XLSX', maxRows: maxRowsOf('XLSX') },
          { format: 'PDF', maxRows: maxRowsOf('PDF') },
        ],
        syncMaxRows: CONFIG.syncMaxRows,
        maxWaiting: CONFIG.maxWaiting,
        keepDays: CONFIG.keepDays,
        monthlyRows: monthlyRows(c.tenantId, nowFn()),
      };
    })
    .on('POST', '/reports/exports', (req) => {
      const c = caller(req);
      const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const source = (b.source && typeof b.source === 'object' ? b.source : {}) as Record<string, unknown>;
      const kinds = Object.keys(source);
      if (kinds.length === 1 && ['report', 'view', 'query'].includes(kinds[0]!)) {
        // P11-B181: a view and a question carry their own filters
        const allowed = kinds[0] === 'report' ? ['source', 'filters', 'columns', 'sort', 'q', 'groupKey', 'format', 'locale'] : ['source', 'format', 'locale'];
        const more = Object.keys(b).filter((k) => !allowed.includes(k));
        if (more.length) throw err('VALIDATION_FAILED', 'Request validation failed', 400, more.map((path) => ({ path, code: 'UNKNOWN_FIELD' })));
        if (!['CSV', 'XLSX', 'PDF'].includes(String(b.format))) throw err('VALIDATION_FAILED', 'Request validation failed', 400, [{ path: 'format', code: 'REQUIRED' }]);
        return view(create(c, (b.filters ?? {}) as Record<string, unknown>, b.format as ExportFormat, '', nowFn(), b));
      }
      const extra = Object.keys(b).filter((k) => !['source', 'filters', 'format', 'locale'].includes(k));
      const f = (b.filters ?? {}) as Record<string, unknown>;
      const badFilter = Object.keys(f).filter((k) => !FILTER_KEYS.includes(k));
      if (extra.length || badFilter.length)
        throw err(
          'VALIDATION_FAILED',
          'Request validation failed',
          400,
          [...extra, ...badFilter.map((k) => `filters.${k}`)].map((path) => ({ path, code: 'UNKNOWN_FIELD' })),
        );
      if ((b.source as { list?: unknown } | undefined)?.list !== 'CUSTOMERS') throw err('VALIDATION_FAILED', 'Request validation failed', 400, [{ path: 'source', code: 'NOT_ALLOWED' }]);
      if (!['CSV', 'XLSX', 'PDF'].includes(String(b.format))) throw err('VALIDATION_FAILED', 'Request validation failed', 400, [{ path: 'format', code: 'REQUIRED' }]);
      const filters = Object.fromEntries(
        Object.entries(f)
          .filter(([, v]) => v !== undefined && v !== null && v !== '')
          .map(([k, v]) => [k, String(v)]),
      );
      return view(create(c, filters, b.format as ExportFormat, 'Customers', nowFn()));
    })
    .on('GET', '/reports/exports', (req) => {
      const c = caller(req);
      const now = nowFn();
      const own = jobs.filter((j) => j.tenantId === c.tenantId && j.userId === c.userId);
      own.forEach((j) => advance(j, now));
      save();
      const pageSize = Math.min(100, Math.max(1, Number(req.query.get('pageSize') ?? 20) || 20));
      return mockPage(own.map(view), Number(req.query.get('page') ?? 1) || 1, pageSize);
    })
    .on('GET', '/reports/exports/:id', (req) => view(mine(caller(req), req.params.id, nowFn())))
    .on('POST', '/reports/exports/:id/cancel', (req) => {
      const now = nowFn();
      const j = mine(caller(req), req.params.id, now);
      if (j.status === 'QUEUED' || j.status === 'RUNNING') {
        Object.assign(j, { status: 'CANCELLED', reason: 'BY_USER', waiting: null, finishedAt: iso(now) });
        save();
      } else if (j.status !== 'CANCELLED') throw err('CONFLICT', 'This export is already finished', 409, { reason: 'FINISHED', status: j.status });
      return view(j);
    })
    .on('POST', '/reports/exports/:id/download', (req) => {
      const now = nowFn();
      const c = caller(req);
      const j = mine(c, req.params.id, now);
      if (j.status === 'EXPIRED') throw err('EXPORT_EXPIRED', 'This file is no longer available. Please create it again', 410, { reason: j.reason ?? 'EXPIRED' });
      if (j.status !== 'READY' || !j.csv) throw err('EXPORT_NOT_READY', 'The file is not ready', 409, { status: j.status });
      if (j.scopeChanged || (!j.body && !lists(c).includes('CUSTOMERS'))) {
        Object.assign(j, { status: 'EXPIRED', reason: 'SCOPE_CHANGED', scopeChanged: false });
        delete j.csv;
        save();
        throw err('EXPORT_SCOPE_CHANGED', 'Your access has changed. Please create the file again', 403);
      }
      return { url: `data:text/csv;charset=utf-8,${encodeURIComponent(j.csv)}`, expiresAt: iso(now + LINK_MS), fileName: j.fileName ?? 'export.csv' };
    })
    .on('POST', '/reports/exports/:id/repeat', (req) => {
      const now = nowFn();
      const c = caller(req);
      const j = mine(c, req.params.id, now);
      if (!j.canRepeat) throw err('NOT_FOUND', 'There is no such export', 404);
      return view(create(c, j.filters, j.format, j.title, now, j.body));
    });
}

/** Tests and e2e: put a job of this person into a state the server can show (the newest when `id` is 'latest'). */
export function mockExportSet(id: string, patch: Partial<Pick<MJob, 'status' | 'reason' | 'waiting' | 'rows' | 'totalRows' | 'totalEstimated' | 'expiresAt' | 'canRepeat' | 'hold' | 'scopeChanged'>>) {
  const j = id === 'latest' ? jobs[0] : jobs.find((x) => x.id === id);
  if (!j) return null;
  Object.assign(j, patch);
  if (patch.status === 'FAILED' || patch.status === 'CANCELLED') {
    j.finishedAt = iso(nowFn());
    j.hold = true;
    if (patch.status === 'FAILED') mockNotify(j.tenantId, j.userId, 'export.failed', { report: j.title, jobId: j.id });
  }
  save();
  return j.id;
}
/** Tests: the mock's clock and a clean state. */
export function setMockExportsNow(fn: (() => number) | null) {
  nowFn = fn ?? (() => Date.now());
}
export function resetMockExports() {
  jobs = [];
  CONFIG = { ...DEFAULT_CONFIG };
  save();
  if (persist) saveJSON(CONFIG_KEY, {});
}
/** E2e: the server's export settings (e.g. a small `syncMaxRows`, so the sample list goes to a background job); kept across reloads. */
export function setMockExportsConfig(patch: Partial<typeof DEFAULT_CONFIG>) {
  CONFIG = { ...CONFIG, ...patch };
  if (persist) saveJSON(CONFIG_KEY, { ...(loadJSON<Partial<typeof DEFAULT_CONFIG>>(CONFIG_KEY) || {}), ...patch });
}
