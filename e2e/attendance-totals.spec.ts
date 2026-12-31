/**
 * Review H1 #2 (backend 1b2980a): attendance totals count each day once. Against the in-browser mock's seeded week
 * (fieldwork/mock.ts seedTotalsCases): a person late every working day, and a person with half-day leave worked, a day
 * closed under the minimum hours, a full leave day and the weekly off worked. The register row adds up (worked + absent
 * + leave + off = days), a day with two statuses says both in text, and My attendance gives the same sum in words.
 */
import { expect, test, type Page } from './fixtures';
import { actAs, axeScan, dismissToasts, expectScreenReady, orgToday, shiftDay, trackErrors } from './helpers';

type Bp = { tenantApi(m: string, p: string, b?: unknown): Promise<unknown>; actAsUser(id: string): void };
const api = <T>(page: Page, method: string, path: string) => page.evaluate(([m, p]) => (window as unknown as { __bp: Bp }).__bp.tenantApi(m, p), [method, path] as const) as Promise<T>;
interface Day {
  date: string;
  statusCode: string | null;
  statusCodes: string[];
  checkInAt: string | null;
}
interface Row {
  userId: string;
  userName: string;
  days: Day[];
  totals: Record<string, number>;
}

/** The totals of a whole month as the server sends them (the register and My attendance show the month). */
async function monthTotals(page: Page, month: string, userId: string) {
  const end = shiftDay(`${shiftDay(`${month}-28`, 7).slice(0, 7)}-01`, -1);
  return (await api<Row[]>(page, 'GET', `/admin/attendance/register?from=${month}-01&to=${end}&userId=${userId}`))[0].totals;
}

/** The seeded week and its two people, found from the server's own answer. */
async function caseWeek(page: Page) {
  const now = await orgToday(page);
  const rows = await api<Row[]>(page, 'GET', `/admin/attendance/register?from=${shiftDay(now, -29)}&to=${shiftDay(now, -13)}&pageSize=200`);
  const mixed = rows.find((r) => r.days.some((d) => d.checkInAt && d.statusCodes.includes('WEEKLY_OFF')));
  expect(mixed, 'the seeded person who worked a weekly off').toBeTruthy();
  const sunday = mixed!.days.find((d) => d.checkInAt && d.statusCodes.includes('WEEKLY_OFF'))!.date;
  const week = Array.from({ length: 7 }, (_, i) => shiftDay(sunday, i - 6));
  const late = rows.find((r) => week.slice(0, 6).every((date) => r.days.find((d) => d.date === date)?.statusCode === 'LATE'));
  expect(late, 'the seeded person late every working day').toBeTruthy();
  return { week, mixed: mixed!, late: late! };
}

test('register: each day counts once, a two-status day says both, the row adds up', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  await page.goto('/org');
  await expectScreenReady(page);
  const { week, mixed, late } = await caseWeek(page);
  // The week's own totals from the server: late every day = worked 6 although no day is "Present".
  const lateWeek = (await api<Row[]>(page, 'GET', `/admin/attendance/register?from=${week[0]}&to=${week[6]}&userId=${late.userId}`))[0].totals;
  expect([lateWeek.attended, lateWeek.present, lateWeek.late, lateWeek.weeklyOff]).toEqual([6, 0, 6, 1]);
  const mixedWeek = (await api<Row[]>(page, 'GET', `/admin/attendance/register?from=${week[0]}&to=${week[6]}&userId=${mixed.userId}`))[0].totals;
  expect([mixedWeek.attended, mixedWeek.absent, mixedWeek.leave, mixedWeek.halfDayLeave, mixedWeek.workedOnOffDay]).toEqual([5, 1, 1, 1, 1]);

  await page.goto(`/org/attendance?tab=register&date=${week[1]}`);
  await expectScreenReady(page);
  const grid = page.getByTestId('p9-att-grid');
  await page
    .getByRole('searchbox')
    .or(page.getByPlaceholder(/search/i))
    .first()
    .fill(mixed.userName);
  const row = grid.getByRole('row').filter({ has: page.getByRole('rowheader', { name: mixed.userName }) });
  await expect(row).toHaveCount(1);
  const cellOf = (date: string) =>
    row
      .getByRole('gridcell')
      .nth(Number(date.slice(8)) - 1)
      .getByRole('button');
  // Tuesday: worked with a half-day leave; Sunday: the weekly off worked — both codes in the name and on screen.
  await expect(cellOf(week[1])).toHaveAccessibleName(/also Leave/);
  await expect(cellOf(week[1]).getByTestId('p10-att-also')).toBeVisible();
  await expect(cellOf(week[6])).toHaveAccessibleName(/also Weekly off/);
  // Wednesday was closed under the minimum hours: absent, and the early exit is named too.
  await expect(cellOf(week[2])).toHaveAccessibleName(/Absent · also Early exit/);
  const num = async (k: string) => Number((await row.getByTestId(`p9-reg-${k}`).textContent())?.replace(/[^\d]/g, ''));
  // §13.B0: Leave shows the leave in days; a half day without work is ½ there and one day in Days ("incl. N half day").
  const leaveText = (await row.getByTestId('p9-reg-leave').textContent()) ?? '';
  const halves = Number(/incl\. (\d+) half/.exec(leaveText)?.[1] ?? 0);
  const leaveCount = Number.parseFloat(leaveText) + halves / 2;
  // B4b: Absent is shown in days too (a half day ½); the sum counts each absent day once.
  const month = await monthTotals(page, week[1].slice(0, 7), mixed.userId);
  expect(Number.parseFloat((await row.getByTestId('p9-reg-absent').textContent()) ?? '')).toBe(month.absentDays);
  await expect(row.getByTestId('p9-reg-absent-half')).toHaveCount(month.absentDays === month.absent ? 0 : 1);
  expect((await num('worked')) + month.absent + leaveCount + (await num('off'))).toBe(await num('days'));
  await expect(page.getByTestId('p10-att-sum-rule')).toBeVisible();
  await dismissToasts(page);
  expect(await axeScan(page)).toEqual([]);
  expect(errors()).toEqual([]);
});

