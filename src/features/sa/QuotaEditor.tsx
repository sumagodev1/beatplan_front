import type { HierarchyQuota, TreeKey } from '@/types';
import type { LevelUsage } from '@/lib/hierarchy';
import { cn } from '@/lib/utils';
import { NumberInput, QuotaMeter } from '@/components/ui';

export const TREE_TITLE: Record<TreeKey, string> = { ORG_REPORTING: 'Reporting tree (people)', TERRITORY: 'Territory tree (geography)' };

/** Fill quota rows for levels 1..maxLevels for both trees (missing rows = unlimited). */
export function normalizeQuotas(quotas: HierarchyQuota[], maxLevels: number): HierarchyQuota[] {
  const out: HierarchyQuota[] = [];
  for (const tree of ['ORG_REPORTING', 'TERRITORY'] as TreeKey[]) {
    for (let i = 1; i <= maxLevels; i++) {
      const q = quotas.find((x) => x.treeKey === tree && x.levelNo === i);
      out.push(q ? { ...q } : { treeKey: tree, levelNo: i, maxUsersInLevel: null, maxUsersPerNode: null, maxChildNodes: null });
    }
  }
  return out;
}

/** Quota values below what the tenant already uses. */
export function quotaViolations(quotas: HierarchyQuota[], usage: Record<TreeKey, LevelUsage[]>, maxLevels: number): string[] {
  const out: string[] = [];
  for (const tree of ['ORG_REPORTING', 'TERRITORY'] as TreeKey[]) {
    const u = usage[tree];
    if (u.length > maxLevels) out.push(`${TREE_TITLE[tree]}: ${u.length} active levels exceed the maximum of ${maxLevels}.`);
    for (const lu of u) {
      const q = quotas.find((x) => x.treeKey === tree && x.levelNo === lu.levelNo);
      if (!q) continue;
      const name = `${tree === 'ORG_REPORTING' ? 'Reporting' : 'Territory'} L${lu.levelNo} (${lu.level.levelName})`;
      if (q.maxUsersInLevel !== null && lu.userCount > q.maxUsersInLevel) out.push(`${name}: ${lu.userCount} users assigned > limit ${q.maxUsersInLevel}.`);
      if (q.maxUsersPerNode !== null && lu.maxUsersOnNode > q.maxUsersPerNode) out.push(`${name}: a node has ${lu.maxUsersOnNode} users > limit ${q.maxUsersPerNode} per node.`);
      if (q.maxChildNodes !== null && lu.maxChildrenOnNode > q.maxChildNodes) out.push(`${name}: a node has ${lu.maxChildrenOnNode} child nodes > limit ${q.maxChildNodes}.`);
    }
  }
  return out;
}

export function QuotaEditor({
  tree,
  quotas,
  maxLevels,
  onChange,
  usage,
  levelNames,
}: {
  tree: TreeKey;
  quotas: HierarchyQuota[];
  maxLevels: number;
  onChange: (q: HierarchyQuota[]) => void;
  usage?: LevelUsage[];
  levelNames?: string[];
}) {
  const rows = normalizeQuotas(quotas, maxLevels).filter((q) => q.treeKey === tree);
  const set = (levelNo: number, key: 'maxUsersInLevel' | 'maxUsersPerNode' | 'maxChildNodes', v: number | null) => {
    const all = normalizeQuotas(quotas, maxLevels).map((q) => (q.treeKey === tree && q.levelNo === levelNo ? { ...q, [key]: v === null ? null : Math.max(0, Math.round(v)) } : q));
    onChange(all);
  };
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-left text-[13px]">
        <thead>
          <tr className="border-b border-line bg-slate-50/80 text-xs text-ink-3">
            <th className="px-3 py-2 font-medium">Level</th>
            <th className="px-3 py-2 font-medium">Max users in level</th>
            <th className="px-3 py-2 font-medium">Max users per node</th>
            <th className="px-3 py-2 font-medium">Max child nodes per parent</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((q) => {
            const lu = usage?.find((u) => u.levelNo === q.levelNo);
            const name = lu?.level.levelName ?? levelNames?.[q.levelNo - 1];
            const bad = (limit: number | null, used: number | undefined) => limit !== null && used !== undefined && used > limit;
            return (
              <tr key={q.levelNo} className="border-b border-line align-top last:border-0">
                <td className="px-3 py-2.5">
                  <div className="font-medium">L{q.levelNo}</div>
                  <div className="text-xs text-ink-3">{name ?? <span className="italic">not created yet</span>}</div>
                  {lu && <div className="text-[11px] text-ink-4">{lu.nodeCount} nodes</div>}
                </td>
                {(
                  [
                    ['maxUsersInLevel', lu?.userCount, 'users'],
                    ['maxUsersPerNode', lu?.maxUsersOnNode, 'busiest node'],
                    ['maxChildNodes', lu?.maxChildrenOnNode, 'largest parent'],
                  ] as const
                ).map(([key, used, what]) => (
                  <td key={key} className="px-3 py-2.5">
                    <NumberInput value={q[key]} onChange={(v) => set(q.levelNo, key, v)} min={0} className={cn('max-w-[160px]', bad(q[key], used) && '[&_input]:border-red-400')} />
                    {used !== undefined ? (
                      <QuotaMeter used={used} limit={q[key]} label={what} className="mt-1.5 max-w-[160px]" />
                    ) : (
                      <div className="mt-1 text-[11px] text-ink-4">{q[key] === null ? 'Unlimited' : ''}</div>
                    )}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="px-3 pt-2 text-[11px] text-ink-3">Leave a value empty for unlimited. Level numbers are positions in the tree, so quotas stay valid when the tenant inserts a middle level.</p>
    </div>
  );
}
