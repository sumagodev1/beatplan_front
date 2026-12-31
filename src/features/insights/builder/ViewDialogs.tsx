/**
 * Phase 11 §5.4 (W5): saving, naming, sharing and deleting a view.
 *
 * - A shared view shares the question, never the answer: everybody runs it with their own access — the dialog says so.
 * - Shared with everybody who may open reports, or with chosen roles: those the server offers for sharing
 *   (`GET /reports/views/share-roles`, P11-B201), so nobody needs access to the roles themselves. A role of the view that
 *   is no longer offered (switched off or removed) is said, and goes when the sharing is saved.
 * - 409 DUPLICATE (a view of mine has this name) is said at the name; 409 CONFLICT (changed meanwhile) in words.
 */
import { useRef, useState } from 'react';
import { Save, Share2, Trash2 } from 'lucide-react';
import { ApiError } from '@/api';
import { useAsync } from '@/auth/hooks';
import { t, tn } from '@/i18n';
import { Button, Callout, Dialog, Field, Input, MultiSelect, Radio } from '@/components/ui';
import { ActionError, FormErrors } from '@/features/platform/ui';
import { builderApi, type BuilderApi } from './api';
import { BUILDER_LIMITS, type SavedView, type ShareRole, type ViewShare } from './schemas';

/** 409 DUPLICATE names the field in a list; the dialog says it at the name. */
export const isDuplicateName = (e: unknown) => e instanceof ApiError && e.code === 'DUPLICATE';

type Loaded<T> = Pick<ReturnType<typeof useAsync<T>>, 'data' | 'error' | 'loading' | 'reload'>;
/** `owner`: the name of the owner when it is somebody else's view: "only me" is then only them. `gone`: how many roles of the view are not offered any more. `byRole`: chosen roles are meant, also while none is chosen yet (without a role a shared view is everybody's). */
function ShareFields({ owner, value, byRole, roles, gone, onChange }: { owner?: string; value: ViewShare; byRole: boolean; roles: Loaded<ShareRole[]>; gone: number; onChange: (v: ViewShare, byRole: boolean) => void }) {
  const shared = value.visibility === 'SHARED';
  const options = (roles.data ?? []).map((r) => ({ value: r.id, label: r.name }));
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1 text-sm font-medium text-ink">{t('insights.views.who')}</legend>
      <div className="flex flex-col gap-2" data-testid="view-share">
        <Radio name="view-visibility" checked={!shared} onChange={() => onChange({ visibility: 'PRIVATE', roleIds: [] }, false)} label={owner === undefined ? t('insights.views.onlyMe') : t('insights.views.onlyOwner', { name: owner })} />
        <Radio
          name="view-visibility"
          checked={shared && !byRole}
          onChange={() => onChange({ visibility: 'SHARED', roleIds: [] }, false)}
          label={t('insights.views.everybody')}
        />
        <Radio
          name="view-visibility"
          checked={shared && byRole}
          onChange={() => onChange({ visibility: 'SHARED', roleIds: value.roleIds }, true)}
          label={t('insights.views.someRoles')}
        />
      </div>
      {shared && byRole && roles.data?.length === 0 && (
        <p className="text-xs text-ink-2" data-testid="view-no-roles">
          {t('insights.views.noRoles')}
        </p>
      )}
      {shared && byRole && roles.error && !roles.data && value.roleIds.length > 0 ? (
        <p className="text-xs text-ink-2" data-testid="view-roles-stay">
          {t('insights.views.rolesStay')}
        </p>
      ) : null}
      {shared && byRole && roles.data?.length !== 0 && !(roles.error && !roles.data) && (
        <Field label={t('insights.views.roles')} path="share.roleIds" hint={gone ? tn('insights.views.rolesGone', gone) : undefined}>
          <MultiSelect options={options} value={value.roleIds} onChange={(roleIds) => onChange({ visibility: 'SHARED', roleIds }, true)} placeholder={roles.loading ? t('common.loading') : t('insights.builder.choose')} />
        </Field>
      )}
      {shared && byRole && roles.error && !roles.data ? (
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
  api?: Pick<BuilderApi, 'shareRoles'>;
  /** Resolves when saved; the dialog closes then. */
  onSave: (v: { name: string; share?: ViewShare }) => Promise<void>;
}

export function SaveViewDialog({ onClose, mode, view, canShare, defaultName = '', api = builderApi, onSave }: SaveViewDialogProps) {
  const [name, setName] = useState(mode === 'NEW' ? defaultName : (view?.name ?? ''));
  const [share, setShare] = useState<ViewShare>({ visibility: view?.visibility === 'SHARED' && mode === 'SHARE' ? 'SHARED' : 'PRIVATE', roleIds: mode === 'SHARE' ? (view?.roleIds ?? []) : [] });
  const [byRole, setByRole] = useState(share.roleIds.length > 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [tried, setTried] = useState(false);
  const [asking, setAsking] = useState(false);
  const saveButton = useRef<HTMLButtonElement>(null);
  const owner = view && !view.mine ? view.owner?.name : undefined;
  // taking somebody else's shared view away from everybody but them is asked first
  const takesAway = owner !== undefined && mode === 'SHARE' && view!.visibility === 'SHARED' && share.visibility === 'PRIVATE';
  const withName = mode !== 'SHARE';
  const withShare = mode === 'SHARE' || (mode === 'NEW' && canShare);
  const nameError = withName && tried && !name.trim() ? t('err.field.REQUIRED') : isDuplicateName(error) ? t('insights.views.duplicate') : null;
  const asksRoles = withShare && byRole;
  const roles = useAsync(asksRoles ? () => api.shareRoles() : null, [asksRoles]);
  // the server refuses a role that is not in use any more, and nobody could take it out here: it is said and left out
  const offered = roles.data ? share.roleIds.filter((id) => roles.data!.some((r) => r.id === id)) : share.roleIds;
  // "chosen roles" without a role would share with everybody: not sent
  const rolesMissing = asksRoles && offered.length === 0;
  const save = async () => {
    setTried(true);
    if ((withName && !name.trim()) || rolesMissing) return;
    if (takesAway && !asking) {
      setAsking(true);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSave({ name: name.trim(), ...(withShare ? { share: byRole ? { ...share, roleIds: offered } : share } : {}) });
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
          {asking && (
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setAsking(false);
                saveButton.current?.focus();
              }}
              autoFocus
              data-testid="view-private-back"
            >
              {t('common.back')}
            </Button>
          )}
          {/* the second click of a double click on Save is no answer to the question */}
          <Button ref={saveButton} variant={asking ? 'danger' : 'primary'} loading={busy} onClick={(e) => (asking && e.detail > 1 ? undefined : void save())} data-testid={asking ? 'view-private-confirm' : 'view-save'}>
            {asking ? t('insights.views.takeAway') : t('st.save')}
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
          {asking && (
            <Callout tone="warning">
              <span data-testid="view-private-ask">{t('insights.views.takeAwayAsk', { name: owner ?? '' })}</span>
            </Callout>
          )}
          {withShare && !asking && (
            <ShareFields
              owner={owner}
              value={share}
              byRole={byRole}
              roles={roles}
              gone={share.roleIds.length - offered.length}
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
