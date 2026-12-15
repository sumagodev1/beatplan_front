/**
 * Restructure wizard (PHASE5_CONTRACT §6, BUILD_GUIDE I.3): choose the operation → parameters → impact preview with
 * counts, quota violations and warnings → reason → apply → result. Apply sends the preview token; a tree that changed
 * since the preview answers 409 STALE_PREVIEW and the wizard offers to preview again. Parameters are checked with the
 * same rules as the server (engine.validateRestructure) before anything is sent.
 */
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { AlertTriangle, ArrowDownToLine, CheckCircle2, Combine, GitFork, Layers, ListPlus, RefreshCw, Trash2 } from 'lucide-react';
import { ApiError } from '@/api';
import { hasMessage, t, type MessageKey } from '@/i18n';
import { useAsync } from '@/auth/hooks';
import { Badge, Button, Callout, Card, EmptyState, Field, Input, PageHeader, Segmented, Select, StepperBar, Textarea } from '@/components/ui';
import { ActionError, ErrorState, LoadingState, Metric } from '@/features/platform/ui';
import { isApiError, platformErrorView } from '@/features/platform/errors';
import { DeniedState } from '@/features/rbac/ui';
import { cn } from '@/lib/utils';
import { fmtTime } from '@/lib/time';
import { hierarchyApi } from './api';
import { keyFromLabel, validateRestructure, type Issue } from './engine';
import { activeLevelsOf, invalidateHierarchy, labelOf, levelName, treeName, useHierarchyPerms, useLevels, useTrees } from './hooks';
import { LevelChip } from './ui';
import { NodePicker } from './dialogs';
import { REASON_MIN, RESTRUCTURE_OPS, type HNode, type InsertGrouping, type Level, type RestructureBody, type RestructureOp, type RestructureOperation, type RestructurePreview } from './schemas';

const OP_ICON: Record<RestructureOp, typeof Layers> = { ADD_BOTTOM_LEVEL: ArrowDownToLine, INSERT_MIDDLE_LEVEL: ListPlus, COLLAPSE_MIDDLE_LEVEL: Combine, REMOVE_LEVEL: Trash2 };
const STEPS = ['op', 'params', 'preview', 'reason', 'result'] as const;

interface Draft {
  op: RestructureOp | null;
  labelEn: string;
  labelHi: string;
  labelMr: string;
  key: string;
  keyTouched: boolean;
  aboveLevelId: string;
  levelId: string;
  grouping: InsertGrouping[];
  customers: string;
  /** REMOVE_LEVEL / COLLAPSE: a new node per person when the server asks for explicit targets (REASSIGNMENT_REQUIRED). */
  targets: Record<string, HNode | null>;
}
const EMPTY: Draft = { op: null, labelEn: '', labelHi: '', labelMr: '', key: '', keyTouched: false, aboveLevelId: '', levelId: '', grouping: [], customers: 'PARENT', targets: {} };

