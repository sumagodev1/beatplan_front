/** P11-C48 review 2 (beatplan_back 3032474): where a piece of work went, and the 409 when it moved on meanwhile. */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { hasMessage } from '@/i18n';
import { ApiError } from '@/api/errors';
import { errorMessage } from '@/features/platform/errors';
import { WORK_REASONS, WorkReason, isWorkNotCurrent, workReasonText } from './workReasons';

afterEach(cleanup);

describe('work reasons', () => {
  it('every system reason has words', () => {
    for (const r of WORK_REASONS) expect(hasMessage(`p11.work.${r}`), r).toBe(true);
  });
  it('the new person and the day when the action carries them', () => {
    expect(workReasonText('HANDED_OVER', { name: 'Ravi', date: '05/01/2027' })).toBe('Handed over to Ravi, for 05/01/2027.');
    expect(workReasonText('WORK_MOVED', { name: 'Ravi' })).toBe('The work was moved to Ravi.');
    expect(workReasonText('WORK_MOVED', { date: '06/01/2027' })).toBe('The work was moved to 06/01/2027.');
    expect(workReasonText('WORK_CANCELLED', { name: 'Ravi', date: 'x' })).toBe('The work was cancelled.');
    expect(workReasonText('CUSTOMER_CLOSED', {})).toBeNull();
    expect(workReasonText(null, {})).toBeNull();
  });
  it('a link to the new visit; a master reason keeps its own words', () => {
    render(
      <MemoryRouter initialEntries={['/mgr/exceptions']}>
        <WorkReason reason="HANDED_OVER" name="Ravi" date="05/01/2027" visitId="v-9" />
        <WorkReason reason="CUSTOMER_CLOSED" fallback="Customer closed" />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('work-reason')).toHaveTextContent('Handed over to Ravi, for 05/01/2027.');
    expect(screen.getByTestId('work-reason-visit')).toHaveAttribute('href', '/mgr/visits/v-9');
    expect(screen.getByText('Customer closed')).toBeInTheDocument();
  });
  it('409 WORK_NOT_CURRENT is recognised and said', () => {
    const e = new ApiError({ code: 'CONFLICT', message: 'x', status: 409, details: { reason: 'WORK_NOT_CURRENT' } });
    expect(isWorkNotCurrent(e)).toBe(true);
    expect(isWorkNotCurrent(new ApiError({ code: 'CONFLICT', message: 'x', status: 409, details: { reason: 'PLAN_CLOSED' } }))).toBe(false);
    expect(errorMessage(e)).toBe('This work has meanwhile been moved, handed over, done or cancelled. Reload to see where it is, then close the exception.');
  });
});
