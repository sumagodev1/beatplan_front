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
import { useAsync, useAsyncFor } from '@/auth/hooks';
import { Badge, Button, Callout, Card, EmptyState, Field, Input, PageHeader, Segmented, Select, StepperBar, Textarea } from '@/components/ui';
import { ActionError, ErrorState, LoadingState, Metric, useDebounced } from '@/features/platform/ui';
import { isApiError, platformErrorView } from '@/features/platform/errors';
import { DeniedState } from '@/features/rbac/ui';
import { cn } from '@/lib/utils';
import { fmtTime } from '@/lib/time';
import { hierarchyApi } from './api';
import { keyFromLabel, validateRestructure, type Issue } from './engine';
import { activeLevelsOf, invalidateHierarchy, labelOf, levelName, treeName, useHierarchyPerms, useLevels, useTrees } from './hooks';
import { LevelChip } from './ui';
import { TerritorySelect } from '@/features/orgcore/ui';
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
  /** Name of the chosen node when `customers` is `NODE:<id>`. */
  customersNodeName: string | null;
  /** REMOVE_LEVEL / COLLAPSE: a new node per person when the server asks for explicit targets (REASSIGNMENT_REQUIRED). */
  targets: Record<string, HNode | null>;
  /** Names of those people, from the server's REASSIGNMENT_REQUIRED details (review M8: no request per person). */
  targetNames: Record<string, string>;
}
const EMPTY: Draft = {
  op: null,
  labelEn: '',
  labelHi: '',
  labelMr: '',
  key: '',
  keyTouched: false,
  aboveLevelId: '',
  levelId: '',
  grouping: [],
  customers: 'PARENT',
  customersNodeName: null,
  targets: {},
  targetNames: {},
};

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
  // The groups are made from them, so only the nodes of the level chosen now count.
  const candidates = useAsyncFor(`${tk}:${belowLevel?.id ?? ''}`, belowLevel && tk ? () => loadLevel(tk, belowLevel.id) : null);
  const parentsOfCandidates = useAsyncFor(`${tk}:${d.op}:${d.aboveLevelId}`, d.op === 'INSERT_MIDDLE_LEVEL' && tk && d.aboveLevelId ? () => loadLevel(tk, d.aboveLevelId) : null);
  // Default grouping: one new node per upper node, holding all its children.
  useEffect(() => {
    if (d.op !== 'INSERT_MIDDLE_LEVEL' || !candidates.data || !parentsOfCandidates.data || d.grouping.length) return;
    const label = d.labelEn.trim() || t('h.rs.newLevelDefault');
    const byParent = new Map<string, HNode[]>();
    for (const c of candidates.data) {
      const k = c.parentId ?? '';
      const list = byParent.get(k);
      if (list) list.push(c);
      else byParent.set(k, [c]);
    }
    const parentById = new Map(parentsOfCandidates.data.map((x) => [x.id, x]));
    const groups = [...byParent.entries()].map(([pid, kids], i) => {
      const p = parentById.get(pid);
      // Review L16: the default name is an i18n template (word order differs by language).
      return {
        newNode: {
          code: `${(p?.code ?? 'G').slice(0, 30)}-${keyFromLabel(label).slice(0, 4) || 'N'}${i + 1}`.slice(0, 64),
          name: t('h.rs.group.defaultName', { parent: p?.name ?? '—', level: label }),
        },
        childNodeIds: kids.map((k) => k.id),
      };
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
  const ctx = {
    levels: active.map((l) => ({ id: l.id, key: l.key, levelOrder: l.levelOrder, active: true })),
    nodes: (candidates.data ?? []).map((n) => ({ id: n.id, levelId: n.levelId, parentId: n.parentId, code: n.code, status: n.status })),
  };
  // Client-side: everything except rules that need the whole tree (the server checks those).
  const missingTargets = Object.values(d.targets).some((x) => !x);
  const issues: Issue[] = body
    ? validateRestructure(body, ctx, { requireReason: false }).filter(
        (i) => !(d.op === 'REMOVE_LEVEL' && i.path === 'reassign.customers' && (d.customers === 'PARENT' || d.customers.startsWith('NODE:'))),
      )
    : [];
  // The server binds a preview token to the body without its reason (review H3) and requires a reason on preview too:
  // the preview carries a neutral reason, apply sends the reviewed token with the person's reason. A tree that moved
  // since then is refused by the server (409 STALE_PREVIEW) and the wizard offers to preview again.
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
        setD((x) => ({
          ...x,
          targets: Object.fromEntries(need.map(({ userId }) => [userId, x.targets[userId] ?? null])),
          targetNames: { ...x.targetNames, ...Object.fromEntries(need.filter((n) => n.name).map((n) => [n.userId, n.name!])) },
        }));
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
      const op = await hierarchyApi.apply(tk, { ...withReason(body, reason.trim()), previewToken: preview.previewToken } as RestructureBody & { previewToken: string });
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
            ariaLabel={t('h.treeChoice')}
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
                  <Input id="rs-key" value={d.key} onChange={(e) => patch({ key: e.target.value.toUpperCase(), keyTouched: true })} maxLength={64} />
                </Field>
              </div>
              {d.op === 'INSERT_MIDDLE_LEVEL' && d.aboveLevelId && (
                <GroupingEditor
                  draft={d}
                  candidates={candidates.data ?? null}
                  parents={parentsOfCandidates.data ?? null}
                  error={candidates.error ?? parentsOfCandidates.error}
                  onChange={(g) => patch({ grouping: g })}
                />
              )}
            </div>
          )}
          {(d.op === 'COLLAPSE_MIDDLE_LEVEL' || d.op === 'REMOVE_LEVEL') && (
            <div className="space-y-3">
              <Field label={t('h.rs.level')} required htmlFor="rs-level" hint={t(d.op === 'COLLAPSE_MIDDLE_LEVEL' ? 'h.rs.collapseHint' : 'h.rs.removeHint')} error={fieldError('levelId')}>
                <Select
                  id="rs-level"
                  value={d.levelId}
                  onChange={(v) => patch({ levelId: v, targets: {}, targetNames: {} })}
                  placeholder={t('h.rs.chooseLevel')}
                  options={(d.op === 'COLLAPSE_MIDDLE_LEVEL' ? active.slice(1, -1) : active.length > 1 ? active : []).map((l) => ({
                    value: l.id,
                    label: `${t('h.level.short', { n: l.position })} · ${levelName(l)}`,
                  }))}
                />
              </Field>
              {d.op === 'REMOVE_LEVEL' && (
                <Field label={t('h.rs.customers')} htmlFor="rs-customers" hint={t('h.rs.customersHint')}>
                  <Select
                    id="rs-customers"
                    value={d.customers.startsWith('NODE:') || d.customers === 'NODE' ? 'NODE' : 'PARENT'}
                    onChange={(v) => patch({ customers: v === 'NODE' ? 'NODE' : 'PARENT', customersNodeName: null })}
                    options={[
                      { value: 'PARENT', label: t('h.rs.customers.PARENT') },
                      { value: 'NODE', label: t('h.rs.customers.NODE') },
                    ]}
                    data-testid="rs-customers"
                  />
                </Field>
              )}
              {/* P7-B3: customers and beats on the removed nodes can go to one chosen node (`NODE:<id>`). */}
              {d.op === 'REMOVE_LEVEL' && (d.customers === 'NODE' || d.customers.startsWith('NODE:')) && tk && (
                <TerritorySelect
                  treeKey={tk}
                  label={t('h.rs.customers.nodePick')}
                  value={d.customers.startsWith('NODE:') ? d.customers.slice(5) : null}
                  name={d.customersNodeName}
                  allowNone={false}
                  onChange={(id, name) => patch({ customers: id ? `NODE:${id}` : 'NODE', customersNodeName: name })}
                  error={checked && d.customers === 'NODE' ? t('common.required') : null}
                  testId="rs-customers-node"
                />
              )}
              <Callout tone="info">{t('h.rs.peopleUp')}</Callout>
            </div>
          )}
          {checked && issues.length > 0 && <IssueList issues={issues} />}
          {Object.keys(d.targets).length > 0 && tk && (
            <TargetsEditor treeKey={tk} targets={d.targets} names={d.targetNames} levelId={d.levelId} levels={levelMap} checked={checked} onChange={(targets) => patch({ targets })} />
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

      {step === 2 && preview && <PreviewView preview={preview} onBack={() => setStep(1)} onNext={() => setStep(3)} onRefresh={() => void runPreview()} busy={busy} />}

      {step === 3 && preview && (
        <Card>
          <h2 className="mb-1 text-[15px] font-semibold">{t('h.rs.step.reason')}</h2>
          <p className="mb-3 text-[13px] text-ink-3">{t('h.rs.reasonBody', { op: t(`h.rs.op.${d.op!}`) })}</p>
          <Callout tone="info" className="mb-3">
            <span data-testid="rs-recap">{recapText(d.op!, preview)}</span>
          </Callout>
          <Field
            label={t('p.reason')}
            required
            htmlFor="rs-reason"
            error={checked && reason.trim().length < REASON_MIN ? t('p.reasonMin', { n: REASON_MIN }) : null}
            hint={t('p.reasonMin', { n: REASON_MIN })}
          >
            <Textarea
              id="rs-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              maxLength={500}
              aria-invalid={checked && reason.trim().length < REASON_MIN ? true : undefined}
            />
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
            // Already saved: the restructure was applied by the first attempt; start again from fresh data.
            <ActionError
              error={applyError}
              onAlreadySaved={() => {
                invalidateHierarchy();
                restart();
              }}
            />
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
            <Link
              to={`/org/hierarchy?tree=${encodeURIComponent(result.treeKey)}`}
              className="inline-flex h-8 items-center rounded-full bg-brand-600 px-3 text-[13px] font-medium text-brand-contrast hover:bg-brand-700"
            >
              {t('h.rs.done.open')}
            </Link>
            <Link
              to={`/org/hierarchy?tree=${encodeURIComponent(result.treeKey)}&tab=history`}
              className="inline-flex h-8 items-center rounded-full px-3 text-[13px] font-medium text-brand-700 ring-1 ring-line hover:bg-mint"
            >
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

/** INSERT_MIDDLE_LEVEL loads a whole level for the grouping editor, at most this many nodes (review M9). */
export const GROUPING_CAP = 25_000;
type LevelLoad = HNode[] & { truncated?: boolean };
async function loadLevel(treeKey: string, levelId: string): Promise<LevelLoad> {
  const out: LevelLoad = [];
  for (let page = 1; ; page++) {
    const res = await hierarchyApi.nodes(treeKey, { levelId, status: 'ACTIVE' }, page, 500);
    out.push(...res.rows);
    if (!res.hasMore) break;
    // Review M9: never stop silently — the editor says the level is too large to regroup here.
    if (out.length >= GROUPING_CAP) {
      out.truncated = true;
      break;
    }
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
  if (message.startsWith("Use 'PARENT'")) return t('h.rs.issue.customers');
  const code = /^([A-Z][A-Z_]+)(?::\s*(.*))?$/.exec(message);
  if (!code) return message;
  const key = `err.field.${code[1]}`;
  return hasMessage(key) ? t(key as MessageKey, { detail: code[2] ?? '' }) : message;
}

function GroupingEditor({
  draft,
  candidates,
  parents,
  error,
  onChange,
}: {
  draft: Draft;
  candidates: LevelLoad | null;
  parents: LevelLoad | null;
  error: unknown;
  onChange: (g: InsertGrouping[]) => void;
}) {
  const [openAll, setOpenAll] = useState<Set<number>>(() => new Set());
  // Review M9: indexes built once per change (no per-chip scans over all groups / parents).
  const idx = useMemo(() => {
    if (!candidates || !parents) return null;
    const byId = new Map(candidates.map((c) => [c.id, c]));
    const parentById = new Map(parents.map((p) => [p.id, p]));
    const groupParent = draft.grouping.map((g) => (g.childNodeIds[0] ? (byId.get(g.childNodeIds[0])?.parentId ?? null) : null));
    const groupsOfParent = new Map<string | null, number[]>();
    const empty: number[] = [];
    draft.grouping.forEach((g, j) => {
      if (!g.childNodeIds.length) return void empty.push(j);
      const k = groupParent[j];
      const list = groupsOfParent.get(k);
      if (list) list.push(j);
      else groupsOfParent.set(k, [j]);
    });
    let grouped = 0;
    for (const g of draft.grouping) grouped += g.childNodeIds.length;
    return { byId, parentById, groupParent, groupsOfParent, empty, grouped, parentIds: [...new Set(candidates.map((c) => c.parentId))] };
  }, [candidates, parents, draft.grouping]);
  if (error) return <ErrorState error={error} compact />;
  if (!candidates || !parents || !idx) return <LoadingState />;
  if (candidates.truncated || parents.truncated)
    return (
      <Callout tone="danger" title={t('h.rs.group.tooLargeTitle')}>
        <span data-testid="rs-grouping-too-large">{t('h.rs.group.tooLarge', { n: GROUPING_CAP })}</span>
      </Callout>
    );
  if (!candidates.length) return <EmptyState title={t('h.rs.group.noChildren')} compact />;
  const parentName = (id: string | null) => (id ? idx.parentById.get(id)?.name : undefined) ?? '—';
  const setGroup = (i: number, p: Partial<InsertGrouping['newNode']>) => onChange(draft.grouping.map((g, j) => (j === i ? { ...g, newNode: { ...g.newNode, ...p } } : g)));
  const moveChild = (childId: string, to: number) =>
    onChange(draft.grouping.map((g, j) => ({ ...g, childNodeIds: j === to ? [...g.childNodeIds.filter((x) => x !== childId), childId] : g.childNodeIds.filter((x) => x !== childId) })));
  const addGroup = (parentId: string | null) => {
    const n = draft.grouping.length + 1;
    onChange([
      ...draft.grouping,
      {
        newNode: {
          code: `${keyFromLabel(draft.labelEn || 'NEW').slice(0, 8)}-${n}`,
          name: t('h.rs.group.defaultNameN', { parent: parentName(parentId), level: draft.labelEn || t('h.rs.newLevelDefault'), n }),
        },
        childNodeIds: [],
      },
    ]);
  };
  const SHOWN = 60;
  return (
    <section aria-label={t('h.rs.group.title')} className="space-y-3" data-testid="rs-grouping">
      <h3 className="text-[14px] font-semibold">{t('h.rs.group.title')}</h3>
      <p className="text-[12px] text-ink-3">{t('h.rs.group.hint', { n: candidates.length })}</p>
      {draft.grouping.map((g, i) => {
        const pid = idx.groupParent[i];
        const all = openAll.has(i);
        const kids = all ? g.childNodeIds : g.childNodeIds.slice(0, SHOWN);
        return (
          <div key={i} className="rounded-lg border border-line p-3" data-testid="rs-group">
            <div className="grid gap-2 sm:grid-cols-[1fr_180px]">
              <Field label={t('h.rs.group.name', { n: i + 1 })} htmlFor={`g-name-${i}`}>
                <Input id={`g-name-${i}`} value={g.newNode.name} onChange={(e) => setGroup(i, { name: e.target.value })} inputSize="sm" maxLength={200} />
              </Field>
              <Field label={t('h.rs.group.code', { n: i + 1 })} htmlFor={`g-code-${i}`}>
                <Input id={`g-code-${i}`} value={g.newNode.code} onChange={(e) => setGroup(i, { code: e.target.value.toUpperCase() })} inputSize="sm" maxLength={64} />
              </Field>
            </div>
            <p className="mt-1 text-[12px] text-ink-3">{t('h.rs.group.under', { name: parentName(pid) })}</p>
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {kids.map((cid) => {
                const c = idx.byId.get(cid);
                const choices = [...(idx.groupsOfParent.get(c?.parentId ?? null) ?? []), ...idx.empty];
                return (
                  <li key={cid} className="inline-flex items-center gap-1 rounded-full bg-mint px-2 py-0.5 text-[12px]">
                    {c?.name ?? cid}
                    {choices.length > 1 && (
                      <select
                        aria-label={t('h.rs.group.moveChild', { name: c?.name ?? cid })}
                        value={i}
                        onChange={(e) => moveChild(cid, Number(e.target.value))}
                        className="rounded bg-transparent text-[11px]"
                      >
                        {choices.map((j) => (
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
            {g.childNodeIds.length > SHOWN && (
              <Button
                size="xs"
                variant="link"
                className="mt-1"
                onClick={() =>
                  setOpenAll((x) => {
                    const n = new Set(x);
                    if (all) n.delete(i);
                    else n.add(i);
                    return n;
                  })
                }
              >
                {all ? t('h.rs.group.showFewer') : t('h.rs.group.showAll', { n: g.childNodeIds.length })}
              </Button>
            )}
          </div>
        );
      })}
      <div className="flex flex-wrap gap-2">
        {idx.parentIds.map((pid) => (
          <Button key={pid ?? 'top'} size="xs" variant="ghost" icon={ListPlus} onClick={() => addGroup(pid)}>
            {t('h.rs.group.add', { name: parentName(pid) })}
          </Button>
        ))}
      </div>
      {idx.empty.length > 0 && <p className="text-[12px] text-amber-800">{t('h.rs.group.emptyHint')}</p>}
      {idx.grouped < candidates.length && <p className="text-[12px] text-red-700">{t('h.rs.group.orphans', { n: candidates.length - idx.grouped })}</p>}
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
                {warningText(w)}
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
function reassignmentNeeded(e: unknown): { userId: string; name?: string }[] {
  if (!isApiError(e, 'VALIDATION_FAILED') || !Array.isArray(e.details)) return [];
  const hit = (e.details as { reason?: unknown; message?: unknown; userIds?: unknown; names?: unknown }[]).find(
    (x) => x.reason === 'REASSIGNMENT_REQUIRED' || String(x.message ?? '').startsWith('REASSIGNMENT_REQUIRED'),
  );
  if (!Array.isArray(hit?.userIds)) return [];
  const names = new Map(
    (Array.isArray(hit.names) ? (hit.names as { userId?: unknown; name?: unknown }[]) : [])
      .filter((n) => typeof n.userId === 'string' && typeof n.name === 'string' && n.name)
      .map((n) => [n.userId as string, n.name as string]),
  );
  return (hit.userIds as string[]).map((userId) => ({ userId, name: names.get(userId) }));
}

/**
 * One new node per person on the removed level. Review M8: one shared node list (searched once, not one picker and
 * one request per person) with a choice per person and "all to" for the common case; names from the server's
 * REASSIGNMENT_REQUIRED details (falling back to one lookup per unnamed person on an older server).
 */
function TargetsEditor({
  treeKey,
  targets,
  names,
  levelId,
  levels,
  checked,
  onChange,
}: {
  treeKey: string;
  targets: Record<string, HNode | null>;
  names: Record<string, string>;
  levelId: string;
  levels: Map<string, Level & { position: number }>;
  checked: boolean;
  onChange: (t: Record<string, HNode | null>) => void;
}) {
  const ids = Object.keys(targets);
  const unnamed = ids.filter((id) => !names[id]);
  const looked = useAsync(
    unnamed.length ? () => Promise.all(unnamed.map(async (id) => [id, (await hierarchyApi.userAssignments(id, { treeKey }))[0]?.userName ?? id] as const)).then((x) => new Map(x)) : null,
    [treeKey, unnamed.join(',')],
  );
  const nameOf = (id: string) => names[id] ?? looked.data?.get(id) ?? '…';
  const pickable = [...levels.values()].filter((l) => l.id !== levelId);
  const [q, setQ] = useState('');
  const search = useDebounced(q.trim(), 250);
  const list = useAsync(
    () => hierarchyApi.nodes(treeKey, { search: search || undefined, levelId: pickable.length === 1 ? pickable[0].id : undefined, status: 'ACTIVE' }, 1, 100),
    [treeKey, search, pickable.length === 1 ? pickable[0].id : ''],
  );
  const rows = list.data?.rows ?? [];
  const chosen = Object.values(targets).filter((x): x is HNode => Boolean(x));
  const options = [...new Map([...rows, ...chosen].map((n) => [n.id, n])).values()];
  const byId = new Map(options.map((n) => [n.id, n]));
  const label = (n: HNode) => `${n.name} · ${n.code} · ${levelName(levels.get(n.levelId))}`;
  return (
    <section className="mt-4 space-y-3 rounded-lg border border-amber-300 bg-amber-50/40 p-3" aria-label={t('h.rs.targets.title')} data-testid="rs-targets">
      <h3 className="text-[14px] font-semibold">{t('h.rs.targets.title')}</h3>
      <p className="text-[12px] text-ink-3">{t('h.rs.targets.hint', { n: ids.length })}</p>
      <div className="flex flex-wrap items-end gap-2">
        <Field label={t('h.picker.searchLabel', { label: t('h.rs.targets.title') })} htmlFor="rs-target-search" className="min-w-56 flex-1">
          <Input id="rs-target-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('h.picker.search')} inputSize="sm" />
        </Field>
        <Field label={t('h.rs.targets.all')} htmlFor="rs-target-all" className="min-w-56 flex-1">
          <Select
            id="rs-target-all"
            selectSize="sm"
            value=""
            placeholder={list.loading && !list.data ? t('common.loading') : t('h.rs.targets.choose')}
            options={options.map((n) => ({ value: n.id, label: label(n) }))}
            onChange={(v) => v && onChange(Object.fromEntries(ids.map((id) => [id, byId.get(v) ?? null])))}
            data-testid="rs-target-all"
          />
        </Field>
      </div>
      {list.data?.hasMore && <p className="text-[12px] text-ink-3">{t('h.picker.refine', { n: list.data.total })}</p>}
      <ul className="max-h-96 space-y-2 overflow-y-auto">
        {ids.map((id) => (
          <li key={id} data-testid="rs-target" data-user-id={id} data-missing={!targets[id] || undefined}>
            <Field label={t('h.rs.targets.for', { name: nameOf(id) })} htmlFor={`rs-target-${id}`} error={checked && !targets[id] ? t('h.rs.targets.pick') : null}>
              <Select
                id={`rs-target-${id}`}
                selectSize="sm"
                value={targets[id]?.id ?? ''}
                placeholder={t('h.rs.targets.choose')}
                options={options.map((n) => ({ value: n.id, label: label(n) }))}
                onChange={(v) => onChange({ ...targets, [id]: byId.get(v) ?? null })}
                invalid={checked && !targets[id]}
              />
            </Field>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Names of the node ids a preview refers to: from the diff itself (created / moved / removed nodes), the rest read
 * once (at most the shown rows, in parallel). A value that is not a node id (older mock) is shown as it is.
 */
function useNodeNames(preview: RestructurePreview, ids: (string | null)[]): (id: string) => string {
  const known = useMemo(() => new Map(preview.diff.changes.filter((c) => c.type.startsWith('NODE_') && c.id).map((c) => [c.id!, c.name])), [preview]);
  const missing = [...new Set(ids.filter((x): x is string => Boolean(x) && UUID.test(x!) && !known.has(x!)))];
  const fetched = useAsync(
    missing.length
      ? () =>
          Promise.all(
            missing.map((id) =>
              hierarchyApi.node(id).then(
                (n) => [id, n.name] as const,
                () => [id, null] as const,
              ),
            ),
          )
      : null,
    [missing.join(',')],
  );
  const more = new Map((fetched.data ?? []).filter((x): x is readonly [string, string] => x[1] !== null));
  return (id) => known.get(id) ?? more.get(id) ?? (UUID.test(id) ? (fetched.loading ? '…' : t('h.rs.people.unknownNode')) : id);
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** UI review M3: the restructure in one sentence, right above Apply. */
function recapText(op: RestructureOp, p: RestructurePreview): string {
  const i = p.impact;
  return t('h.rs.recap', { op: t(`h.rs.op.${op}`), created: i.nodesCreated, removed: i.nodesRemoved, moved: i.nodesMoved, people: i.usersAffected, losing: i.usersLosingScope });
}

/** UI review M3: who is affected (person: old node → new node) and which nodes go, from the preview diff. */
function AffectedList({ preview }: { preview: RestructurePreview }) {
  // Review L11: the server's diff names a person but carries no user id, and `from` / `to` are node ids. People are
  // paired in diff order (each closed row, then the row opened for the same person), so two people with one name stay
  // two rows; node ids are shown by name.
  const people: { name: string; from: string | null; to: string | null }[] = [];
  for (const c of preview.diff.changes) {
    if (c.type === 'ASSIGNMENT_CLOSED') people.push({ name: c.name, from: c.from, to: null });
    if (c.type === 'ASSIGNMENT_OPENED') {
      const open = [...people].reverse().find((p) => p.name === c.name && p.to === null);
      if (open) open.to = c.to;
      else people.push({ name: c.name, from: null, to: c.to });
    }
  }
  const removed = preview.diff.changes.filter((c) => c.type === 'NODE_REMOVED');
  const nodeName = useNodeNames(
    preview,
    people.slice(0, 20).flatMap((p) => [p.from, p.to]),
  );
  if (!people.length && !removed.length) return null;
  const MAX = 20;
  const list = people;
  return (
    <div className="mt-4 grid gap-4 md:grid-cols-2">
      {list.length > 0 && (
        <section aria-labelledby="rs-people-h" data-testid="rs-people">
          <h3 id="rs-people-h" className="mb-1 text-[13px] font-semibold">
            {t('h.rs.people.title', { n: list.length })}
          </h3>
          <ul className="space-y-0.5 text-[12px]">
            {list.slice(0, MAX).map((m, i) => (
              <li key={i}>
                <span className="font-medium">{m.name}</span>{' '}
                <span className="text-ink-3">
                  {m.from ? nodeName(m.from) : '—'} → {m.to ? nodeName(m.to) : t('h.rs.people.noNode')}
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
            {removed
              .slice(0, MAX)
              .map((c) => c.name)
              .join(', ')}
            {removed.length > MAX ? ` ${t('h.rs.people.more', { n: removed.length - MAX })}` : ''}
          </p>
        </section>
      )}
    </div>
  );
}

/** A restructure warning in words; CUSTOMERS_MOVED (§11.7.6) names the counts and the target rule. */
function warningText(w: { code: string; message?: string | null; params?: Record<string, unknown> | null }): string {
  if (!hasMessage(`h.rs.warn.${w.code}`)) return w.message ?? w.code;
  const p = w.params ?? {};
  if (w.code === 'CUSTOMERS_MOVED')
    return t('h.rs.warn.CUSTOMERS_MOVED', {
      count: Number(p.count ?? 0),
      beats: Number(p.beats ?? 0),
      target: t(String(p.customers ?? 'PARENT').startsWith('NODE:') ? 'h.rs.warn.CUSTOMERS_MOVED.NODE' : 'h.rs.warn.CUSTOMERS_MOVED.PARENT'),
    });
  // Phase 8 §11.7: planning work (node month plans, node targets) of removed nodes.
  if (w.code === 'PLANNING_WORK_MOVED') return t('h.rs.warn.PLANNING_WORK_MOVED', { plans: Number(p.plans ?? 0), targets: Number(p.targets ?? 0) });
  if (w.code === 'PLANNING_WORK_KEPT') return t('h.rs.warn.PLANNING_WORK_KEPT', { kept: Number(p.kept ?? 0) });
  return t(`h.rs.warn.${w.code}` as MessageKey);
}
