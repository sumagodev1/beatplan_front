/**
 * User detail → "Position in tree" (PHASE5_CONTRACT §3/§8; replaces the Phase 4 "Reports to" editor): the person's
 * current primary position per tree with its path, the full assignment history (never deleted, closed with an end
 * date), and — with hierarchy.assignment.manage — transfer with an effective date, place an unplaced person, or end a
 * secondary assignment.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { ArrowRightLeft, CalendarX2, MapPin, Network, UserPlus } from 'lucide-react';
import { t } from '@/i18n';
import { useAsync } from '@/auth/hooks';
import { Badge, Button, Card, EmptyState } from '@/components/ui';
import { ErrorState, LoadingState } from '@/features/platform/ui';
import { hierarchyApi } from './api';
import { assignmentState, todayIso } from './engine';
import { activeLevelsOf, invalidateHierarchy, levelName, treeName, useHierarchyPerms, useLevels, useTrees } from './hooks';
import { EndAssignmentDialog, TransferDialog } from './dialogs';
import { AssignmentStateBadge, DateRange, LevelChip } from './ui';
import { REPORTING_TREE, TERRITORY_TREE, type Assignment, type Tree } from './schemas';

export function PositionInTree({ userId, userName, dataScope, onChanged }: { userId: string; userName: string; /** The person's data scope: decides what "unplaced" means for them (UI review M6). */ dataScope?: string; onChanged?: () => void }) {
  const perms = useHierarchyPerms();
  const trees = useTrees(perms.view);
  const [nonce, setNonce] = useState(0);
  const rows = useAsync(perms.view ? () => hierarchyApi.userAssignments(userId) : null, [userId, nonce]);
  if (!perms.view) return <EmptyState icon={Network} title={t('h.user.noView')} description={t('h.user.noViewBody')} />;
  if ((rows.error && !rows.data) || (trees.error && !trees.data)) return <ErrorState error={rows.error ?? trees.error} onRetry={() => (rows.reload(), trees.reload())} missingAsPending />;
  if (!rows.data || !trees.data) return <LoadingState />;
  const changed = () => {
    setNonce((n) => n + 1);
    invalidateHierarchy();
    onChanged?.();
  };
  return (
    <div className="space-y-4" data-testid="position-in-tree">
      <div className="grid gap-4 lg:grid-cols-2">
        {trees.data.map((tr) => (
          <TreePosition key={tr.key} tree={tr} userId={userId} userName={userName} dataScope={dataScope} rows={rows.data!.filter((r) => r.treeKey === tr.key)} canAssign={perms.assign} onChanged={changed} />
        ))}
      </div>
      <Card padded={false}>
        <div className="border-b border-line px-4 py-3">
          <h2 className="text-[15px] font-semibold">{t('h.user.history')}</h2>
          <p className="text-[12px] text-ink-3">{t('h.user.historyHint')}</p>
        </div>
        {!rows.data.length ? (
          <EmptyState title={t('h.user.noHistory')} compact />
        ) : (
          <table className="w-full text-[13px]" data-testid="assignment-history">
            <caption className="sr-only">{t('h.user.history')}</caption>
            <thead className="bg-slate-50 text-left text-[12px] text-ink-3">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">
                  {t('h.user.col.tree')}
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  {t('h.user.col.node')}
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  {t('h.user.col.role')}
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  {t('h.user.col.dates')}
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  {t('h.user.col.state')}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.data.map((a) => {
                const tr = trees.data!.find((x) => x.key === a.treeKey);
                return (
                  <tr key={a.id} data-testid="assignment-history-row" data-state={assignmentState(a)}>
                    <td className="px-4 py-2">{tr ? treeName(tr) : a.treeKey}</td>
                    <td className="px-4 py-2">
                      <Link to={`/org/hierarchy?tree=${encodeURIComponent(a.treeKey)}&node=${encodeURIComponent(a.nodeId)}`} className="font-medium text-brand-700 hover:underline">
                        {a.nodeName}
                      </Link>{' '}
                      <span className="font-mono text-[11px] text-ink-3">{a.nodeCode}</span> {a.isPrimary ? <Badge tone="teal">{t('h.asg.primaryShort')}</Badge> : <Badge tone="neutral">{t('h.asg.secondary')}</Badge>}
                    </td>
                    <td className="px-4 py-2">{a.roleName ?? t('h.asg.noRole')}</td>
                    <td className="px-4 py-2">
                      <DateRange from={a.effectiveFrom} to={a.effectiveTo} />
                    </td>
                    <td className="px-4 py-2">
                      <AssignmentStateBadge row={a} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

function TreePosition({ tree, userId, userName, dataScope, rows, canAssign, onChanged }: { tree: Tree; userId: string; userName: string; dataScope?: string; rows: Assignment[]; canAssign: boolean; onChanged: () => void }) {
  const levels = useLevels(tree.key);
  const levelMap = useMemo(() => new Map(activeLevelsOf(levels.data).map((l) => [l.id, l])), [levels.data]);
  const today = todayIso();
  const primary = rows.find((r) => r.isPrimary && assignmentState(r, today) === 'CURRENT');
  const upcoming = rows.find((r) => r.isPrimary && assignmentState(r, today) === 'FUTURE');
  const secondary = rows.filter((r) => !r.isPrimary && ['CURRENT', 'FUTURE'].includes(assignmentState(r, today)));
  const path = useAsync(primary ? () => hierarchyApi.node(primary.nodeId) : null, [primary?.nodeId]);
  const [dialog, setDialog] = useState<{ kind: 'transfer' } | { kind: 'end'; row: Assignment } | null>(null);
  const lvl = primary ? levelMap.get(primary.levelId) : undefined;
  const Icon = tree.key === TERRITORY_TREE ? MapPin : Network;
  return (
    <Card>
      <div className="mb-2 flex items-start justify-between gap-2">
        <h2 className="flex items-center gap-1.5 text-[15px] font-semibold">
          <Icon size={16} className="text-brand-700" aria-hidden /> {treeName(tree)}
        </h2>
        {canAssign && (
          <Button size="xs" icon={primary || upcoming ? ArrowRightLeft : UserPlus} onClick={() => setDialog({ kind: 'transfer' })} data-testid={`transfer-${tree.key}`}>
            {primary || upcoming ? t('h.transfer.short') : t('h.unplaced.place')}
          </Button>
        )}
      </div>
      {primary ? (
        <div data-testid={`position-${tree.key}`} data-node-id={primary.nodeId}>
          <div className="flex flex-wrap items-center gap-1.5">
            <LevelChip position={lvl?.position ?? 0} name={levelName(lvl)} />
            <span className="font-medium">{primary.nodeName}</span>
            <span className="font-mono text-[11px] text-ink-3">{primary.nodeCode}</span>
          </div>
          {path.data && path.data.breadcrumb.length > 0 && <p className="mt-1 text-[12px] text-ink-3">{[...path.data.breadcrumb.map((c) => c.name), primary.nodeName].join(' › ')}</p>}
          <p className="mt-1 text-[12px] text-ink-3">
            {primary.roleName ?? t('h.asg.noRole')} · <DateRange from={primary.effectiveFrom} to={primary.effectiveTo} />
          </p>
        </div>
      ) : (
        <p className="text-[13px] text-ink-3" data-testid={`position-${tree.key}`} data-node-id="">
          {tree.key === REPORTING_TREE ? (
            <>
              <Badge tone="amber">{t('h.unplaced.badge')}</Badge> {dataScope === 'ORG' ? t('h.user.unplacedOrgBody') : t('h.user.unplacedBody')}
            </>
          ) : (
            t('h.user.noPosition')
          )}
        </p>
      )}
      {upcoming && (
        <p className="mt-2 rounded-lg bg-sky-50 px-3 py-2 text-[12px] text-sky-900" data-testid={`upcoming-${tree.key}`}>
          {t('h.user.upcoming', { node: upcoming.nodeName })} <DateRange from={upcoming.effectiveFrom} to={upcoming.effectiveTo} />
        </p>
      )}
      {secondary.length > 0 && (
        <ul className="mt-3 space-y-1 border-t border-line pt-2 text-[12px]">
          {secondary.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-1.5">
              <Badge tone="neutral">{t('h.asg.secondary')}</Badge> {s.nodeName} · <DateRange from={s.effectiveFrom} to={s.effectiveTo} />
              {canAssign && s.effectiveTo === null && (
                <Button size="xs" variant="ghost" icon={CalendarX2} onClick={() => setDialog({ kind: 'end', row: s })} aria-label={t('h.asg.endAria', { name: `${userName} · ${s.nodeName}` })}>
                  {t('h.asg.end')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {dialog?.kind === 'transfer' && (
        <TransferDialog
          userId={userId}
          userName={userName}
          treeKey={tree.key}
          levels={levelMap}
          currentNodeId={primary?.nodeId}
          mode={primary || upcoming ? 'transfer' : 'place'}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            onChanged();
          }}
        />
      )}
      {dialog?.kind === 'end' && (
        <EndAssignmentDialog
          row={dialog.row}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            onChanged();
          }}
        />
      )}
    </Card>
  );
}
