/**
 * Write dialogs of the hierarchy screens (all collect an audit reason, PHASE5_CONTRACT §0): add / edit / move /
 * (de)activate a node, place a person on a node with an effective date, end an assignment, transfer a person.
 * The server decides (quotas, level rule, back-dating, version); its refusal is shown inside the dialog.
 */
import { useEffect, useId, useMemo, useState } from 'react';
import { t, tn } from '@/i18n';
import { useAsync } from '@/auth/hooks';
import { toast } from '@/store/toast';
import { Button, Callout, Checkbox, Dialog, Field, Input, Select } from '@/components/ui';
import { usePerms } from '@/hooks';
import { ReasonDialog, useDebounced } from '@/features/platform/ui';
import { UserPicker, type PickedUser } from '@/features/rbac/UserPicker';
import { rbacApi } from '@/features/rbac/api';
import { hierarchyApi } from './api';
import { addDays, BACKDATE_PERMISSION, keyFromLabel, quotaTone, todayIso } from './engine';
import { levelName, treeName, useQuotaUsage, useTrees } from './hooks';
import { LevelChip, QuotaLine } from './ui';
import { REASON_MIN, type Assignment, type HNode, type Level, type NodeDetail } from './schemas';

type PosLevel = Level & { position: number };

/* ---------------- node picker (server search, native radios) ---------------- */
export function NodePicker({
  treeKey,
  levelId,
  value,
  onChange,
  exclude = [],
  label,
  levels,
  invalid,
  hint,
  noneLabel,
  onClear,
}: {
  treeKey: string;
  levelId?: string;
  value: HNode | null;
  onChange: (n: HNode) => void;
  exclude?: string[];
  label: string;
  levels: Map<string, PosLevel>;
  invalid?: boolean;
  /** Shown right under the legend. */
  hint?: string;
  /** Optional choice: a first "none" row (e.g. "Don't place now") that clears the value (UI review M10). */
  noneLabel?: string;
  onClear?: () => void;
}) {
  const id = useId();
  const [q, setQ] = useState('');
  const search = useDebounced(q.trim(), 250);
  const res = useAsync(() => hierarchyApi.nodes(treeKey, { search: search || undefined, levelId, status: 'ACTIVE' }, 1, 20), [treeKey, levelId, search]);
  const rows = (res.data?.rows ?? []).filter((n) => !exclude.includes(n.id) && n.status === 'ACTIVE');
  return (
    <fieldset className="min-w-0" aria-invalid={invalid ? true : undefined}>
      <legend className="mb-1 text-[13px] font-medium text-ink">{label}</legend>
      {hint && <p className="-mt-0.5 mb-1.5 text-[12px] text-ink-3">{hint}</p>}
      <Input id={id} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('h.picker.search')} aria-label={t('h.picker.searchLabel', { label })} inputSize="sm" />
      <div className="mt-2 max-h-56 overflow-y-auto rounded-lg border border-line" data-testid="node-picker">
        {noneLabel && onClear && (
          <label className="flex cursor-pointer items-center gap-2 border-b border-line px-3 py-2 text-[13px] text-ink-2 italic hover:bg-slate-50">
            <input type="radio" name={id} checked={!value} onChange={onClear} className="accent-[var(--brand)]" data-testid="node-picker-none" />
            {noneLabel}
          </label>
        )}
        {res.loading && !res.data && <p className="p-3 text-[13px] text-ink-3">{t('common.loading')}</p>}
        {res.data && !rows.length && <p className="p-3 text-[13px] text-ink-3">{t('h.picker.none')}</p>}
        {rows.map((n) => {
          const lvl = levels.get(n.levelId);
          return (
            <label key={n.id} className="flex cursor-pointer items-center gap-2 border-b border-line px-3 py-2 text-[13px] last:border-0 hover:bg-slate-50">
              <input type="radio" name={id} checked={value?.id === n.id} onChange={() => onChange(n)} className="accent-[var(--brand)]" />
              <LevelChip position={lvl?.position ?? 0} name={levelName(lvl)} short />
              <span className="min-w-0 truncate">{n.name}</span>
              <span className="ml-auto font-mono text-[11px] text-ink-3">{n.code}</span>
            </label>
          );
        })}
      </div>
      {res.data?.hasMore && <p className="mt-1 text-[12px] text-ink-3">{t('h.picker.refine', { n: res.data.total })}</p>}
    </fieldset>
  );
}

