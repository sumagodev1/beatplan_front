/** P11-C82: a comment says who wrote it: the person who opened the task, not the one signed in when it is sent. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { ApiError } from '@/api';
import { t } from '@/i18n';
import { grant, renderScreen, resetApis, stubBrowser } from '@/features/planning/screenStates.helpers';

let now = 'ann';
const comment = vi.fn<(id: string, body: { body: string; forUserId?: string }) => Promise<unknown>>();
const task = {
  id: 't1', title: 'Collect the form', description: null, status: 'OPEN', statusLabels: { en: 'Open' }, statusCategory: 'OPEN', assignees: [], history: [], actions: [], files: [], comments: 0, version: 1,
  assigneeId: 'ann', assigneeName: 'Ann', createdBy: 'ann', createdByName: 'Ann', createdAt: '2027-01-01T05:00:00Z', dueAt: null, categoryCode: null, priorityCode: null,
};
vi.mock('@/hooks', async (orig) => (await import('@/features/planning/screenStates.helpers')).mockHooks(await orig()));
vi.mock('@/features/studio/api', async (orig) => (await import('@/features/planning/screenStates.helpers')).mockStudioApi(await orig()));
vi.mock('@/auth', async (orig) => ({ ...(await orig<object>()), signedInUserId: () => now }));
vi.mock('./api', async (orig) => {
  const real = await orig<typeof import('./api')>();
  return { ...real, tasksApi: { ...real.tasksApi, get: async () => task, states: async () => [], comment } };
});
const { TaskDrawer } = await import('./Tasks');

beforeEach(() => {
  stubBrowser();
  resetApis();
  grant('task.record.view');
  now = 'ann';
  comment.mockReset();
});

describe('a comment on a task', () => {
  it('goes out in the name of who opened the task; refused, it stays in the field and is not sent again by itself', async () => {
    comment.mockRejectedValue(new ApiError({ code: 'PERSON_MISMATCH', message: 'x', status: 409 }));
    renderScreen(<TaskDrawer id="t1" onClose={() => undefined} onChanged={() => undefined} />, { path: '/me/tasks' });
    const field = await screen.findByLabelText(t('p9.task.addComment'));
    fireEvent.change(field, { target: { value: 'Form is with the shop' } });
    now = 'bob';
    fireEvent.click(screen.getByRole('button', { name: t('p9.task.comment') }));
    await screen.findByText(t('err.PERSON_MISMATCH'));
    expect(comment.mock.calls).toEqual([['t1', { body: 'Form is with the shop', forUserId: 'ann' }]]);
    expect(field).toHaveValue('Form is with the shop');
    await waitFor(() => expect(screen.getByRole('button', { name: t('p9.task.comment') })).toBeEnabled());
    expect(comment).toHaveBeenCalledTimes(1);
  });
});
