/**
 * Phase 9 client review (docs/generated/PHASE9_CODE_REVIEW_CLIENTS.md) — web tests for the fixed items:
 * H1 correction times in the organization's time zone, H2 distance-based expense types from master metadata,
 * H4 attendance "Today" paged and filtered on the server, M3 correction reasons / remark rule / work type from masters.
 */
import { enP9 } from '@/i18n/en.p9';
import { CORRECTION_KINDS } from './schemas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { t } from '@/i18n';
import { setServerTimeZone } from '@/lib/time';
import { invalidateStudio } from '@/features/studio/hooks';
import { api, renderScreen, resetApis, stubBrowser } from '@/features/planning/screenStates.helpers';

type Fn = ReturnType<typeof vi.fn<(...a: never[]) => Promise<unknown>>>;
const fw = vi.hoisted(() => ({}) as Record<string, Fn>);

vi.mock('@/hooks', async (orig) => (await import('@/features/planning/screenStates.helpers')).mockHooks(await orig()));
vi.mock('@/features/studio/api', async (orig) => (await import('@/features/planning/screenStates.helpers')).mockStudioApi(await orig()));
vi.mock('@/features/fieldwork/api', async (orig) => {
  const real = (await orig()) as Record<string, Record<string, unknown>>;
  const wrap = (group: string, methods: string[]) => ({ ...real[group], ...Object.fromEntries(methods.map((m) => [m, (...a: never[]) => fw[`${group}.${m}`](...a)])) });
  return { ...real, attendanceApi: wrap('attendanceApi', ['today', 'requestCorrection']), expensesApi: wrap('expensesApi', ['createPolicy']) };
});

const { TodayPanel, CorrectionRequestDialog } = await import('./Attendance');
const { PolicyDialog } = await import('./Expenses');

const mv = (code: string, en: string, metadata: Record<string, unknown> = {}) => ({ id: code, code, labels: { en }, color: null, metadata, parentValueId: null, parentCode: null, sortOrder: 1 });
const MASTERS: Record<string, unknown[]> = {
  expense_type: [mv('TA_DA', 'Travel allowance', { distanceBased: true }), mv('FUEL', 'Fuel', { distanceBased: false }), mv('MEALS', 'Meals', { distanceBased: false })],
  attendance_correction_reason: [mv('FORGOT_CHECK_OUT', 'Forgot to check out', { remarkRequired: false }), mv('OTHER', 'Other', { remarkRequired: true })],
  work_type: [mv('FIELD', 'Field work'), mv('OFFICE', 'Office')],
};
const person = (i: number) => ({ userId: `u${i}`, userName: `Person ${i}`, employeeCode: null, state: 'CHECKED_IN', checkInAt: null, lateMinutes: null, workTypeCode: 'FIELD', flags: [] });
const todayPage = (page: number, state?: string) => ({
  date: '2026-12-21',
  counts: { checkedIn: 240, notCheckedIn: 10, onBreak: 0, checkedOut: 0, onLeave: 0, offDay: 0, late: 0, absent: 0 },
  people: Array.from({ length: state ? 10 : 100 }, (_, i) => person((page - 1) * 100 + i)),
  total: state ? 10 : 250,
  page,
  pageSize: 100,
});

beforeEach(() => {
  stubBrowser();
  resetApis();
  for (const k of Object.keys(fw)) delete fw[k];
  api.masterValues.mockImplementation(((key: string) => Promise.resolve({ values: MASTERS[key] ?? [] })) as never);
});
afterEach(() => {
  invalidateStudio();
  setServerTimeZone(null);
});

describe('H4 attendance Today: paged and filtered on the server', () => {
  it('walks the pages with the pager and sends the state filter to the server', async () => {
    fw['attendanceApi.today'] = vi.fn((q: { page?: number; state?: string }) => Promise.resolve(todayPage(q.page ?? 1, q.state))) as unknown as Fn;
    renderScreen(<TodayPanel />);
    expect(await screen.findByText('Person 0')).toBeInTheDocument();
    expect(fw['attendanceApi.today']).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, pageSize: 100 }));
    expect(screen.getByText(t('p.pager.range', { from: 1, to: 100, total: 250 }))).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: t('p.pager.next') }));
    expect(await screen.findByText('Person 100')).toBeInTheDocument();
    expect(fw['attendanceApi.today']).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }));
    fireEvent.click(screen.getByTestId('p9-att-tile-NOT_STARTED'));
    await waitFor(() => expect(fw['attendanceApi.today']).toHaveBeenLastCalledWith(expect.objectContaining({ state: 'NOT_STARTED', page: 1 })));
  });
  it('labels work types through the work_type master', async () => {
    fw['attendanceApi.today'] = vi.fn(() => Promise.resolve({ ...todayPage(1), people: [person(1)], total: 1 })) as unknown as Fn;
    renderScreen(<TodayPanel />);
    expect(await screen.findByText('Field work')).toBeInTheDocument();
  });
});

