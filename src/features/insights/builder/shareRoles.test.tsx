/**
 * Sharing a view with chosen roles (beatplan_back fe1d5d7, P11-B201): the roles are those the server offers for sharing,
 * for everybody who may share; nothing here needs access to the roles themselves.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError } from '@/api';
import { rbacApi } from '@/features/rbac/api';
import { t } from '@/i18n';
import { SaveViewDialog } from './ViewDialogs';

const ROLES = [{ id: 'r1', name: 'Manager' }, { id: 'r2', name: 'Team Leader' }];
const VIEW = { id: 'v1', name: 'Sales', mine: true, visibility: 'SHARED', roleIds: ['r1', 'old'], version: 1 };
afterEach(() => void vi.restoreAllMocks());

function show(mode: 'NEW' | 'SHARE', shareRoles: () => Promise<typeof ROLES>, view?: Partial<typeof VIEW>) {
  const onSave = vi.fn(async () => {});
  const onClose = vi.fn();
  const all = vi.spyOn(rbacApi, 'roles');
  render(<SaveViewDialog mode={mode} view={view && ({ ...VIEW, ...view } as never)} canShare defaultName="Mine" api={{ shareRoles }} onClose={onClose} onSave={onSave} />);
  return { onSave, onClose, all };
}
const byRole = () => screen.getByRole('radio', { name: t('insights.views.someRoles') });
const save = () => fireEvent.click(screen.getByTestId('view-save'));
const choose = async (name: string) => {
  fireEvent.click(await screen.findByRole('button', { name: `${t('insights.views.roles')}: ${t('insights.builder.choose')}` }));
  expect(await screen.findByRole('listbox', { name: t('insights.views.roles') })).toBeInTheDocument();
  fireEvent.click(await screen.findByRole('option', { name }));
};

it('offers the roles of the server, asked only when roles are meant; a role is needed', async () => {
  const ask = vi.fn(async () => ROLES);
  const { onSave, onClose, all } = show('NEW', ask);
  fireEvent.click(screen.getByRole('radio', { name: t('insights.views.everybody') }));
  expect(ask).not.toHaveBeenCalled();
  fireEvent.click(byRole());
  await waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
  save();
  expect(await screen.findByText(t('insights.views.needRole'))).toBeInTheDocument();
  expect(onSave).not.toHaveBeenCalled();
  await choose('Team Leader');
  save();
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(onSave).toHaveBeenCalledWith({ name: 'Mine', share: { visibility: 'SHARED', roleIds: ['r2'] } });
  expect(all).not.toHaveBeenCalled();
});

it('a role of the view that is no longer in use is said and taken out', async () => {
  const { onSave } = show('SHARE', async () => ROLES, {});
  expect(await screen.findByText(t('insights.views.rolesGone.one', { n: 1 }))).toBeInTheDocument();
  save();
  await waitFor(() => expect(onSave).toHaveBeenCalledWith({ name: 'Sales', share: { visibility: 'SHARED', roleIds: ['r1'] } }));
});

it('only roles out of use: saving never turns into “everybody”', async () => {
  const { onSave } = show('SHARE', async () => ROLES, { roleIds: ['old'] });
  await screen.findByText(t('insights.views.rolesGone.one', { n: 1 }));
  save();
  expect(await screen.findByText(t('insights.views.needRole'))).toBeInTheDocument();
  expect(onSave).not.toHaveBeenCalled();
});

it('no role in use: said', async () => {
  const { onSave } = show('NEW', async () => []);
  fireEvent.click(byRole());
  expect(await screen.findByTestId('view-no-roles')).toBeInTheDocument();
  save();
  expect(onSave).not.toHaveBeenCalled();
});

it('the list failed: said with Retry, and everybody can still be chosen', async () => {
  let n = 0;
  const { onSave } = show('NEW', async () => {
    if (!n++) throw new ApiError({ code: 'INTERNAL_ERROR', message: 'x', status: 500 });
    return ROLES;
  });
  fireEvent.click(byRole());
  fireEvent.click(await screen.findByRole('button', { name: t('common.retry') }));
  await choose('Manager');
  expect(screen.queryByRole('button', { name: t('common.retry') })).toBeNull();
  fireEvent.click(screen.getByRole('radio', { name: t('insights.views.everybody') }));
  save();
  await waitFor(() => expect(onSave).toHaveBeenCalledWith({ name: 'Mine', share: { visibility: 'SHARED', roleIds: [] } }));
});

it('the list failed for a view with roles: they stay as they are, also when saved', async () => {
  const { onSave } = show(
    'SHARE',
    async () => {
      throw new ApiError({ code: 'INTERNAL_ERROR', message: 'x', status: 500 });
    },
    {},
  );
  expect(await screen.findByTestId('view-roles-stay')).toHaveTextContent(t('insights.views.rolesStay'));
  expect(screen.queryByRole('button', { name: `${t('insights.views.roles')}: ${t('insights.builder.choose')}` })).toBeNull();
  save();
  await waitFor(() => expect(onSave).toHaveBeenCalledWith({ name: 'Sales', share: { visibility: 'SHARED', roleIds: ['r1', 'old'] } }));
});

it('my own shared view to only me: not asked', async () => {
  const { onSave } = show('SHARE', async () => ROLES, {});
  fireEvent.click(screen.getByRole('radio', { name: t('insights.views.onlyMe') }));
  save();
  await waitFor(() => expect(onSave).toHaveBeenCalledWith({ name: 'Sales', share: { visibility: 'PRIVATE', roleIds: [] } }));
});
