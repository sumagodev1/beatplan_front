/**
 * Phase 7 client code review (PHASE7_CODE_REVIEW_CLIENTS) web fixes:
 * - M4: the verification queue picks its states by workflow category, so a tenant workflow whose waiting state has
 *   another code (or two waiting states) still lists its customers; with no waiting state it says so.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { invalidateStudio } from '@/features/studio/hooks';
import type { CustomerRow, CustomerVerificationState } from './schemas';

const states = vi.fn<() => Promise<CustomerVerificationState[]>>();
const list = vi.fn();
vi.mock('./api', async (orig) => {
  const real = await orig<typeof import('./api')>();
  return { ...real, customersApi: { ...real.customersApi, verificationStates: () => states(), list: (...a: unknown[]) => list(...a) } };
});
vi.mock('@/hooks', async (orig) => {
  const real = await orig<typeof import('@/hooks')>();
  const perms = { has: () => true };
  return { ...real, usePerms: () => perms };
});

const { VerificationQueuePage } = await import('./CustomerQueues');

const row = (id: string, name: string) => ({ id, name, code: id, territoryName: null, assignedUserName: null, version: 1 }) as unknown as CustomerRow;
const page = (rows: CustomerRow[]) => ({ rows, page: 1, pageSize: 25, total: rows.length, hasMore: false });
const st = (code: string, category: string, sort: number): CustomerVerificationState => ({ code, labels: { en: code }, category, sort });

afterEach(() => {
  cleanup();
  states.mockReset();
  list.mockReset();
  invalidateStudio();
});

const renderQueue = () =>
  render(
    <MemoryRouter>
      <VerificationQueuePage />
    </MemoryRouter>,
  );

describe('M4: verification queue by workflow category', () => {
  it('lists the tenant’s own waiting state (another code than PENDING_VERIFICATION)', async () => {
    states.mockResolvedValue([st('APPROVED', 'DONE', 3), st('AWAITING_KYC', 'OPEN', 1), st('DECLINED', 'CANCELLED', 4)]);
    list.mockResolvedValue(page([row('c1', 'Shree Stores')]));
    renderQueue();
    await waitFor(() => expect(screen.getByTestId('p7-ver-queue')).toHaveTextContent('Shree Stores'));
    expect(list).toHaveBeenCalledWith(expect.objectContaining({ verificationStatus: 'AWAITING_KYC' }));
    expect(screen.queryByTestId('p7-ver-state')).toBeNull();
  });

  it('with two waiting states the reviewer picks the step; the first in workflow order is the default', async () => {
    states.mockResolvedValue([st('FIELD_CHECK', 'IN_PROGRESS', 2), st('NEW', 'OPEN', 1)]);
    list.mockImplementation(async (q: { verificationStatus: string }) => page([row(q.verificationStatus, `In ${q.verificationStatus}`)]));
    renderQueue();
    await waitFor(() => expect(screen.getByTestId('p7-ver-queue')).toHaveTextContent('In NEW'));
    fireEvent.change(screen.getByTestId('p7-ver-state'), { target: { value: 'FIELD_CHECK' } });
    await waitFor(() => expect(screen.getByTestId('p7-ver-queue')).toHaveTextContent('In FIELD_CHECK'));
  });

  it('no waiting state: says verification is not set up and asks for no list', async () => {
    states.mockResolvedValue([st('VERIFIED', 'DONE', 1)]);
    renderQueue();
    await waitFor(() => expect(screen.getByText('Verification is not set up')).toBeInTheDocument());
    expect(list).not.toHaveBeenCalled();
  });
});
