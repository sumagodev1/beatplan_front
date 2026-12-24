/**
 * Side panels of the hierarchy screens: quota usage (per tree and level, used vs limit), unplaced people (no primary
 * reporting position — they see only their own data until placed), tree history with "view as of", and the level
 * list with the level settings editor (labels + settings → save a draft → the server's preview → publish or discard)
 * and level activation.
 */
import { useId, useMemo, useRef, useState } from 'react';
import { CalendarClock, Eye, History, Layers, Pencil, Power, ShieldCheck, Trash2, UserPlus, UserX } from 'lucide-react';
import { hasMessage, t, tn, type MessageKey } from '@/i18n';
import { usePerms } from '@/hooks';
import { orgDayOf } from '@/lib/time';
import { formatOrgDateTime } from '@/lib/orgFormat';
import { toast } from '@/store/toast';
import { useAsync } from '@/auth/hooks';
import { Badge, Button, Callout, Card, Checkbox, Dialog, EmptyState, Field, Input, NumberInput, SearchInput, Select, Textarea } from '@/components/ui';
import { ActionError, Async, DiffTable, Pager, ReasonDialog, useDebounced, usePaged } from '@/features/platform/ui';
import { rbacApi } from '@/features/rbac/api';
import { pickLabel } from '@/features/platform/errors';
import { hierarchyApi } from './api';
import { addDays, levelLimits } from './engine';
import { activeLevelsOf, invalidateHierarchy, labelOf, levelName, treeName, useHierarchyPerms, useLevels, useQuotaUsage, useTrees } from './hooks';
import { TransferDialog } from './dialogs';
import { LevelChip, QuotaLine } from './ui';
import { LEVEL_VISIBILITY, REASON_MIN, REPORTING_TREE, type HistoryRow, type IntegrityReport, type Level, type LevelSettings, type LevelUpdateResponse, type UnplacedUser } from './schemas';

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
                                  <QuotaLine key={kind} label={t(`h.quota.kind.${kind}`, { node: (kind === 'maxChildNodes' ? l.widestNode?.name : kind === 'directReportLimit' ? l.mostDirectReports?.name : l.busiestNode?.name) ?? '—' })} used={used} limit={limit} testId={`quota-${kind}`} />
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
  const levels = useLevels(REPORTING_TREE);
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
          treeKey={REPORTING_TREE}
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
/**
 * Review L3: the support integrity check of a tree (closure rows, orphans) for whoever may restructure it with the
 * organization-wide scope; a broken closure can be rebuilt (with a reason).
 */
