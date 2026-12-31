/**
 * Hierarchy / user quota manager (J.2 SA-6, PHASE3_CONTRACT §4 GET/PUT /platform/tenants/:id/quotas): per tree and
 * level, users in the level, users per node and child nodes (empty = unlimited). The full set is saved with a reason.
 */
import { useState } from 'react';
import { Plus, Save, Trash2 } from 'lucide-react';
import { useAsyncFor } from '@/auth/hooks';
import { t } from '@/i18n';
import { toast } from '@/store/toast';
import { Badge, Callout, EmptyState, Input, Panel } from '@/components/ui';
import { platformApi } from '../api';
import { codeLabel } from '../errors';
import { TREE_KEYS, type LevelQuotaInput, type LevelQuotaRow } from '../schemas';
import { Async, ReasonDialog, TEXT_TONE, WriteButton, WriteIconButton } from '../ui';
import { cn } from '@/lib/utils';
import { QuotaAlerts } from './QuotaAlerts';

type Row = LevelQuotaInput & { usersAtLevel: number };
const toRow = (q: LevelQuotaRow): Row => ({
  treeKey: q.treeKey as Row['treeKey'],
  levelOrder: q.levelOrder,
  levelName: q.levelName,
  maxUsersInLevel: q.maxUsersInLevel,
  maxUsersPerNode: q.maxUsersPerNode,
  maxChildNodes: q.maxChildNodes,
  usersAtLevel: q.usersAtLevel,
});

export function QuotasPanel({ tenantId, maxLevels }: { tenantId: string; maxLevels: number }) {
  const quotas = useAsyncFor(tenantId, () => platformApi.quotas(tenantId), [tenantId]);
  // E7: open threshold alerts come with the organization's entitlements (absent on an older backend → nothing shown).
  const ent = useAsyncFor(tenantId, () => platformApi.entitlements(tenantId), [tenantId]);
  return (
    <>
      <QuotaAlerts alerts={ent.data?.alerts} audience="platform" />
      <Async state={quotas}>{(rows) => <QuotaEditor key={tenantId + JSON.stringify(rows)} tenantId={tenantId} maxLevels={maxLevels} initial={rows.map(toRow)} onSaved={quotas.reload} />}</Async>
    </>
  );
}

