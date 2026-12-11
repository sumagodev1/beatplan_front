/* Shared helpers for notifications (M11) and integrations (webhooks / API keys). Frontend-only simulation. */
import { Bell, Mail, MessageSquare, MessageCircle, Smartphone, type LucideIcon } from 'lucide-react';
import type { ApiKey, ChannelConfig, ChannelKey, NotificationEvent, Workspace } from '@/types';
import { NOTIFICATION_EVENTS } from '@/data/seed/defaults';
import { injectTerms } from '@/lib/terminology';
import { addMinutes, nowISO } from '@/lib/time';
import { hashString } from '@/lib/utils';

/* ---------------------------------------------------------------- channels */
export const CHANNEL_KEYS: ChannelKey[] = ['inApp', 'push', 'email', 'sms', 'whatsapp'];

export const CHANNEL_META: Record<ChannelKey, { label: string; short: string; icon: LucideIcon; hint: string }> = {
  inApp: { label: 'In-app', short: 'In-app', icon: Bell, hint: 'Notification center in web and mobile apps' },
  push: { label: 'Push (FCM / APNs)', short: 'Push', icon: Smartphone, hint: 'Android via FCM, iOS via APNs' },
  email: { label: 'Email', short: 'Email', icon: Mail, hint: 'Pluggable email adapter' },
  sms: { label: 'SMS', short: 'SMS', icon: MessageSquare, hint: 'Pluggable SMS adapter (DLT-registered templates in India)' },
  whatsapp: { label: 'WhatsApp', short: 'WhatsApp', icon: MessageCircle, hint: 'WhatsApp Business adapter (pre-approved templates)' },
};

/** Channels that mandatory (security / approval) events can never switch off. */
export const MANDATORY_LOCKED: ChannelKey[] = ['inApp', 'push'];

export const LOCALE_LABEL: Record<string, string> = {
  en: 'English',
  hi: 'हिन्दी · Hindi',
  mr: 'मराठी · Marathi',
  ta: 'தமிழ் · Tamil',
  te: 'తెలుగు · Telugu',
  kn: 'ಕನ್ನಡ · Kannada',
  gu: 'ગુજરાતી · Gujarati',
  bn: 'বাংলা · Bengali',
};
export const localeLabel = (code: string) => LOCALE_LABEL[code] ?? code.toUpperCase();

/* ---------------------------------------------------------------- push settings
 * The Workspace type has no field for push delivery settings, so they are kept as an extension
 * on the push ChannelConfig object (see report: foundation gap). */
export interface PushSettings {
  priority: 'HIGH_FOR_MANDATORY' | 'ALWAYS_HIGH' | 'NORMAL';
  collapseSimilar: boolean;
  collapseWindowMin: number;
  ttlHours: number;
  quietBehaviour: 'HOLD' | 'SILENT' | 'DIGEST';
  badgeCount: boolean;
  sound: boolean;
  dataOnlySync: boolean;
}

export const DEFAULT_PUSH_SETTINGS: PushSettings = {
  priority: 'HIGH_FOR_MANDATORY',
  collapseSimilar: true,
  collapseWindowMin: 15,
  ttlHours: 24,
  quietBehaviour: 'HOLD',
  badgeCount: true,
  sound: true,
  dataOnlySync: true,
};

type PushChannel = ChannelConfig & { pushSettings?: PushSettings };

export function getPushSettings(ws: Workspace): PushSettings {
  const ch = ws.channels.find((c) => c.key === 'push') as PushChannel | undefined;
  return { ...DEFAULT_PUSH_SETTINGS, ...(ch?.pushSettings ?? {}) };
}

export function setPushSettings(d: Workspace, next: PushSettings) {
  const ch = d.channels.find((c) => c.key === 'push') as PushChannel | undefined;
  if (!ch) throw new Error('Push channel is missing from this workspace.');
  ch.pushSettings = next;
}

/* ---------------------------------------------------------------- templates */
const VAR_RE = /\{\{\s*([a-zA-Z_][\w.]*)\s*\}\}/g;

/** Variables used by a template (excluding {{term.*}} terminology tokens). */
export function templateVars(...texts: string[]): string[] {
  const out = new Set<string>();
  for (const t of texts) for (const m of t.matchAll(VAR_RE)) if (!m[1].startsWith('term.')) out.add(m[1]);
  return [...out];
}

