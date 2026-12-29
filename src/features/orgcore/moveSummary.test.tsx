/**
 * P11-C48 A3, review: the move summary as the wizard shows it — both load warnings and a code this web does not know
 * yet, all in the warning list, the new person named from the names lookup.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import type { EmployeeMoveResult } from './schemas';

const names = vi.fn(async (ids: string[]) => ids.filter((id) => id === 'u2').map((id) => ({ id, name: 'Ravi', employeeCode: null })));
vi.mock('@/features/studio/api', async (orig) => ({ ...(await orig<object>()), userNamesApi: { names: (ids: string[]) => names(ids) } }));
const { MoveSummary } = await import('./LifecycleWizards');

afterEach(cleanup);

const snap = { status: 'ACTIVE', reporting: null, territories: [], team: null, calendarId: null };
const result = (warnings: EmployeeMoveResult['warnings']): EmployeeMoveResult => ({
  userId: 'u1',
  kind: 'EXIT',
  preview: true,
  effectiveFrom: '2027-01-04',
  before: snap,
  after: { ...snap, status: 'EXITED' },
  reassignments: [{ group: 'visits', mode: 'REASSIGN', toUserId: 'u2', count: 4 }],
  approvalsRerouted: 0,
  revokedSessions: 0,
  revokedDevices: 0,
  warnings,
  historyId: null,
});

describe('MoveSummary warnings', () => {
  it('CAPACITY_EXCEEDED, DUPLICATE_VISIT and an unknown code are all said; the new person is named', async () => {
    render(
      <MemoryRouter>
        <MoveSummary
          r={result([
            { code: 'CAPACITY_EXCEEDED', params: { group: 'visits', toUserId: 'u2', date: '2027-01-05', planned: 10, max: 8 } },
            { code: 'DUPLICATE_VISIT', params: { group: 'visits', toUserId: 'u2', date: '2027-01-06', count: 2, customerIds: ['c1', 'c2'] } },
            { code: 'LOAD_NOT_CHECKED', params: { group: 'visits' } },
          ])}
        />
      </MemoryRouter>,
    );
    const list = screen.getByTestId('p7-life-warnings');
    await waitFor(() => expect(list).toHaveTextContent('Ravi would have 10 visits on'));
    const items = within(list)
      .getAllByRole('listitem')
      .map((li) => li.textContent);
    expect(items).toHaveLength(3);
    expect(items[0]).toBe('One more point needs checking before this change (code LOAD_NOT_CHECKED).');
    expect(items[1]).toMatch(/^Ravi would have 10 visits on .+, the limit is 8\.$/);
    expect(items[2]).toMatch(/^Ravi would visit 2 \S+ twice on /);
  });
});