export function IntegrityPanel({ treeKey }: { treeKey: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [report, setReport] = useState<IntegrityReport | null>(null);
  const [repair, setRepair] = useState(false);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setReport(await hierarchyApi.integrityCheck(treeKey));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="mt-4">
      <div className="flex flex-wrap items-start justify-between gap-2" data-testid="integrity-panel">
        <div>
          <h2 className="text-[15px] font-semibold">{t('h.integrity.title')}</h2>
          <p className="text-[12px] text-ink-3">{t('h.integrity.hint')}</p>
        </div>
        <Button size="sm" variant="ghost" icon={ShieldCheck} onClick={run} loading={busy} data-testid="integrity-run">
          {t('h.integrity.run')}
        </Button>
      </div>
      {error ? <ActionError error={error} /> : null}
      {report && (
        <div className="mt-3" data-testid="integrity-report" data-ok={report.ok}>
          <Callout tone={report.ok ? 'success' : 'danger'} title={report.repaired ? t('h.integrity.repaired') : report.ok ? t('h.integrity.ok') : t('h.integrity.broken')}>
            {t('h.integrity.counts', { nodes: report.nodes, rows: report.closureRows, missing: report.missingRows, extra: report.extraRows, depth: report.wrongDepth, orphans: report.orphans })}
          </Callout>
          {!report.ok && !report.repaired && (
            <Button size="sm" className="mt-2" variant="danger" onClick={() => setRepair(true)} data-testid="integrity-repair">
              {t('h.integrity.repair')}
            </Button>
          )}
        </div>
      )}
      {repair && (
        <ReasonDialog
          open
          tone="danger"
          title={t('h.integrity.repairTitle')}
          description={t('h.integrity.repairBody')}
          confirmLabel={t('h.integrity.repair')}
          minReason={REASON_MIN}
          onClose={() => setRepair(false)}
          onConfirm={async (reason) => {
            setReport(await hierarchyApi.integrityCheck(treeKey, { repair: true, reason }));
            setRepair(false);
            void invalidateHierarchy();
          }}
        />
      )}
    </Card>
  );
}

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
                      {formatOrgDateTime(h.createdAt)} · {h.actorName ?? t('h.history.system')} · {t('h.history.version', { n: h.treeVersion })}
                    </div>
                    {h.reason && <div className="text-[12px] text-ink-2">“{h.reason}”</div>}
                  </div>
                  {/* Review M6: the organization's calendar day of the change; "before" = the tree on the day before it. */}
                  <span className="flex gap-1">
                    <Button size="xs" variant="ghost" icon={Eye} onClick={() => onViewAsOf(addDays(orgDayOf(new Date(h.createdAt)), -1))} aria-label={t('h.history.viewBeforeAria', { date: addDays(orgDayOf(new Date(h.createdAt)), -1) })} data-testid="history-before">
                      {t('h.history.viewBefore')}
                    </Button>
                    <Button size="xs" variant="ghost" icon={Eye} onClick={() => onViewAsOf(orgDayOf(new Date(h.createdAt)))} aria-label={t('h.history.viewAsOfAria', { date: orgDayOf(new Date(h.createdAt)) })}>
                      {t('h.history.viewAsOf')}
                    </Button>
                  </span>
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
  const [toggle, setToggle] = useState<Level | null>(null);
  const done = () => {
    setEdit(null);
    setToggle(null);
    invalidateHierarchy();
  };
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
              {active.map((l) => {
                const inUse = (l.nodeCount ?? 0) > 0;
                return (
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
                      {l.settings.allowSkipLevels && <Badge tone="neutral">{t('h.levels.allowSkipLevels')}</Badge>}
                      {l.draftSettings && (
                        <span data-testid="level-draft-badge">
                          <Badge tone="amber">{t('h.levels.draftBadge')}</Badge>
                        </span>
                      )}
                    </span>
                    {perms.manageLevel && (
                      <span className="ml-auto flex items-center gap-1">
                        <Button size="xs" variant="ghost" icon={Pencil} onClick={() => setEdit(l)} aria-label={t('h.levels.editAria', { name: levelName(l) })}>
                          {t('h.levels.edit')}
                        </Button>
                        {/* A level with nodes cannot be deactivated (LEVEL_IN_USE): say why up front. */}
                        <Button
                          size="xs"
                          variant="ghost"
                          icon={Power}
                          onClick={() => setToggle(l)}
                          disabled={inUse}
                          title={inUse ? tn('h.levels.inUse', l.nodeCount ?? 0) : undefined}
                          aria-label={t('h.levels.deactivateAria', { name: levelName(l) })}
                          data-testid="level-deactivate"
                        >
                          {t('h.levels.deactivate')}
                        </Button>
                        {inUse && <span className="sr-only">{tn('h.levels.inUse', l.nodeCount ?? 0)}</span>}
                      </span>
                    )}
                  </li>
                );
              })}
            </ol>
            {retired.length > 0 && (
              <div className="border-t border-line">
                <h3 className="px-4 pt-2 text-[12px] font-semibold text-ink-3">{t('h.levels.retiredTitle')}</h3>
                <ul className="divide-y divide-line" data-testid="retired-levels">
                  {retired.map((l) => (
                    <li key={l.id} className="flex flex-wrap items-center gap-3 px-4 py-2 text-[13px] text-ink-3" data-testid="retired-level-row" data-level-key={l.key}>
                      <span>{levelName(l)}</span>
                      <span className="font-mono text-[11px]">{l.key}</span>
                      <Badge tone="neutral">{t('h.levels.inactive')}</Badge>
                      {perms.manageLevel && (
                        <Button size="xs" variant="ghost" icon={Power} className="ml-auto" onClick={() => setToggle(l)} aria-label={t('h.levels.activateAria', { name: levelName(l) })} data-testid="level-activate">
                          {t('h.levels.activate')}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {edit && <LevelSettingsDialog level={edit} onClose={() => setEdit(null)} onDone={done} />}
            {toggle && <LevelActiveDialog level={toggle} onClose={() => setToggle(null)} onDone={done} />}
          </Card>
        );
      }}
    </Async>
  );
}

/** Activate / deactivate a level (PATCH { active }): refused with 409 LEVEL_IN_USE while live nodes sit on it. */
function LevelActiveDialog({ level, onClose, onDone }: { level: Level; onClose: () => void; onDone: () => void }) {
  const activate = !level.active;
  return (
    <ReasonDialog
      open
      tone={activate ? 'primary' : 'danger'}
      title={t(activate ? 'h.levels.activateTitle' : 'h.levels.deactivateTitle', { name: levelName(level) })}
      description={t(activate ? 'h.levels.activateBody' : 'h.levels.deactivateBody')}
      confirmLabel={t(activate ? 'h.levels.activate' : 'h.levels.deactivate')}
      minReason={REASON_MIN}
      onClose={onClose}
      onConfirm={async (reason) => {
        await hierarchyApi.updateLevel(level.treeKey, level.id, { active: activate, reason, version: level.version });
        toast.success(t(activate ? 'h.levels.activated' : 'h.levels.deactivated', { name: levelName(level) }));
        onDone();
      }}
    />
  );
}

/** Settings compared without empty values (absent, null, false, '' and [] all mean "not set"). */
function cleanSettings(s: LevelSettings): LevelSettings {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(s)) {
    if (v === undefined || v === null || v === false || v === '' || (Array.isArray(v) && !v.length)) continue;
    out[k] = Array.isArray(v) ? [...v].sort() : v;
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b))) as LevelSettings;
}
const sameSettings = (a: LevelSettings, b: LevelSettings) => JSON.stringify(cleanSettings(a)) === JSON.stringify(cleanSettings(b));