/** Variables an event is known to support — union of all locales of the platform default and the tenant copy. */
export function eventVars(ev: NotificationEvent): string[] {
  const def = NOTIFICATION_EVENTS.find((e) => e.key === ev.key);
  const texts = [ev, def].flatMap((e) => (e ? Object.values(e.templates).flatMap((t) => [t.subject, t.body]) : []));
  return templateVars(...texts);
}

export function defaultEvent(key: string): NotificationEvent | undefined {
  return NOTIFICATION_EVENTS.find((e) => e.key === key);
}

/** Illustrative sample values for preview; real employee / customer names are pulled from the workspace. */
export function sampleVars(ws: Workspace): Record<string, string> {
  const emp = ws.employees.find((e) => e.status === 'ACTIVE' && e.workMode === 'FIELD') ?? ws.employees[0];
  const mgr = ws.employees.find((e) => e.status === 'ACTIVE' && e.id !== emp?.id && /manager|head|lead/i.test(e.designation)) ?? ws.employees[1];
  const cust = ws.customers[0];
  const claim = ws.claims[0];
  const terr = ws.nodes.find((n) => n.treeKey === 'TERRITORY' && n.parentId);
  return {
    employee: emp?.fullName ?? 'Rahul Patil',
    requester: emp?.fullName ?? 'Rahul Patil',
    manager: mgr?.fullName ?? 'Sneha Kulkarni',
    approver: mgr?.fullName ?? 'Sneha Kulkarni',
    admin: ws.employees.find((e) => e.roleIds.length > 0)?.fullName ?? 'Org Admin',
    customer: cust?.name ?? 'Shree Ganesh Traders',
    request: claim ? `Expense claim ${claim.claimNo}` : 'Expense claim EXP-7042',
    claim: claim?.claimNo ?? 'EXP-7042',
    amount: '₹4,850',
    status: 'approved',
    comment: 'Please attach the toll receipt',
    task: 'Collect pending payment',
    due: '12 Dec, 6:00 PM',
    date: '09 Dec 2026',
    time: '18:00',
    days: '3',
    hours: '26',
    minutes: '22',
    type: 'Casual leave',
    reason: 'Shop closed',
    distance: '340 m',
    stops: '18',
    territory: terr?.name ?? 'Nashik Road',
    device: 'Redmi Note 13 (Android 14)',
    version: String(Math.max(1, ws.configVersion - 1)),
    plan: 'Professional',
    plan_name: 'Professional',
  };
}

export type Segment = { text: string; kind: 'text' | 'var' | 'missing' };

/** Split a template into literal text and substituted variables, so the preview can highlight them. */
export function renderSegments(text: string, vars: Record<string, string>, terms: Workspace['terminology']): Segment[] {
  const withTerms = injectTerms(text, terms);
  const out: Segment[] = [];
  let last = 0;
  for (const m of withTerms.matchAll(VAR_RE)) {
    const i = m.index ?? 0;
    if (i > last) out.push({ text: withTerms.slice(last, i), kind: 'text' });
    const v = vars[m[1]];
    out.push(v != null ? { text: v, kind: 'var' } : { text: `{{${m[1]}}}`, kind: 'missing' });
    last = i + m[0].length;
  }
  if (last < withTerms.length) out.push({ text: withTerms.slice(last), kind: 'text' });
  return out;
}

export function renderText(text: string, vars: Record<string, string>, terms: Workspace['terminology']): string {
  return renderSegments(text, vars, terms)
    .map((s) => s.text)
    .join('');
}

/** SMS: GSM-7 vs Unicode segment estimate (Indic scripts force UCS-2 → 70 chars per segment). */
export function smsSegments(text: string): { chars: number; unicode: boolean; segments: number } {
  // eslint-disable-next-line no-control-regex
  const unicode = /[^\u0000-\u007F₹“”’]/.test(text);
  const per = unicode ? 70 : 160;
  const multi = unicode ? 67 : 153;
  const chars = [...text].length;
  return { chars, unicode, segments: chars <= per ? 1 : Math.ceil(chars / multi) };
}

/* ---------------------------------------------------------------- quiet hours */
const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};