/** Quota of a level position (from GET /quotas/usage). */
function useLevelQuota(treeKey: string, levelId: string | undefined) {
  const usage = useQuotaUsage();
  return useMemo(() => usage.data?.trees.find((x) => x.treeKey === treeKey)?.levels.find((l) => l.levelId === levelId) ?? null, [usage.data, treeKey, levelId]);
}

/* ---------------- add node ---------------- */
export function AddNodeDialog({ treeKey, parent, levels, onClose, onDone }: { treeKey: string; parent: HNode | null; levels: PosLevel[]; onClose: () => void; onDone: (n: NodeDetail) => void }) {
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [codeTouched, setCodeTouched] = useState(false);
  const parentLevelIdx = parent ? levels.findIndex((l) => l.id === parent.levelId) : -1;
  const level = levels[parentLevelIdx + 1];
  const parentQuota = useLevelQuota(treeKey, parent?.levelId);
  const effCode = codeTouched ? code : keyFromLabel(name).replace(/_/g, '-').slice(0, 20);
  const missing = [...(!name.trim() ? [t('h.node.name')] : []), ...(!effCode.trim() ? [t('h.node.code')] : [])];
  return (
    <ReasonDialog
      open
      title={parent ? t('h.add.titleUnder', { name: parent.name }) : t('h.add.titleTop')}
      description={level ? t('h.add.levelHint', { level: levelName(level) }) : undefined}
      confirmLabel={t('h.add.confirm')}
      minReason={REASON_MIN}
      missing={missing}
      onClose={onClose}
      onConfirm={async (reason) => {
        const n = await hierarchyApi.createNode({ treeKey, parentId: parent?.id ?? null, code: effCode.trim(), name: name.trim(), reason });
        toast.success(t('h.add.done', { name: n.name }));
        onDone(n);
      }}
    >
      {!level ? (
        <Callout tone="warning">{t('h.add.bottom')}</Callout>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('h.node.name')} required htmlFor="node-name">
            <Input id="node-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={200} aria-invalid={missing.includes(t('h.node.name')) && name !== '' ? true : undefined} />
          </Field>
          <Field label={t('h.node.code')} required htmlFor="node-code" hint={t('h.node.codeHint')}>
            <Input
              id="node-code"
              value={effCode}
              onChange={(e) => {
                setCodeTouched(true);
                setCode(e.target.value.toUpperCase());
              }}
              maxLength={64}
            />
          </Field>
          {parent && parentQuota?.maxChildNodes != null && (
            <div className="sm:col-span-2" data-testid="add-quota">
              <QuotaLine label={t('h.quota.childrenOf', { name: parent.name })} used={parent.childCount + 1} limit={parentQuota.maxChildNodes} />
              {quotaTone(parent.childCount + 1, parentQuota.maxChildNodes) === 'over' && <p className="mt-1 text-[12px] text-red-700">{t('h.quota.wouldExceed')}</p>}
            </div>
          )}
        </div>
      )}
    </ReasonDialog>
  );
}

