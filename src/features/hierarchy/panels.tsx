/**
 * Side panels of the hierarchy screens: quota usage (per tree and level, used vs limit), unplaced people (no primary
 * reporting position — they see only their own data until placed), tree history with "view as of", and the level
 * list with the level settings editor (labels + settings → preview of the change → save with a reason).
 */
import { useMemo, useState } from 'react';
import { CalendarClock, Eye, History, Layers, Pencil, UserPlus, UserX } from 'lucide-react';
import { hasMessage, t, tn, type MessageKey } from '@/i18n';
import { usePerms } from '@/hooks';
import { fmtDateTime } from '@/lib/time';
import { toast } from '@/store/toast';
import { Badge, Button, Card, Checkbox, EmptyState, Field, Input, NumberInput, SearchInput } from '@/components/ui';
import { Async, DiffTable, Pager, ReasonDialog, useDebounced, usePaged } from '@/features/platform/ui';
import { pickLabel } from '@/features/platform/errors';
import { hierarchyApi } from './api';
import { levelLimits } from './engine';
import { activeLevelsOf, invalidateHierarchy, labelOf, levelName, treeName, useHierarchyPerms, useLevels, useQuotaUsage, useTrees } from './hooks';
import { TransferDialog } from './dialogs';
import { LevelChip, QuotaLine } from './ui';
import { REASON_MIN, type HistoryRow, type Level, type LevelSettings, type UnplacedUser } from './schemas';

