/**
 * P11-W4: the half days of a leave request as the server reads them (leave-rules `leaveDays`): `fromHalf` SECOND = the
 * leave starts in the afternoon, `toHalf` FIRST = it ends at noon; "first day from the FIRST half" is a full day. The
 * apply dialog sends those flags (a one-day morning is `toHalf` FIRST, not `fromHalf` FIRST) and lists name them.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { t } from '@/i18n';
import { invalidateStudio } from '@/features/studio/hooks';
import { api, renderScreen, resetApis, stubBrowser } from '@/features/planning/screenStates.helpers';

type Fn = ReturnType<typeof vi.fn<(...a: never[]) => Promise<unknown>>>;
const fw = vi.hoisted(() => ({}) as Record<string, Fn>);
vi.mock('@/hooks', async (orig) => (await import('@/features/planning/screenStates.helpers')).mockHooks(await orig()));
vi.mock('@/features/studio/api', async (orig) => (await import('@/features/planning/screenStates.helpers')).mockStudioApi(await orig()));
vi.mock('@/features/fieldwork/api', async (orig) => {
  const real = (await orig()) as Record<string, Record<string, unknown>>;
  return { ...real, leaveApi: { ...real.leaveApi, preview: (...a: never[]) => fw.preview(...a), create: (...a: never[]) => fw.create(...a) } };
});
const { ApplyDialog } = await import('./Leave');

const mv = (code: string, en: string, metadata: Record<string, unknown> = {}) => ({ id: code, code, labels: { en }, color: null, metadata, parentValueId: null, parentCode: null, sortOrder: 1 });
const MASTERS: Record<string, unknown[]> = { leave_type: [mv('CASUAL', 'Casual')] };

beforeEach(() => {
  stubBrowser();
  resetApis();
  invalidateStudio();
  api.masterValues.mockImplementation(((key: string) => Promise.resolve({ values: MASTERS[key] ?? [] })) as never);
  fw.preview = vi.fn(() => Promise.resolve({ days: 1, dayList: [], available: 5, afterApproval: 4, plannedVisits: 0, documentRequired: false, overlapping: null })) as unknown as Fn;
  fw.create = vi.fn(() => Promise.resolve({})) as unknown as Fn;
});

async function open(from: string, to: string) {
  renderScreen(<ApplyDialog onClose={() => undefined} onDone={() => undefined} />);
  await waitFor(() => expect(screen.getByTestId('p9-leave-type').querySelectorAll('option').length).toBeGreaterThan(1));
  fireEvent.change(screen.getByTestId('p9-leave-type'), { target: { value: 'CASUAL' } });
  fireEvent.change(screen.getByLabelText(new RegExp(`^${t('p9.from')}`)), { target: { value: from } });
  fireEvent.change(screen.getByLabelText(new RegExp(`^${t('p9.to')}`)), { target: { value: to } });
  fireEvent.change(screen.getByTestId('p9-leave-reason'), { target: { value: 'Doctor' } });
}
const sent = () => (fw.create.mock.calls.at(-1) as unknown as [Record<string, unknown>])[0];
const lastPreview = () => (fw.preview.mock.calls.at(-1) as unknown as [Record<string, unknown>])[0];

describe('apply dialog: half days as the server reads them', () => {
  it('one day: the morning is toHalf FIRST, the afternoon fromHalf SECOND; full day sends neither', async () => {
    await open('2027-01-05', '2027-01-05');
    const part = screen.getByTestId('p9-leave-day-part');
    expect([...part.querySelectorAll('option')].map((o) => o.textContent)).toEqual([t('p9.leave.fullDay'), t('p11.leave.morningOnly'), t('p11.leave.afternoonOnly')]);
    fireEvent.change(part, { target: { value: 'MORNING' } });
    await waitFor(() => expect(lastPreview()).toMatchObject({ toHalf: 'FIRST' }));
    expect(lastPreview()).not.toHaveProperty('fromHalf');
    fireEvent.click(screen.getByTestId('p9-leave-send'));
    await waitFor(() => expect(fw.create).toHaveBeenCalled());
    expect(sent()).toMatchObject({ fromDate: '2027-01-05', toDate: '2027-01-05', toHalf: 'FIRST' });
    expect(sent()).not.toHaveProperty('fromHalf');

    fireEvent.change(part, { target: { value: 'AFTERNOON' } });
    fireEvent.click(screen.getByTestId('p9-leave-send'));
    await waitFor(() => expect(fw.create).toHaveBeenCalledTimes(2));
    expect(sent()).toMatchObject({ fromHalf: 'SECOND' });
    expect(sent()).not.toHaveProperty('toHalf');

    fireEvent.change(part, { target: { value: '' } });
    fireEvent.click(screen.getByTestId('p9-leave-send'));
    await waitFor(() => expect(fw.create).toHaveBeenCalledTimes(3));
    expect(sent()).not.toHaveProperty('fromHalf');
    expect(sent()).not.toHaveProperty('toHalf');
  });
  it('several days: the first day can start in the afternoon, the last day end at noon', async () => {
    await open('2027-01-05', '2027-01-07');
    expect(screen.queryByTestId('p9-leave-day-part')).toBeNull();
    const first = screen.getByLabelText(t('p9.leave.fromHalf'));
    const last = screen.getByLabelText(t('p9.leave.toHalf'));
    expect([...first.querySelectorAll('option')].map((o) => o.getAttribute('value'))).toEqual(['', 'SECOND']);
    expect([...last.querySelectorAll('option')].map((o) => o.getAttribute('value'))).toEqual(['', 'FIRST']);
    fireEvent.change(first, { target: { value: 'SECOND' } });
    fireEvent.change(last, { target: { value: 'FIRST' } });
    fireEvent.click(screen.getByTestId('p9-leave-send'));
    await waitFor(() => expect(fw.create).toHaveBeenCalled());
    expect(sent()).toMatchObject({ fromHalf: 'SECOND', toHalf: 'FIRST' });
  });
  it('a choice for several days that does not fit one day is dropped when the range shrinks to one day', async () => {
    await open('2027-01-05', '2027-01-07');
    fireEvent.change(screen.getByLabelText(t('p9.leave.fromHalf')), { target: { value: 'SECOND' } });
    fireEvent.change(screen.getByLabelText(t('p9.leave.toHalf')), { target: { value: 'FIRST' } });
    fireEvent.change(screen.getByLabelText(new RegExp(`^${t('p9.to')}`)), { target: { value: '2027-01-05' } });
    // Both flags on one day would be "from the afternoon until noon" (server INVALID_HALVES): the morning is kept.
    expect(screen.getByTestId('p9-leave-day-part')).toHaveValue('MORNING');
    fireEvent.click(screen.getByTestId('p9-leave-send'));
    await waitFor(() => expect(fw.create).toHaveBeenCalled());
    expect(sent()).toMatchObject({ toHalf: 'FIRST' });
    expect(sent()).not.toHaveProperty('fromHalf');
  });
});
