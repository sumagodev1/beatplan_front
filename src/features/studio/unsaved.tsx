/**
 * Unsaved-work protection shared by every Phase 6 builder (form, entity, workflow, approval rule, custom fields):
 * - `useUnsavedGuard(dirty)`: in-app navigation (sidebar link, picking another item in the list, a tab that changes the
 *   URL) asks first through one focus-trapped dialog; closing or reloading the tab uses the browser prompt. Same
 *   pattern as the onboarding wizard (`TenantWizard.tsx`).
 * - `DiscardDialog`: the one "discard changes?" confirmation of all builders (opened next to the button, never inline
 *   far below it).
 */
import { useEffect, type ReactNode } from 'react';
import { useBlocker } from 'react-router';
import { AlertTriangle } from 'lucide-react';
import { t } from '@/i18n';
import { Button, Dialog } from '@/components/ui';

/** Block in-app navigation while `dirty`: any change of path or query (the selected item lives in the query). */
export function useUnsavedGuard(dirty: boolean): ReactNode {
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search));
  useEffect(() => {
    if (!dirty) return;
    const onUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [dirty]);
  // A blocked navigation that became harmless (saved meanwhile) goes on by itself.
  useEffect(() => {
    if (blocker.state === 'blocked' && !dirty) blocker.proceed();
  }, [blocker, dirty]);
  return (
    <Dialog
      open={blocker.state === 'blocked'}
      onClose={() => blocker.reset?.()}
      title={t('st.unsaved.title')}
      description={t('st.unsaved.body')}
      size="sm"
      tone="danger"
      icon={AlertTriangle}
      footer={
        <>
          <Button variant="primary" onClick={() => blocker.reset?.()} data-testid="unsaved-stay">
            {t('st.unsaved.stay')}
          </Button>
          <Button variant="danger" onClick={() => blocker.proceed?.()} data-testid="unsaved-leave">
            {t('st.unsaved.leave')}
          </Button>
        </>
      }
    />
  );
}

/** "Discard the changes you have not saved?" — the same dialog in every builder. */
export function DiscardDialog({ open, onClose, onDiscard }: { open: boolean; onClose: () => void; onDiscard: () => void }) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t('st.discard.title')}
      description={t('fb.discardBody')}
      size="sm"
      tone="danger"
      icon={AlertTriangle}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} data-testid="discard-cancel">
            {t('common.cancel')}
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              onDiscard();
              onClose();
            }}
            data-testid="discard-confirm"
          >
            {t('tm.discard')}
          </Button>
        </>
      }
    />
  );
}
