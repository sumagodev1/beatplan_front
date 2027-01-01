/**
 * Phase 9 web: the in-browser mock of PHASE9_CONTRACT §1–§10 through the HTTP client, every answer parsed with the
 * screens' zod schemas. Covers the rules the screens rely on: own inbox and read marks, mandatory preferences, template
 * variables, the attendance register / day / corrections (no self-approval), leave balance holds and overlaps, tracking
 * views audited, visits with their plan origin, tasks to people or a team (no self-close), claims with item
 * adjustments, policies, the team live tree, files and the direct reassignment of a waiting carry-forward.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import { z } from 'zod';
import { createHttpClient, createMockServer } from '@/api';
import { seedPlatform } from '@/data/seed/platform';
import { usePlatform } from '@/store/platform';
import { useSession } from '@/store/session';
import { getWs } from '@/store/workspaces';
import { authzOf, installRbacMock, mockRbacState } from '@/features/rbac/mock';
import { installPlatformMock } from '@/features/platform/mock';
import { installHierarchyMock } from '@/features/hierarchy/mock';
import { installStudioMock } from '@/features/studio/mock';
import { installOrgCoreMock, mockOrgCoreState, mockOrgCoreTenant } from '@/features/orgcore/mock';
import { mePreferencesSchema } from './api';
import { installPlanningMock, mockPlanningState, setMockPlanningNow } from '@/features/planning/mock';
import { carryRecordSchema } from '@/features/planning/schemas';
import { mockMasterValues } from '@/features/studio/mock';
import { installFieldworkMock, mockFieldworkState, setMockFieldworkNow, totalsCaseWeek } from './mock';
import * as S from './schemas';
import { addDays } from '@/lib/time';

const server = createMockServer();
const api = createHttpClient({ baseUrl: '/api/v1', fetch: server.fetch, maxRetries: 0, defaultHeaders: { 'X-App-Platform': 'web' } });
let caller = { tenantId: 'ten_nova', userId: '' };
const auth = { tenantCaller: () => ({ ...caller, viaToken: false }) };
installRbacMock(server, auth, { persist: false });
installPlatformMock(server, { platformCaller: () => null, adminTenant: () => caller.tenantId }, { persist: false });
installHierarchyMock(server, auth, { persist: false });
installStudioMock(server, auth, { persist: false });
installOrgCoreMock(server, auth, { persist: false });
installPlanningMock(server, auth, { persist: false });
installFieldworkMock(server, auth, { persist: false });

async function fail(p: Promise<unknown>): Promise<{ code: string; status: number; message: string; details?: Record<string, unknown> }> {
  try {
    await p;
  } catch (e) {
    return e as { code: string; status: number; message: string; details?: Record<string, unknown> };
  }
  throw new Error('expected the request to fail');
}
const get = async <T>(path: string, schema: z.ZodType<T>) => schema.parse((await api.get(path)).data);
const post = async <T>(path: string, body: unknown, schema: z.ZodType<T>) => schema.parse((await api.post(path, body)).data);
const put = async <T>(path: string, body: unknown, schema: z.ZodType<T>) => schema.parse((await api.put(path, body)).data);
const NOW = new Date('2026-12-16T06:30:00Z'); // a Wednesday, 12:00 IST
const TODAY = '2026-12-16';
let admin = '';
let field = '';

beforeAll(() => {
  usePlatform.setState(seedPlatform('SAMPLE'));
  useSession.setState({ tenantId: 'ten_nova' });
  const ws = getWs('ten_nova');
  admin = ws.employees.find((e) => e.roleIds.includes('role_org_admin'))!.id;
  field =
    ws.employees.find((e) => e.id !== admin && !e.roleIds.includes('role_org_admin') && e.roleIds.some((r) => r.includes('field') || r.includes('sales')))?.id ??
    ws.employees.find((e) => e.id !== admin)!.id;
  setMockPlanningNow(() => NOW);
  setMockFieldworkNow(() => NOW);
});
afterAll(() => {
  setMockPlanningNow(null);
  setMockFieldworkNow(null);
});
beforeEach(() => {
  mockFieldworkState().tenants = {};
  mockPlanningState().tenants = {};
  mockOrgCoreState().tenants = {};
  caller = { tenantId: 'ten_nova', userId: admin };
});

describe('notifications (§2)', () => {
  it('own inbox: newest first, read marks lower the count', async () => {
    const list = await get('/me/notifications?status=all&limit=50', z.array(S.notificationItemSchema));
    expect(list.length).toBeGreaterThan(0);
    expect([...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((n) => n.id)).toEqual(list.map((n) => n.id));
    const before = await get('/me/notifications/count', S.unreadCountSchema);
    await post('/me/notifications/read', { all: true }, S.updatedSchema);
    const after = await get('/me/notifications/count', S.unreadCountSchema);
    expect(after.unread).toBe(0);
    expect(before.unread).toBeGreaterThanOrEqual(after.unread);
  });
  it("my language: the organization's languages and default; one not offered is refused (NOT_IN_LANGUAGES)", async () => {
    const before = await get('/me/preferences', mePreferencesSchema);
    expect(before).toEqual({ language: null, languages: ['en', 'hi', 'mr'], defaultLanguage: 'en' });
    expect((await api.patch('/me/preferences', { language: 'hi' })).data).toMatchObject({ language: 'hi' });
    mockOrgCoreTenant('ten_nova').settings.languages = ['en', 'mr'];
    // the stored language may be sent back unchanged, another one not offered is refused
    expect((await api.patch('/me/preferences', { language: 'hi' })).data).toMatchObject({ language: 'hi' });
    await api.patch('/me/preferences', { language: null });
    const e = await fail(api.patch('/me/preferences', { language: 'hi' }));
    expect(e.status).toBe(400);
    expect(e.details).toEqual([expect.objectContaining({ path: 'language', code: 'NOT_IN_LANGUAGES', params: { languages: ['en', 'mr'] } })]);
  });
  it('a mandatory event cannot be turned off (409 MANDATORY_EVENT)', async () => {
    const prefs = await get('/me/notification-preferences', S.notificationPreferencesSchema);
    const m = prefs.events.find((e) => e.mandatory);
    expect(m).toBeTruthy();
    const e = await fail(api.put('/me/notification-preferences', { version: prefs.version, events: [{ eventCode: m!.eventCode, channel: 'IN_APP', enabled: false }] }));
    expect(e.status).toBe(409);
    expect(e.details?.reason).toBe('MANDATORY_EVENT');
  });
  it('templates refuse unknown variables; the preview fills sample data', async () => {
    const tpls = await get('/admin/notifications/templates?channel=IN_APP&locale=en', z.array(S.adminTemplateSchema));
    const tpl = tpls[0];
    const bad = await fail(api.put(`/admin/notifications/templates/${tpl.templateKey}/IN_APP/en`, { version: tpl.version, subject: tpl.subject, body: 'Hello {{nope}}' }));
    expect(bad.status).toBe(400);
    const preview = await post(`/admin/notifications/templates/${tpl.templateKey}/IN_APP/en/preview`, {}, S.templatePreviewSchema);
    expect(preview.body).not.toContain('{{');
    // §11.12: a draft `{ subject?, body? }` renders with the sample data; an unknown variable is refused; other keys too.
    const draft = await post(`/admin/notifications/templates/${tpl.templateKey}/IN_APP/en/preview`, { subject: 'S', body: 'Draft body' }, S.templatePreviewSchema);
    expect(draft).toEqual({ subject: 'S', body: 'Draft body' });
    expect((await fail(api.post(`/admin/notifications/templates/${tpl.templateKey}/IN_APP/en/preview`, { body: 'Hi {{nope}}' }))).status).toBe(400);
    expect((await fail(api.post(`/admin/notifications/templates/${tpl.templateKey}/IN_APP/en/preview`, { other: 'x' }))).status).toBe(400);
    // In-app cannot be switched off (409 MANDATORY_CHANNEL).
    const inApp = await fail(api.patch('/admin/notifications/channels/IN_APP', { enabled: false }));
    expect([inApp.status, inApp.details?.reason]).toEqual([409, 'MANDATORY_CHANNEL']);
    const sent = await post('/admin/notifications/test', { eventCode: tpl.eventCode, channel: 'IN_APP' }, S.testSendSchema);
    expect(sent.deliveries.map((d) => d.channel)).toContain('IN_APP');
    const saved = await put(`/admin/notifications/templates/${tpl.templateKey}/IN_APP/en`, { version: tpl.version, subject: tpl.subject, body: `${tpl.body} !` }, S.adminTemplateSchema);
    expect(saved.source).toBe('TENANT');
  });
});

describe('attendance totals count each day once (review H1 #2, backend 1b2980a)', () => {
  it('every row adds up: attended + absent + leave + weeklyOff + holiday = days with a status', async () => {
    caller = { tenantId: 'ten_nova', userId: admin };
    const rows = await get(`/admin/attendance/register?from=2026-11-16&to=2026-12-15&pageSize=50`, z.array(S.registerRowSchema));
    expect(rows.length).toBeGreaterThan(2);
    for (const r of rows) {
      const t = r.totals;
      expect((t.attended ?? -1) + t.absent + t.leave + t.weeklyOff + t.holiday, r.userName).toBe(r.days.filter((d) => d.statusCode).length);
    }
  });
  it('the seeded week: late every day, half-day leave worked, a day closed under the minimum, the weekly off worked', async () => {
    const week = totalsCaseWeek(TODAY);
    const rows = await get(`/admin/attendance/register?from=${week[0]}&to=${week[6]}&pageSize=50`, z.array(S.registerRowSchema));
    const pick = (t: Record<string, unknown>) => ({
      attended: t.attended,
      absent: t.absent,
      leave: t.leave,
      weeklyOff: t.weeklyOff,
      present: t.present,
      late: t.late,
      halfDayLeave: t.halfDayLeave,
      workedOnOffDay: t.workedOnOffDay,
    });
    const all = rows.map((r) => pick(r.totals));
    expect(all).toContainEqual({ attended: 6, absent: 0, leave: 0, weeklyOff: 1, present: 0, late: 6, halfDayLeave: 0, workedOnOffDay: 0 });
    expect(all).toContainEqual({ attended: 5, absent: 1, leave: 1, weeklyOff: 0, present: 0, late: 0, halfDayLeave: 1, workedOnOffDay: 1 });
    const mixed = rows.find((r) => r.totals.workedOnOffDay === 1 && r.totals.halfDayLeave === 1)!;
    const codes = Object.fromEntries(mixed.days.map((d) => [d.date, [d.statusCode, ...d.statusCodes.filter((c) => c !== d.statusCode)].join('+')]));
    expect(codes).toEqual({
      [week[0]]: 'ON_DUTY',
      [week[1]]: 'ON_DUTY+LEAVE',
      [week[2]]: 'ABSENT+EARLY_EXIT',
      [week[3]]: 'ON_DUTY',
      [week[4]]: 'LEAVE',
      [week[5]]: 'ON_DUTY',
      [week[6]]: 'ON_DUTY+WEEKLY_OFF',
    });
    // My attendance gives the same totals to the person.
    caller = { tenantId: 'ten_nova', userId: mixed.userId };
    const mine = await get(`/me/attendance?from=${week[0]}&to=${week[6]}`, S.myAttendanceSchema);
    expect(pick(mine.totals)).toEqual(pick(mixed.totals));
    caller = { tenantId: 'ten_nova', userId: admin };
  });
  it('§13.B0: leave in days — a half-day leave without work is 0.5 in leaveDays and one day in leave', async () => {
    const week = totalsCaseWeek(TODAY);
    const prev = [addDays(week[0], -7), addDays(week[6], -7)];
    const rows = await get(`/admin/attendance/register?from=${week[0]}&to=${week[6]}&pageSize=50`, z.array(S.registerRowSchema));
    const mixed = rows.find((r) => r.totals.workedOnOffDay === 1 && r.totals.halfDayLeave === 1)!;
    // The case week: the full-day leave on Friday (not worked) is 1; the half-day leave Tuesday was worked (not in leave).
    expect([mixed.totals.leave, mixed.totals.leaveDays, mixed.totals.halfDayLeaveNotWorked]).toEqual([1, 1, 0]);
    // The week before: the afternoon off on Thursday, not worked.
    const one = await get(`/admin/attendance/register?from=${prev[0]}&to=${prev[1]}&userId=${mixed.userId}`, z.array(S.registerRowSchema));
    const t = one[0].totals;
    expect(t.halfDayLeaveNotWorked).toBe(1);
    expect(t.leaveDays).toBe(t.leave - 0.5);
    // Both weeks together: the totals add up by the same rule, and My attendance says the same.
    const both = (await get(`/admin/attendance/register?from=${prev[0]}&to=${week[6]}&userId=${mixed.userId}`, z.array(S.registerRowSchema)))[0].totals;
    expect([both.leave, both.leaveDays, both.halfDayLeaveNotWorked]).toEqual([t.leave + 1, (t.leaveDays ?? 0) + 1, 1]);
    caller = { tenantId: 'ten_nova', userId: mixed.userId };
    const mine = await get(`/me/attendance?from=${prev[0]}&to=${week[6]}`, S.myAttendanceSchema);
    expect([mine.totals.leave, mine.totals.leaveDays, mine.totals.halfDayLeaveNotWorked]).toEqual([both.leave, both.leaveDays, both.halfDayLeaveNotWorked]);
    caller = { tenantId: 'ten_nova', userId: admin };
  });
});

describe('attendance (§3)', () => {
  it('register rows, today and a day with events parse; the day view is audited', async () => {
    const rows = await get(`/admin/attendance/register?from=2026-12-01&to=2026-12-16&pageSize=10`, z.array(S.registerRowSchema));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0].days).toHaveLength(16);
    await get('/admin/attendance/today', S.attendanceTodaySchema);
    const dayId = rows.flatMap((r) => r.days).find((d) => d.dayId)!.dayId!;
    const day = await get(`/admin/attendance/days/${dayId}`, S.attendanceDayDetailSchema);
    expect(day.day.id).toBe(dayId);
    expect(day.events.every((e) => e.serverAt && e.source)).toBe(true);
    const audit = await get('/admin/tracking/access-audit?pageSize=50', z.array(S.accessAuditSchema));
    expect(audit.some((a) => a.subjectUserId === day.userId)).toBe(true);
  });
  it('the register spans at most 31 days; exports are CSV only and return the ExportJobView (§11.3)', async () => {
    const e = await fail(api.get('/admin/attendance/register?from=2026-10-01&to=2026-12-16'));
    expect(e.status).toBe(400);
    const job = await post('/admin/attendance/exports', { from: '2026-12-01', to: '2026-12-15', format: 'CSV' }, S.exportJobSchema);
    expect([job.status, job.fileId?.length ? 'file' : null]).toEqual(['DONE', 'file']);
    expect((await fail(api.post('/admin/attendance/exports', { from: '2026-12-01', to: '2026-12-15', format: 'XLSX' }))).status).toBe(400);
  });
  it('corrections: no future day, nobody approves their own; approval applies the day', async () => {
    caller = { tenantId: 'ten_nova', userId: field };
    const future = await fail(
      api.post('/admin/attendance/corrections', { date: '2026-12-20', kind: 'MISSED_CHECK_OUT', reasonCode: 'FORGOT_CHECK_OUT', requestedCheckOutAt: '2026-12-20T13:00:00.000Z' }),
    );
    expect(future.status).toBe(400);
    caller = { tenantId: 'ten_nova', userId: admin };
    const waiting = new Set((await get(`/admin/attendance/corrections?status=PENDING&userId=${field}&pageSize=100`, z.array(S.correctionRowSchema))).map((r) => r.date));
    caller = { tenantId: 'ten_nova', userId: field };
    const date = ['2026-12-15', '2026-12-14', '2026-12-12', '2026-12-11', '2026-12-10'].find((d) => !waiting.has(d))!;
    const row = await post('/admin/attendance/corrections', { date, kind: 'MISSED_CHECK_OUT', reasonCode: 'FORGOT_CHECK_OUT', requestedCheckOutAt: `${date}T13:00:00.000Z` }, S.correctionRowSchema);
    expect(row.status).toBe('PENDING');
    caller = { tenantId: 'ten_nova', userId: admin };
    const decided = await post(`/admin/attendance/corrections/${row.id}/decision`, { decision: 'APPROVE', version: row.version }, S.correctionRowSchema);
    expect(decided.status).toBe('APPROVED');
    const reject = await fail(api.post(`/admin/attendance/corrections/${row.id}/decision`, { decision: 'REJECT', version: decided.version }));
    expect(reject.status).toBeGreaterThanOrEqual(400);
  });
});

describe('leave (§4)', () => {
  it('a request holds the balance; overlapping requests are refused; approval uses it', async () => {
    caller = { tenantId: 'ten_nova', userId: field };
    const bal = await get(`/admin/leave/balances?userId=${field}&year=2026&pageSize=50`, z.array(S.leaveBalanceSchema));
    const type = bal.find((b) => b.available >= 1)!;
    const req = await post('/admin/leave/requests', { typeCode: type.typeCode, fromDate: '2026-12-28', toDate: '2026-12-28', reason: 'family' }, S.leaveRequestSchema);
    expect(req.status).toBe('PENDING');
    const after = (await get(`/admin/leave/balances?userId=${field}&year=2026&typeCode=${type.typeCode}`, z.array(S.leaveBalanceSchema)))[0];
    expect(after.pending).toBe(type.pending + req.days);
    const overlap = await fail(api.post('/admin/leave/requests', { typeCode: type.typeCode, fromDate: '2026-12-28', toDate: '2026-12-29', reason: 'again' }));
    expect(overlap.status).toBeGreaterThanOrEqual(400);
    caller = { tenantId: 'ten_nova', userId: admin };
    const ok = await post(`/admin/leave/requests/${req.id}/decision`, { decision: 'APPROVE', version: req.version }, S.leaveRequestSchema);
    expect(ok.status).toBe('APPROVED');
    const ledger = await get(`/admin/leave/ledger?userId=${field}&typeCode=${type.typeCode}&year=2026`, z.array(S.ledgerEntrySchema));
    expect(ledger.some((l) => l.kind === 'USE' && l.requestId === req.id)).toBe(true);
  });
  it('§13.L1 January in December: the days still to be added count (expected, parts); a year that gets none by itself is YEAR_NOT_OPENED', async () => {
    caller = { tenantId: 'ten_nova', userId: field };
    // 2027-01-04 is a Monday; CASUAL accrues 1 day a month (seed), so one day of January is expected
    const pv = S.leavePreviewSchema.parse((await api.get('/admin/leave/preview?typeCode=CASUAL&fromDate=2027-01-04&toDate=2027-01-04')).data);
    expect(pv).toMatchObject({ days: 1, available: 1, afterApproval: 0, expected: true });
    expect(pv.parts).toEqual([{ year: 2027, requested: 1, posted: 0, accrual: 1, carryForward: 0, available: 1 }]);
    const req = await post('/admin/leave/requests', { typeCode: 'CASUAL', fromDate: '2027-01-04', toDate: '2027-01-04', reason: 'new year' }, S.leaveRequestSchema);
    expect(req.balance).toMatchObject({ expected: true, parts: [expect.objectContaining({ year: 2027, accrual: 1 })] });
    // two leave years ahead nothing is added by itself
    const later = await fail(api.post('/admin/leave/requests', { typeCode: 'CASUAL', fromDate: '2028-01-04', toDate: '2028-01-04', reason: 'x' }));
    expect(later.details).toMatchObject({ reason: 'YEAR_NOT_OPENED', year: 2028, available: 0 });
    const two = await fail(api.post('/admin/leave/requests', { typeCode: 'CASUAL', fromDate: '2027-01-05', toDate: '2027-01-06', reason: 'more' }));
    expect(two.status).toBe(409);
    expect(two.details).toMatchObject({ requested: 2, year: 2027, expected: true });
  });
  it('§13.L1 (server 29dd712, 82ebd02) a request over two leave years: parts for each year, the short one refused, the start month named', async () => {
    caller = { tenantId: 'ten_nova', userId: field };
    // 2026-12-31 (Thu) and 2027-01-01 (Fri): one day in each year
    const pv = S.leavePreviewSchema.parse((await api.get('/admin/leave/preview?typeCode=CASUAL&fromDate=2026-12-31&toDate=2027-01-01')).data);
    expect(pv.parts?.map((x) => [x.year, x.requested])).toEqual([
      [2026, 1],
      [2027, 1],
    ]);
    const bal = await get(`/admin/leave/balances?userId=${field}&year=2026&pageSize=50`, z.array(S.leaveBalanceSchema));
    expect(bal.every((b) => b.yearStartMonth === 1)).toBe(true);
    // UNPAID-like types aside, a year without days (2028) inside a two-year request is refused with that year
    const refused = await fail(api.post('/admin/leave/requests', { typeCode: 'CASUAL', fromDate: '2027-12-31', toDate: '2028-01-03', reason: 'x' }));
    expect(refused.details).toMatchObject({ year: 2028, yearStartMonth: 1, reason: 'YEAR_NOT_OPENED' });
    expect((refused.details as { parts: unknown[] }).parts).toHaveLength(2);
  });
  it('half days as the server reads them: afternoon start (fromHalf SECOND) or morning end (toHalf FIRST); a morning and an afternoon request do not overlap, a full day on top does', async () => {
    caller = { tenantId: 'ten_nova', userId: field };
    const bal = await get(`/admin/leave/balances?userId=${field}&year=2026&pageSize=50`, z.array(S.leaveBalanceSchema));
    const type = bal.find((b) => b.available >= 1.5)?.typeCode ?? bal[0].typeCode;
    const days = async (q: string) => ((await api.get(`/admin/leave/preview?typeCode=${type}&${q}`)).data as { days: number; dayList: { date: string; amount: number }[] }).days;
    // 2026-12-30 is a Wednesday, the 31st a Thursday
    expect(await days('fromDate=2026-12-30&toDate=2026-12-30&fromHalf=FIRST')).toBe(1);
    expect(await days('fromDate=2026-12-30&toDate=2026-12-30&toHalf=FIRST')).toBe(0.5);
    expect(await days('fromDate=2026-12-30&toDate=2026-12-30&fromHalf=SECOND')).toBe(0.5);
    expect(await days('fromDate=2026-12-30&toDate=2026-12-31&fromHalf=SECOND&toHalf=FIRST')).toBe(1);
    expect(await days('fromDate=2026-12-30&toDate=2026-12-31&toHalf=SECOND')).toBe(2);
    const morning = await post('/admin/leave/requests', { typeCode: type, fromDate: '2026-12-30', toDate: '2026-12-30', toHalf: 'FIRST', reason: 'doctor' }, S.leaveRequestSchema);
    expect(morning.days).toBe(0.5);
    const afternoon = await post('/admin/leave/requests', { typeCode: type, fromDate: '2026-12-30', toDate: '2026-12-30', fromHalf: 'SECOND', reason: 'bank' }, S.leaveRequestSchema);
    expect(afternoon.days).toBe(0.5);
    // Server rule (leave.service, beatplan_back 3480b87): never the same half of a day twice; the clash names the day and part.
    const third = await fail(api.post('/admin/leave/requests', { typeCode: type, fromDate: '2026-12-30', toDate: '2026-12-30', reason: 'again' }));
    // the full day meets the oldest request first (both were made in the same millisecond here, so either half): the
    // clash names that request and its half
    expect([third.status, third.details?.reason]).toEqual([409, 'OVERLAPPING_LEAVE']);
    const half = third.details?.part === 'MORNING' ? { id: morning.id, word: 'morning' } : { id: afternoon.id, word: 'afternoon' };
    expect(third.details).toMatchObject({ requestId: half.id, date: '2026-12-30' });
    expect(third.message).toBe(`You already have leave for the ${half.word} of 2026-12-30`);
    caller = { tenantId: 'ten_nova', userId: admin };
  });
  it('the same half of a day twice is refused with the day and the half (beatplan_back 3480b87); the other half stays possible', async () => {
    caller = { tenantId: 'ten_nova', userId: field };
    // UNPAID has no balance check, so the test does not depend on what the other tests used. 2026-12-29 is a Tuesday.
    const morning = await post('/admin/leave/requests', { typeCode: 'UNPAID', fromDate: '2026-12-29', toDate: '2026-12-29', toHalf: 'FIRST', reason: 'doctor' }, S.leaveRequestSchema);
    const again = await fail(api.post('/admin/leave/requests', { typeCode: 'UNPAID', fromDate: '2026-12-29', toDate: '2026-12-29', toHalf: 'FIRST', reason: 'twice' }));
    expect([again.status, again.code, again.message]).toEqual([409, 'CONFLICT', 'You already have leave for the morning of 2026-12-29']);
    expect(again.details).toEqual({ reason: 'OVERLAPPING_LEAVE', requestId: morning.id, date: '2026-12-29', part: 'MORNING' });
    // A leave from the 28th until noon on the 29th covers the 29th's morning too
    const across = await fail(api.post('/admin/leave/requests', { typeCode: 'UNPAID', fromDate: '2026-12-28', toDate: '2026-12-29', toHalf: 'FIRST', reason: 'trip' }));
    expect(across.details).toMatchObject({ date: '2026-12-29', part: 'MORNING' });
    const afternoon = await post('/admin/leave/requests', { typeCode: 'UNPAID', fromDate: '2026-12-29', toDate: '2026-12-29', fromHalf: 'SECOND', reason: 'bank' }, S.leaveRequestSchema);
    expect(afternoon.days).toBe(0.5);
    caller = { tenantId: 'ten_nova', userId: admin };
  });
  it('the Org Admin holds leave.balance.manage (seeded since §11.3)', () => {
    expect(authzOf('ten_nova', admin).permissions).toContain('leave.balance.manage');
  });
});

describe('tracking (§5)', () => {
  it('live positions, a timeline and compliance parse; each view is audited', async () => {
    const live = await get('/admin/tracking/live', z.array(S.livePositionSchema));
    expect(live.length).toBeGreaterThan(0);
    const who = live.find((p) => p.lat !== null) ?? live[0];
    const tl = await get(`/admin/tracking/timeline?userId=${who.userId}&date=${TODAY}`, S.timelineSchema);
    expect(tl.userId).toBe(who.userId);
    await get('/admin/tracking/compliance?pageSize=50', z.array(S.complianceRowSchema));
    const alerts = await get('/admin/tracking/alerts?pageSize=100', z.array(S.trackingAlertSchema));
    expect(alerts.every((a) => a.open === (a.endedAt === null))).toBe(true);
    await get(`/admin/tracking/geofence-events?userId=${who.userId}&pageSize=50`, z.array(S.geofenceEventRowSchema));
    const audit = await get('/admin/tracking/access-audit?pageSize=50', z.array(S.accessAuditSchema));
    // §11.5: the live map read covers every person it showed.
    expect(audit.find((a) => a.kind === 'LIVE_VIEW')?.subjects).toBe(live.length);
    expect(audit.map((a) => a.kind)).toEqual(expect.arrayContaining(['LIVE_VIEW', 'TIMELINE_VIEW']));
  });
});

describe('visits (§6)', () => {
  it('list, summary and a detail with the trail parse', async () => {
    const rows = await get(`/admin/visits?date=${TODAY}&pageSize=100`, z.array(S.visitRowSchema));
    const sum = await get(`/admin/visits/summary?date=${TODAY}`, S.visitSummarySchema);
    expect(sum.planned + sum.unplanned).toBeGreaterThanOrEqual(rows.length > 0 ? 1 : 0);
    if (rows.length) {
      const d = await get(`/admin/visits/${rows[0].id}`, S.visitDetailSchema);
      expect(d.id).toBe(rows[0].id);
      // §11.6: each detail read is audited as VISIT_DETAIL.
      const audit = await get('/admin/tracking/access-audit?pageSize=50', z.array(S.accessAuditSchema));
      expect(audit.some((x) => x.kind === 'VISIT_DETAIL')).toBe(true);
    }
  });

  it('P11-K75: moved is always on a row; a rejected unplanned visit is counted in rejected and in no other count', async () => {
    const rows = await get(`/admin/visits?date=${TODAY}&pageSize=200`, z.array(S.visitRowSchema));
    expect(rows.every((r) => typeof r.moved === 'boolean')).toBe(true);
    const before = await get(`/admin/visits/summary?date=${TODAY}`, S.visitSummarySchema);
    const v = mockFieldworkState().tenants.ten_nova!.visits.find((x) => x.date === TODAY && x.source === 'UNPLANNED' && !x.flags.includes('UNPLANNED_REJECTED'));
    expect(v).toBeDefined();
    if (!v) return;
    v.flags.push('UNPLANNED_REJECTED');
    try {
      const after = await get(`/admin/visits/summary?date=${TODAY}`, S.visitSummarySchema);
      expect(after.rejected).toBe((before.rejected ?? 0) + 1);
      expect(after.unplanned).toBe(before.unplanned - 1);
      // as the server counts (visitsOfDay): in none of the figures; only its state still lists it
      const figures = (x: typeof after) => x.completed + x.inProgress + x.missed + x.pending;
      expect(figures(after)).toBe(figures(before) - 1);
      const states = (x: typeof after) => x.byStatus.reduce((a, b) => a + b.count, 0);
      expect(states(after)).toBe(states(before));
    } finally {
      v.flags.splice(v.flags.indexOf('UNPLANNED_REJECTED'), 1);
    }
  });
});

describe('§11.8 final backend shapes (visits without a position, field-work start on the timeline)', () => {
  it('a check-in without a position: radiusResult NO_FIX, flag NO_FIX, noFixReason on row and detail; ?flag=NO_FIX filters', async () => {
    const all = await get(`/admin/visits?date=${TODAY}&pageSize=200`, z.array(S.visitRowSchema));
    const noFix = await get(`/admin/visits?date=${TODAY}&flag=NO_FIX&pageSize=200`, z.array(S.visitRowSchema));
    expect(noFix.length).toBeGreaterThan(0);
    expect(noFix.every((r) => r.flags.includes('NO_FIX') && r.radiusResult === 'NO_FIX' && r.checkInDistanceM === null)).toBe(true);
    expect(
      all
        .filter((r) => r.flags.includes('NO_FIX'))
        .map((r) => r.id)
        .sort(),
    ).toEqual(noFix.map((r) => r.id).sort());
    // every row carries the field (null when the visit had a position, or an older build sent no reason)
    expect(all.every((r) => 'noFixReason' in r)).toBe(true);
    expect(all.filter((r) => r.radiusResult !== 'NO_FIX').every((r) => r.noFixReason === null)).toBe(true);
    expect(noFix.some((r) => r.noFixReason === 'PERMISSION_DENIED')).toBe(true);
    const d = await get(`/admin/visits/${noFix[0].id}`, S.visitDetailSchema);
    expect([d.radiusResult, d.noFixReason]).toEqual(['NO_FIX', noFix[0].noFixReason]);
  });
  it('the GPS timeline attendance block carries fieldWorkStartedAt (always sent, null without a start)', async () => {
    const live = await get('/admin/tracking/live', z.array(S.livePositionSchema));
    const tl = await get(`/admin/tracking/timeline?userId=${live[0].userId}&date=${TODAY}`, S.timelineSchema);
    if (tl.attendance) expect(tl.attendance).toHaveProperty('fieldWorkStartedAt');
  });
});

describe('tasks (§7)', () => {
  it('assigns to people in one batch; execution steps belong to the assignee on the phone', async () => {
    const categoryCode = (await firstCode('task_category'))!;
    const res = await post('/admin/tasks', { title: 'Check display', categoryCode, dueAt: '2026-12-17T12:00:00.000Z', assignees: { userIds: [field, admin] } }, S.taskCreateResultSchema);
    expect(res.tasks).toHaveLength(2);
    expect(new Set(res.tasks.map((x) => x.batchId)).size).toBe(1);
    const other = res.tasks.find((x) => x.assignee?.id === field)!;
    const d = await get(`/admin/tasks/${other.id}`, S.taskDetailSchema);
    // The web user is not the assignee: accept / start / submit are not offered; cancel (creator) and §11.13 escalate
    // (task.record.escalate in scope) are.
    expect(d.actions.map((a) => a.action)).toEqual(['cancel', 'escalate']);
    const e = await fail(api.post(`/admin/tasks/${d.id}/transitions`, { action: 'accept', version: d.version }));
    expect(e.status).toBe(403);
    // §11.7: comments answer the TaskRow; the history entry has kind COMMENT and no action.
    const commented = await post(`/admin/tasks/${d.id}/comments`, { body: 'Please add a photo' }, S.taskRowSchema);
    expect(commented.commentCount).toBe(d.commentCount + 1);
    const after = await get(`/admin/tasks/${d.id}`, S.taskDetailSchema);
    expect(after.history.at(-1)).toMatchObject({ kind: 'COMMENT', action: null, comment: 'Please add a photo', actorUserId: admin });
    expect(after.history[0]).toMatchObject({ kind: 'CREATED' });
    // A stale version is refused with the current one.
    const stale = await fail(api.patch(`/admin/tasks/${d.id}`, { version: d.version - 1, title: 'x' }));
    expect(stale).toMatchObject({ status: 409, code: 'CONFLICT', details: { reason: 'VERSION_CONFLICT', currentVersion: d.version } });
  });
  it('§11.13 escalate: comment required, same state, one level per escalation, 409 NO_ESCALATION_TARGET at the top', async () => {
    const categoryCode = (await firstCode('task_category'))!;
    const mk = async (userId: string) => {
      const res = await post('/admin/tasks', { title: 'Escalate me', categoryCode, dueAt: '2026-12-17T12:00:00.000Z', assignees: { userIds: [userId] } }, S.taskCreateResultSchema);
      return get(`/admin/tasks/${res.tasks[0].id}`, S.taskDetailSchema);
    };
    const esc = (d: { id: string; version: number }, comment?: string) => api.post(`/admin/tasks/${d.id}/transitions`, { action: 'escalate', version: d.version, ...(comment ? { comment } : {}) });
    // A field person's task: the org admin holds task.record.escalate in scope, but nobody is above the admin.
    const a = await mk(field);
    expect(a.actions.find((x) => x.action === 'escalate')).toMatchObject({ reasonRequired: true, to: a.status });
    expect(await fail(esc(a))).toMatchObject({ status: 400 });
    expect(await fail(esc(a, 'Customer wants a manager'))).toMatchObject({ status: 409, code: 'CONFLICT', details: { reason: 'NO_ESCALATION_TARGET', level: 0 } });
  });
  it('the task and claim workflow states come from the published workflows (§11.7 / §11.8)', async () => {
    const tasks = await get('/admin/tasks/states', z.array(S.workflowStateSchema));
    expect(tasks.find((x) => x.initial)?.code).toBe('OPEN');
    expect(
      tasks
        .filter((x) => x.terminal)
        .map((x) => x.category)
        .sort(),
    ).toEqual(['CANCELLED', 'DONE']);
    const claims = await get('/admin/expense-claims/states', z.array(S.workflowStateSchema));
    expect(claims.map((x) => x.code)).toContain('SUBMITTED');
  });
});
async function firstCode(list: string) {
  return mockMasterValues('ten_nova', list)[0]?.code;
}

describe('expenses (§8)', () => {
  it('claims parse; approving with an item adjustment needs a comment and lowers the approved amount', async () => {
    const claims = await get('/admin/expense-claims?pageSize=50', z.array(S.claimRowSchema));
    const c = claims.find((x) => x.userId !== admin && x.statusCategory === 'IN_PROGRESS') ?? claims.find((x) => x.userId !== admin);
    expect(c).toBeTruthy();
    const d = await get(`/admin/expense-claims/${c!.id}`, S.claimDetailSchema);
    const approve = d.actions.find((a) => a.action === 'approve');
    if (!approve) return;
    const item = d.items[0];
    const next = await post(
      `/admin/expense-claims/${d.id}/transitions`,
      { action: 'approve', version: d.version, comment: 'capped', itemAdjustments: [{ itemId: item.id, approvedAmount: Math.floor(item.amount / 2) }] },
      S.claimDetailSchema,
    );
    expect(next.approvedAmount).toBeLessThan(d.totalAmount);
  });
  it('claim numbers read CLM-YYYY-NNNNN; history rows carry kind and actor; exports are CSV only (XLSX → NOT_SUPPORTED)', async () => {
    const claims = await get('/admin/expense-claims?pageSize=50', z.array(S.claimRowSchema));
    expect(claims.every((x) => /^CLM-\d{4}-\d{5}$/.test(x.number))).toBe(true);
    const submitted = claims.find((x) => x.submittedAt);
    if (submitted) {
      const d = await get(`/admin/expense-claims/${submitted.id}`, S.claimDetailSchema);
      expect(d.history[0]).toMatchObject({ kind: 'TRANSITION', action: 'submit', toState: 'SUBMITTED' });
    }
    const x = await fail(api.post('/admin/expense-exports', { from: '2026-11-01', to: TODAY, format: 'XLSX', profile: 'PAYROLL', markExported: false }));
    expect(x).toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
    expect(JSON.stringify(x.details)).toContain('NOT_SUPPORTED');
    const row = await post('/admin/expense-exports', { from: '2026-11-01', to: TODAY, format: 'CSV', profile: 'PAYROLL', markExported: false }, S.expenseExportRowSchema);
    expect(row).toMatchObject({ profile: 'PAYROLL', format: 'CSV', markExported: false, createdBy: { id: admin } });
    const list = await get('/admin/expense-exports', z.array(S.expenseExportRowSchema));
    expect(list[0].id).toBe(row.id);
  });
  it('policies: create, update, deactivate', async () => {
    const p = await post(
      '/admin/expense-policies',
      { code: 'TEST_CAP', name: 'Test cap', typeCode: 'MISC', appliesTo: {}, period: 'PER_DAY', capAmount: 500, effectiveFrom: TODAY },
      S.expensePolicySchema,
    );
    const u = (await api.patch(`/admin/expense-policies/${p.id}`, { version: p.version, capAmount: 600 })).data as { capAmount: number; version: number };
    expect(u.capAmount).toBe(600);
    const off = await post(`/admin/expense-policies/${p.id}/deactivate`, { version: u.version }, S.expensePolicySchema);
    expect(off.active).toBe(false);
  });
});

describe('team live (§10.1) and files (§1)', () => {
  it('the tree parses; a selfie downloads through a short-lived link', async () => {
    const tree = await get('/admin/team/live?depth=3', S.teamLiveSchema);
    expect(tree.root.id).toBe(admin);
    expect(tree.people.every((p) => p.depth >= 1 && p.depth <= 3)).toBe(true);
    const rows = await get(`/admin/attendance/register?from=2026-12-01&to=2026-12-15&pageSize=10`, z.array(S.registerRowSchema));
    const day = rows.flatMap((r) => r.days).find((d) => d.dayId && (d.statusCode === 'PRESENT' || d.statusCode === 'LATE'));
    if (!day) return;
    const detail = await get(`/admin/attendance/days/${day.dayId}`, S.attendanceDayDetailSchema);
    if (!detail.selfie) return;
    const meta = await get(`/files/${detail.selfie.id}`, S.fileMetaSchema);
    expect(meta.purpose).toBe('ATTENDANCE_SELFIE');
    const ticket = await post(`/files/${detail.selfie.id}/presign-download`, {}, S.downloadTicketSchema);
    expect(ticket.url).toMatch(/^data:/);
  });
});

describe('carry-forward reassignment (§9)', () => {
  it('only waiting records can be reassigned (409 NOT_WAITING)', async () => {
    const e = await fail(api.post('/admin/carry-forwards/missing/reassign', { userId: field, reason: 'x' }));
    expect(e.status).toBe(404);
    const waiting = await get('/admin/carry-forwards?waiting=true&pageSize=50', z.array(carryRecordSchema));
    if (!waiting.length) return;
    const r = waiting[0];
    const other = getWs('ten_nova').employees.find((x) => x.id !== r.newUserId && x.id !== admin)!.id;
    const next = await post(`/admin/carry-forwards/${r.id}/reassign`, { userId: other, date: r.newDate < TODAY ? TODAY : r.newDate, reason: 'covering' }, carryRecordSchema);
    expect(next.newUserId).toBe(other);
    const again = await fail(api.post(`/admin/carry-forwards/${r.id}/reassign`, { userId: other, reason: 'again' }));
    expect(again).toMatchObject({ status: 409, details: { reason: 'NOT_WAITING' } });
    const same = await fail(api.post(`/admin/carry-forwards/${next.id}/reassign`, { userId: other, reason: 'same' }));
    expect(same.status).toBe(400);
    expect(JSON.stringify(same.details)).toContain('SAME_USER');
    const past = await fail(api.post(`/admin/carry-forwards/${next.id}/reassign`, { userId: r.newUserId, date: '2026-12-01', reason: 'past' }));
    expect(JSON.stringify(past.details)).toContain('PAST_DAY');
  });
});

/** Phase 10 §8.1: web uploads (presign → PUT → complete) on the mock, same rules as the files service. */
describe('file uploads (Phase 10 §8.1)', () => {
  const sha = 'a'.repeat(64);
  const ticketSchema = z.object({ fileId: z.string(), method: z.literal('PUT'), url: z.string(), headers: z.record(z.string(), z.string()), maxBytes: z.number(), status: z.string() });
  it('lists the purposes; a FORM_FILE upload goes PENDING_UPLOAD → READY and downloads', async () => {
    const purposes = (await api.get('/files/purposes')).data as { key: string; allowedMime: string[]; maxBytes: number; systemOnly: boolean }[];
    const form = purposes.find((p) => p.key === 'FORM_FILE');
    expect(form?.allowedMime).toContain('application/pdf');
    expect(purposes.find((p) => p.key === 'EXPORT')?.systemOnly).toBe(true);
    const tk = await post('/files/presign-upload', { purpose: 'FORM_FILE', mime: 'image/png', sizeBytes: 10, sha256: sha, fileName: 'sign.png' }, ticketSchema);
    expect(tk).toMatchObject({ method: 'PUT', status: 'PENDING_UPLOAD', maxBytes: form!.maxBytes, headers: { 'Content-Type': 'image/png' } });
    expect(tk.url).toBe(`mock://files/blob/${tk.fileId}`);
    expect((await fail(api.post(`/files/${tk.fileId}/complete`, { sha256: sha }))).details).toMatchObject({ reason: 'NOT_UPLOADED' });
    await api.put(`/files/blob/${tk.fileId}`, { sizeBytes: 10, mime: 'image/png', dataUrl: 'data:image/png;base64,AAAA' });
    const meta = await post(`/files/${tk.fileId}/complete`, { sha256: sha }, S.fileMetaSchema);
    expect(meta).toMatchObject({ id: tk.fileId, status: 'READY', purpose: 'FORM_FILE', fileName: 'sign.png' });
    expect((await get(`/files/${tk.fileId}`, S.fileMetaSchema)).status).toBe('READY');
    expect((await post(`/files/${tk.fileId}/presign-download`, {}, S.downloadTicketSchema)).url).toBe('data:image/png;base64,AAAA');
  });
  it('refuses a type or size the purpose does not allow, a system-only purpose, and a wrong hash', async () => {
    expect((await fail(api.post('/files/presign-upload', { purpose: 'FORM_FILE', mime: 'video/mp4', sizeBytes: 10, sha256: sha }))).details).toMatchObject([{ path: 'mime', code: 'NOT_ALLOWED' }]);
    expect((await fail(api.post('/files/presign-upload', { purpose: 'FORM_FILE', mime: 'image/png', sizeBytes: 21 * 1024 * 1024, sha256: sha }))).details).toMatchObject([
      { path: 'sizeBytes', code: 'TOO_LARGE' },
    ]);
    expect((await fail(api.post('/files/presign-upload', { purpose: 'EXPORT', mime: 'text/csv', sizeBytes: 10, sha256: sha }))).details).toMatchObject([{ path: 'purpose', code: 'NOT_ALLOWED' }]);
    const tk = await post('/files/presign-upload', { purpose: 'FORM_FILE', mime: 'application/pdf', sizeBytes: 10, sha256: sha }, ticketSchema);
    await api.put(`/files/blob/${tk.fileId}`, { sizeBytes: 10, mime: 'application/pdf' });
    expect((await post(`/files/${tk.fileId}/complete`, { sha256: 'b'.repeat(64) }, S.fileMetaSchema)).status).toBe('REJECTED');
  });
});