/** True if `time` (HH:mm) falls inside a window that may wrap past midnight. */
export function inQuietWindow(time: string, start: string, end: string): boolean {
  const t = toMin(time);
  const s = toMin(start);
  const e = toMin(end);
  if (s === e) return false;
  return s < e ? t >= s && t < e : t >= s || t < e;
}

export function quietDurationLabel(start: string, end: string): string {
  let d = toMin(end) - toMin(start);
  if (d <= 0) d += 24 * 60;
  const h = Math.floor(d / 60);
  const m = d % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/* ---------------------------------------------------------------- webhooks */
export const WEBHOOK_EVENTS: { key: string; label: string; group: string }[] = [
  { key: 'visit.completed', label: 'Visit completed', group: 'Visits' },
  { key: 'visit.missed', label: 'Visit missed', group: 'Visits' },
  { key: 'order.approved', label: 'Order approved', group: 'Orders' },
  { key: 'order.created', label: 'Order created', group: 'Orders' },
  { key: 'customer.created', label: 'Customer created', group: 'Customers' },
  { key: 'customer.verified', label: 'Customer verified', group: 'Customers' },
  { key: 'attendance.marked', label: 'Attendance marked (check-in / out)', group: 'Attendance' },
  { key: 'leave.approved', label: 'Leave approved', group: 'Attendance' },
  { key: 'beat_plan.approved', label: 'Beat plan approved', group: 'Beat plans' },
  { key: 'task.completed', label: 'Task completed', group: 'Tasks' },
  { key: 'expense.approved', label: 'Expense claim approved', group: 'Expenses' },
  { key: 'expense.paid', label: 'Expense claim paid', group: 'Expenses' },
  { key: 'approval.decided', label: 'Approval decided', group: 'Approvals' },
  { key: 'employee.created', label: 'Employee created', group: 'Employees' },
  { key: 'employee.deactivated', label: 'Employee deactivated', group: 'Employees' },
];

export function webhookEventLabel(key: string, terms?: Workspace['terminology']): string {
  const e = WEBHOOK_EVENTS.find((x) => x.key === key);
  if (!e) return key;
  if (!terms) return e.label;
  return e.label.replace(/^Visit\b/, terms.visit).replace(/^Customer\b/, terms.customer).replace(/^Beat plan\b/, terms.beatPlan);
}

/** Webhook URLs must be HTTPS and must not point at localhost or private network ranges. */
export function validateWebhookUrl(url: string): string | null {
  const v = url.trim();
  if (!v) return 'Target URL is required.';
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return 'Enter a full URL, e.g. https://erp.example.com/hooks/beatplan';
  }
  if (u.protocol !== 'https:') return 'Only HTTPS endpoints are allowed.';
  const h = u.hostname.toLowerCase();
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return 'Local or internal hosts are not reachable from the platform.';
  if (/^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h) || h === '0.0.0.0') return 'Private IP ranges are blocked.';
  if (!h.includes('.')) return 'Use a fully-qualified domain name.';
  return null;
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
export function randomToken(len: number): string {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
}

/** Deterministic stand-in for an HMAC-SHA256 signature (display only — no cryptography is performed). */
export function fakeSignature(payload: string, seed: string): string {
  let out = '';
  for (let i = 0; out.length < 64; i++) out += (hashString(`${seed}:${i}:${payload}`) >>> 0).toString(16).padStart(8, '0');
  return `sha256=${out.slice(0, 64)}`;
}

export function samplePayload(eventKey: string, tenantCode: string, at = nowISO()): string {
  const id = `evt_${(hashString(eventKey + at) >>> 0).toString(36).slice(0, 8)}`;
  const resource = eventKey.split('.')[0];
  return JSON.stringify(
    {
      id,
      event: eventKey,
      tenant: tenantCode,
      occurred_at: at,
      data: { [`${resource}_id`]: `${resource.slice(0, 3)}_${(hashString(id) >>> 0) % 100000}`, source: 'beatplan' },
    },
    null,
    2,
  );
}

