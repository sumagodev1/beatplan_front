/**
 * Node drawer of the builder: details with the path from the top, the people on the node with their roles and
 * effective dates (current and future; as of a date when the builder looks back), and the actions the caller's
 * permissions allow — edit, add a child, move, (de)activate, place a person, end or transfer an assignment.
 */
import { useState } from 'react';
import { ArrowRightLeft, CalendarX2, MoveRight, Pencil, Plus, Power, Trash2, UserPlus, Users } from 'lucide-react';
import { t } from '@/i18n';
import { useAsync, useAsyncFor } from '@/auth/hooks';
import { Badge, Button, Drawer, EmptyState, KeyValue } from '@/components/ui';
import { ErrorState, LoadingState } from '@/features/platform/ui';
import { isNotFound } from '@/features/platform/errors';
import { hierarchyApi } from './api';
import { levelName, useHierarchyPerms, type HierarchyPerms } from './hooks';
import { AddNodeDialog, AssignDialog, DeleteNodeDialog, EditNodeDialog, EndAssignmentDialog, MoveNodeDialog, NodeStatusDialog, TransferDialog } from './dialogs';
import { AssignmentStateBadge, Crumbs, DateRange, LevelChip, NodeStatusBadge, dateText } from './ui';
import type { Assignment, Level, NodeDetail } from './schemas';

type PosLevel = Level & { position: number };
type Dialog = { kind: 'edit' | 'add' | 'move' | 'status' | 'assign' | 'delete' } | { kind: 'end' | 'transfer'; row: Assignment };

export interface NodeChange {
  /** Parents whose children lists changed (null = the top). */
  parents: (string | null)[];
  node?: NodeDetail;
  /** The node no longer exists here (moved away from the drawer's tree view, etc.). */
  select?: string | null;
}