test('§13.B0 leave in days: the afternoon off without work is ½ with "incl. 1 half day", in the register and My attendance', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  await page.goto('/org');
  await expectScreenReady(page);
  const { week, mixed } = await caseWeek(page);
  // The seeded afternoon off: the Thursday of the week before the case week, not worked.
  const halfOff = shiftDay(week[3], -7);
  const month = halfOff.slice(0, 7);
  const monthEnd = shiftDay(`${shiftDay(`${month}-28`, 7).slice(0, 7)}-01`, -1);
  const server = (await api<Row[]>(page, 'GET', `/admin/attendance/register?from=${month}-01&to=${monthEnd}&userId=${mixed.userId}`))[0].totals;
  expect(server.halfDayLeaveNotWorked).toBeGreaterThanOrEqual(1);
  expect(server.leaveDays).toBe(server.leave - server.halfDayLeaveNotWorked / 2);

  await page.goto(`/org/attendance?tab=register&date=${halfOff}`);
  await expectScreenReady(page);
  await page
    .getByRole('searchbox')
    .or(page.getByPlaceholder(/search/i))
    .first()
    .fill(mixed.userName);
  const grid = page.getByTestId('p9-att-grid');
  const row = grid.getByRole('row').filter({ has: page.getByRole('rowheader', { name: mixed.userName }) });
  await expect(row).toHaveCount(1);
  const halfWord = server.halfDayLeaveNotWorked === 1 ? 'half day' : 'half days';
  await expect(row.getByTestId('p9-reg-leave')).toHaveText(`${server.leaveDays}incl. ${server.halfDayLeaveNotWorked} ${halfWord}`);
  await expect(page.getByTestId('p10-att-sum-rule')).toContainText('a half-day leave without work is ½ there');
  await dismissToasts(page);
  expect(await axeScan(page)).toEqual([]);

  await page.evaluate((id) => (window as unknown as { __bp: Bp }).__bp.actAsUser(id), mixed.userId);
  await page.goto('/me/attendance');
  await expectScreenReady(page);
  await page.getByTestId('p9-my-att-month').fill(month);
  const totals = page.getByTestId('p9-my-att-totals');
  await expect(totals.getByTestId('p9-my-att-leave-half')).toHaveText(`incl. ${server.halfDayLeaveNotWorked} ${halfWord}`);
  await expect(totals.getByTestId('p9-my-att-leave')).toContainText(String(server.leaveDays));
  // The sum in words counts days: the half day is one of the days on leave.
  await expect(totals.getByTestId('p9-my-att-sum')).toContainText(`${server.leave} days on leave`);
  expect(errors()).toEqual([]);
});

test('my attendance: the sum in words adds up and the details explain it', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org');
  await expectScreenReady(page);
  const { week, mixed } = await caseWeek(page);
  const month = await monthTotals(page, week[1].slice(0, 7), mixed.userId);
  await page.evaluate((id) => (window as unknown as { __bp: Bp }).__bp.actAsUser(id), mixed.userId);
  await page.goto('/me/attendance');
  await expectScreenReady(page);
  await page.getByTestId('p9-my-att-month').fill(week[1].slice(0, 7));
  const totals = page.getByTestId('p9-my-att-totals');
  await expect(totals.getByTestId('p9-my-att-sum')).toBeVisible();
  const tile = async (id: string) => Number(((await totals.getByTestId(id).textContent()) ?? '').replace(/[^\d]/g, ''));
  // §13.B0: the leave tile shows days (½ for a half day without work); the sum counts each day once.
  const leaveTile = (await totals.getByTestId('p9-my-att-leave').textContent()) ?? '';
  const l = Number.parseFloat(leaveTile.replace(/^\D+/, '')) + Number(/incl\. (\d+) half/.exec(leaveTile)?.[1] ?? 0) / 2;
  // B4b: the absent tile shows days (a half day ½), the sum counts each absent day once.
  await expect(totals.getByTestId('p9-my-att-absent')).toContainText(String(month.absentDays));
  const [w, o] = [await tile('p9-my-att-attended'), await tile('p9-my-att-off')];
  await expect(totals.getByTestId('p9-my-att-sum')).toContainText(`${month.absent} absent`);
  await expect(totals.getByTestId('p9-my-att-sum')).toContainText(`= ${w + month.absent + l + o} days with a status`);
  await expect(totals.getByTestId('p9-my-att-details')).toContainText(/Worked with half-day leave: [1-9]/);
  await expect(totals.getByTestId('p9-my-att-details')).toContainText(/Worked on a day off: [1-9]/);
  await expect(page.getByRole('cell', { name: /also Leave/ }).first()).toBeVisible();
  await dismissToasts(page);
  expect(await axeScan(page)).toEqual([]);
});
