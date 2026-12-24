/**
 * Review of 9e7203e: an onboarding answered 409 ALREADY_SAVED created the organization (the first attempt), so the
 * wizard does what a success does — it leaves without asking "Leave without creating the organization?". A real
 * router, so the leave guard (useBlocker) runs.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { ApiError } from '@/api/errors';
import { platformApi } from '@/features/platform/api';
import TenantWizardPage from './TenantWizard';

const already = () => new ApiError({ status: 409, code: 'CONFLICT', message: 'saved', details: { reason: 'ALREADY_SAVED' }, retryable: false });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('onboarding wizard', () => {
  async function walk(onboard: ReturnType<typeof vi.spyOn>) {
    const plan = {
      id: 'p',
      key: 'growth',
      name: 'Growth',
      labels: { en: 'Growth' },
      isActive: true,
      tierOrder: 1,
      entitlements: [{ featureKey: 'attendance', kind: 'MODULE', enabled: true, limitValue: null }],
      prices: [],
    };
    vi.spyOn(platformApi, 'plans').mockResolvedValue([plan] as never);
    vi.spyOn(platformApi, 'features').mockResolvedValue([{ key: 'attendance', kind: 'MODULE', isActive: true, sortOrder: 1, labels: { en: 'Attendance' }, name: 'Attendance' }] as never);
    vi.spyOn(platformApi, 'templates').mockResolvedValue([{ key: 'STANDARD', name: 'Standard', labels: { en: 'Standard' } }] as never);
    const router = createMemoryRouter(
      [
        { path: '/sa/tenants/new', element: <TenantWizardPage /> },
        { path: '/sa/tenants', element: <p>THE LIST</p> },
        { path: '/sa/tenants/:id', element: <p>THE ORGANIZATION</p> },
      ],
      { initialEntries: ['/sa/tenants/new'] },
    );
    const { container } = render(<RouterProvider router={router} />);
    await waitFor(() => expect(container.querySelectorAll('input').length).toBeGreaterThan(3));
    const fill = (re: RegExp, v: string) => fireEvent.change(screen.getAllByLabelText(re)[0], { target: { value: v } });
    const next = async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Next/ }));
      await act(async () => {});
    };
    fill(/organization code|^code/i, 'ACME');
    fill(/organization name|company name|^name/i, 'Acme Ltd');
    fill(/contact name|contact person/i, 'A B');
    fill(/contact e-mail/i, 'a@b.co');
    await next();
    fireEvent.click(screen.getAllByText(/Growth/)[0]);
    await next();
    await next();
    await next();
    fill(/name/i, 'Adm In');
    fill(/e-?mail/i, 'adm@b.co');
    fill(/mobile/i, '9876543210');
    await next();
    fireEvent.click(screen.getAllByRole('button', { name: /^Create organization/i }).at(-1)!);
    await waitFor(() => expect(onboard).toHaveBeenCalledTimes(1));
    return router;
  }

  it('ALREADY_SAVED: leaves for the organization list without the "leave without creating" question', async () => {
    const router = await walk(vi.spyOn(platformApi, 'onboard').mockRejectedValue(already()));
    expect(await screen.findByText('THE LIST')).toBeTruthy();
    expect(router.state.location.pathname).toBe('/sa/tenants');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('created: opens the new organization without the question', async () => {
    const router = await walk(vi.spyOn(platformApi, 'onboard').mockResolvedValue({ tenant: { id: 't1', name: 'Acme Ltd' }, admin: { email: 'adm@b.co' }, invitation: { status: 'SENT' } } as never));
    expect(await screen.findByText('THE ORGANIZATION')).toBeTruthy();
    expect(router.state.location.pathname).toBe('/sa/tenants/t1');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