describe('Phase 10 §11.4 field-work fields on the mock', () => {
  it('register days and the day detail carry fieldWorkStartedAt with its FIELD_WORK_STARTED event; compliance carries droppedOnDevice / providers', async () => {
    const rows = await get(`/admin/attendance/register?from=2026-12-01&to=2026-12-15&pageSize=50`, z.array(S.registerRowSchema));
    const day = rows.flatMap((r) => r.days).find((d) => d.fieldWorkStartedAt && d.dayId);
    expect(day).toBeTruthy();
    const detail = await get(`/admin/attendance/days/${day!.dayId}`, S.attendanceDayDetailSchema);
    expect(detail.day.fieldWorkStartedAt).toBe(day!.fieldWorkStartedAt);
    expect(detail.events.map((e) => e.kind)).toContain('FIELD_WORK_STARTED');
    const comp = await get('/admin/tracking/compliance?date=2026-12-10&pageSize=200', z.array(S.complianceRowSchema));
    expect(comp.every((r) => typeof r.droppedOnDevice === 'number' && Array.isArray(r.providers))).toBe(true);
  });
});

describe('notification open (Phase 10 §11.5)', () => {
  it('GET /me/notifications/:id returns my notification and marks it read once; unknown → 404, bad id → 400', async () => {
    const list = await get('/me/notifications?status=all&limit=50', z.array(S.notificationItemSchema));
    const n = list[0];
    const opened = await get(`/me/notifications/${n.id}`, S.notificationItemSchema);
    expect(opened.id).toBe(n.id);
    expect(opened.readAt).toBeTruthy();
    expect((await get(`/me/notifications/${n.id}`, S.notificationItemSchema)).readAt).toBe(opened.readAt);
    expect((await fail(api.get('/me/notifications/00000000-0000-4000-8000-000000000000'))).status).toBe(404);
    expect((await fail(api.get('/me/notifications/nope'))).status).toBe(400);
  });
});