/* ---------------------------------------------------------------- API keys */
export const API_SCOPES: { key: string; label: string; group: string; write?: boolean }[] = [
  { key: 'employees:read', label: 'Employees — read', group: 'Organization' },
  { key: 'hierarchy:read', label: 'Hierarchy — read', group: 'Organization' },
  { key: 'customers:read', label: 'Customers — read', group: 'Customers' },
  { key: 'customers:write', label: 'Customers — create / update', group: 'Customers', write: true },
  { key: 'visits:read', label: 'Visits — read', group: 'Field' },
  { key: 'beat_plans:read', label: 'Beat plans — read', group: 'Field' },
  { key: 'attendance:read', label: 'Attendance — read', group: 'Field' },
  { key: 'tasks:read', label: 'Tasks — read', group: 'Field' },
  { key: 'tasks:write', label: 'Tasks — create / update', group: 'Field', write: true },
  { key: 'orders:read', label: 'Orders — read', group: 'Commerce' },
  { key: 'orders:write', label: 'Orders — create / update', group: 'Commerce', write: true },
  { key: 'expenses:read', label: 'Expense claims — read', group: 'Finance' },
  { key: 'reports:read', label: 'Reports & exports — read', group: 'Analytics' },
  { key: 'kpis:read', label: 'KPIs — read', group: 'Analytics' },
];

export interface ApiCallLog {
  id: string;
  at: string;
  keyId: string;
  keyName: string;
  method: 'GET' | 'POST' | 'PATCH';
  path: string;
  status: number;
  latencyMs: number;
  ip: string;
}

const PATHS: Record<string, { method: ApiCallLog['method']; path: string }[]> = {
  'visits:read': [{ method: 'GET', path: '/v1/visits?updated_since=…' }],
  'orders:read': [{ method: 'GET', path: '/v1/orders?status=APPROVED' }],
  'orders:write': [{ method: 'POST', path: '/v1/orders' }],
  'customers:read': [{ method: 'GET', path: '/v1/customers?page=…' }],
  'customers:write': [{ method: 'PATCH', path: '/v1/customers/{id}' }],
  'reports:read': [{ method: 'GET', path: '/v1/reports/RPT-01/rows' }],
  'kpis:read': [{ method: 'GET', path: '/v1/kpis/visit_compliance' }],
  'expenses:read': [{ method: 'GET', path: '/v1/expense-claims?status=APPROVED' }],
  'employees:read': [{ method: 'GET', path: '/v1/employees' }],
  'attendance:read': [{ method: 'GET', path: '/v1/attendance?date=…' }],
  'tasks:read': [{ method: 'GET', path: '/v1/tasks' }],
  'tasks:write': [{ method: 'POST', path: '/v1/tasks' }],
  'beat_plans:read': [{ method: 'GET', path: '/v1/beat-plans?week=…' }],
  'hierarchy:read': [{ method: 'GET', path: '/v1/hierarchy/nodes' }],
};

/** A deterministic, simulated API access log derived from the tenant's keys (no real traffic exists). */
export function simulatedApiLog(keys: ApiKey[], count = 40): ApiCallLog[] {
  const out: ApiCallLog[] = [];
  const usable = keys.filter((k) => k.lastUsedAt);
  if (!usable.length) return out;
  for (let i = 0; i < count; i++) {
    const k = usable[i % usable.length];
    const h = hashString(`${k.id}:${i}`) >>> 0;
    const scope = k.scopes[h % Math.max(1, k.scopes.length)];
    const p = (PATHS[scope] ?? [{ method: 'GET' as const, path: '/v1/ping' }])[0];
    const revokedAfter = k.status === 'REVOKED';
    const roll = h % 100;
    const status = revokedAfter && i > count / 2 ? 401 : roll < 4 ? 429 : roll < 6 ? 400 : roll < 7 ? 500 : p.method === 'POST' ? 201 : 200;
    out.push({
      id: `call_${k.id}_${i}`,
      at: addMinutes(k.lastUsedAt!, -Math.floor(i / usable.length) * (35 + (h % 50))),
      keyId: k.id,
      keyName: k.name,
      method: p.method,
      path: p.path.replace('{id}', `cus_${h % 9000 + 1000}`),
      status,
      latencyMs: 40 + (h % 380),
      ip: `103.${(h >> 3) % 200}.${(h >> 7) % 250}.${(h >> 11) % 250}`,
    });
  }
  return out.sort((a, b) => (a.at < b.at ? 1 : -1));
}

export function maskKey(prefix: string): string {
  return `${prefix}_••••••••••••`;
}