export function RestructureWizard() {
  const perms = useHierarchyPerms();
  const trees = useTrees(perms.view);
  const [treeKey, setTreeKey] = useState<string | null>(null);
  const tk = treeKey ?? trees.data?.[0]?.key ?? null;
  const levels = useLevels(tk);
  const active = useMemo(() => activeLevelsOf(levels.data), [levels.data]);
  const levelMap = useMemo(() => new Map(active.map((l) => [l.id, l])), [active]);
  const [step, setStep] = useState(0);
  const [d, setD] = useState<Draft>(EMPTY);
  const [preview, setPreview] = useState<RestructurePreview | null>(null);
  const [previewError, setPreviewError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [applyError, setApplyError] = useState<unknown>(null);
  const [result, setResult] = useState<RestructureOperation | null>(null);
  const [checked, setChecked] = useState(false);
  const patch = (p: Partial<Draft>) => {
    setD((x) => ({ ...x, ...p }));
    setPreview(null);
    setChecked(false);
  };

  // INSERT: the nodes of the level below the chosen one must all be regrouped.
  const belowLevel = d.op === 'INSERT_MIDDLE_LEVEL' ? active[active.findIndex((l) => l.id === d.aboveLevelId) + 1] : undefined;
  const candidates = useAsync(belowLevel && tk ? () => loadLevel(tk, belowLevel.id) : null, [tk, belowLevel?.id]);
  const parentsOfCandidates = useAsync(d.op === 'INSERT_MIDDLE_LEVEL' && tk && d.aboveLevelId ? () => loadLevel(tk, d.aboveLevelId) : null, [tk, d.aboveLevelId, d.op]);
  // Default grouping: one new node per upper node, holding all its children.
  useEffect(() => {
    if (d.op !== 'INSERT_MIDDLE_LEVEL' || !candidates.data || !parentsOfCandidates.data || d.grouping.length) return;
    const label = d.labelEn.trim() || t('h.rs.newLevelDefault');
    const byParent = new Map<string, HNode[]>();
    for (const c of candidates.data) byParent.set(c.parentId ?? '', [...(byParent.get(c.parentId ?? '') ?? []), c]);
    const groups = [...byParent.entries()].map(([pid, kids], i) => {
      const p = parentsOfCandidates.data!.find((x) => x.id === pid);
      return { newNode: { code: `${(p?.code ?? 'G').slice(0, 30)}-${keyFromLabel(label).slice(0, 4) || 'N'}${i + 1}`.slice(0, 40), name: `${p?.name ?? '—'} ${label}` }, childNodeIds: kids.map((k) => k.id) };
    });
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setD((x) => ({ ...x, grouping: groups }));
  }, [d.op, d.grouping.length, d.labelEn, candidates.data, parentsOfCandidates.data]);

  if (!perms.restructure)
    return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'hierarchy.restructure.execute', ...(perms.restructureHeld ? { reason: 'SCOPE_TOO_NARROW' } : {}) } }} />;
  const header = <PageHeader icon={GitFork} title={t('h.rs.title')} description={t('h.rs.subtitle')} />;
  if (trees.error && !trees.data)
    return (
      <>
        {header}
        <ErrorState error={trees.error} onRetry={trees.reload} missingAsPending />
      </>
    );
  if (!trees.data || !tk || (!levels.data && !levels.error)) return <LoadingState />;
  if (levels.error && !levels.data) return <ErrorState error={levels.error} onRetry={levels.reload} missingAsPending />;

  const levelDef = { key: d.key, labels: { en: d.labelEn.trim(), ...(d.labelHi.trim() ? { hi: d.labelHi.trim() } : {}), ...(d.labelMr.trim() ? { mr: d.labelMr.trim() } : {}) } };
  const body: RestructureBody | null = !d.op
    ? null
    : d.op === 'ADD_BOTTOM_LEVEL'
      ? { operation: d.op, level: levelDef, reason: '' }
      : d.op === 'INSERT_MIDDLE_LEVEL'
        ? { operation: d.op, aboveLevelId: d.aboveLevelId, level: levelDef, grouping: d.grouping, reason: '' }
        : d.op === 'COLLAPSE_MIDDLE_LEVEL'
          ? { operation: d.op, levelId: d.levelId, ...(Object.keys(d.targets).length ? { reassign: reassignUsers(d.targets) } : {}), reason: '' }
          : { operation: d.op, levelId: d.levelId, reassign: { users: reassignUsers(d.targets), customers: d.customers, openItems: 'PARENT' }, reason: '' };
  const ctx = { levels: active.map((l) => ({ id: l.id, key: l.key, levelOrder: l.levelOrder, active: true })), nodes: (candidates.data ?? []).map((n) => ({ id: n.id, levelId: n.levelId, parentId: n.parentId, code: n.code, status: n.status })) };
  // Client-side: everything except rules that need the whole tree (the server checks those).
  const missingTargets = Object.values(d.targets).some((x) => !x);
  const issues: Issue[] = body ? validateRestructure(body, ctx, { requireReason: false }).filter((i) => !(d.op === 'REMOVE_LEVEL' && i.path === 'reassign.customers' && d.customers === 'PARENT')) : [];
  // The server binds a preview token to the whole body, reason included, and requires a reason on preview too. The
  // first preview carries a neutral reason; at apply time the body is previewed again with the person's reason and
  // applied with that token — refused as stale when the tree moved since the preview they reviewed.
  const withReason = (b: RestructureBody, r: string) => ({ ...b, reason: r }) as RestructureBody;
  /** UI review M1: the first issue of a field, in words, next to that field. */
  const fieldError = (...prefixes: string[]) => {
    if (!checked) return null;
    const hit = issues.find((i) => prefixes.some((p) => i.path === p || i.path.startsWith(`${p}.`)));
    return hit ? issueText(hit.message) : null;
  };
  const targetsMissingCount = Object.values(d.targets).filter((x) => !x).length;

  const runPreview = async () => {
    if (!body) return;
    setBusy(true);
    setPreviewError(null);
    setApplyError(null);
    try {
      const p = await hierarchyApi.preview(tk, withReason(body, t('h.rs.previewReason')));
      setPreview(p);
      setStep(2);
    } catch (e) {
      setPreview(null);
      // §11: people on removed nodes need an explicit new node each → ask for them (keep the ones already chosen).
      const need = reassignmentNeeded(e);
      if (need.length) {
        setD((x) => ({ ...x, targets: Object.fromEntries(need.map((id) => [id, x.targets[id] ?? null])) }));
        setPreviewError(null);
        return;
      }
      setPreviewError(e);
    } finally {
      setBusy(false);
    }
  };
  const apply = async () => {
    if (!body || !preview) return;
    setChecked(true);
    if (reason.trim().length < REASON_MIN) return;
    setBusy(true);
    setApplyError(null);
    try {
      const final = withReason(body, reason.trim());
      const fresh = await hierarchyApi.preview(tk, final);
      if (fresh.treeVersion !== preview.treeVersion)
        throw new ApiError({ code: 'CONFLICT', status: 409, message: t('err.CONFLICT.STALE_PREVIEW'), details: { reason: 'STALE_PREVIEW', treeVersion: fresh.treeVersion } });
      if (fresh.impact.quotaViolations.length) {
        setPreview(fresh);
        setStep(2);
        return;
      }
      const op = await hierarchyApi.apply(tk, { ...final, previewToken: fresh.previewToken } as RestructureBody & { previewToken: string });
      setResult(op);
      setStep(4);
      invalidateHierarchy();
    } catch (e) {
      setApplyError(e);
    } finally {
      setBusy(false);
    }
  };
  const stale = isApiError(applyError, 'CONFLICT') && (applyError as { details?: { reason?: string } }).details?.reason === 'STALE_PREVIEW';
  const restart = () => {
    setD(EMPTY);
    setPreview(null);
    setReason('');
    setResult(null);
    setApplyError(null);
    setChecked(false);
    setStep(0);
  };

  return (
    <>
      {header}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        {trees.data.length > 1 && step < 4 && (
          <Segmented<string>
            value={tk}
            onChange={(k) => {
              setTreeKey(k);
              restart();
            }}
            options={trees.data.map((x) => ({ key: x.key, label: treeName(x) }))}
          />
        )}
        <StepperBar steps={STEPS.map((s) => t(`h.rs.step.${s}`))} current={step} reachable={preview ? 3 : d.op ? 1 : 0} onStepClick={step < 4 ? setStep : undefined} label={t('h.rs.steps')} />
      </div>

      {step === 0 && (
        <div className="grid gap-3 md:grid-cols-2" role="group" aria-label={t('h.rs.step.op')}>
          {RESTRUCTURE_OPS.map((op) => {
            const Icon = OP_ICON[op];
            const on = d.op === op;
            return (
              <button
                key={op}
                type="button"
                aria-pressed={on}
                data-testid={`op-${op}`}
                onClick={() => {
                  setD({ ...EMPTY, op });
                  setPreview(null);
                  setStep(1);
                }}
                className={cn('flex items-start gap-3 rounded-xl border bg-surface p-4 text-left hover:border-brand-600', on ? 'border-brand-600 ring-2 ring-brand-200' : 'border-line')}
              >
                <Icon size={20} className="mt-0.5 shrink-0 text-brand-700" aria-hidden />
                <span>
                  <span className="block text-[14px] font-semibold">{t(`h.rs.op.${op}`)}</span>
                  <span className="block text-[12px] text-ink-3">{t(`h.rs.op.${op}.hint`)}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}

      {step === 1 && d.op && (
        <Card>
          <h2 className="mb-3 text-[15px] font-semibold">{t(`h.rs.op.${d.op}`)}</h2>
          <div className="mb-4 flex flex-wrap items-center gap-1.5" aria-label={t('h.rs.currentLevels')}>
            {active.map((l) => (
              <LevelChip key={l.id} position={l.position} name={levelName(l)} />
            ))}
          </div>
          {(d.op === 'ADD_BOTTOM_LEVEL' || d.op === 'INSERT_MIDDLE_LEVEL') && (
            <div className="space-y-3">
              {d.op === 'INSERT_MIDDLE_LEVEL' && (
                <Field label={t('h.rs.above')} required htmlFor="rs-above" hint={t('h.rs.aboveHint')} error={fieldError('aboveLevelId')}>
                  <Select
                    id="rs-above"
                    value={d.aboveLevelId}
                    onChange={(v) => patch({ aboveLevelId: v, grouping: [] })}
                    placeholder={t('h.rs.chooseLevel')}
                    options={active.slice(0, -1).map((l) => ({ value: l.id, label: t('h.rs.between', { a: levelName(l), b: levelName(active[l.position]) }) }))}
                  />
                </Field>
              )}
              <div className="grid gap-3 sm:grid-cols-4">
                <Field label={t('h.levels.labelEn')} required htmlFor="rs-en" error={fieldError('level.labels.en', 'level.labels')}>
                  <Input id="rs-en" value={d.labelEn} onChange={(e) => patch({ labelEn: e.target.value, ...(d.keyTouched ? {} : { key: keyFromLabel(e.target.value) }) })} maxLength={80} />
                </Field>
                <Field label={t('h.levels.labelHi')} htmlFor="rs-hi">
                  <Input id="rs-hi" value={d.labelHi} onChange={(e) => patch({ labelHi: e.target.value })} maxLength={80} lang="hi" />
                </Field>
                <Field label={t('h.levels.labelMr')} htmlFor="rs-mr">
                  <Input id="rs-mr" value={d.labelMr} onChange={(e) => patch({ labelMr: e.target.value })} maxLength={80} lang="mr" />
                </Field>
                <Field label={t('h.rs.key')} required htmlFor="rs-key" hint={t('h.rs.keyHint')} error={fieldError('level.key')}>
                  <Input id="rs-key" value={d.key} onChange={(e) => patch({ key: e.target.value.toUpperCase(), keyTouched: true })} maxLength={40} />
                </Field>
              </div>
              {d.op === 'INSERT_MIDDLE_LEVEL' && d.aboveLevelId && <GroupingEditor draft={d} candidates={candidates.data ?? null} parents={parentsOfCandidates.data ?? null} error={candidates.error ?? parentsOfCandidates.error} onChange={(g) => patch({ grouping: g })} />}
            </div>
          )}
          {(d.op === 'COLLAPSE_MIDDLE_LEVEL' || d.op === 'REMOVE_LEVEL') && (
            <div className="space-y-3">
              <Field label={t('h.rs.level')} required htmlFor="rs-level" hint={t(d.op === 'COLLAPSE_MIDDLE_LEVEL' ? 'h.rs.collapseHint' : 'h.rs.removeHint')} error={fieldError('levelId')}>
                <Select
                  id="rs-level"
                  value={d.levelId}
                  onChange={(v) => patch({ levelId: v, targets: {} })}
                  placeholder={t('h.rs.chooseLevel')}
                  options={(d.op === 'COLLAPSE_MIDDLE_LEVEL' ? active.slice(1, -1) : active.length > 1 ? active : []).map((l) => ({ value: l.id, label: `${t('h.level.short', { n: l.position })} · ${levelName(l)}` }))}
                />
              </Field>
              {d.op === 'REMOVE_LEVEL' && (
                <Field label={t('h.rs.customers')} htmlFor="rs-customers" hint={t('h.rs.customersHint')}>
                  <Select id="rs-customers" value={d.customers} onChange={(v) => patch({ customers: v })} options={[{ value: 'PARENT', label: t('h.rs.customers.PARENT') }]} />
                </Field>
              )}
              <Callout tone="info">{t('h.rs.peopleUp')}</Callout>
            </div>
          )}
          {checked && issues.length > 0 && <IssueList issues={issues} />}
          {Object.keys(d.targets).length > 0 && tk && (
            <TargetsEditor treeKey={tk} targets={d.targets} levelId={d.levelId} levels={levelMap} checked={checked} onChange={(targets) => patch({ targets })} />
          )}
          {checked && targetsMissingCount > 0 && (
            <Callout tone="danger" className="mt-3" title={t('h.rs.issues')}>
              <span data-testid="rs-targets-missing">{t('h.rs.targets.missing', { n: targetsMissingCount })}</span>
            </Callout>
          )}
          <ActionError error={previewError} />
          <div className="mt-4 flex justify-between gap-2">
            <Button variant="ghost" onClick={() => setStep(0)}>
              {t('common.back')}
            </Button>
            <Button
              loading={busy}
              icon={RefreshCw}
              data-testid="rs-preview"
              onClick={() => {
                setChecked(true);
                if (!issues.length && !missingTargets) void runPreview();
                else
                  requestAnimationFrame(() => {
                    // Move focus to the first thing to fix: an unanswered person's node search, else the first invalid field.
                    const el =
                      document.querySelector<HTMLElement>('[data-testid="rs-target"][data-missing="true"] input') ??
                      document.querySelector<HTMLElement>('[aria-invalid="true"]:is(input, select, textarea, button)');
                    el?.focus();
                  });
              }}
            >
              {t('h.rs.preview')}
            </Button>
          </div>
        </Card>
      )}

      {step === 2 && preview && (
        <PreviewView preview={preview} onBack={() => setStep(1)} onNext={() => setStep(3)} onRefresh={() => void runPreview()} busy={busy} />
      )}

      {step === 3 && preview && (
        <Card>
          <h2 className="mb-1 text-[15px] font-semibold">{t('h.rs.step.reason')}</h2>
          <p className="mb-3 text-[13px] text-ink-3">{t('h.rs.reasonBody', { op: t(`h.rs.op.${d.op!}`) })}</p>
          <Callout tone="info" className="mb-3">
            <span data-testid="rs-recap">{recapText(d.op!, preview)}</span>
          </Callout>
          <Field label={t('p.reason')} required htmlFor="rs-reason" error={checked && reason.trim().length < REASON_MIN ? t('p.reasonMin', { n: REASON_MIN }) : null} hint={t('p.reasonMin', { n: REASON_MIN })}>
            <Textarea id="rs-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500} aria-invalid={checked && reason.trim().length < REASON_MIN ? true : undefined} />
          </Field>
          {stale ? (
            <Callout
              tone="warning"
              className="mt-3"
              title={t('h.rs.stale.title')}
              action={
                <Button size="xs" icon={RefreshCw} onClick={() => void runPreview()} loading={busy}>
                  {t('h.rs.stale.again')}
                </Button>
              }
            >
              <span data-testid="rs-stale">{platformErrorView(applyError).message}</span>
            </Callout>
          ) : (
            <ActionError error={applyError} />
          )}
          <div className="mt-4 flex justify-between gap-2">
            <Button variant="ghost" onClick={() => setStep(2)}>
              {t('common.back')}
            </Button>
            <Button variant="danger" loading={busy} disabled={preview.impact.quotaViolations.length > 0} onClick={() => void apply()} data-testid="rs-apply">
              {t('h.rs.apply')}
            </Button>
          </div>
        </Card>
      )}

      {step === 4 && result && (
        <Card>
          <div className="flex items-start gap-3" data-testid="rs-result" data-status={result.status}>
            <CheckCircle2 size={24} className="shrink-0 text-emerald-700" aria-hidden />
            <div>
              <h2 className="text-[16px] font-semibold">{t('h.rs.done.title')}</h2>
              <p className="text-[13px] text-ink-3">{t('h.rs.done.body', { op: t(`h.rs.op.${result.operation}`), version: result.treeVersion })}</p>
            </div>
          </div>
          <ImpactGrid impact={result.impact} />
          <div className="mt-4 flex flex-wrap gap-2">
            <Link to={`/org/hierarchy?tree=${encodeURIComponent(result.treeKey)}`} className="inline-flex h-8 items-center rounded-full bg-brand-600 px-3 text-[13px] font-medium text-brand-contrast hover:bg-brand-700">
              {t('h.rs.done.open')}
            </Link>
            <Link to={`/org/hierarchy?tree=${encodeURIComponent(result.treeKey)}&tab=history`} className="inline-flex h-8 items-center rounded-full px-3 text-[13px] font-medium text-brand-700 ring-1 ring-line hover:bg-mint">
              {t('h.rs.done.history')}
            </Link>
            <Button variant="ghost" onClick={restart}>
              {t('h.rs.done.again')}
            </Button>
          </div>
        </Card>
      )}
    </>
  );
}

async function loadLevel(treeKey: string, levelId: string): Promise<HNode[]> {
  const out: HNode[] = [];
  for (let page = 1; page <= 50; page++) {
    const res = await hierarchyApi.nodes(treeKey, { levelId, status: 'ACTIVE' }, page, 500);
    out.push(...res.rows);
    if (!res.hasMore) break;
  }
  return out;
}

function IssueList({ issues }: { issues: Issue[] }) {
  return (
    <Callout tone="danger" className="mt-3" title={t('h.rs.issues')}>
      <ul className="list-disc pl-4" data-testid="rs-issues">
        {issues.map((i, n) => (
          <li key={n}>
            <span className="font-medium">{issueField(i.path)}</span>: {issueText(i.message)}
          </li>
        ))}
      </ul>
    </Callout>
  );
}
/** The field an issue is about, as the person sees it (never the raw path). */
function issueField(path: string): string {
  const group = /^grouping\.(\d+)/.exec(path);
  if (group) return t('h.rs.group.n', { n: Number(group[1]) + 1 });
  const person = /^reassign(?:\.users)?\.(\d+)/.exec(path);
  if (person) return t('h.rs.issue.person', { n: Number(person[1]) + 1 });
  const fields: [string, string][] = [
    ['aboveLevelId', t('h.rs.above')],
    ['level.labels', t('h.levels.labelEn')],
    ['level.key', t('h.rs.key')],
    ['level', t('h.rs.level')],
    ['levelId', t('h.rs.level')],
    ['grouping', t('h.rs.group.title')],
    ['reassign.customers', t('h.rs.customers')],
    ['reassign', t('h.rs.targets.title')],
    ['reason', t('p.reason')],
    ['effectiveFrom', t('h.rs.issue.date')],
  ];
  return fields.find(([p]) => path === p || path.startsWith(`${p}.`))?.[1] ?? t('h.rs.issue.other');
}
/** Engine / server messages in words (codes via err.field.*, the plain engine messages via h.rs.issue.*). */
const PLAIN: Record<string, MessageKey> = {
  Required: 'h.rs.issue.required',
  'Unknown or inactive level': 'h.rs.issue.chooseLevel',
  'Unknown or inactive node': 'h.rs.issue.chooseNode',
  'Use capital letters, digits or _ starting with a letter': 'h.rs.issue.keyFormat',
  'At most 80 characters': 'h.rs.issue.tooLong',
  'At most 500 characters': 'h.rs.issue.tooLong',
  'Must be a list': 'h.rs.issue.required',
  'Unknown operation': 'h.rs.issue.other',
};
function issueText(message: string): string {
  if (PLAIN[message]) return t(PLAIN[message]);
  if (message.startsWith('Use \'PARENT\'')) return t('h.rs.issue.customers');
  const code = /^([A-Z][A-Z_]+)(?::\s*(.*))?$/.exec(message);
  if (!code) return message;
  const key = `err.field.${code[1]}`;
  return hasMessage(key) ? t(key as MessageKey, { detail: code[2] ?? '' }) : message;
}

function GroupingEditor({ draft, candidates, parents, error, onChange }: { draft: Draft; candidates: HNode[] | null; parents: HNode[] | null; error: unknown; onChange: (g: InsertGrouping[]) => void }) {
  if (error) return <ErrorState error={error} compact />;
  if (!candidates || !parents) return <LoadingState />;
  if (!candidates.length) return <EmptyState title={t('h.rs.group.noChildren')} compact />;
  const byId = new Map(candidates.map((c) => [c.id, c]));
  const parentName = (id: string | null) => parents.find((p) => p.id === id)?.name ?? '—';
  const groupOf = new Map<string, number>();
  draft.grouping.forEach((g, i) => g.childNodeIds.forEach((c) => groupOf.set(c, i)));
  const setGroup = (i: number, p: Partial<InsertGrouping['newNode']>) => onChange(draft.grouping.map((g, j) => (j === i ? { ...g, newNode: { ...g.newNode, ...p } } : g)));
  const moveChild = (childId: string, to: number) => onChange(draft.grouping.map((g, j) => ({ ...g, childNodeIds: j === to ? [...g.childNodeIds.filter((x) => x !== childId), childId] : g.childNodeIds.filter((x) => x !== childId) })));
  const addGroup = (parentId: string | null) => {
    const n = draft.grouping.length + 1;
    onChange([...draft.grouping, { newNode: { code: `${keyFromLabel(draft.labelEn || 'NEW').slice(0, 8)}-${n}`, name: `${parentName(parentId)} ${draft.labelEn || t('h.rs.newLevelDefault')} ${n}` }, childNodeIds: [] }]);
  };
  const parentOfGroup = (g: InsertGrouping) => (g.childNodeIds[0] ? (byId.get(g.childNodeIds[0])?.parentId ?? null) : null);
  return (
    <section aria-label={t('h.rs.group.title')} className="space-y-3" data-testid="rs-grouping">
      <h3 className="text-[14px] font-semibold">{t('h.rs.group.title')}</h3>
      <p className="text-[12px] text-ink-3">{t('h.rs.group.hint', { n: candidates.length })}</p>
      {draft.grouping.map((g, i) => {
        const pid = parentOfGroup(g);
        return (
          <div key={i} className="rounded-lg border border-line p-3" data-testid="rs-group">
            <div className="grid gap-2 sm:grid-cols-[1fr_180px]">
              <Field label={t('h.rs.group.name', { n: i + 1 })} htmlFor={`g-name-${i}`}>
                <Input id={`g-name-${i}`} value={g.newNode.name} onChange={(e) => setGroup(i, { name: e.target.value })} inputSize="sm" maxLength={120} />
              </Field>
              <Field label={t('h.rs.group.code', { n: i + 1 })} htmlFor={`g-code-${i}`}>
                <Input id={`g-code-${i}`} value={g.newNode.code} onChange={(e) => setGroup(i, { code: e.target.value.toUpperCase() })} inputSize="sm" maxLength={40} />
              </Field>
            </div>
            <p className="mt-1 text-[12px] text-ink-3">{t('h.rs.group.under', { name: parentName(pid) })}</p>
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {g.childNodeIds.map((cid) => {
                const c = byId.get(cid);
                const sameParent = draft.grouping.map((x, j) => ({ x, j })).filter(({ x }) => parentOfGroup(x) === c?.parentId || !x.childNodeIds.length);
                return (
                  <li key={cid} className="inline-flex items-center gap-1 rounded-full bg-mint px-2 py-0.5 text-[12px]">
                    {c?.name ?? cid}
                    {sameParent.length > 1 && (
                      <select aria-label={t('h.rs.group.moveChild', { name: c?.name ?? cid })} value={i} onChange={(e) => moveChild(cid, Number(e.target.value))} className="rounded bg-transparent text-[11px]">
                        {sameParent.map(({ j }) => (
                          <option key={j} value={j}>
                            {t('h.rs.group.n', { n: j + 1 })}
                          </option>
                        ))}
                      </select>
                    )}
                  </li>
                );
              })}
              {!g.childNodeIds.length && <li className="text-[12px] text-amber-800">{t('h.rs.group.empty')}</li>}
            </ul>
          </div>
        );
      })}
      <div className="flex flex-wrap gap-2">
        {[...new Set(candidates.map((c) => c.parentId))].map((pid) => (
          <Button key={pid ?? 'top'} size="xs" variant="ghost" icon={ListPlus} onClick={() => addGroup(pid)}>
            {t('h.rs.group.add', { name: parentName(pid) })}
          </Button>
        ))}
      </div>
      {draft.grouping.some((g) => !g.childNodeIds.length) && <p className="text-[12px] text-amber-800">{t('h.rs.group.emptyHint')}</p>}
      {groupOf.size < candidates.length && <p className="text-[12px] text-red-700">{t('h.rs.group.orphans', { n: candidates.length - groupOf.size })}</p>}
    </section>
  );
}

function ImpactGrid({ impact }: { impact: RestructurePreview['impact'] }) {
  const items: [string, number][] = [
    ['nodesCreated', impact.nodesCreated],
    ['nodesRemoved', impact.nodesRemoved],
    ['nodesMoved', impact.nodesMoved],
    ['assignmentsClosed', impact.assignmentsClosed],
    ['assignmentsOpened', impact.assignmentsOpened],
    ['usersAffected', impact.usersAffected],
    ['usersLosingScope', impact.usersLosingScope],
    ['pendingApprovalsEscalated', impact.pendingApprovalsEscalated],
  ];
  return (
    <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-4" data-testid="rs-impact">
      {items.map(([k, v]) => (
        <Metric key={k} label={t(`h.rs.impact.${k}` as 'h.rs.impact.nodesCreated')} value={v} testId={`impact-${k}`} />
      ))}
    </div>
  );
}

function PreviewView({ preview, onBack, onNext, onRefresh, busy }: { preview: RestructurePreview; onBack: () => void; onNext: () => void; onRefresh: () => void; busy: boolean }) {
  const blocked = preview.impact.quotaViolations.length > 0;
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-[15px] font-semibold">{t('h.rs.step.preview')}</h2>
          <p className="text-[12px] text-ink-3">{t('h.rs.previewMeta', { version: preview.treeVersion, until: fmtTime(preview.expiresAt) })}</p>
        </div>
        <Button size="xs" variant="ghost" icon={RefreshCw} onClick={onRefresh} loading={busy}>
          {t('h.rs.refresh')}
        </Button>
      </div>
      <ImpactGrid impact={preview.impact} />
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <section aria-label={t('h.rs.levelsBefore')}>
          <h3 className="mb-1 text-[13px] font-semibold">{t('h.rs.levelsBefore')}</h3>
          <ol className="flex flex-wrap gap-1.5">
            {preview.diff.levelsBefore.map((l, i) => (
              <li key={l.key}>
                <LevelChip position={i + 1} name={labelOf(l.labels, l.key)} />
              </li>
            ))}
          </ol>
        </section>
        <section aria-label={t('h.rs.levelsAfter')}>
          <h3 className="mb-1 text-[13px] font-semibold">{t('h.rs.levelsAfter')}</h3>
          <ol className="flex flex-wrap gap-1.5" data-testid="rs-levels-after">
            {preview.diff.levelsAfter.map((l, i) => (
              <li key={l.key}>
                <LevelChip position={i + 1} name={labelOf(l.labels, l.key)} />
              </li>
            ))}
          </ol>
        </section>
      </div>
      {blocked && (
        <Callout tone="danger" className="mt-4" title={t('h.rs.quota.title')}>
          <ul className="list-disc pl-4" data-testid="rs-quota-violations">
            {preview.impact.quotaViolations.map((v, i) => (
              <li key={i}>{platformErrorView(new ApiError({ code: 'QUOTA_EXCEEDED', status: 409, message: '', details: v })).message}</li>
            ))}
          </ul>
          <p className="mt-1">{t('h.rs.quota.body')}</p>
        </Callout>
      )}
      {preview.impact.warnings.length > 0 && (
        <Callout tone="warning" className="mt-4" title={t('h.rs.warnings')} icon={AlertTriangle}>
          <ul className="list-disc pl-4" data-testid="rs-warnings">
            {preview.impact.warnings.map((w, i) => (
              <li key={i} data-code={w.code}>
                {hasMessage(`h.rs.warn.${w.code}`) ? t(`h.rs.warn.${w.code}` as MessageKey) : w.message}
              </li>
            ))}
          </ul>
        </Callout>
      )}
      <AffectedList preview={preview} />
      {preview.diff.changes.length > 0 && (
        <details className="mt-4 rounded-lg border border-line" open={preview.diff.changes.length <= 20}>
          <summary className="cursor-pointer px-3 py-2 text-[13px] font-medium">{t('h.rs.changes', { n: preview.diff.changes.length })}</summary>
          <ul className="max-h-64 divide-y divide-line overflow-y-auto text-[12px]" data-testid="rs-changes">
            {preview.diff.changes.map((c, i) => (
              <li key={i} className="flex flex-wrap items-center gap-2 px-3 py-1.5">
                <Badge tone="neutral">{t(`h.rs.change.${c.type}`)}</Badge>
                <span className="font-medium">{c.name}</span>
                {(c.from || c.to) && (
                  <span className="text-ink-3">
                    {c.from ?? '—'} → {c.to ?? '—'}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className="mt-4 flex justify-between gap-2">
        <Button variant="ghost" onClick={onBack}>
          {t('common.back')}
        </Button>
        <Button onClick={onNext} disabled={blocked} data-testid="rs-next">
          {t('h.rs.continue')}
        </Button>
      </div>
    </Card>
  );
}

const reassignUsers = (targets: Record<string, HNode | null>) =>
  Object.entries(targets)
    .filter((e): e is [string, HNode] => Boolean(e[1]))
    .map(([userId, n]) => ({ userId, toNodeId: n.id }));

/** userIds of a 400 REASSIGNMENT_REQUIRED (`details: [{ path: 'reassign.users', userIds }]`). */
function reassignmentNeeded(e: unknown): string[] {
  if (!isApiError(e, 'VALIDATION_FAILED') || !Array.isArray(e.details)) return [];
  const hit = (e.details as { reason?: unknown; message?: unknown; userIds?: unknown }[]).find((x) => x.reason === 'REASSIGNMENT_REQUIRED' || String(x.message ?? '').startsWith('REASSIGNMENT_REQUIRED'));
  return Array.isArray(hit?.userIds) ? (hit.userIds as string[]) : [];
}

/** One new node per person on the removed level (names from their assignment rows). */
function TargetsEditor({
  treeKey,
  targets,
  levelId,
  levels,
  checked,
  onChange,
}: {
  treeKey: string;
  targets: Record<string, HNode | null>;
  levelId: string;
  levels: Map<string, Level & { position: number }>;
  checked: boolean;
  onChange: (t: Record<string, HNode | null>) => void;
}) {
  const ids = Object.keys(targets);
  const names = useAsync(
    () => Promise.all(ids.map(async (id) => [id, (await hierarchyApi.userAssignments(id, { treeKey }))[0]?.userName ?? id] as const)).then((x) => new Map(x)),
    [treeKey, ids.join(',')],
  );
  const pickable = [...levels.values()].filter((l) => l.id !== levelId);
  return (
    <section className="mt-4 space-y-3 rounded-lg border border-amber-300 bg-amber-50/40 p-3" aria-label={t('h.rs.targets.title')} data-testid="rs-targets">
      <h3 className="text-[14px] font-semibold">{t('h.rs.targets.title')}</h3>
      <p className="text-[12px] text-ink-3">{t('h.rs.targets.hint', { n: ids.length })}</p>
      {ids.map((id) => (
        <div key={id} data-testid="rs-target" data-user-id={id} data-missing={!targets[id] || undefined}>
          <NodePicker
            treeKey={treeKey}
            levelId={pickable.length === 1 ? pickable[0].id : undefined}
            value={targets[id]}
            onChange={(n) => onChange({ ...targets, [id]: n })}
            label={t('h.rs.targets.for', { name: names.data?.get(id) ?? '…' })}
            levels={levels}
            invalid={checked && !targets[id]}
          />
          {checked && !targets[id] && <p className="mt-1 text-[12px] text-red-700">{t('h.rs.targets.pick')}</p>}
        </div>
      ))}
    </section>
  );
}

/** UI review M3: the restructure in one sentence, right above Apply. */
function recapText(op: RestructureOp, p: RestructurePreview): string {
  const i = p.impact;
  return t('h.rs.recap', { op: t(`h.rs.op.${op}`), created: i.nodesCreated, removed: i.nodesRemoved, moved: i.nodesMoved, people: i.usersAffected, losing: i.usersLosingScope });
}

/** UI review M3: who is affected (person: old node → new node) and which nodes go, from the preview diff. */
function AffectedList({ preview }: { preview: RestructurePreview }) {
  const people = new Map<string, { from: string | null; to: string | null }>();
  for (const c of preview.diff.changes) {
    if (c.type === 'ASSIGNMENT_CLOSED') people.set(c.name, { from: c.from, to: people.get(c.name)?.to ?? null });
    if (c.type === 'ASSIGNMENT_OPENED') people.set(c.name, { from: people.get(c.name)?.from ?? null, to: c.to });
  }
  const removed = preview.diff.changes.filter((c) => c.type === 'NODE_REMOVED').map((c) => c.name);
  if (!people.size && !removed.length) return null;
  const MAX = 20;
  const list = [...people.entries()];
  return (
    <div className="mt-4 grid gap-4 md:grid-cols-2">
      {list.length > 0 && (
        <section aria-labelledby="rs-people-h" data-testid="rs-people">
          <h3 id="rs-people-h" className="mb-1 text-[13px] font-semibold">
            {t('h.rs.people.title', { n: list.length })}
          </h3>
          <ul className="space-y-0.5 text-[12px]">
            {list.slice(0, MAX).map(([name, m]) => (
              <li key={name}>
                <span className="font-medium">{name}</span>{' '}
                <span className="text-ink-3">
                  {m.from ?? '—'} → {m.to ?? t('h.rs.people.noNode')}
                </span>
              </li>
            ))}
          </ul>
          {list.length > MAX && <p className="mt-1 text-[12px] text-ink-3">{t('h.rs.people.more', { n: list.length - MAX })}</p>}
        </section>
      )}
      {removed.length > 0 && (
        <section aria-labelledby="rs-removed-h" data-testid="rs-removed">
          <h3 id="rs-removed-h" className="mb-1 text-[13px] font-semibold">
            {t('h.rs.removedNodes', { n: removed.length })}
          </h3>
          <p className="text-[12px] text-ink-2">
            {removed.slice(0, MAX).join(', ')}
            {removed.length > MAX ? ` ${t('h.rs.people.more', { n: removed.length - MAX })}` : ''}
          </p>
        </section>
      )}
    </div>
  );
}
