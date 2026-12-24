/**
 * Organization → Access matrix (PHASE4_CONTRACT §3 `GET /admin/roles/matrix`): which role holds which permission,
 * grouped like the catalogue, with each permission's login channel. Read-only; a role column opens its editor.
 */
import { Fragment, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Check, KeyRound } from 'lucide-react';
import { t } from '@/i18n';
import { cn } from '@/lib/utils';
import { useAsync } from '@/auth/hooks';
import { Checkbox, EmptyState, PageHeader, Panel, SearchInput, Select } from '@/components/ui';
import { ErrorState, LoadingState } from '@/features/platform/ui';
import { pickLabel } from '@/features/platform/errors';
import { rbacApi } from '@/features/rbac/api';
import { roleGrants, ROLE_STATUSES, type RoleStatus } from '@/features/rbac/channel';
import { useCatalogue } from '@/features/rbac/hooks';
import { ChannelBadge, DeniedState, RoleStatusBadge, roleStatusLabel } from '@/features/rbac/ui';

export default function AccessMatrixPage() {
  const matrix = useAsync(() => rbacApi.matrix(), []);
  const catalogue = useCatalogue();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'' | 'GRANTING' | RoleStatus>('GRANTING');
  const [onlyHeld, setOnlyHeld] = useState(false);

  const roles = useMemo(() => (matrix.data?.roles ?? []).filter((r) => !status || (status === 'GRANTING' ? roleGrants(r.status) : r.status === status)), [matrix.data, status]);
  const holds = useMemo(() => new Map(roles.map((r) => [r.id, new Set(r.permissionKeys)])), [roles]);
  const error = matrix.error ?? catalogue.error;

  const content = () => {
    if (error && (!matrix.data || !catalogue.data)) {
      if ((error as { status?: number }).status === 403 && (error as { code?: string }).code !== 'NOT_FOUND') return <DeniedState error={error} />;
      return <ErrorState error={error} onRetry={() => (matrix.reload(), catalogue.reload())} />;
    }
    if (!matrix.data || !catalogue.data) return <LoadingState />;
    if (!roles.length) return <EmptyState icon={KeyRound} title={t('rbac.matrix.noRoles')} compact />;
    const ql = q.trim().toLowerCase();
    const groups = catalogue.data.groups
      .map((g) => ({
        ...g,
        permissions: g.permissions.filter((p) => (!ql || `${pickLabel(p.labels)} ${p.key}`.toLowerCase().includes(ql)) && (!onlyHeld || roles.some((r) => holds.get(r.id)?.has(p.key)))),
      }))
      .filter((g) => g.permissions.length);
    if (!groups.length) return <EmptyState title={t('rbac.matrix.noMatch')} compact />;
    return (
      <div className="relative isolate max-h-[70vh] max-w-full overflow-auto [contain:paint]" tabIndex={0} role="region" aria-label={t('rbac.matrix.title')} data-testid="access-matrix-scroll">
        <table className="w-full border-separate border-spacing-0 text-[13px]" data-testid="access-matrix">
          <caption className="sr-only">{t('rbac.matrix.caption')}</caption>
          <thead>
            <tr>
              <th scope="col" className="sticky top-0 left-0 z-20 min-w-[260px] border-b border-line bg-surface px-3 py-2 text-left font-semibold">
                {t('rbac.matrix.permission')}
              </th>
              <th scope="col" className="sticky top-0 z-10 border-b border-line bg-surface px-2 py-2 text-left font-semibold">
                {t('rbac.col.channel')}
              </th>
              {roles.map((r) => (
                <th key={r.id} scope="col" className="sticky top-0 z-10 min-w-[120px] border-b border-line bg-surface px-2 py-2 text-left align-bottom font-semibold">
                  <Link to={`/org/roles/${r.id}`} className="block text-brand-700 hover:underline">
                    {r.name}
                  </Link>
                  <RoleStatusBadge status={r.status} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <Fragment key={g.key}>
                <tr>
                  <th scope="rowgroup" colSpan={roles.length + 2} className="sticky left-0 border-b border-line bg-slate-50 px-3 py-1.5 text-left text-[11px] font-semibold tracking-wide text-ink-3 uppercase">
                    {pickLabel(g.labels, undefined, g.key)}
                  </th>
                </tr>
                {g.permissions.map((p) => (
                  <tr key={p.key} className={cn(!p.selectable && 'text-ink-3')} data-testid={`matrix-row-${p.key}`}>
                    <th scope="row" className="sticky left-0 z-[5] border-b border-line/60 bg-surface px-3 py-1.5 text-left font-normal">
                      <span className="block">{pickLabel(p.labels, undefined, p.key)}</span>
                      <span className="font-mono text-[11px] text-ink-3">{p.key}</span>
                      {!p.selectable && <span className="ml-1 text-[11px] text-amber-800">· {t('rbac.matrix.moduleOff')}</span>}
                    </th>
                    <td className="border-b border-line/60 px-2 py-1.5">
                      <ChannelBadge channel={p.channel === 'PLATFORM' ? 'WEB' : p.channel} />
                    </td>
                    {roles.map((r) => {
                      const on = holds.get(r.id)?.has(p.key);
                      return (
                        <td key={r.id} className="border-b border-line/60 px-2 py-1.5" data-testid={`cell-${r.key}-${p.key}`} data-on={on ? '1' : '0'}>
                          {on ? <Check size={15} className="text-brand-700" role="img" aria-label={t('rbac.matrix.granted')} /> : <span className="sr-only">{t('rbac.matrix.notGranted')}</span>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    );
  };

  return (
    <>
      <PageHeader icon={KeyRound} title={t('rbac.matrix.title')} description={t('rbac.matrix.description')} breadcrumbs={[{ label: t('rbac.roles.title'), to: '/org/roles' }, { label: t('rbac.matrix.title') }]} />
      <Panel
        className="min-w-0 max-w-full"
        bodyClassName="min-w-0 p-0"
        actions={
          <>
            <SearchInput value={q} onChange={setQ} placeholder={t('rbac.matrix.search')} className="w-full sm:w-56" />
            <Select
              selectSize="sm"
              aria-label={t('p.col.status')}
              value={status}
              onChange={(v) => setStatus(v as typeof status)}
              placeholder={t('rbac.allStatuses')}
              options={[{ value: 'GRANTING', label: t('rbac.matrix.granting') }, ...ROLE_STATUSES.map((s) => ({ value: s, label: roleStatusLabel(s) }))]}
              className="w-full sm:w-56"
            />
            <Checkbox checked={onlyHeld} onChange={setOnlyHeld} label={t('rbac.matrix.onlyHeld')} />
          </>
        }
      >
        {content()}
      </Panel>
    </>
  );
}
