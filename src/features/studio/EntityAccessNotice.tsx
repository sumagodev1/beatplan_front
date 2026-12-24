/**
 * "No role can see these records yet" (coordinator decision with PHASE10 §11.8): publishing an entity grants its
 * generated keys to nobody, not even the Org Admin (Phase 6 least-privilege decision, unchanged). The entity screen
 * says so while no role holds `entity.<key>.view`, with a link to the role editor for people who may edit roles and
 * the name of who can for the others. Nothing is granted automatically.
 *
 * Whether a role holds the key comes from `GET /admin/roles/matrix` (needs role.record.view). Without that read the
 * notice shows only right after a publish (the screen cannot know who holds the key).
 */
import { Link } from 'react-router';
import { KeyRound } from 'lucide-react';
import { t } from '@/i18n';
import { useAsync } from '@/auth/hooks';
import { Callout } from '@/components/ui';
import { usePerms } from '@/hooks';
import { rbacApi } from '@/features/rbac/api';

/** Roles that still give access (an inactive or draft role grants nothing). */
const GRANTING = new Set(['ACTIVE', 'RECONFIRMATION_REQUIRED', 'PENDING_CHANNEL_CONFIRMATION']);

export function entityViewHolders(matrix: { roles: { name: string; status: string; permissionKeys: string[] }[] }, entityKey: string): string[] {
  const key = `entity.${entityKey}.view`;
  return matrix.roles.filter((r) => GRANTING.has(r.status) && r.permissionKeys.includes(key)).map((r) => r.name);
}

export function EntityAccessNotice({ entityKey, entityName, published, justPublished, epoch }: { entityKey: string; entityName: string; published: boolean; justPublished: boolean; epoch?: unknown }) {
  const perms = usePerms();
  const canRead = perms.has('role.record.view');
  const canEdit = perms.has('role.record.manage');
  const matrix = useAsync(published && canRead ? () => rbacApi.matrix() : null, [published, canRead, entityKey, epoch]);
  if (!published) return null;
  // Known: shown while nobody holds the key. Unknown (no role read, or the read failed): only right after publishing.
  const known = canRead && matrix.data ? entityViewHolders(matrix.data, entityKey).length === 0 : null;
  if (known === false || (known === null && !justPublished)) return null;
  return (
    <div data-testid="eb-no-role-notice">
      <Callout tone="warning" icon={KeyRound} title={t('eb.noRole.title')}>
        <p>{t('eb.noRole.body', { name: entityName, key: `entity.${entityKey}.view` })}</p>
        <p className="mt-1">
          {canEdit ? (
            <Link to="/org/roles" className="font-medium text-brand-700 underline underline-offset-2" data-testid="eb-no-role-link">
              {t('eb.noRole.openRoles')}
            </Link>
          ) : (
            t('eb.noRole.askAdmin')
          )}
        </p>
      </Callout>
    </div>
  );
}