type LevelPreview = NonNullable<LevelUpdateResponse['preview']>;

/**
 * Level settings editor (§1 draft → preview → publish): step 1 edits the names (they apply at once) and every setting
 * of HierarchyLevelSettings and saves them as a DRAFT (PATCH without publish); step 2 shows the server's preview
 * (quota violations, nodes and people on the level) and publishes or discards the draft. A draft saved earlier opens
 * on step 2.
 */
function LevelSettingsDialog({ level, onClose, onDone }: { level: Level; onClose: () => void; onDone: () => void }) {
  const me = usePerms();
  const canTemplates = me.has('role.record.view');
  const templates = useAsync(canTemplates ? () => rbacApi.templates() : null, [canTemplates]);
  const [lvl, setLvl] = useState<Level>(level);
  const [step, setStep] = useState<'edit' | 'review'>(level.draftSettings ? 'review' : 'edit');
  const [preview, setPreview] = useState<LevelPreview | null>(null);
  const [en, setEn] = useState(level.labels.en);
  const [hi, setHi] = useState(level.labels.hi ?? '');
  const [mr, setMr] = useState(level.labels.mr ?? '');
  const [settings, setSettings] = useState<LevelSettings>({ ...(level.draftSettings ?? level.settings) });
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<null | 'save' | 'publish' | 'discard'>(null);
  const [error, setError] = useState<unknown>(null);
  const [checked, setChecked] = useState(false);
  const wrote = useRef(false);
  const reasonId = useId();

  const labels = { en: en.trim(), ...(hi.trim() ? { hi: hi.trim() } : {}), ...(mr.trim() ? { mr: mr.trim() } : {}) };
  const labelsChanged = JSON.stringify(labels) !== JSON.stringify({ en: lvl.labels.en, ...(lvl.labels.hi ? { hi: lvl.labels.hi } : {}), ...(lvl.labels.mr ? { mr: lvl.labels.mr } : {}) });
  const base = lvl.draftSettings ?? lvl.settings;
  const settingsChanged = !sameSettings(settings, base);
  const reasonOk = reason.trim().length >= REASON_MIN && reason.trim().length <= 500;
  const reasonError = checked && !reasonOk ? t('p.reasonMin', { n: REASON_MIN }) : null;
  const set = <K extends keyof LevelSettings>(k: K, v: LevelSettings[K]) => setSettings((s) => ({ ...s, [k]: v }));

  const close = () => {
    if (busy) return;
    if (wrote.current) onDone();
    else onClose();
  };
  const write = async (kind: 'save' | 'publish' | 'discard', run: () => Promise<void>) => {
    if (busy) return;
    if (!reasonOk || (kind === 'save' && !en.trim())) {
      setChecked(true);
      return;
    }
    setBusy(kind);
    setError(null);
    try {
      await run();
      setChecked(false);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };
  const save = () =>
    write('save', async () => {
      const r = await hierarchyApi.updateLevel(lvl.treeKey, lvl.id, {
        ...(labelsChanged ? { labels } : {}),
        ...(settingsChanged ? { settings: cleanSettings(settings) } : {}),
        reason: reason.trim(),
        version: lvl.version,
      });
      wrote.current = true;
      setLvl(r);
      if (settingsChanged) {
        setPreview(r.preview);
        setStep('review');
        toast.success(t('h.levels.draftSaved'));
      } else {
        toast.success(t('h.levels.renamed'));
        onDone();
      }
    });
  const publish = () =>
    write('publish', async () => {
      await hierarchyApi.updateLevel(lvl.treeKey, lvl.id, { publish: true, reason: reason.trim(), version: lvl.version });
      toast.success(t('h.levels.saved'));
      onDone();
    });
  const discard = () =>
    write('discard', async () => {
      await hierarchyApi.updateLevel(lvl.treeKey, lvl.id, { discardDraft: true, reason: reason.trim(), version: lvl.version });
      toast.success(t('h.levels.discarded'));
      onDone();
    });

  const knownTemplates = templates.data ?? [];
  const chosen = settings.defaultRoleTemplateKeys ?? [];
  const extraKeys = chosen.filter((k) => !knownTemplates.some((x) => x.key === k));
  const visibility = settings.visibility ?? '';
  const visOptions = [...LEVEL_VISIBILITY.map((v) => ({ value: v, label: t(`h.levels.visibility.${v}`) })), ...(visibility && !(LEVEL_VISIBILITY as readonly string[]).includes(visibility) ? [{ value: visibility, label: visibility }] : [])];

  const reasonField = (
    <Field className="mt-3" label={t('p.reason')} required htmlFor={reasonId} error={reasonError} hint={t('p.reasonMin', { n: REASON_MIN })}>
      <Textarea id={reasonId} value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} aria-required="true" aria-invalid={reasonError ? true : undefined} />
    </Field>
  );

  return (
    <Dialog
      open
      onClose={close}
      size="lg"
      title={t('h.levels.editTitle', { name: levelName(lvl) })}
      description={t(step === 'edit' ? 'h.levels.step1' : 'h.levels.step2')}
      footer={
        step === 'edit' ? (
          <>
            <Button variant="ghost" onClick={close} disabled={Boolean(busy)}>
              {t('common.cancel')}
            </Button>
            {lvl.draftSettings && !settingsChanged && !labelsChanged && (
              <Button variant="secondary" onClick={() => setStep('review')} disabled={Boolean(busy)} data-testid="level-back-review">
                {t('h.levels.backToDraft')}
              </Button>
            )}
            <Button loading={busy === 'save'} disabled={!settingsChanged && !labelsChanged} onClick={() => void save()} data-testid="level-save-draft">
              {settingsChanged ? t('h.levels.saveDraft') : t('h.levels.saveName')}
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={close} disabled={Boolean(busy)}>
              {t('common.close')}
            </Button>
            <Button
              variant="secondary"
              icon={Pencil}
              disabled={Boolean(busy)}
              onClick={() => {
                setSettings({ ...(lvl.draftSettings ?? lvl.settings) });
                setError(null);
                setStep('edit');
              }}
              data-testid="level-edit-draft"
            >
              {t('h.levels.editDraft')}
            </Button>
            <Button variant="danger" icon={Trash2} loading={busy === 'discard'} disabled={Boolean(busy) && busy !== 'discard'} onClick={() => void discard()} data-testid="level-discard">
              {t('h.levels.discard')}
            </Button>
            <Button
              loading={busy === 'publish'}
              disabled={(Boolean(busy) && busy !== 'publish') || Boolean(preview?.violations.length)}
              title={preview?.violations.length ? t('h.levels.violationsTitle') : undefined}
              onClick={() => void publish()}
              data-testid="level-publish"
            >
              {t('h.levels.publish')}
            </Button>
          </>
        )
      }
    >
      {step === 'edit' ? (
        <div data-testid="level-edit">
          {lvl.draftSettings && (
            <Callout tone="info" className="mb-3">
              {t('h.levels.editingDraft')}
            </Callout>
          )}
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={t('h.levels.labelEn')} required htmlFor="lvl-en" error={checked && !en.trim() ? t('h.levels.nameRequired') : null}>
              <Input id="lvl-en" value={en} onChange={(e) => setEn(e.target.value)} maxLength={80} />
            </Field>
            <Field label={t('h.levels.labelHi')} htmlFor="lvl-hi">
              <Input id="lvl-hi" value={hi} onChange={(e) => setHi(e.target.value)} maxLength={80} lang="hi" />
            </Field>
            <Field label={t('h.levels.labelMr')} htmlFor="lvl-mr">
              <Input id="lvl-mr" value={mr} onChange={(e) => setMr(e.target.value)} maxLength={80} lang="mr" />
            </Field>
          </div>
          <p className="mt-1 text-[12px] text-ink-3">{t('h.levels.labelsAtOnce')}</p>
          <fieldset className="mt-3 grid gap-2 sm:grid-cols-2">
            <legend className="mb-1 text-[13px] font-medium">{t('h.levels.responsibilities')}</legend>
            {BOOL_SETTINGS.map((k) => (
              <Checkbox key={k} checked={Boolean(settings[k])} onChange={(v) => set(k, v)} label={t(`h.levels.setting.${k}`)} />
            ))}
          </fieldset>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label={t('h.levels.drlLabel')} hint={t('h.levels.drlHint')}>
              <NumberInput aria-label={t('h.levels.drlLabel')} value={settings.directReportLimit ?? null} onChange={(v) => set('directReportLimit', v ?? null)} min={1} />
            </Field>
            <Field label={t('h.levels.visibilityLabel')} hint={t('h.levels.visibilityHint')} htmlFor="lvl-visibility">
              <Select id="lvl-visibility" value={visibility} onChange={(v) => set('visibility', v || undefined)} placeholder={t('h.levels.visibility.none')} options={visOptions} />
            </Field>
            <Field label={t('h.levels.effectiveFrom')} hint={t('h.levels.effectiveFromHint')} htmlFor="lvl-from">
              <Input id="lvl-from" type="date" value={settings.effectiveFrom ?? ''} onChange={(e) => set('effectiveFrom', e.target.value || null)} />
            </Field>
            <div className="self-end pb-1">
              <Checkbox checked={Boolean(settings.allowSkipLevels)} onChange={(v) => set('allowSkipLevels', v)} label={t('h.levels.allowSkipLevels')} description={t('h.levels.allowSkipLevelsHint')} />
            </div>
          </div>
          <fieldset className="mt-3" data-testid="level-templates">
            <legend className="mb-1 text-[13px] font-medium">{t('h.levels.templates')}</legend>
            <p className="mb-1.5 text-[12px] text-ink-3">{t('h.levels.templatesHint')}</p>
            {!canTemplates ? (
              <>
                <p className="text-[12px] text-ink-3">{t('h.levels.templatesNoAccess')}</p>
                {chosen.length > 0 && (
                  <span className="mt-1 flex flex-wrap gap-1">
                    {chosen.map((k) => (
                      <Badge key={k} tone="neutral">
                        {k}
                      </Badge>
                    ))}
                  </span>
                )}
              </>
            ) : templates.error && !templates.data ? (
              <ActionError error={templates.error} />
            ) : !templates.data ? (
              <p className="text-[12px] text-ink-3">{t('common.loading')}</p>
            ) : !knownTemplates.length && !extraKeys.length ? (
              <p className="text-[12px] text-ink-3">{t('h.levels.templatesNone')}</p>
            ) : (
              <div className="grid max-h-48 gap-1.5 overflow-y-auto rounded-lg border border-line p-2 sm:grid-cols-2">
                {[...knownTemplates.map((x) => ({ key: x.key, label: pickLabel(x.labels, undefined, x.key) })), ...extraKeys.map((k) => ({ key: k, label: k }))].map((x) => (
                  <Checkbox
                    key={x.key}
                    checked={chosen.includes(x.key)}
                    onChange={(v) => set('defaultRoleTemplateKeys', v ? [...chosen, x.key] : chosen.filter((k) => k !== x.key))}
                    label={x.label}
                  />
                ))}
              </div>
            )}
          </fieldset>
          {settingsChanged && (
            <section className="mt-3" aria-label={t('h.levels.preview')} data-testid="level-diff">
              <h3 className="mb-1 flex items-center gap-1 text-[13px] font-semibold">
                <CalendarClock size={14} aria-hidden /> {t('h.levels.changes')}
              </h3>
              <DiffTable before={cleanSettings(lvl.settings)} after={cleanSettings(settings)} beforeLabel={t('h.levels.now')} afterLabel={t('h.levels.after')} />
            </section>
          )}
          {reasonField}
          {checked && !settingsChanged && !labelsChanged && <p className="mt-2 text-[12px] text-red-700">{t('h.levels.noChange')}</p>}
          <ActionError error={error} />
        </div>
      ) : (
        <div data-testid="level-review">
          <section aria-label={t('h.levels.preview')} data-testid="level-preview">
            <h3 className="mb-1 flex items-center gap-1 text-[13px] font-semibold">
              <CalendarClock size={14} aria-hidden /> {t('h.levels.preview')}
            </h3>
            {preview ? (
              <div className="space-y-2">
                <p className="text-[13px]" data-testid="level-impact">
                  {t('h.levels.impact', { nodes: tn('h.count.nodes', preview.nodesAffected), people: tn('h.count.people', preview.usersAffected) })}
                </p>
                {preview.violations.length ? (
                  <Callout tone="danger" title={t('h.levels.violationsTitle')}>
                    <ul className="list-disc pl-4" data-testid="level-violations">
                      {preview.violations.map((v) => (
                        <li key={`${v.quota}|${v.nodeId ?? ''}|${v.day}`}>{t('h.levels.violation', { quota: hasMessage(`h.levels.quota.${v.quota}`) ? t(`h.levels.quota.${v.quota}` as MessageKey) : v.quota, current: v.current, limit: v.limit, day: v.day })}</li>
                      ))}
                    </ul>
                  </Callout>
                ) : (
                  <Callout tone="success">
                    <span data-testid="level-no-violations">{t('h.levels.noViolations')}</span>
                  </Callout>
                )}
              </div>
            ) : (
              <Callout tone="info">
                <span data-testid="level-draft-waiting">{t('h.levels.draftWaiting')}</span>
              </Callout>
            )}
          </section>
          <section className="mt-3" aria-label={t('h.levels.changes')}>
            <h3 className="mb-1 text-[13px] font-semibold">{t('h.levels.changes')}</h3>
            <DiffTable before={cleanSettings(lvl.settings)} after={cleanSettings(lvl.draftSettings ?? lvl.settings)} beforeLabel={t('h.levels.now')} afterLabel={t('h.levels.after')} />
          </section>
          {reasonField}
          <ActionError error={error} />
        </div>
      )}
    </Dialog>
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
