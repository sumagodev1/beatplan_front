/**
 * Phase 11 §13.B0 on the web: the server's year-range texts in words (range read from the answer, never assumed), a
 * field issue shown at its field (Field `path`) and not repeated in the form's callout, and a refused address date as
 * a clear state with a way back. The mock's own rule (src/api/mockDateRange.ts) answers like the server.
 */
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { ApiError } from '@/api';
import { assertChangedYear, outOfYearRange, yearRangeIssues } from '@/api/mockDateRange';
import { Field, Input } from '@/components/ui';
import { fieldMessage, platformErrorView, yearRangeOf } from './errors';
import { ActionError, ErrorState, FormErrors } from './ui';

const yearErr = (paths: string[]) => new ApiError({ code: 'VALIDATION_FAILED', status: 400, message: 'Request validation failed', details: paths.map((path) => ({ path, message: 'Expected a year from 1900 to 2199' })) });

describe('year-range texts', () => {
  it('reads the range from either server text; other texts are not a range', () => {
    expect(yearRangeOf('Expected a year from 1900 to 2199')).toEqual({ min: 1900, max: 2199 });
    expect(yearRangeOf('Use a year from 1950 to 2100')).toEqual({ min: 1950, max: 2100 });
    expect(yearRangeOf('Expected YYYY-MM-DD')).toBeNull();
    expect(fieldMessage('Expected a year from 1950 to 2100')).toBe('Check the year: use a year from 1950 to 2100.');
  });
  it('a single year issue explains the whole error in words, with its field', () => {
    const v = platformErrorView(yearErr(['profile.joiningDate']));
    expect(v.message).toBe('Check the year: use a year from 1900 to 2199.');
    expect(v.fields).toEqual({ 'profile.joiningDate': 'Check the year: use a year from 1900 to 2199.' });
  });
});

describe('the mock answers like the server', () => {
  it('dates, date-times and months of body and query; nested paths; free text and form answers left alone', () => {
    expect(outOfYearRange('2300-01-01')).toBe(true);
    expect(outOfYearRange('1899-12-31T18:30:00.000Z')).toBe(true);
    expect(outOfYearRange('2200-01')).toBe(true);
    expect(outOfYearRange('2199-12-31')).toBe(false);
    expect(outOfYearRange('20270-01-01')).toBe(false); // five digits: not a date at all (the handler's own message)
    const issues = yearRangeIssues('POST', '/admin/x', new URLSearchParams('from=2300-01-01&q=2300-01-01'), {
      items: [{ date: '2026-01-01' }, { date: '1850-01-01' }],
      reason: '2300-01-01',
      data: { visitDate: '2300-01-01' },
      values: { d: '2300-01-01' },
      customData: { d: '2300-01-01' },
    });
    expect(issues.map((i) => i.path)).toEqual(['from', 'items.1.date']);
    expect(issues[0].message).toBe('Expected a year from 1900 to 2199');
  });
  it('stored-value update fields are left to the handler, which accepts the stored value unchanged', () => {
    expect(yearRangeIssues('PATCH', '/admin/holidays/h1', new URLSearchParams(), { date: '0027-01-26' })).toEqual([]);
    expect(yearRangeIssues('POST', '/admin/holidays', new URLSearchParams(), { date: '0027-01-26' })).toHaveLength(1);
    expect(() => assertChangedYear([{ path: 'date', next: '0027-01-26', stored: '0027-01-26' }])).not.toThrow();
    expect(() => assertChangedYear([{ path: 'dueAt', next: '0027-01-26T04:30:00.000Z', stored: '0027-01-26T04:30:00Z' }])).not.toThrow();
    expect(() => assertChangedYear([{ path: 'date', next: '0028-01-26', stored: '0027-01-26' }])).toThrow(ApiError);
  });
});

describe('a field issue at its field', () => {
  it('the field shows the words and is invalid; the callout points at it instead of listing the path', () => {
    render(
      <FormErrors error={yearErr(['date'])}>
        <Field label="Date" path="date">
          <Input type="date" defaultValue="2300-01-26" />
        </Field>
        <ActionError error={yearErr(['date'])} />
      </FormErrors>,
    );
    const input = screen.getByLabelText('Date');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Check the year: use a year from 1900 to 2199.');
    expect(input).toHaveValue('2300-01-26');
    expect(screen.getByTestId('action-error')).toHaveTextContent('Check the marked fields above.');
    expect(screen.queryByText('date', { exact: true })).toBeNull();
  });
  it('an issue no field shows stays listed; a field with several paths takes any of them', () => {
    render(
      <FormErrors error={yearErr(['from', 'other'])}>
        <Field label="New day" path={['date', 'from', 'to']}>
          <Input type="date" />
        </Field>
        <ActionError error={yearErr(['from', 'other'])} />
      </FormErrors>,
    );
    expect(screen.getByLabelText('New day')).toHaveAccessibleDescription('Check the year: use a year from 1900 to 2199.');
    expect(screen.getByText('other')).toBeInTheDocument();
    expect(screen.queryByText('from', { exact: true })).toBeNull();
  });
  it('outside a FormErrors (other screens) the callout lists every field as before', () => {
    render(<ActionError error={yearErr(['date'])} />);
    expect(screen.getByTestId('action-error')).toHaveTextContent('Check the year: use a year from 1900 to 2199.');
    expect(screen.getByText('date')).toBeInTheDocument();
  });
});

function Where() {
  const l = useLocation();
  return <output data-testid="where">{l.search}</output>;
}
const at = (url: string, error: unknown) =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route
          path="*"
          element={
            <>
              <ErrorState error={error} onRetry={() => undefined} />
              <Where />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
  );

describe('a refused date of the address', () => {
  it('says which date and shows the screen without it; other filters stay', () => {
    at('/org/audit?from=2300-01-01&action=user', yearErr(['from']));
    expect(screen.getByTestId('address-date-state')).toHaveTextContent('The address asks for 2300-01-01. Use a year from 1900 to 2199');
    expect(screen.queryByTestId('error-state')).toBeNull();
    fireEvent.click(screen.getByTestId('address-date-clear'));
    expect(screen.getByTestId('where')).toHaveTextContent('?action=user');
  });
  it('the request path may differ from the address key (a register month from ?date=)', () => {
    at('/org/attendance?tab=register&date=2300-03-10', yearErr(['from', 'to']));
    expect(screen.getByTestId('address-date-clear')).toHaveTextContent('Show without this date');
    fireEvent.click(screen.getByTestId('address-date-clear'));
    expect(screen.getByTestId('where')).toHaveTextContent('?tab=register');
  });
  it('two dates: plural words; no such date in the address: the plain error with the server words', () => {
    at('/sa/audit?from=1850-01-01&to=2300-01-01', yearErr(['from', 'to']));
    expect(screen.getByTestId('address-date-state')).toHaveTextContent('These dates in the address cannot be shown');
    expect(screen.getByTestId('address-date-clear')).toHaveTextContent('Show without these dates');
  });
  it('a local filter (nothing in the address): the plain error, in words', () => {
    at('/sa/subscriptions', yearErr(['from']));
    expect(screen.queryByTestId('address-date-state')).toBeNull();
    expect(screen.getByTestId('error-state')).toHaveTextContent('Check the year: use a year from 1900 to 2199.');
  });
});