/* ---------------- quota usage ---------------- */
export function QuotaPanel({ treeKey }: { treeKey?: string }) {
  const usage = useQuotaUsage();
  const trees = useTrees();
  return (
    <Async state={usage} missingAsPending>
      {(u) => (
        <div className="space-y-4" data-testid="quota-panel">
          {u.trees
            .filter((x) => !treeKey || x.treeKey === treeKey)
            .map((tr) => {
              const meta = trees.data?.find((x) => x.key === tr.treeKey);
              return (
                <Card key={tr.treeKey}>
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-[15px] font-semibold">{meta ? treeName(meta) : tr.treeKey}</h2>
                    <div className="w-60">
                      <QuotaLine label={t('h.quota.levels')} used={tr.levelsUsed} limit={tr.maxLevels} testId={`quota-levels-${tr.treeKey}`} />
                    </div>
                  </div>
                  {!tr.levels.length ? (
                    <EmptyState title={t('h.quota.noLevels')} compact />
                  ) : (
                    <ul className="divide-y divide-line">
                      {tr.levels.map((l) => {
                        const limits = levelLimits(l);
                        return (
                          <li key={l.levelId} className="grid gap-3 py-3 md:grid-cols-[200px_1fr]" data-testid="quota-level" data-level-key={l.levelKey}>
                            <div>
                              <LevelChip position={l.position} name={labelOf(l.labels, l.levelKey)} />
                              <p className="mt-1 text-[12px] text-ink-3">{t('h.quota.levelCounts', { nodes: tn('h.count.nodes', l.nodes), users: tn('h.count.people', l.users) })}</p>
                            </div>
                            {limits.length ? (
                              <div className="grid gap-3 sm:grid-cols-2">
                                {limits.map(([kind, used, limit]) => (
                                  <QuotaLine key={kind} label={t(`h.quota.kind.${kind}`, { node: kind === 'maxChildNodes' ? (l.widestNode?.name ?? '—') : (l.busiestNode?.name ?? '—') })} used={used} limit={limit} testId={`quota-${kind}`} />
                                ))}
                              </div>
                            ) : (
                              <p className="text-[12px] text-ink-3">{t('h.quota.unlimited')}</p>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </Card>
              );
            })}
          <p className="text-[12px] text-ink-3">{t('h.quota.source')}</p>
        </div>
      )}
    </Async>
  );
}

/* ---------------- unplaced people ---------------- */
export function UnplacedPanel() {
  const perms = useHierarchyPerms();
  const me = usePerms();
  const [q, setQ] = useState('');
  const search = useDebounced(q.trim(), 300);
  const [nonce, setNonce] = useState(0);
  const list = usePaged((page) => hierarchyApi.unplaced({ search: search || undefined }, page), [search, nonce]);
  const levels = useLevels('ORG_REPORTING');
  const levelMap = useMemo(() => new Map(activeLevelsOf(levels.data).map((l) => [l.id, l])), [levels.data]);
  const [place, setPlace] = useState<UnplacedUser | null>(null);
  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
        <div>
          <h2 className="text-[15px] font-semibold">{t('h.unplaced.title')}</h2>
          <p className="text-[12px] text-ink-3">{t('h.unplaced.hint')}</p>
        </div>
        <SearchInput value={q} onChange={setQ} placeholder={t('h.unplaced.search')} className="w-64" />
      </div>
      <Async state={list} missingAsPending isEmpty={(d) => !d.rows.length} empty={<EmptyState icon={UserX} title={search ? t('h.unplaced.noMatch') : t('h.unplaced.none')} compact />}>
        {(d) => (
          <>
            <ul className="divide-y divide-line" data-testid="unplaced-list">
              {d.rows.map((u) => (
                <li key={u.userId} className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-[13px]" data-testid="unplaced-row" data-user-id={u.userId}>
                  <div className="min-w-0 flex-1">
                    <span className="font-medium">{u.name}</span> {u.employeeCode && <span className="font-mono text-[11px] text-ink-3">{u.employeeCode}</span>}
                    <div className="text-[12px] text-ink-3">{u.roleNames.join(', ') || t('h.unplaced.noRoles')}</div>
                  </div>
                  <Badge tone="amber">{t('h.unplaced.badge')}</Badge>
                  {perms.assign && me.has('hierarchy.node.view') && (
                    <Button size="xs" icon={UserPlus} onClick={() => setPlace(u)} aria-label={t('h.unplaced.placeAria', { name: u.name })}>
                      {t('h.unplaced.place')}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
            <Pager page={d.page} pageSize={d.pageSize} total={d.total} hasMore={d.hasMore} onPage={list.setPage} />
          </>
        )}
      </Async>
      {place && (
        <TransferDialog
          userId={place.userId}
          userName={place.name}
          treeKey="ORG_REPORTING"
          levels={levelMap}
          onClose={() => setPlace(null)}
          onDone={() => {
            setPlace(null);
            setNonce((n) => n + 1);
            invalidateHierarchy();
          }}
        />
      )}
    </Card>
  );
}

/* ---------------- history + view as of ---------------- */
export function HistoryPanel({ treeKey, onViewAsOf }: { treeKey: string; onViewAsOf: (date: string) => void }) {
  const list = usePaged((page) => hierarchyApi.history(treeKey, page), [treeKey]);
  return (
    <Card padded={false}>
      <div className="border-b border-line px-4 py-3">
        <h2 className="text-[15px] font-semibold">{t('h.history.title')}</h2>
        <p className="text-[12px] text-ink-3">{t('h.history.hint')}</p>
      </div>
      <Async state={list} missingAsPending isEmpty={(d) => !d.rows.length} empty={<EmptyState icon={History} title={t('h.history.none')} compact />}>
        {(d) => (
          <>
            <ol className="divide-y divide-line" data-testid="history-list">
              {d.rows.map((h) => (
                <li key={h.id} className="flex flex-wrap items-start gap-3 px-4 py-2.5 text-[13px]" data-testid="history-row" data-action={h.action}>
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">{historyText(h)}</div>
                    <div className="text-[12px] text-ink-3">
                      {fmtDateTime(h.createdAt)} · {h.actorName ?? t('h.history.system')} · {t('h.history.version', { n: h.treeVersion })}
                    </div>
                    {h.reason && <div className="text-[12px] text-ink-2">“{h.reason}”</div>}
                  </div>
                  <Button size="xs" variant="ghost" icon={Eye} onClick={() => onViewAsOf(h.createdAt.slice(0, 10))} aria-label={t('h.history.viewAsOfAria', { date: h.createdAt.slice(0, 10) })}>
                    {t('h.history.viewAsOf')}
                  </Button>
                </li>
              ))}
            </ol>
            <Pager page={d.page} pageSize={d.pageSize} total={d.total} hasMore={d.hasMore} onPage={list.setPage} />
          </>
        )}
      </Async>
    </Card>
  );
}

/* ---------------- levels + settings ---------------- */
const BOOL_SETTINGS = ['planningResponsibility', 'approvalResponsibility', 'targetResponsibility', 'territoryScope', 'customerScope'] as const;

export function LevelsPanel({ treeKey }: { treeKey: string }) {
  const perms = useHierarchyPerms();
  const levels = useLevels(treeKey);
  const [edit, setEdit] = useState<Level | null>(null);
  return (
    <Async state={levels} missingAsPending isEmpty={(d) => !d.length} empty={<EmptyState icon={Layers} title={t('h.levels.none')} compact />}>
      {(all) => {
        const active = activeLevelsOf(all);
        const retired = all.filter((l) => !l.active);
        return (
          <Card padded={false}>
            <div className="border-b border-line px-4 py-3">
              <h2 className="text-[15px] font-semibold">{t('h.levels.title')}</h2>
              <p className="text-[12px] text-ink-3">{t('h.levels.hint')}</p>
            </div>
            <ol className="divide-y divide-line" data-testid="levels-list">
              {active.map((l) => (
                <li key={l.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-[13px]" data-testid="level-row" data-level-key={l.key}>
                  <LevelChip position={l.position} name={levelName(l)} />
                  <span className="font-mono text-[11px] text-ink-3">{l.key}</span>
                  <span className="text-[12px] text-ink-3">{t('h.quota.levelCounts', { nodes: tn('h.count.nodes', l.nodeCount ?? 0), users: tn('h.count.people', l.userCount ?? 0) })}</span>
                  <span className="flex flex-wrap gap-1">
                    {BOOL_SETTINGS.filter((k) => l.settings[k]).map((k) => (
                      <Badge key={k} tone="teal">
                        {t(`h.levels.setting.${k}`)}
                      </Badge>
                    ))}
                    {l.settings.directReportLimit != null && <Badge tone="neutral">{tn('h.levels.drl', l.settings.directReportLimit)}</Badge>}
                  </span>
                  {perms.manageLevel && (
                    <Button size="xs" variant="ghost" icon={Pencil} className="ml-auto" onClick={() => setEdit(l)} aria-label={t('h.levels.editAria', { name: levelName(l) })}>
                      {t('h.levels.edit')}
                    </Button>
                  )}
                </li>
              ))}
            </ol>
            {retired.length > 0 && <p className="border-t border-line px-4 py-2 text-[12px] text-ink-3">{t('h.levels.retired', { names: retired.map((l) => levelName(l)).join(', ') })}</p>}
            {edit && (
              <LevelSettingsDialog
                level={edit}
                onClose={() => setEdit(null)}
                onDone={() => {
                  setEdit(null);
                  invalidateHierarchy();
                }}
              />
            )}
          </Card>
        );
      }}
    </Async>
  );
}

function LevelSettingsDialog({ level, onClose, onDone }: { level: Level; onClose: () => void; onDone: () => void }) {
  const [en, setEn] = useState(level.labels.en);
  const [hi, setHi] = useState(level.labels.hi ?? '');
  const [mr, setMr] = useState(level.labels.mr ?? '');
  const [settings, setSettings] = useState<LevelSettings>({ ...level.settings });
  const labels = { en: en.trim(), ...(hi.trim() ? { hi: hi.trim() } : {}), ...(mr.trim() ? { mr: mr.trim() } : {}) };
  const before = { labels: level.labels, settings: level.settings };
  const after = { labels, settings };
  const changed = JSON.stringify(before) !== JSON.stringify(after);
  return (
    <ReasonDialog
      open
      title={t('h.levels.editTitle', { name: levelName(level) })}
      description={t('h.levels.editBody')}
      confirmLabel={t('h.levels.publish')}
      minReason={REASON_MIN}
      missing={[...(!en.trim() ? [t('h.levels.labelEn')] : []), ...(!changed ? [t('h.levels.noChange')] : [])]}
      onClose={onClose}
      onConfirm={async (reason) => {
        await hierarchyApi.updateLevel(level.treeKey, level.id, { labels, settings, publish: true, reason, version: level.version });
        toast.success(t('h.levels.saved'));
        onDone();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t('h.levels.labelEn')} required htmlFor="lvl-en">
          <Input id="lvl-en" value={en} onChange={(e) => setEn(e.target.value)} maxLength={80} />
        </Field>
        <Field label={t('h.levels.labelHi')} htmlFor="lvl-hi">
          <Input id="lvl-hi" value={hi} onChange={(e) => setHi(e.target.value)} maxLength={80} lang="hi" />
        </Field>
        <Field label={t('h.levels.labelMr')} htmlFor="lvl-mr">
          <Input id="lvl-mr" value={mr} onChange={(e) => setMr(e.target.value)} maxLength={80} lang="mr" />
        </Field>
      </div>
      <fieldset className="mt-3 grid gap-2 sm:grid-cols-2">
        <legend className="mb-1 text-[13px] font-medium">{t('h.levels.responsibilities')}</legend>
        {BOOL_SETTINGS.map((k) => (
          <Checkbox key={k} checked={Boolean(settings[k])} onChange={(v) => setSettings((s) => ({ ...s, [k]: v }))} label={t(`h.levels.setting.${k}`)} />
        ))}
      </fieldset>
      <Field className="mt-3" label={t('h.levels.drlLabel')} hint={t('h.levels.drlHint')}>
        <NumberInput aria-label={t('h.levels.drlLabel')} value={settings.directReportLimit ?? null} onChange={(v) => setSettings((s) => ({ ...s, directReportLimit: v ?? null }))} min={1} />
      </Field>
      {changed && (
        <section className="mt-3" aria-label={t('h.levels.preview')} data-testid="level-preview">
          <h3 className="mb-1 flex items-center gap-1 text-[13px] font-semibold">
            <CalendarClock size={14} aria-hidden /> {t('h.levels.preview')}
          </h3>
          <DiffTable before={before} after={after} beforeLabel={t('h.levels.now')} afterLabel={t('h.levels.after')} />
        </section>
      )}
    </ReasonDialog>
  );
}

/**
 * A history row in the reader's language, built from `action` + `params` (the server's i18n contract): the action's
 * label plus the names it carries (node, person, target node, level label); `summary` (English) is the fallback for
 * an action this client does not know. A restructure is `restructured` with `params.operation`.
 */
export function historyText(h: Pick<HistoryRow, 'action' | 'params' | 'summary'>): string {
  const p = h.params ?? {};
  const legacy = /^restructure\.(.*)$/.exec(h.action)?.[1]?.toUpperCase();
  const op = h.action === 'restructured' ? (typeof p.operation === 'string' ? p.operation : '') : legacy;
  const key = op !== undefined ? `h.hist.restructure.${op}` : `h.hist.${h.action}`;
  if (!hasMessage(key)) return h.summary;
  const labels = p.labels && typeof p.labels === 'object' ? pickLabel(p.labels as Record<string, string>) : '';
  const names = [p.name, p.nodeName, p.userName, p.toNodeName, labels].filter((v): v is string => typeof v === 'string' && v.length > 0);
  // Without any name the English summary says more — except for actions that carry none (system / tree-wide).
  if (!names.length && op === undefined && !NAMELESS.has(h.action)) return h.summary;
  return [t(key as MessageKey), ...names].join(' · ');
}
const NAMELESS = new Set(['closure.rebuilt', 'tree.created']);
