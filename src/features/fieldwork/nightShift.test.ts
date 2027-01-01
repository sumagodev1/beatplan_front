/** P11-B182 / P11-M130: on which date the times of an attendance correction lie. */
import { describe, expect, it } from 'vitest';
import { orgLocalToInstant } from '@/lib/time';
import { correctionDates, shiftOfDay } from './nightShift';

const date = '2026-12-30';
const next = '2026-12-31';
const night = { start: '22:00', end: '06:00' };
const day = { start: '09:30', end: '18:30' };
it('the shift of a day: its own, else the usual one; none on a weekly off or holiday', () => {
  const usual = { expectedStart: '22:00', expectedEnd: '06:00' };
  expect(shiftOfDay({ ...usual, shift: null, nonWorking: null })).toEqual(night);
  expect(shiftOfDay({ ...usual, shift: null, nonWorking: { kind: 'WEEKLY_OFF' } })).toBeNull();
  expect(shiftOfDay({ ...usual, shift: { start: '09:30', end: '18:30' }, nonWorking: null })).toEqual(day);
});
describe('correctionDates', () => {
  it('a night shift: in the evening, out the next morning', () => expect(correctionDates({ date, shift: night, inAt: '22:00', outAt: '06:00' })).toEqual({ in: date, out: next }));
  it('a check-in after midnight of a night shift lies on the next day, and so does its check-out', () =>
    expect(correctionDates({ date, shift: night, inAt: '00:20', outAt: '06:00' })).toEqual({ in: next, out: next }));
  it('a day shift stays on its date', () => expect(correctionDates({ date, shift: day, inAt: '09:30', outAt: '18:30' })).toEqual({ in: date, out: date }));
  it('an early check-in before a day shift stays on its date', () => expect(correctionDates({ date, shift: day, inAt: '00:20', outAt: '18:30' })).toEqual({ in: date, out: date }));
  it('without a shift (a day off): only a check-out not later than the check-in goes over midnight', () => {
    expect(correctionDates({ date, shift: null, inAt: '21:00', outAt: '03:00' })).toEqual({ in: date, out: next });
    expect(correctionDates({ date, inAt: '00:20', outAt: '03:00' })).toEqual({ in: date, out: date });
  });
  it('only the check-out is missing: judged by the check-in the day has', () => {
    expect(correctionDates({ date, shift: night, ownCheckInAt: orgLocalToInstant(date, '21:50'), inAt: '', outAt: '05:30' }).out).toBe(next);
    expect(correctionDates({ date, shift: night, ownCheckInAt: orgLocalToInstant(next, '00:20'), inAt: '', outAt: '05:30' }).out).toBe(next);
    expect(correctionDates({ date, shift: day, ownCheckInAt: orgLocalToInstant(date, '09:31'), inAt: '', outAt: '18:30' }).out).toBe(date);
    expect(correctionDates({ date, shift: night, ownCheckInAt: null, inAt: '', outAt: '05:30' }).out).toBe(next);
  });
  it('the work of that date began in its morning: a time before the end of the shift is that morning', () =>
    expect(correctionDates({ date, shift: night, ownCheckInAt: orgLocalToInstant(date, '01:00'), inAt: '00:30', outAt: '05:00' })).toEqual({ in: date, out: date }));
  it('a shift from midnight, came at 23:50 the evening before: the server has that work on the evening’s date, and the check-out on the next', () => {
    const early = { start: '00:00', end: '08:00' };
    expect(correctionDates({ date, shift: early, ownCheckInAt: orgLocalToInstant(date, '23:50'), inAt: '', outAt: '08:05' })).toEqual({ in: date, out: next });
    // never sent by the server; if it were, the work ended on the chosen date
    expect(correctionDates({ date: next, shift: early, ownCheckInAt: orgLocalToInstant(date, '23:50'), inAt: '', outAt: '08:05' })).toEqual({ in: next, out: next });
  });
  it('empty times stay on the date', () => expect(correctionDates({ date, shift: night, inAt: '', outAt: '' })).toEqual({ in: date, out: date }));
});
