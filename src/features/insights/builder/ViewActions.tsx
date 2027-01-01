/**
 * Phase 11 §5.4 (W5): what I can do with a saved view, the same on its page, in the builder and on a standard report:
 * save my changes into it, save them as a new view, rename, share, copy, delete (a system view: hide). What is offered
 * follows the server's `canEdit` / `canShare`; saving needs `report.builder.use`. Somebody else's view of which parts are
 * withheld from me (`withheld`) is never saved over: what I see is not all of it, and saving would take the rest away
 * from its owner (403 WITHHELD_PARTS). Its name and sharing can change; my question is saved as a new view.
 */
import { useState } from 'react';
import { Copy, MoreHorizontal, Pencil, Save, Share2, Trash2 } from 'lucide-react';
import { ApiError } from '@/api';
import { usePerms } from '@/hooks';
import { formatList, t } from '@/i18n';
import { toast } from '@/store/toast';
import { Badge, Button, Menu } from '@/components/ui';
import { errorMessage } from '@/features/platform/errors';
import { useAttemptKey } from '@/features/platform/ui';
import { useActor } from '@/features/rbac/hooks';
import { builderApi, type BuilderApi } from './api';
import { DeleteViewDialog, SaveViewDialog } from './ViewDialogs';
import type { ReportQuery, SavedView, SavedViewUpdate, SavedViewWrite, StandardViewQuery } from './schemas';

/** The question on screen, ready to be saved; null: it can't be saved now (not finished). */
export type CurrentQuestion = { source: 'BUILDER'; query: ReportQuery } | { source: 'STANDARD'; report: string; query: StandardViewQuery };

export interface ViewActionsProps {
  /** The view this page shows; none: a question that is not saved yet. */
  view?: SavedView | null;
  current?: CurrentQuestion | null;
  /** The question on screen differs from the view as it is saved. */
  dirty?: boolean;
  defaultName?: string;
  /**
   * A view was made or changed: show it. The server's answer never holds its question (`query: null`, only reading a
   * view gives it): `savedQuery` is the question that was saved into this view; none: only its name or sharing changed.
   */
  onView: (v: SavedView, savedQuery?: CurrentQuestion['query']) => void;
  /** The view is not there for me any more: deleted, or somebody else's that only they see now. */
  onDeleted?: () => void;
  /** Refused because somebody else saved meanwhile (409): read the view again, so that the page can offer theirs. */
  onStale?: () => void;
  api?: BuilderApi;
}