describe('Phase 11 §13.B1 in the mock (beatplan_back faa4eb9)', () => {
  it('the three new notices are in the catalogue without a link; the sample organization’s policy editors got the productive-rule notice once', async () => {
    const tpls = await get('/admin/notifications/templates?channel=IN_APP&locale=en', z.array(S.adminTemplateSchema));
    const byKey = Object.fromEntries(tpls.map((x) => [x.templateKey, x]));
    expect(byKey['export.ready']).toMatchObject({ subject: 'Export ready', body: 'Your export {{report}} is ready' });
    expect(byKey['export.failed']).toMatchObject({ subject: 'Export not created' });
    expect(byKey['policy.productive_rule_option']?.body).toContain('{{term.visit}}');
    const list = await get('/me/notifications?status=all&limit=50', z.array(S.notificationItemSchema));
    const notice = list.filter((n) => n.templateKey === 'policy.productive_rule_option');
    expect(notice).toHaveLength(1);
    expect(notice[0].link).toBeNull();
    expect(notice[0].title).toBe('New rule for productive visits');
    expect(notice[0].body).not.toContain('{{');
    caller = { tenantId: 'ten_nova', userId: field };
    const mine = await get('/me/notifications?status=all&limit=50', z.array(S.notificationItemSchema));
    expect(mine.some((n) => n.templateKey === 'policy.productive_rule_option')).toBe(false);
  });
  it('an organization that existed before keeps OUTCOME; the platform default for new organizations is the guide’s rule', async () => {
    const pol = (await api.get('/admin/policies')).data as {
      values?: Record<string, unknown>;
      policy?: Record<string, unknown>;
      effective: Record<string, unknown>;
      fields: { path: string; default: unknown; options?: string[] }[];
    };
    const field = pol.fields.find((f) => f.path === 'visit.productiveRule')!;
    expect(field.default).toBe('OUTCOME_OR_FORM_OR_TASK');
    expect(field.options).toEqual(['OUTCOME', 'OUTCOME_OR_FORM', 'OUTCOME_OR_TASK', 'OUTCOME_OR_FORM_OR_TASK']);
    expect(JSON.stringify(pol.effective)).toContain('"productiveRule":"OUTCOME"');
    expect(pol.fields.filter((f) => f.path.startsWith('targets.')).map((f) => [f.path, f.default])).toEqual([
      ['targets.shortfallNotify', true],
      ['targets.shortfallPoints', 20],
      ['targets.shortfallFromElapsedPct', 50],
    ]);
  });
});

