/**
 * Phase 11 §5.4 (W5): saving, naming, sharing and deleting a view.
 *
 * - A shared view shares the question, never the answer: everybody runs it with their own access — the dialog says so.
 * - Shared with everybody who may open reports, or with chosen roles. The list of roles needs `role.record.view`; without
 *   it the dialog offers "everybody" only and says why.
 * - 409 DUPLICATE (a view of mine has this name) is said at the name; 409 CONFLICT (changed meanwhile) in words.
 */
import { useState } from 'react';
import { Save, Share2, Trash2 } from 'lucide-react';
import { ApiError } from '@/api';
import { useAsync } from '@/auth/hooks';
import { usePerms } from '@/hooks';
import { t } from '@/i18n';
import { Button, Callout, Dialog, Field, Input, MultiSelect, Radio } from '@/components/ui';
import { rbacApi } from '@/features/rbac/api';
import { ActionError, FormErrors } from '@/features/platform/ui';
import { BUILDER_LIMITS, type SavedView, type ViewShare } from './schemas';

/** 409 DUPLICATE names the field in a list; the dialog says it at the name. */
export const isDuplicateName = (e: unknown) => e instanceof ApiError && e.code === 'DUPLICATE';

function useRoles(on: boolean) {
  const may = usePerms().has('role.record.view');
  const roles = useAsync(on && may ? () => rbacApi.roles() : null, [on, may]);
  return { may, roles };
}

/** `byRole`: chosen roles are meant, also while none is chosen yet (without a role a shared view is everybody's). */
function ShareFields({ value, byRole, onChange }: { value: ViewShare; byRole: boolean; onChange: (v: ViewShare, byRole: boolean) => void }) {
  const shared = value.visibility === 'SHARED';
  const { may, roles } = useRoles(shared);
  const options = (roles.data ?? []).filter((r) => r.status === 'ACTIVE').map((r) => ({ value: r.id, label: r.name }));
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1 text-sm font-medium text-ink">{t('insights.views.who')}</legend>
      <div className="flex flex-col gap-2" data-testid="view-share">
        <Radio name="view-visibility" checked={!shared} onChange={() => onChange({ visibility: 'PRIVATE', roleIds: [] }, false)} label={t('insights.views.onlyMe')} />
        <Radio
          name="view-visibility"
          checked={shared && !byRole}
          onChange={() => onChange({ visibility: 'SHARED', roleIds: [] }, false)}
          label={t('insights.views.everybody')}
        />
        <Radio
          name="view-visibility"
          checked={shared && byRole}
          disabled={!may}
          onChange={() => onChange({ visibility: 'SHARED', roleIds: value.roleIds }, true)}
          label={t('insights.views.someRoles')}
          description={may ? undefined : t('insights.views.rolesClosed')}
        />
      </div>
      {shared && byRole && (
        <Field label={t('insights.views.roles')} path="share.roleIds">
          <MultiSelect options={options} value={value.roleIds} onChange={(roleIds) => onChange({ visibility: 'SHARED', roleIds }, true)} placeholder={roles.loading ? t('common.loading') : t('insights.builder.choose')} />
        </Field>
      )}
      {roles.error ? (
        <p role="alert" className="text-xs text-red-700">
          {t('insights.filter.error')}{' '}
          <Button size="xs" variant="ghost" onClick={roles.reload}>
            {t('common.retry')}
          </Button>
        </p>
      ) : null}
      {shared && <p className="text-xs text-ink-2">{t('insights.views.shareNote')}</p>}
    </fieldset>
  );
}
export interface SaveViewDialogProps {
  onClose: () => void;
  /** NEW: a name and who may use it; RENAME: the name; SHARE: who may use it. */
  mode: 'NEW' | 'RENAME' | 'SHARE';
  view?: SavedView;
  canShare: boolean;
  defaultName?: string;
  /** Resolves when saved; the dialog closes then. */
  onSave: (v: { name: string; share?: ViewShare }) => Promise<void>;
}

export function SaveViewDialog({ onClose, mode, view, canShare, defaultName = '', onSave }: SaveViewDialogProps) {
  const [name, setName] = useState(mode === 'NEW' ? defaultName : (view?.name ?? ''));
  const [share, setShare] = useState<ViewShare>({ visibility: view?.visibility === 'SHARED' && mode === 'SHARE' ? 'SHARED' : 'PRIVATE', roleIds: mode === 'SHARE' ? (view?.roleIds ?? []) : [] });
  const [byRole, setByRole] = useState(share.roleIds.length > 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [tried, setTried] = useState(false);
  const withName = mode !== 'SHARE';
  const withShare = mode === 'SHARE' || (mode === 'NEW' && canShare);
  const nameError = withName && tried && !name.trim() ? t('err.field.REQUIRED') : isDuplicateName(error) ? t('insights.views.duplicate') : null;
  // "chosen roles" without a role would share with everybody: not sent
  const rolesMissing = withShare && byRole && share.roleIds.length === 0;
  const save = async () => {
    setTried(true);
    if ((withName && !name.trim()) || rolesMissing) return;
    setBusy(true);
    setError(null);
    try {
      await onSave({ name: name.trim(), ...(withShare ? { share } : {}) });
      onClose();
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };
  const title = t(mode === 'NEW' ? 'insights.views.saveTitle' : mode === 'RENAME' ? 'insights.views.renameTitle' : 'insights.views.shareTitle', { name: view?.name ?? '' });
  return (
    <Dialog
      open
      onClose={onClose}
      icon={mode === 'SHARE' ? Share2 : Save}
      title={title}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void save()} data-testid="view-save">
            {t('st.save')}
          </Button>
        </>
      }
    >
      <FormErrors error={isDuplicateName(error) ? null : error}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {withName && (
            <Field label={t('insights.views.name')} required error={nameError} path={['view.name', 'name']}>
              <Input value={name} maxLength={BUILDER_LIMITS.name} onChange={(e) => setName(e.target.value)} data-testid="view-name" />
            </Field>
          )}
          {withShare && (
            <ShareFields
              value={share}
              byRole={byRole}
              onChange={(v, roles) => {
                setShare(v);
                setByRole(roles);
              }}
            />
          )}
          {tried && rolesMissing && <p role="alert" className="text-xs text-red-700">{t('insights.views.needRole')}</p>}
        </form>
        {error !== null && !isDuplicateName(error) && <ActionError error={error} />}
      </FormErrors>
    </Dialog>
  );
}

export function DeleteViewDialog({ view, onClose, onDelete }: { view: SavedView; onClose: () => void; onDelete: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const shared = view.visibility === 'SHARED';
  return (
    <Dialog
      open
      onClose={onClose}
      icon={Trash2}
      tone="danger"
      title={t(view.system ? 'insights.views.hideTitle' : 'insights.views.deleteTitle', { name: view.name })}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="danger"
            loading={busy}
            data-testid="view-delete-confirm"
            onClick={() => {
              setBusy(true);
              setError(null);
              onDelete().then(onClose, (e: unknown) => {
                setError(e);
                setBusy(false);
              });
            }}
          >
            {t(view.system ? 'insights.views.hide' : 'st.delete')}
          </Button>
        </>
      }
    >
      <p className="text-sm text-ink-2">{t(view.system ? 'insights.views.hideBody' : shared ? 'insights.views.deleteShared' : 'insights.views.deleteBody')}</p>
      {error !== null && <ActionError error={error} />}
      {error !== null && shared && <Callout tone="info" className="mt-2">{t('insights.views.stillThere')}</Callout>}
    </Dialog>
  );
}
