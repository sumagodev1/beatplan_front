/**
 * Phase 7 UI review (customers): a duplicate match outside the caller's scope is shown without a name or link
 * (M15, §11.8.1), visible matches show their address / territory / assignee, and a failed export is a toast with the
 * button usable again (M9).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ApiError } from '@/api/errors';
import { useToasts } from '@/store/toast';
import type { CustomerDetail, DuplicateCandidate } from './schemas';

const getCustomer = vi.fn();
vi.mock('./api', async (orig) => {
  const real = await orig<typeof import('./api')>();
  return { ...real, customersApi: { ...real.customersApi, get: (...a: unknown[]) => getCustomer(...a) } };
});
vi.mock('@/features/studio/api', async (orig) => {
  const real = await orig<typeof import('@/features/studio/api')>();
  return { ...real, masterOptionsApi: { ...real.masterOptionsApi, values: async () => ({ values: [{ id: 'r1', code: 'BRANCH', labels: { en: 'Another branch' }, color: null, metadata: {}, parentValueId: null, parentCode: null, sortOrder: 1 }] }) } };
});

const { DuplicateDialog } = await import('./Customers');
const { DownloadButton } = await import('./ui');

afterEach(() => {
  getCustomer.mockReset();
  useToasts.setState({ items: [] });
});

const visible: DuplicateCandidate = { id: 'c1', name: 'Shree Stores', code: 'C-1', matchedOn: ['phone'], distanceM: 120, score: 1, outOfScope: false } as DuplicateCandidate;
const hidden = { id: null, name: null, code: null, matchedOn: ['taxId'], distanceM: null, score: null, outOfScope: true } as unknown as DuplicateCandidate;

describe('M15: duplicate dialog', () => {
  it('shows a redacted match without name or link, and the visible one with its details', async () => {
    getCustomer.mockResolvedValue({ id: 'c1', name: 'Shree Stores', address: 'MG Road', city: 'Pune', territoryName: 'Pune West', assignedUserName: 'Asha Rao' } as unknown as CustomerDetail);
    render(
      <MemoryRouter>
        <DuplicateDialog candidates={[visible, hidden]} hiddenMatches={1} busy={false} onBack={() => undefined} onCreate={() => undefined} onClose={() => undefined} />
      </MemoryRouter>,
    );
    const redacted = screen.getByTestId('p7-dup-hidden');
    expect(redacted).toHaveTextContent(/exists that you can.t see/);
    expect(redacted).toHaveTextContent(/Ask your manager/);
    expect(redacted.querySelector('a')).toBeNull();
    expect(screen.getAllByTestId('p7-dup-open')).toHaveLength(1);
    await waitFor(() => expect(screen.getByTestId('p7-dup-candidate-details')).toHaveTextContent('MG Road, Pune · Pune West'));
    expect(screen.getByTestId('p7-dup-candidate-details')).toHaveTextContent('Asha Rao');
    expect(getCustomer).toHaveBeenCalledTimes(1);
    expect(getCustomer).toHaveBeenCalledWith('c1');
  });
});

describe('M9: download button', () => {
  it('a failed export shows an error toast and the button can be pressed again', async () => {
    const run = vi.fn().mockRejectedValue(new ApiError({ code: 'EXPORT_TOO_LARGE', message: 'Narrow the filters', status: 400 }));
    render(<DownloadButton run={run} fileName="customers.csv" label="Export CSV" testId="dl" />);
    fireEvent.click(screen.getByTestId('dl'));
    await waitFor(() => expect(useToasts.getState().items.some((x) => x.tone === 'error')).toBe(true));
    await waitFor(() => expect(screen.getByTestId('dl')).not.toBeDisabled());
    fireEvent.click(screen.getByTestId('dl'));
    await waitFor(() => expect(run).toHaveBeenCalledTimes(2));
  });
});