/* ---------------- edit / status ---------------- */
export function EditNodeDialog({ node, onClose, onDone }: { node: NodeDetail; onClose: () => void; onDone: (n: NodeDetail) => void }) {
  const [name, setName] = useState(node.name);
  const [code, setCode] = useState(node.code);
  const missing = [...(!name.trim() ? [t('h.node.name')] : []), ...(!code.trim() ? [t('h.node.code')] : [])];
  return (
    <ReasonDialog
      open
      title={t('h.edit.title', { name: node.name })}
      confirmLabel={t('p.save')}
      minReason={REASON_MIN}
      missing={missing}
      onClose={onClose}
      onConfirm={async (reason) => {
        const n = await hierarchyApi.updateNode(node.id, { ...(name.trim() !== node.name ? { name: name.trim() } : {}), ...(code.trim() !== node.code ? { code: code.trim() } : {}), reason, version: node.version });
        toast.success(t('h.edit.done'));
        onDone(n);
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('h.node.name')} required htmlFor="edit-name">
          <Input id="edit-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={200} />
        </Field>
        <Field label={t('h.node.code')} required htmlFor="edit-code">
          <Input id="edit-code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={64} />
        </Field>
      </div>
    </ReasonDialog>
  );
}

export function NodeStatusDialog({ node, onClose, onDone }: { node: NodeDetail; onClose: () => void; onDone: (n: NodeDetail) => void }) {
  const deactivate = node.status === 'ACTIVE';
  return (
    <ReasonDialog
      open
      tone={deactivate ? 'danger' : 'primary'}
      title={t(deactivate ? 'h.status.deactivateTitle' : 'h.status.reactivateTitle', { name: node.name })}
      description={t(deactivate ? 'h.status.deactivateBody' : 'h.status.reactivateBody')}
      confirmLabel={t(deactivate ? 'h.status.deactivate' : 'h.status.reactivate')}
      minReason={REASON_MIN}
      onClose={onClose}
      onConfirm={async (reason) => {
        const n = await hierarchyApi.updateNode(node.id, { status: deactivate ? 'INACTIVE' : 'ACTIVE', reason, version: node.version });
        toast.success(t(deactivate ? 'h.status.deactivated' : 'h.status.reactivated', { name: n.name }));
        onDone(n);
      }}
    />
  );
}

/* ---------------- move (with the quota effects) ---------------- */
export function MoveNodeDialog({
  node,
  levels,
  initialTarget = null,
  onClose,
  onDone,
}: {
  node: NodeDetail;
  levels: Map<string, PosLevel>;
  /** Drag-and-drop: the node it was dropped on (the dialog opens with it chosen; it can still be changed). */
  initialTarget?: HNode | null;
  onClose: () => void;
  onDone: (n: NodeDetail, oldParentId: string | null) => void;
}) {
  const ordered = useMemo(() => [...levels.values()].sort((a, b) => a.position - b.position), [levels]);
  // A drop on a node more than one level up (the level allows skipping levels) offers that level's nodes.
  const parentLevel = (initialTarget && levels.get(initialTarget.levelId)) || ordered[ordered.findIndex((l) => l.id === node.levelId) - 1];
  const [target, setTarget] = useState<HNode | null>(initialTarget);
  const quota = useLevelQuota(node.treeKey, parentLevel?.id);
  // Direct reports of the new parent today = people on its children (one page; the server re-checks exactly).
  const siblings = useAsync(target ? () => hierarchyApi.nodes(node.treeKey, { parentId: target.id }, 1, 100) : null, [target?.id]);
  const direct = (siblings.data?.rows ?? []).reduce((s, n) => s + n.assignmentCount, 0);
  const childAfter = (target?.childCount ?? 0) + 1;
  const directAfter = direct + node.assignmentCount;
  const over = Boolean(target && ((quota?.maxChildNodes != null && childAfter > quota.maxChildNodes) || (quota?.directReportLimit != null && directAfter > quota.directReportLimit)));
  // UI review M11: when the current parent is the only active node on its level there is nowhere to move to.
  const others = useAsync(parentLevel && !initialTarget ? () => hierarchyApi.nodes(node.treeKey, { levelId: parentLevel.id, status: 'ACTIVE' }, 1, 2) : null, [node.treeKey, parentLevel?.id]);
  const onlyParent = !initialTarget && Boolean(others.data && others.data.rows.filter((n) => n.id !== node.parentId).length === 0 && others.data.total <= 1);
  // Review L3: a node of the top level that still has a parent can become a root (organization-wide scope only).
  if (!parentLevel && node.parentId)
    return (
      <ReasonDialog
        open
        title={t('h.move.title', { name: node.name })}
        description={t('h.move.toTopBody', { name: node.name })}
        confirmLabel={t('h.move.toTop')}
        minReason={REASON_MIN}
        onClose={onClose}
        onConfirm={async (reason) => {
          const n = await hierarchyApi.moveNode(node.id, { newParentId: null, reason, version: node.version });
          toast.success(t('h.move.toTopDone', { name: n.name }));
          onDone(n, node.parentId);
        }}
      />
    );
  if (onlyParent)
    return (
      <Dialog
        open
        onClose={onClose}
        title={t('h.move.title', { name: node.name })}
        size="md"
        footer={
          <Button variant="ghost" onClick={onClose}>
            {t('common.close')}
          </Button>
        }
      >
        <Callout tone="info">
          <span data-testid="move-only-parent">{t('h.move.onlyParent', { name: node.name, level: levelName(parentLevel) })}</span>
        </Callout>
      </Dialog>
    );
  return (
    <ReasonDialog
      open
      title={t('h.move.title', { name: node.name })}
      description={t('h.move.body', { level: levelName(parentLevel) })}
      confirmLabel={t('h.move.confirm')}
      minReason={REASON_MIN}
      missing={target ? [] : [t('h.move.target')]}
      onClose={onClose}
      onConfirm={async (reason) => {
        const n = await hierarchyApi.moveNode(node.id, { newParentId: target!.id, reason, version: node.version });
        toast.success(t('h.move.done', { name: n.name, to: target!.name }));
        onDone(n, node.parentId);
      }}
    >
      {!parentLevel ? (
        <Callout tone="info">{t('h.move.top')}</Callout>
      ) : (
        <>
          <NodePicker treeKey={node.treeKey} levelId={parentLevel.id} value={target} onChange={setTarget} exclude={node.parentId ? [node.parentId] : []} label={t('h.move.target')} levels={levels} />
          {target && (
            <p className="mt-2 text-[13px]" data-testid="move-target" data-node-id={target.id}>
              {t('h.move.chosen', { name: target.name })}
            </p>
          )}
          {target && (
            <section className="mt-3 space-y-2 rounded-lg border border-line bg-slate-50 p-3" aria-label={t('h.move.effects')} data-testid="move-effects" data-over={over}>
              <h3 className="text-[13px] font-semibold">{t('h.move.effects')}</h3>
              <p className="text-[12px] text-ink-3">{t('h.move.effectsBody', { people: tn('h.count.people', node.assignmentCount), children: tn('h.count.nodes', node.childCount) })}</p>
              <QuotaLine label={t('h.quota.childrenOf', { name: target.name })} used={childAfter} limit={quota?.maxChildNodes ?? null} />
              {siblings.data && <QuotaLine label={t('h.quota.directOf', { name: target.name })} used={directAfter} limit={quota?.directReportLimit ?? null} />}
              {over && <p className="text-[12px] font-medium text-red-700">{t('h.quota.wouldExceed')}</p>}
            </section>
          )}
        </>
      )}
    </ReasonDialog>
  );
}

/** Review L3: delete an empty leaf (no node below, nobody current or planned on it); history is kept. */
export function DeleteNodeDialog({ node, onClose, onDone }: { node: NodeDetail; onClose: () => void; onDone: () => void }) {
  return (
    <ReasonDialog
      open
      tone="danger"
      title={t('h.delete.title', { name: node.name })}
      description={t('h.delete.body')}
      confirmLabel={t('h.delete.confirm')}
      minReason={REASON_MIN}
      onClose={onClose}
      onConfirm={async (reason) => {
        await hierarchyApi.deleteNode(node.id, { reason, version: node.version });
        toast.success(t('h.delete.done', { name: node.name }));
        onDone();
      }}
    />
  );
}

/* ---------------- assignments ---------------- */
/** Review M3: the default start (today) is left to the server, which counts it in the organization's time zone. */
const fromUnlessToday = (from: string) => (from && from !== todayIso() ? { effectiveFrom: from } : {});
/** UI review L10: without the back-dating permission the date fields start at today (the server refuses earlier). */
export function useMinDate(): string | undefined {
  const p = usePerms();
  return p.has(BACKDATE_PERMISSION) ? undefined : todayIso();
}

/**
 * Role of the position. Review M11: only the roles the person holds (the server refuses others with ROLE_NOT_HELD);
 * without a person yet, or when the person's record cannot be read, nothing but "no role" is offered.
 */
function RoleSelect({ value, onChange, id, userId }: { value: string; onChange: (v: string) => void; id: string; userId: string | null }) {
  const held = useAsync(userId ? () => rbacApi.user(userId) : null, [userId]);
  const roles = useMemo(() => (held.data?.roles ?? []).filter((r) => r.status === 'ACTIVE'), [held.data]);
  useEffect(() => {
    if (value && held.data && !roles.some((r) => r.id === value)) onChange('');
  }, [value, held.data, roles, onChange]);
  return (
    <>
      <Select
        id={id}
        value={value}
        onChange={onChange}
        disabled={!userId || held.loading}
        options={[{ value: '', label: held.loading ? t('common.loading') : t('h.asg.noRole') }, ...roles.map((r) => ({ value: r.id, label: r.name }))]}
      />
      {userId && held.data && !roles.length && <p className="mt-1 text-[12px] text-ink-3" data-testid="role-none-held">{t('h.asg.noRolesHeld')}</p>}
      {held.error && <p className="mt-1 text-[12px] text-ink-3">{t('h.asg.rolesUnreadable')}</p>}
    </>
  );
}

function DateField({ id, label, value, onChange, hint, min }: { id: string; label: string; value: string; onChange: (v: string) => void; hint?: string; min?: string }) {
  return (
    <Field label={label} required htmlFor={id} hint={hint}>
      <Input id={id} type="date" value={value} min={min} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
}

export function AssignDialog({ node, onClose, onDone }: { node: NodeDetail; onClose: () => void; onDone: (a: Assignment) => void }) {
  const [user, setUser] = useState<PickedUser | null>(null);
  const [roleId, setRoleId] = useState('');
  const [primary, setPrimary] = useState(true);
  const [from, setFrom] = useState(todayIso());
  const minDate = useMinDate();
  const missing = [...(!user ? [t('h.asg.person')] : []), ...(!from ? [t('h.asg.from.label')] : [])];
  return (
    <ReasonDialog
      open
      title={t('h.asg.addTitle', { name: node.name })}
      description={t('h.asg.addBody')}
      confirmLabel={t('h.asg.add')}
      minReason={REASON_MIN}
      missing={missing}
      onClose={onClose}
      onConfirm={async (reason) => {
        const a = await hierarchyApi.assign({ nodeId: node.id, userId: user!.id, roleId: roleId || null, isPrimary: primary, ...fromUnlessToday(from), reason });
        toast.success(t('h.asg.added', { name: a.userName, node: node.name }));
        onDone(a);
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('h.asg.person')} required htmlFor="asg-user" className="sm:col-span-2">
          <UserPicker id="asg-user" value={user} onChange={setUser} />
        </Field>
        <Field label={t('h.asg.role')} htmlFor="asg-role" hint={t('h.asg.roleHint')}>
          <RoleSelect id="asg-role" value={roleId} onChange={setRoleId} userId={user?.id ?? null} />
        </Field>
        <DateField id="asg-from" label={t('h.asg.from.label')} value={from} onChange={setFrom} min={minDate} hint={minDate ? t('h.date.noBackdate') : t('h.asg.backdateHint')} />
        <div className="sm:col-span-2">
          <Checkbox checked={primary} onChange={setPrimary} label={t('h.asg.primary')} description={t('h.asg.primaryHint')} />
        </div>
      </div>
    </ReasonDialog>
  );
}

export function EndAssignmentDialog({ row, onClose, onDone }: { row: Assignment; onClose: () => void; onDone: (a: Assignment) => void }) {
  const [to, setTo] = useState(todayIso());
  // Review L4: without back-dating the last day is yesterday at the earliest (the server refuses earlier).
  const minDay = useMinDate();
  const endMin = [addDays(row.effectiveFrom, -1), ...(minDay ? [addDays(minDay, -1)] : [])].sort().pop();
  return (
    <ReasonDialog
      open
      tone="danger"
      title={t('h.asg.endTitle', { name: row.userName, node: row.nodeName })}
      description={t('h.asg.endBody')}
      confirmLabel={t('h.asg.end')}
      minReason={REASON_MIN}
      missing={to ? [] : [t('h.asg.to.label')]}
      onClose={onClose}
      onConfirm={async (reason) => {
        const a = await hierarchyApi.endAssignment(row.id, { effectiveTo: to, reason, version: row.version });
        toast.success(t('h.asg.ended', { name: a.userName }));
        onDone(a);
      }}
    >
      <DateField id="asg-to" label={t('h.asg.to.label')} value={to} onChange={setTo} min={endMin} hint={t('h.asg.toHint')} />
    </ReasonDialog>
  );
}

export function TransferDialog({
  userId,
  userName,
  treeKey,
  levels,
  currentNodeId,
  mode = currentNodeId ? 'transfer' : 'place',
  onClose,
  onDone,
}: {
  userId: string;
  userName: string;
  treeKey: string;
  levels: Map<string, PosLevel>;
  currentNodeId?: string | null;
  /** UI review M5: placing an unplaced person reads "Place …", not "Transfer …". */
  mode?: 'place' | 'transfer';
  onClose: () => void;
  onDone: (to?: HNode) => void;
}) {
  const place = mode === 'place';
  const trees = useTrees(true);
  const tree = trees.data?.find((x) => x.key === treeKey);
  const minDate = useMinDate();
  const [target, setTarget] = useState<HNode | null>(null);
  const [from, setFrom] = useState(todayIso());
  const [roleId, setRoleId] = useState('');
  const [keepRole, setKeepRole] = useState(true);
  useEffect(() => setTarget(null), [treeKey]);
  const targetLabel = place ? t('h.place.target') : t('h.transfer.target');
  const missing = [...(!target ? [targetLabel] : []), ...(!from ? [t('h.asg.from.label')] : [])];
  return (
    <ReasonDialog
      open
      title={place ? t('h.place.title', { name: userName, tree: tree ? treeName(tree) : treeKey }) : t('h.transfer.title', { name: userName })}
      description={place ? t('h.place.body') : t('h.transfer.body')}
      confirmLabel={place ? t('h.place.confirm') : t('h.transfer.confirm')}
      minReason={REASON_MIN}
      missing={missing}
      onClose={onClose}
      onConfirm={async (reason) => {
        await hierarchyApi.transfer(userId, { treeKey, toNodeId: target!.id, ...fromUnlessToday(from), ...(keepRole && !place ? {} : { roleId: roleId || null }), reason });
        toast.success(t(place ? 'h.place.done' : 'h.transfer.done', { name: userName, to: target!.name }));
        onDone(target!);
      }}
    >
      <div className="space-y-3">
        <NodePicker treeKey={treeKey} value={target} onChange={setTarget} exclude={currentNodeId ? [currentNodeId] : []} label={targetLabel} levels={levels} />
        <div className="grid gap-3 sm:grid-cols-2">
          <DateField id="transfer-from" label={t('h.asg.from.label')} value={from} onChange={setFrom} min={minDate} hint={minDate ? t('h.date.noBackdate') : t('h.transfer.fromHint')} />
          <div>
            {!place && <Checkbox checked={keepRole} onChange={setKeepRole} label={t('h.transfer.keepRole')} />}
            {(place || !keepRole) && (
              <Field label={t('h.asg.role')} htmlFor="transfer-role" className="mt-2">
                <RoleSelect id="transfer-role" value={roleId} onChange={setRoleId} userId={userId} />
              </Field>
            )}
          </div>
        </div>
      </div>
    </ReasonDialog>
  );
}