describe('H2 expense policy: distance-based types come from master metadata', () => {
  it('offers rate per km for TA_DA (distanceBased) and not for FUEL (metadata false)', async () => {
    renderScreen(<PolicyDialog policy={null} onClose={() => undefined} onDone={() => undefined} />);
    const type = await screen.findByTestId('p9-policy-type');
    await screen.findByRole('option', { name: 'Travel allowance' });
    fireEvent.change(type, { target: { value: 'TA_DA' } });
    expect(await screen.findByLabelText(t('p9.exp.ratePerKm'))).toBeInTheDocument();
    fireEvent.change(type, { target: { value: 'FUEL' } });
    await waitFor(() => expect(screen.queryByLabelText(t('p9.exp.ratePerKm'))).toBeNull());
  });
});

describe('H1 / M3 correction request', () => {
  const open = async () => {
    renderScreen(<CorrectionRequestDialog onClose={() => undefined} onDone={() => undefined} />);
    await screen.findByRole('option', { name: 'Forgot to check out' });
  };
  it('sends the times as instants in the organization time zone, not the browser one', async () => {
    setServerTimeZone('Asia/Kolkata');
    fw['attendanceApi.requestCorrection'] = vi.fn(() => Promise.resolve({})) as unknown as Fn;
    await open();
    fireEvent.change(screen.getByLabelText(new RegExp(`^${t('p9.date')}`)), { target: { value: '2026-12-20' } });
    fireEvent.change(screen.getByLabelText(new RegExp(`^${t('p9.att.checkOut')}`)), { target: { value: '18:30' } });
    fireEvent.change(screen.getByTestId('p9-corr-reason'), { target: { value: 'FORGOT_CHECK_OUT' } });
    fireEvent.click(screen.getByTestId('p9-corr-send'));
    await waitFor(() => expect(fw['attendanceApi.requestCorrection']).toHaveBeenCalled());
    expect(fw['attendanceApi.requestCorrection'].mock.calls[0][0]).toMatchObject({
      date: '2026-12-20',
      kind: 'MISSED_CHECK_OUT',
      requestedCheckOutAt: '2026-12-20T13:00:00.000Z',
      reasonCode: 'FORGOT_CHECK_OUT',
    });
  });
  it('needs a remark when the reason says so (master metadata), and a work type for a WORK_TYPE correction', async () => {
    await open();
    const send = screen.getByTestId('p9-corr-send');
    fireEvent.change(screen.getByLabelText(new RegExp(`^${t('p9.att.checkOut')}`)), { target: { value: '18:30' } });
    fireEvent.change(screen.getByTestId('p9-corr-reason'), { target: { value: 'OTHER' } });
    expect(send).toBeDisabled();
    fireEvent.change(screen.getByLabelText(new RegExp(`^${t('p9.remarkRequired').replace(/[()]/g, '\\$&')}`)), { target: { value: 'Network down' } });
    expect(send).toBeEnabled();
    fireEvent.change(screen.getByTestId('p9-corr-kind'), { target: { value: 'WORK_TYPE' } });
    expect(send).toBeDisabled();
    fireEvent.change(screen.getByTestId('p9-corr-worktype'), { target: { value: 'OFFICE' } });
    expect(send).toBeEnabled();
  });
});

describe('kinds of a correction', () => {
  it('every kind of the server has its text, and no text is left without a kind', () => {
    const texts = Object.keys(enP9).filter((k) => k.startsWith('p9.corrKind.')).map((k) => k.slice('p9.corrKind.'.length));
    expect(texts.sort()).toEqual([...CORRECTION_KINDS].sort());
  });
});

describe('L4 register cell short labels', () => {
  it('keeps Devanagari vowel signs, prefers master shortLabel and never gives two statuses the same text', async () => {
    const { shortLabels } = await import('./Attendance');
    const m = shortLabels([
      { code: 'PRESENT', label: 'उपस्थित' },
      { code: 'ABSENT', label: 'अनुपस्थित' },
      { code: 'HALF', label: 'Half day' },
      { code: 'HOLIDAY', label: 'Holiday' },
      { code: 'LEAVE', label: 'Leave', short: 'LV' },
    ]);
    expect(m.get('PRESENT')).toBe('उप');
    expect(m.get('ABSENT')).toBe('अनु');
    expect(m.get('HALF')).toBe('HA');
    expect(m.get('HOLIDAY')).not.toBe('HA');
    expect(m.get('LEAVE')).toBe('LV');
    expect(new Set(m.values()).size).toBe(5);
  });
});