export function NodeDrawer({
  nodeId,
  levels,
  asOf,
  onClose,
  onChanged,
  onNavigate,
  perms: forced,
  name,
  levelId,
}: {
  nodeId: string;
  /** The node's level as the loaded tree knows it (the as-of view, review M4). */
  levelId?: string;
  /** Shown while loading and in the as-of view. */
  name?: string;
  levels: Map<string, PosLevel>;
  asOf: string | null;
  onClose: () => void;
  onChanged: (c: NodeChange) => void;
  onNavigate: (path: string[], id: string) => void;
  perms?: HierarchyPerms;
}) {
  const [nonce, setNonce] = useState(0);
  const detail = useAsyncFor(nodeId, asOf ? null : () => hierarchyApi.node(nodeId), [nodeId, nonce, asOf]);
  const own = useHierarchyPerms(detail.data?.treeKey);
  const perms = forced ?? own;
  // Review M4: the as-of view loads its people itself (AsOfNode); here only today's.
  const people = useAsyncFor(nodeId, asOf ? null : () => hierarchyApi.nodeAssignments(nodeId), [nodeId, nonce, asOf]);
  // Review H2: the ancestors the caller may open (scope-filtered); the others are plain text in the path.
  const inScope = useAsync(asOf || !detail.data?.breadcrumb.length ? null : () => hierarchyApi.ancestors(nodeId).then((a) => new Set(a.map((x) => x.id))), [nodeId, nonce, asOf, Boolean(detail.data?.breadcrumb.length)]);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const reload = () => setNonce((n) => n + 1);
  const n = detail.data;
  const lvl = n ? levels.get(n.levelId) : undefined;
  const ordered = [...levels.values()].sort((a, b) => a.position - b.position);
  const isBottom = lvl ? lvl.position === ordered.length : true;
  const readOnly = Boolean(asOf);

  const done = (c: NodeChange) => {
    setDialog(null);
    reload();
    onChanged(c);
  };

  return (
    <Drawer
      open
      onClose={onClose}
      width="lg"
      title={n?.name ?? name ?? t('h.drawer.title')}
      description={
        n ? (
          <span className="flex flex-wrap items-center gap-1.5">
            <LevelChip position={lvl?.position ?? 0} name={levelName(lvl)} /> <span className="font-mono text-xs">{n.code}</span> <NodeStatusBadge status={n.status} />
          </span>
        ) : undefined
      }
      footer={
        n && !readOnly && perms.manageNode ? (
          <>
            <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setDialog({ kind: 'edit' })}>
              {t('h.drawer.edit')}
            </Button>
            {n.parentId && (
              <Button size="sm" variant="ghost" icon={MoveRight} onClick={() => setDialog({ kind: 'move' })}>
                {t('h.drawer.move')}
              </Button>
            )}
            {/* UI review L11: a node with active children or people cannot be deactivated (NODE_IN_USE): say why up front. */}
            <Button
              size="sm"
              variant="ghost"
              icon={Power}
              onClick={() => setDialog({ kind: 'status' })}
              // Review L5: only people make it certain (the server also counts planned ones); inactive children do not
              // block, so with children only the server decides and explains (NODE_IN_USE).
              disabled={n.status === 'ACTIVE' && n.assignmentCount > 0}
              title={n.status === 'ACTIVE' && n.assignmentCount > 0 ? t('h.status.inUse', { people: n.assignmentCount }) : undefined}
              data-testid="node-status-action"
            >
              {n.status === 'ACTIVE' ? t('h.status.deactivate') : t('h.status.reactivate')}
            </Button>
            {n.status === 'ACTIVE' && n.assignmentCount > 0 && <span className="sr-only">{t('h.status.inUse', { people: n.assignmentCount })}</span>}
            {/* Review L3: an empty leaf can be deleted (the server also refuses planned people: NODE_NOT_EMPTY). */}
            {n.childCount === 0 && n.assignmentCount === 0 && (
              <Button size="sm" variant="ghost" icon={Trash2} onClick={() => setDialog({ kind: 'delete' })} data-testid="node-delete">
                {t('h.delete.action')}
              </Button>
            )}
            {!isBottom && n.status === 'ACTIVE' && (
              <Button size="sm" icon={Plus} onClick={() => setDialog({ kind: 'add' })}>
                {t('h.drawer.addChild')}
              </Button>
            )}
          </>
        ) : undefined
      }
    >
      {asOf ? (
        <AsOfNode nodeId={nodeId} levelId={levelId} levels={levels} asOf={asOf} />
      ) : detail.error && !n ? (
        isNotFound(detail.error) ? <EmptyState title={t('h.drawer.gone')} compact /> : <ErrorState error={detail.error} onRetry={detail.reload} compact />
      ) : !n ? (
        <LoadingState />
      ) : (
        <div className="space-y-5" data-testid="node-drawer" data-node-id={n.id}>
          {n.breadcrumb.length > 0 && (
            <Crumbs
              items={n.breadcrumb}
              current={n.name}
              label={t('h.drawer.path')}
              canPick={(id) => Boolean(inScope.data?.has(id))}
              onPick={(i) => {
                const ok = inScope.data ?? new Set<string>();
                onNavigate(
                  n.breadcrumb
                    .slice(0, i)
                    .map((x) => x.id)
                    .filter((id) => ok.has(id)),
                  n.breadcrumb[i].id,
                );
              }}
            />
          )}
          <KeyValue
            items={[
              { label: t('h.node.level'), value: levelName(lvl) },
              { label: t('h.node.code'), value: <span className="font-mono">{n.code}</span> },
              { label: t('h.node.children'), value: n.childCount },
              { label: t('h.node.people'), value: n.assignmentCount },
            ]}
          />
          <PeopleSection rows={people} readOnly={readOnly} perms={perms} onAdd={n.status === 'ACTIVE' ? () => setDialog({ kind: 'assign' }) : undefined} onEnd={(row) => setDialog({ kind: 'end', row })} onTransfer={(row) => setDialog({ kind: 'transfer', row })} />
        </div>
      )}
      {n && dialog?.kind === 'edit' && <EditNodeDialog node={n} onClose={() => setDialog(null)} onDone={(x) => done({ parents: [x.parentId], node: x })} />}
      {n && dialog?.kind === 'status' && <NodeStatusDialog node={n} onClose={() => setDialog(null)} onDone={(x) => done({ parents: [x.parentId], node: x })} />}
      {n && dialog?.kind === 'add' && (
        <AddNodeDialog
          treeKey={n.treeKey}
          parent={n}
          levels={ordered}
          onClose={() => setDialog(null)}
          onDone={(x) => {
            done({ parents: [n.id], node: x, select: x.id });
            onNavigate([...x.breadcrumb.map((c) => c.id)], x.id);
          }}
        />
      )}
      {n && dialog?.kind === 'move' && (
        <MoveNodeDialog
          node={n}
          levels={levels}
          onClose={() => setDialog(null)}
          onDone={(x, oldParent) => {
            done({ parents: [oldParent, x.parentId], node: x });
            onNavigate(
              x.breadcrumb.map((c) => c.id),
              x.id,
            );
          }}
        />
      )}
      {n && dialog?.kind === 'delete' && (
        <DeleteNodeDialog
          node={n}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            onChanged({ parents: [n.parentId] });
            onClose();
          }}
        />
      )}
      {n && dialog?.kind === 'assign' && <AssignDialog node={n} onClose={() => setDialog(null)} onDone={() => done({ parents: [n.parentId] })} />}
      {dialog?.kind === 'end' && <EndAssignmentDialog row={dialog.row} onClose={() => setDialog(null)} onDone={() => done({ parents: [n?.parentId ?? null] })} />}
      {n && dialog?.kind === 'transfer' && (
        <TransferDialog userId={dialog.row.userId} userName={dialog.row.userName} treeKey={dialog.row.treeKey} levels={levels} currentNodeId={dialog.row.nodeId} onClose={() => setDialog(null)} onDone={(to) => done({ parents: [n.parentId, ...(to ? [to.parentId] : [])] })} />
      )}
    </Drawer>
  );
}