export function ViewActions({ view, current, dirty = false, defaultName, onView, onDeleted, onStale, api = builderApi }: ViewActionsProps) {
  const perms = usePerms();
  const actor = useActor();
  const [dialog, setDialog] = useState<null | 'NEW' | 'DELETE' | { mode: 'RENAME' | 'SHARE'; view: SavedView }>(null);
  const [busy, setBusy] = useState(false);
  const attemptKey = useAttemptKey();
  const mayWrite = perms.has('report.builder.use');
  const mayShare = perms.has('report.view.share');
  // the server lets only a holder of "share" for the whole organization hide a system view (P11-B151)
  const mayHide = Boolean(view?.system) && mayWrite && mayShare && (actor.scopes ? actor.scopes['report.view.share']?.dataScope === 'ORG' : actor.dataScope === 'ORG');
  const maySaveOver = Boolean(view?.canEdit) && mayWrite && !(view?.withheld && !view.mine);
  if (!mayWrite && !view) return null;

  const update = async (v: SavedView, change: Omit<SavedViewUpdate, 'version'>) => {
    try {
      return await api.updateView(v.id, { version: v.version, ...change });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'CONFLICT') onStale?.();
      throw e;
    }
  };
  const saveChanges = async () => {
    if (!view || !current) return;
    setBusy(true);
    try {
      onView(await update(view, { query: current.query }), current.query);
      toast.success(t('insights.views.saved', { name: view.name }));
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    if (!view) return;
    setBusy(true);
    try {
      const r = await api.copyView(view.id, attemptKey('view.copy', view.id, null), t('insights.views.copyName', { name: view.name }).slice(0, 120));
      toast.success(t('insights.views.copied', { name: r.view.name }), r.dropped.length ? t('insights.views.dropped', { list: formatList([...new Set(r.dropped)]) }) : undefined);
      onView(r.view);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const items = view
    ? [
        ...(view.canEdit && mayWrite ? [{ label: t('insights.views.rename'), icon: Pencil, onClick: () => setDialog({ mode: 'RENAME', view }) }] : []),
        ...(view.canShare && mayShare ? [{ label: t('insights.views.share'), icon: Share2, onClick: () => setDialog({ mode: 'SHARE', view }) }] : []),
        ...(mayWrite ? [{ label: t('insights.views.copy'), icon: Copy, onClick: () => void copy() }] : []),
        ...((view.canEdit && mayWrite) || mayHide ? [{ label: t(view.system ? 'insights.views.hide' : 'st.delete'), icon: Trash2, danger: true, onClick: () => setDialog('DELETE') }] : []),
      ]
    : [];
  return (
    <>
      {view && <ViewBadge view={view} />}
      {dirty && current && maySaveOver && (
        <Button size="sm" variant="secondary" icon={Save} loading={busy} onClick={() => void saveChanges()} data-testid="view-save-changes">
          {t('insights.views.saveChanges')}
        </Button>
      )}
      {mayWrite && current && (!view || dirty) && (
        <Button size="sm" variant="secondary" icon={Save} onClick={() => setDialog('NEW')} data-testid="view-save-new">
          {t(view ? 'insights.views.saveNew' : 'insights.views.save')}
        </Button>
      )}
      {items.length > 0 && (
        <Menu
          items={items}
          trigger={(p) => (
            <Button size="sm" variant="ghost" icon={MoreHorizontal} loading={busy} {...p} data-testid="view-menu">
              {t('insights.views.more')}
            </Button>
          )}
        />
      )}
      {dialog === 'NEW' && current && (
        <SaveViewDialog
          mode="NEW"
          api={api}
          canShare={mayShare}
          defaultName={defaultName}
          onClose={() => setDialog(null)}
          onSave={async ({ name, share }) => {
            const body = { view: { ...current, name } as SavedViewWrite, ...(share && share.visibility === 'SHARED' ? { share } : {}) };
            const v = await api.createView(body, attemptKey('view.create', 'new', body));
            toast.success(t('insights.views.saved', { name: v.name }));
            onView(v);
          }}
        />
      )}
      {/* the view as it was when the dialog opened: a newer one read meanwhile must not lend its version to old choices */}
      {dialog !== null && typeof dialog === 'object' && (
        <SaveViewDialog
          mode={dialog.mode}
          api={api}
          view={dialog.view}
          canShare={mayShare}
          onClose={() => setDialog(null)}
          onSave={async ({ name, share }) => {
            const v = await update(dialog.view, dialog.mode === 'SHARE' ? { share } : { name });
            toast.success(t('insights.views.saved', { name: v.name }));
            if (!v.mine && v.visibility === 'PRIVATE') onDeleted?.();
            else onView(v);
          }}
        />
      )}
      {view && dialog === 'DELETE' && (
        <DeleteViewDialog
          view={view}
          onClose={() => setDialog(null)}
          onDelete={async () => {
            await api.deleteView(view.id);
            toast.success(t(view.system ? 'insights.views.hidden' : 'insights.views.deleted', { name: view.name }));
            onDeleted?.();
          }}
        />
      )}
    </>
  );
}

/** Whose view it is and who sees it, in words. */
export function ViewBadge({ view }: { view: SavedView }) {
  return (
    <Badge tone={view.system ? 'neutral' : view.visibility === 'SHARED' ? 'blue' : 'neutral'}>
      <span data-testid="view-badge">
        {view.system
          ? t('insights.views.isSystem')
          : view.mine
            ? t(view.visibility === 'SHARED' ? 'insights.views.isMineShared' : 'insights.views.isMine')
            : t('insights.views.isOf', { name: view.owner.name })}
      </span>
    </Badge>
  );
}