function QuotaEditor({ tenantId, maxLevels, initial, onSaved }: { tenantId: string; maxLevels: number; initial: Row[]; onSaved: () => void }) {
  const [rows, setRows] = useState<Row[]>(initial);
  const [saving, setSaving] = useState(false);
  const dirty = JSON.stringify(rows) !== JSON.stringify(initial);
  const errors = rows.map((r) =>
    r.levelOrder > maxLevels
      ? t('sa.quota.tooDeep', { max: maxLevels })
      : r.maxUsersInLevel !== null && r.maxUsersInLevel !== undefined && r.maxUsersInLevel < r.usersAtLevel
        ? t('sa.quota.belowUsage', { n: r.usersAtLevel })
        : null,
  );
  const dupes = new Set(rows.map((r) => `${r.treeKey}:${r.levelOrder}`)).size !== rows.length;
  const valid = errors.every((e) => !e) && !dupes;
  const update = (i: number, patch: Partial<Row>) => setRows((x) => x.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const add = (treeKey: Row['treeKey']) => {
    const used = rows.filter((r) => r.treeKey === treeKey).map((r) => r.levelOrder);
    const next = Array.from({ length: maxLevels }, (_, i) => i + 1).find((n) => !used.includes(n));
    if (next) setRows((x) => [...x, { treeKey, levelOrder: next, levelName: null, maxUsersInLevel: null, maxUsersPerNode: null, maxChildNodes: null, usersAtLevel: 0 }]);
  };
  const save = async (reason: string) => {
    await platformApi.updateQuotas(
      tenantId,
      rows.map(({ usersAtLevel: _u, ...q }) => q),
      reason,
    );
    toast.success(t('sa.quota.saved'));
    setSaving(false);
    onSaved();
  };

  return (
    <div className="space-y-4">
      <Callout tone="info">
        {t('sa.quota.help', { max: maxLevels })} <span data-testid="quota-shift-hint">{t('sa.quota.shifted')}</span>
      </Callout>
      {TREE_KEYS.map((tree) => {
        const list = rows
          .map((r, i) => ({ r, i }))
          .filter((x) => x.r.treeKey === tree)
          .sort((a, b) => a.r.levelOrder - b.r.levelOrder);
        return (
          <Panel
            key={tree}
            title={codeLabel('p.tree', tree)}
            bodyClassName="p-0"
            actions={
              <WriteButton size="xs" icon={Plus} onClick={() => add(tree)} disabled={list.length >= maxLevels}>
                {t('sa.quota.addLevel')}
              </WriteButton>
            }
          >
            {list.length === 0 ? (
              <EmptyState title={t('sa.quota.none')} compact />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[13px]">
                  <caption className="sr-only">{codeLabel('p.tree', tree)}</caption>
                  <thead className="border-b border-line bg-slate-50 text-xs text-ink-3">
                    <tr>
                      <th scope="col" className="px-3 py-2 font-medium">
                        {t('sa.quota.level')}
                      </th>
                      <th scope="col" className="px-3 py-2 font-medium">
                        {t('sa.quota.name')}
                      </th>
                      <th scope="col" className="px-3 py-2 font-medium">
                        {t('sa.quota.inLevel')}
                      </th>
                      <th scope="col" className="px-3 py-2 font-medium">
                        {t('sa.quota.perNode')}
                      </th>
                      <th scope="col" className="px-3 py-2 font-medium">
                        {t('sa.quota.children')}
                      </th>
                      <th scope="col" className="px-3 py-2 font-medium">
                        {t('sa.quota.users')}
                      </th>
                      <th scope="col" className="px-3 py-2">
                        <span className="sr-only">{t('p.col.actions')}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map(({ r, i }) => (
                      <tr key={i} className="border-b border-line last:border-0 align-top">
                        <td className="w-24 px-3 py-2">
                          <label className="sr-only" htmlFor={`q-${tree}-${i}-lvl`}>
                            {t('sa.quota.level')}
                          </label>
                          <Input
                            id={`q-${tree}-${i}-lvl`}
                            type="number"
                            min={1}
                            max={50}
                            value={r.levelOrder}
                            onChange={(e) => update(i, { levelOrder: Number(e.target.value) || 1 })}
                            inputSize="sm"
                          />
                        </td>
                        <td className="px-3 py-2">
                          <label className="sr-only" htmlFor={`q-${tree}-${i}-name`}>
                            {t('sa.quota.name')}
                          </label>
                          <Input id={`q-${tree}-${i}-name`} value={r.levelName ?? ''} onChange={(e) => update(i, { levelName: e.target.value || null })} inputSize="sm" placeholder={t('p.optional')} />
                        </td>
                        {(['maxUsersInLevel', 'maxUsersPerNode', 'maxChildNodes'] as const).map((k) => (
                          <td key={k} className="w-32 px-3 py-2">
                            <label className="sr-only" htmlFor={`q-${tree}-${i}-${k}`}>
                              {t(`sa.quota.${k}`)}
                            </label>
                            <Input
                              id={`q-${tree}-${i}-${k}`}
                              type="number"
                              min={0}
                              value={r[k] ?? ''}
                              placeholder={t('p.unlimited')}
                              onChange={(e) => update(i, { [k]: e.target.value === '' ? null : Number(e.target.value) })}
                              inputSize="sm"
                            />
                          </td>
                        ))}
                        <td className="px-3 py-2">
                          <Badge tone="neutral">{r.usersAtLevel}</Badge>
                          {errors[i] && <p className={cn("mt-1 text-xs", TEXT_TONE.danger)}>{errors[i]}</p>}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <WriteIconButton
                            icon={Trash2}
                            label={t('sa.quota.removeLevel', { n: r.levelOrder })}
                            size="sm"
                            onClick={() => setRows((x) => x.filter((_, j) => j !== i))}
                            disabled={r.usersAtLevel > 0}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        );
      })}
      {dupes && <Callout tone="danger">{t('sa.quota.dupes')}</Callout>}
      <div className="flex justify-end gap-2">
        <WriteButton disabled={!dirty} onClick={() => setRows(initial)}>
          {t('p.discard')}
        </WriteButton>
        <WriteButton variant="primary" icon={Save} disabled={!dirty || !valid} onClick={() => setSaving(true)}>
          {t('sa.quota.save')}
        </WriteButton>
      </div>
      <ReasonDialog open={saving} title={t('sa.quota.save')} confirmLabel={t('p.save')} onClose={() => setSaving(false)} onConfirm={save} />
    </div>
  );
}