function PeopleSection({
  rows,
  readOnly,
  perms,
  onAdd,
  onEnd,
  onTransfer,
}: {
  rows: ReturnType<typeof useAsync<Assignment[]>>;
  readOnly: boolean;
  perms: HierarchyPerms;
  onAdd?: () => void;
  onEnd: (r: Assignment) => void;
  onTransfer: (r: Assignment) => void;
}) {
  return (
    <section aria-labelledby="node-people">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 id="node-people" className="text-[14px] font-semibold">
          {t('h.drawer.people')}
        </h3>
        {!readOnly && perms.assign && onAdd && (
          <Button size="xs" icon={UserPlus} onClick={onAdd}>
            {t('h.asg.add')}
          </Button>
        )}
      </div>
      {rows.error && !rows.data ? (
        <ErrorState error={rows.error} onRetry={rows.reload} compact missingAsPending />
      ) : !rows.data ? (
        <LoadingState />
      ) : !rows.data.length ? (
        <EmptyState icon={Users} title={t('h.drawer.noPeople')} compact />
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line" data-testid="node-people">
          {rows.data.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-[13px]" data-testid="node-person" data-user-id={a.userId}>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-medium">{a.userName}</span>
                  {a.employeeCode && <span className="font-mono text-[11px] text-ink-3">{a.employeeCode}</span>}
                  <Badge tone={a.isPrimary ? 'teal' : 'neutral'}>{a.isPrimary ? t('h.asg.primaryShort') : t('h.asg.secondary')}</Badge>
                  <AssignmentStateBadge row={a} />
                </div>
                <div className="text-[12px] text-ink-3">
                  {a.roleName ?? t('h.asg.noRole')} · <DateRange from={a.effectiveFrom} to={a.effectiveTo} />
                </div>
              </div>
              {!readOnly && perms.assign && (a.effectiveTo === null || a.effectiveTo >= a.effectiveFrom) && (
                <span className="flex shrink-0 gap-1">
                  {a.isPrimary && (
                    <Button size="xs" variant="ghost" icon={ArrowRightLeft} onClick={() => onTransfer(a)} aria-label={t('h.transfer.aria', { name: a.userName })}>
                      {t('h.transfer.short')}
                    </Button>
                  )}
                  {a.effectiveTo === null && (
                    <Button size="xs" variant="ghost" icon={CalendarX2} onClick={() => onEnd(a)} aria-label={t('h.asg.endAria', { name: a.userName })}>
                      {t('h.asg.end')}
                    </Button>
                  )}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** As-of view of one node: what the tree knew about it on that date (read-only). */
function AsOfNode({ nodeId, levelId, levels, asOf }: { nodeId: string; levelId?: string; levels: Map<string, PosLevel>; asOf: string }) {
  const people = useAsync(() => hierarchyApi.nodeAssignments(nodeId, { asOf }), [nodeId, asOf]);
  const path = useAsync(() => hierarchyApi.ancestors(nodeId, { asOf }), [nodeId, asOf]);
  return (
    <div className="space-y-4" data-testid="node-drawer" data-node-id={nodeId} data-as-of={asOf}>
      <p className="rounded-lg bg-amber-50 px-3 py-2 text-[12px] text-amber-900">{t('h.asOf.drawer', { date: dateText(asOf) })}</p>
      {/* Review M4: the node's own level (not its parent's), and the path above it. */}
      {(levelId || (path.data && path.data.length > 0)) && (
        <p className="text-[12px] text-ink-3" data-testid="as-of-path">
          {path.data?.map((p) => p.name).join(' › ')}
          {levelId && ` · ${levelName(levels.get(levelId))}`}
        </p>
      )}
      <PeopleSection rows={people} readOnly perms={{ view: true, manageNode: false, manageLevel: false, assign: false, restructure: false, restructureHeld: false }} onEnd={() => undefined} onTransfer={() => undefined} />
    </div>
  );
}