/** Server branch phase-11-back-three-join: the rules the web relies on. */
describe('whose work it is, own corrections, older visit states', () => {
  const OTHER = '00000000-0000-4000-8000-000000000001';
  const state = async () => {
    await api.get('/admin/visits/states'); // fills the sample state
    return mockFieldworkState().tenants.ten_nova!;
  };
  it('P11-C82: a file or a comment of somebody else is refused and nothing is stored; of the person signed in it is taken', async () => {
    const file = { purpose: 'FORM_FILE', mime: 'image/png', sizeBytes: 10, sha256: 'a'.repeat(64) };
    expect(await fail(api.post('/files/presign-upload', { ...file, forUserId: OTHER }))).toMatchObject({ code: 'PERSON_MISMATCH', status: 409 });
    expect((await api.post('/files/presign-upload', { ...file, forUserId: admin })).data).toMatchObject({ status: 'PENDING_UPLOAD' });
    const task = (await state()).tasks[0];
    const before = task.comments;
    expect(await fail(api.post(`/admin/tasks/${task.id}/comments`, { body: 'Hello', forUserId: OTHER }))).toMatchObject({ code: 'PERSON_MISMATCH' });
    expect(task.comments).toBe(before);
    await api.post(`/admin/tasks/${task.id}/comments`, { body: 'Hello', forUserId: admin });
    expect(task.comments).toBe(before + 1);
  });

  it('P11-B212: who may only ask for corrections sees the own ones; the id of anybody else is refused', async () => {
    caller = { ...caller, userId: field };
    const team = ['att.correction.approve', 'att.record.view'];
    const rbac = mockRbacState().tenants.ten_nova!;
    const before = rbac.inactiveGenerated;
    rbac.inactiveGenerated = [...(before ?? []), ...team];
    onTestFinished(() => void (rbac.inactiveGenerated = before));
    expect(authzOf('ten_nova', field).permissions).toContain('att.correction.request');
    const own = await get('/admin/attendance/corrections?pageSize=100', z.array(S.correctionRowSchema));
    expect(own.length).toBeGreaterThan(0);
    expect(new Set(own.map((r) => r.userId))).toEqual(new Set([field]));
    expect(await get(`/admin/attendance/corrections?userId=${field}&pageSize=100`, z.array(S.correctionRowSchema))).toEqual(own);
    expect(await fail(api.get(`/admin/attendance/corrections?userId=${admin}`))).toMatchObject({ code: 'FORBIDDEN', details: { anyOf: team } });
  });

  it('P11-C78: a state of an older workflow version is named after the published ones while a visit has it', async () => {
    const states = () => get('/admin/visits/states', z.array(S.visitStateSchema));
    expect((await states()).map((x) => x.code)).not.toContain('FINISHED');
    const visit = (await state()).visits.find((v) => v.status === 'COMPLETED')!;
    visit.status = 'FINISHED';
    const all = await states();
    expect(all.at(-1)).toMatchObject({ code: 'FINISHED', category: 'DONE', initial: false });
    expect(all.filter((x) => x.initial)).toHaveLength(1);
    const rows = await get(`/admin/visits?date=${visit.date}&status=FINISHED`, z.array(S.visitRowSchema));
    expect(rows.map((r) => r.id)).toEqual([visit.id]);
  });
});
