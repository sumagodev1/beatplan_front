/** The inbox: a notice about targets has a link only for people who may open the targets screen. */
import { expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

const h = vi.hoisted(() => ({ perms: [] as string[], inbox: vi.fn() }));
vi.mock('@/hooks', async (orig) => ({ ...(await orig<object>()), usePerms: () => ({ any: (...k: string[]) => k.some((x) => h.perms.includes(x)), has: (k: string) => h.perms.includes(k) }) }));
vi.mock('./api', async (orig) => {
  const real = await orig<typeof import('./api')>();
  return { ...real, notificationsApi: { ...real.notificationsApi, list: h.inbox } };
});
const { NotificationInbox } = await import('./Notifications');

const show = () =>
  render(
    <MemoryRouter initialEntries={['/me/notifications']}>
      <NotificationInbox />
    </MemoryRouter>,
  );

it('a target shortfall: a link with the right to targets, text without it', async () => {
  const n = { id: 'n1', eventCode: 'TARGET_SHORTFALL', eventLabels: { en: 'Target shortfall' }, templateKey: 'target.shortfall', title: 'Target shortfall', body: 'Visit: 100 of 350 so far', link: { route: 'targets', params: { periodId: 'pe-1' } }, readAt: null, createdAt: '2026-12-31T11:44:00.000Z' };
  h.inbox.mockResolvedValue({ items: [n], nextCursor: null, hasMore: false });
  h.perms = ['target.record.view'];
  const { unmount } = show();
  expect(await screen.findByRole('link', { name: /Target shortfall/ })).toHaveAttribute('href', '/me/targets?period=pe-1');
  unmount();
  h.perms = [];
  show();
  expect(await screen.findByText('Visit: 100 of 350 so far')).toBeInTheDocument();
  expect(screen.queryByRole('link')).toBeNull();
});
