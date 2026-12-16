/**
 * Organization → Workflow builder (PHASE6_CONTRACT §4 / §11.5): states and transitions on a graph (@xyflow/react —
 * drag states, connect two states to add a transition) with an accessible list of the same states and transitions,
 * inspectors for states (code, labels, category, colour, initial / final) and transitions (from / to / action,
 * labels, permissions any-of, guard via the conditions editor, evidence incl. a published form, reason, side effects,
 * approval rule binding, reject target), the server's publish checks mirrored locally, draft save with reason and
 * publish with the server's dry-run impact (diff + records per version / state). Records keep the version they started on.
 */
import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Background, Controls, Handle, MarkerType, Position, ReactFlow, type Connection, type Edge, type Node, type NodeProps, type OnNodesChange } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { ArrowRight, GitBranch, History, Plus, Rocket, Save, Trash2, Undo2, Workflow } from 'lucide-react';
import { t, type MessageKey } from '@/i18n';
import { Badge, Button, Callout, Card, Checkbox, ColorInput, EmptyState, Field, IconButton, Input, PageHeader, SearchInput, Select, Textarea } from '@/components/ui';
import { ActionError, ErrorState, LoadingState, ReasonDialog, useDialog } from '@/features/platform/ui';
import { ConditionEditor, type ConditionVar } from '@/features/forms/ConditionEditor';
import type { FormSchema, Logic } from '@/features/forms/engine';
import { rbacApi } from '@/features/rbac/api';
import { toast } from '@/store/toast';
import { cn } from '@/lib/utils';
import { entitiesApi, formsApi, rulesApi, workflowsApi } from './api';
import { invalidateStudio, labelOf, useStudioCached, useStudioPerms } from './hooks';
import { ProblemList, problemDetails } from './publish';
import { initialStateOf, workflowIssues } from './rules';
import { fieldLabel } from './display';
import { DefStatusBadge, Gate, LabelsFields, keyFromLabel, labelsBody, labelsDraft, type LabelsDraft } from './ui';
import { ACTION_RE, SIDE_EFFECT_TYPES, STATE_CODE_RE, WORKFLOW_KEY_RE, type StateCategory, type WfState, type WfTransition, type WorkflowDefinition, type WorkflowDetail, type WorkflowPublishResult } from './schemas';

const CATEGORIES: StateCategory[] = ['OPEN', 'IN_PROGRESS', 'DONE', 'CANCELLED'];
const CAT_COLOR: Record<StateCategory, string> = { OPEN: '#64748b', IN_PROGRESS: '#2563eb', DONE: '#16a34a', CANCELLED: '#dc2626' };
const BLANK: WorkflowDefinition = { states: [{ code: 'NEW', category: 'OPEN', labels: { en: 'New' }, initial: true }], transitions: [] };

export function WorkflowBuilderWorkspace() {
  const perms = useStudioPerms();
  const [params, setParams] = useSearchParams();
  const list = useStudioCached('workflows', () => workflowsApi.list(), perms.workflowManage);
  const [q, setQ] = useState('');
  const create = useDialog();
  const selected = params.get('workflow') ?? list.data?.[0]?.key ?? null;
  const select = (k: string) => setParams((p) => { const n = new URLSearchParams(p); n.set('workflow', k); return n; }, { replace: true });
  const shown = (list.data ?? []).filter((w) => !q.trim() || w.key.includes(q.trim().toLowerCase()) || labelOf(w.labels, w.key).toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <Gate allowed={perms.workflowManage} permission="studio.workflow.manage">
      <PageHeader icon={Workflow} title={t('wb.title')} description={t('wb.subtitle')} actions={<Button icon={Plus} onClick={() => create.open(true)} data-testid="wb-new">{t('wb.new')}</Button>} />
      {list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : !list.data.length ? (
        <EmptyState icon={Workflow} title={t('wb.none')} description={t('wb.noneBody')} action={<Button icon={Plus} onClick={() => create.open(true)}>{t('wb.new')}</Button>} />
      ) : (
        <div className="grid gap-4 2xl:grid-cols-[240px_minmax(0,1fr)]">
          <Card padded={false} className="self-start">
            <div className="border-b border-line p-3"><SearchInput value={q} onChange={setQ} placeholder={t('st.search')} /></div>
            <ul className="flex max-h-[40vh] flex-wrap gap-1 overflow-y-auto p-1 2xl:block 2xl:max-h-[70vh]" aria-label={t('wb.title')} data-testid="wb-list">
              {shown.map((w) => (
                <li key={w.key}>
                  <button type="button" onClick={() => select(w.key)} aria-current={w.key === selected ? 'true' : undefined} className={cn('w-full rounded-md px-2.5 py-2 text-left hover:bg-surface-2', w.key === selected && 'bg-brand-50')} data-testid={`wb-item-${w.key}`}>
                    <span className="block truncate text-sm font-medium text-ink-1">{labelOf(w.labels, w.key)}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-ink-3">
                      <DefStatusBadge status={w.publishedVersion ? 'ACTIVE' : 'DRAFT'} />
                      {w.hasDraftChanges && w.publishedVersion && <Badge tone="amber">{t('st.draft')}</Badge>}
                      <span>{t('wb.stateCount', { n: w.stateCount })}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
          {selected && <WorkflowEditor key={selected} wfKey={selected} />}
        </div>
      )}
      {create.isOpen && <NewWorkflowDialog existing={list.data ?? []} onClose={create.close} onCreated={(k) => { create.close(); select(k); }} />}
    </Gate>
  );
}

function WorkflowEditor({ wfKey }: { wfKey: string }) {
  const d = useStudioCached(`wf:${wfKey}`, () => workflowsApi.get(wfKey));
  if (d.error && !d.data) return <ErrorState error={d.error} onRetry={d.reload} />;
  if (!d.data) return <LoadingState />;
  return <WorkflowEditorLoaded key={d.data.version} def={d.data} />;
}

type Sel = { kind: 'state'; i: number } | { kind: 'transition'; i: number } | null;

/** Layered layout from the initial state (breadth first); unreachable states go to a last row. */
function autoLayout(def: WorkflowDefinition): Record<string, { x: number; y: number }> {
  const start = initialStateOf(def);
  const depth = new Map<string, number>();
  if (start) {
    depth.set(start, 0);
    const queue = [start];
    while (queue.length) {
      const s = queue.shift()!;
      for (const tr of def.transitions) if (tr.from === s && !depth.has(tr.to)) { depth.set(tr.to, depth.get(s)! + 1); queue.push(tr.to); }
    }
  }
  const maxD = Math.max(0, ...depth.values());
  const cols = new Map<number, number>();
  const out: Record<string, { x: number; y: number }> = {};
  for (const s of def.states) {
    const d = depth.get(s.code) ?? maxD + 1;
    const c = cols.get(d) ?? 0;
    cols.set(d, c + 1);
    out[s.code] = { x: d * 240, y: c * 120 };
  }
  return out;
}

function WorkflowEditorLoaded({ def }: { def: WorkflowDetail }) {
  const base = useMemo(() => structuredClone(def.draft ?? def.published ?? BLANK), [def]);
  const [wf, setWf] = useState<WorkflowDefinition>(base);
  const [labels, setLabels] = useState<LabelsDraft>(labelsDraft(def.labels));
  const [sel, setSel] = useState<Sel>(null);
  const [pos, setPos] = useState(() => autoLayout(base));
  const saveDlg = useDialog();
  const publish = useDialog();
  const [saveError, setSaveError] = useState<unknown>(null);
  const perms = useStudioPerms();
  const forms = useStudioCached('forms', () => formsApi.list(), perms.formManage);
  const rules = useStudioCached('rules', () => rulesApi.list(), perms.has('approval.rule.manage'));
  const catalogue = useStudioCached('perm-catalogue', () => rbacApi.catalogue(), perms.has('role.record.view') || perms.has('role.record.manage'));
  const permKeys = useMemo(() => (catalogue.data ? new Set(catalogue.data.groups.flatMap((g) => g.permissions.map((p) => p.key))) : null), [catalogue.data]);
  const publishedForms = useMemo(() => (forms.data ? new Set(forms.data.filter((f) => f.publishedVersion).map((f) => f.key)) : null), [forms.data]);
  const ruleKeys = useMemo(() => (rules.data ? new Set(rules.data.map((r) => r.key)) : null), [rules.data]);
  const issues = useMemo(
    () => workflowIssues(wf, { permissionExists: permKeys ? (k) => permKeys.has(k) || /^entity\.[a-z][a-z0-9_]*\.(view|create|update|delete|export|import)$/.test(k) : undefined, formExists: publishedForms ? (k) => publishedForms.has(k) : undefined, ruleExists: ruleKeys ? (k) => ruleKeys.has(k) : undefined }),
    [wf, permKeys, publishedForms, ruleKeys],
  );
  const shapeIssues = useMemo(() => [
    ...wf.states.flatMap((s, i) => (STATE_CODE_RE.test(s.code) ? [] : [{ path: `states.${i}.code`, code: 'INVALID_KEY' }])),
    ...wf.transitions.flatMap((tr, i) => (ACTION_RE.test(tr.action) ? [] : [{ path: `transitions.${i}.action`, code: 'INVALID_KEY' }])),
    ...(wf.states.length ? [] : [{ path: 'states', code: 'REQUIRED' }]),
  ], [wf]);
  const allIssues = [...shapeIssues, ...issues];
  const dirty = JSON.stringify(wf) !== JSON.stringify(base) || JSON.stringify(labelsBody(labels)) !== JSON.stringify(labelsBody(labelsDraft(def.labels)));
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);
  const stateName = (code: string) => labelOf(wf.states.find((s) => s.code === code)?.labels, code);
  const addState = () => {
    const taken = new Set(wf.states.map((s) => s.code));
    let n = wf.states.length + 1;
    while (taken.has(`STATE_${n}`)) n++;
    const code = `STATE_${n}`;
    setWf((w) => ({ ...w, states: [...w.states, { code, category: 'IN_PROGRESS', labels: { en: `State ${n}` } }] }));
    setPos((p) => ({ ...p, [code]: { x: (Object.keys(p).length % 4) * 240, y: 360 } }));
    setSel({ kind: 'state', i: wf.states.length });
  };
  const addTransition = (from: string, to: string) => {
    const taken = new Set(wf.transitions.filter((x) => x.from === from).map((x) => x.action));
    let action = keyFromLabel(`to ${to}`, 60) || 'move';
    while (taken.has(action)) action = `${action}_2`;
    setWf((w) => ({ ...w, transitions: [...w.transitions, { from, to, action, labels: { en: stateName(to) } }] }));
    setSel({ kind: 'transition', i: wf.transitions.length });
  };
  const setState = (i: number, p: Partial<WfState>) =>
    setWf((w) => {
      const old = w.states[i];
      const states = w.states.map((s, j) => (j === i ? { ...s, ...p } : p.initial ? { ...s, initial: undefined } : s)).map((s) => clean(s));
      // a renamed code follows in transitions and positions
      const transitions = p.code && p.code !== old.code ? w.transitions.map((tr) => ({ ...tr, from: tr.from === old.code ? p.code! : tr.from, to: tr.to === old.code ? p.code! : tr.to, ...(tr.rejectTo === old.code ? { rejectTo: p.code } : {}) })) : w.transitions;
      if (p.code && p.code !== old.code) setPos((ps) => { const n = { ...ps, [p.code!]: ps[old.code] }; delete n[old.code]; return n; });
      return { states, transitions };
    });
  const removeState = (i: number) => {
    const code = wf.states[i].code;
    setWf((w) => ({ states: w.states.filter((_, j) => j !== i), transitions: w.transitions.filter((tr) => tr.from !== code && tr.to !== code) }));
    setSel(null);
  };
  const setTr = (i: number, p: Partial<WfTransition>) => setWf((w) => ({ ...w, transitions: w.transitions.map((tr, j) => (j === i ? clean({ ...tr, ...p }) : tr)) }));
  const removeTr = (i: number) => {
    setWf((w) => ({ ...w, transitions: w.transitions.filter((_, j) => j !== i) }));
    setSel(null);
  };
  return (
    <div className="min-w-0 space-y-3" data-testid="wb-editor">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold text-ink-1">{labelOf(def.labels, def.key)}</h2>
            <p className="flex flex-wrap items-center gap-1.5 text-xs text-ink-3">
              <span className="font-mono">{def.key}</span>
              {def.publishedVersion ? <Badge>{t('st.version', { n: def.publishedVersion })}</Badge> : <DefStatusBadge status="DRAFT" />}
              {def.hasDraftChanges && <Badge tone="amber">{t('fb.unpublishedDraft')}</Badge>}
              {def.usedBy.length > 0 && <span>{t('wb.usedBy', { list: def.usedBy.join(', ') })}</span>}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {dirty && <Button variant="ghost" icon={Undo2} onClick={() => { setWf(base); setLabels(labelsDraft(def.labels)); setSel(null); }}>{t('tm.discard')}</Button>}
            <Button variant="secondary" icon={Save} disabled={!dirty || allIssues.length > 0} title={allIssues.length ? t('fb.fixFirst') : undefined} onClick={() => saveDlg.open(true)} data-testid="wb-save">{t('fb.saveDraft')}</Button>
            <Button icon={Rocket} disabled={dirty || !def.hasDraftChanges || allIssues.length > 0} title={dirty ? t('fb.saveFirst') : undefined} onClick={() => publish.open(true)} data-testid="wb-publish">{t('pub.confirm')}</Button>
          </div>
        </div>
        {dirty && <p className="mt-2 text-xs text-amber-800">{t('fb.unsaved')}</p>}
        {allIssues.length > 0 && (
          <Callout tone="warning" className="mt-2" title={t('wb.issues')}>
            <ProblemList details={allIssues} testId="wb-issues" />
          </Callout>
        )}
      </Card>
      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-3">
          <Card padded={false}>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
              <p className="text-xs text-ink-3">{t('wb.canvasHint')}</p>
              <Button size="xs" variant="secondary" icon={Plus} onClick={addState} data-testid="wb-add-state">{t('wb.addState')}</Button>
            </div>
            <Graph wf={wf} pos={pos} setPos={setPos} sel={sel} setSel={setSel} onConnect={addTransition} />
          </Card>
          <ListsPanel wf={wf} sel={sel} setSel={setSel} onAddTransition={() => wf.states.length && addTransition(wf.states[0].code, wf.states[wf.states.length - 1].code)} stateName={stateName} />
        </div>
        <Card className="self-start" data-testid="wb-inspector">
          {sel?.kind === 'state' && wf.states[sel.i] ? (
            <StateInspector key={`s${sel.i}`} s={wf.states[sel.i]} taken={new Set(wf.states.filter((_, j) => j !== sel.i).map((s) => s.code))} onChange={(p) => setState(sel.i, p)} onRemove={() => removeState(sel.i)} />
          ) : sel?.kind === 'transition' && wf.transitions[sel.i] ? (
            <TransitionInspector key={`t${sel.i}`} tr={wf.transitions[sel.i]} wf={wf} usedBy={def.usedBy} onChange={(p) => setTr(sel.i, p)} onRemove={() => removeTr(sel.i)} forms={(forms.data ?? []).filter((f) => f.publishedVersion).map((f) => ({ value: f.key, label: labelOf(f.labels, f.key) }))} rules={(rules.data ?? []).map((r) => ({ value: r.key, label: labelOf(r.labels, r.key) }))} permKeys={permKeys} />
          ) : (
            <div className="space-y-3">
              <LabelsFields label={t('wb.name')} value={labels} onChange={setLabels} testId="wb-labels" />
              <p className="text-sm text-ink-3">{t('wb.pick')}</p>
            </div>
          )}
        </Card>
      </div>
      {def.versions.length > 0 && (
        <Card>
          <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-ink-1"><History className="h-4 w-4" aria-hidden />{t('fb.versions')}</h3>
          <ul className="space-y-1 text-sm" data-testid="wb-versions">
            {def.versions.map((v) => (
              <li key={v.version} className="flex flex-wrap gap-2 text-ink-2"><Badge>{t('st.version', { n: v.version })}</Badge><span>{new Date(v.publishedAt).toLocaleString()}</span>{v.reason && <span className="text-ink-3">— {v.reason}</span>}</li>
            ))}
          </ul>
        </Card>
      )}
      <ReasonDialog
        open={saveDlg.isOpen}
        title={t('fb.saveDraft')}
        confirmLabel={t('fb.saveDraft')}
        onClose={() => { saveDlg.close(); setSaveError(null); }}
        onConfirm={async (reason) => {
          try {
            await workflowsApi.update(def.key, { labels: labelsBody(labels), definition: wf, version: def.version, reason });
          } catch (e) {
            setSaveError(e);
            throw e;
          }
          saveDlg.close();
          invalidateStudio();
          toast.success(t('fb.draftSaved'));
        }}
      >
        <p className="text-sm text-ink-2">{t('wb.saveBody')}</p>
        {problemDetails(saveError) && <Callout tone="danger" className="mt-2" title={t('pub.problems')}><ProblemList details={problemDetails(saveError)!} /></Callout>}
      </ReasonDialog>
      {publish.isOpen && <WorkflowPublishDialog def={def} onClose={publish.close} />}
    </div>
  );
}

/** Optional keys are omitted, never null / false-y noise (the server refuses null). */
function clean<T extends object>(o: T): T {
  const out = { ...o } as Record<string, unknown>;
  for (const [k, v] of Object.entries(out)) if (v === undefined || v === null || v === false || v === '' || (Array.isArray(v) && !v.length) || (k === 'evidence' && v && typeof v === 'object' && !Object.keys(clean(v as object)).length)) delete out[k];
  if (out.evidence) out.evidence = clean(out.evidence as object);
  return out as T;
}

/* ---------------- graph ---------------- */
type StateNode = Node<{ s: WfState; selected: boolean }, 'state'>;
const StateCard = memo(function StateCard({ data }: NodeProps<StateNode>) {
  const s = data.s;
  return (
    <div className={cn('min-w-[150px] rounded-lg border-2 bg-surface px-3 py-2 text-left shadow-sm', data.selected ? 'border-brand-600' : 'border-line')} style={{ borderLeftColor: s.color ?? CAT_COLOR[s.category], borderLeftWidth: 6 }} data-testid={`wb-node-${s.code}`}>
      <Handle type="target" position={Position.Left} />
      <div className="text-sm font-semibold text-ink-1">{labelOf(s.labels, s.code)}</div>
      <div className="flex items-center gap-1 text-[11px] text-ink-3">
        <span className="font-mono">{s.code}</span>
        {s.initial && <Badge tone="blue">{t('wb.initial')}</Badge>}
        {s.terminal && <Badge>{t('wb.terminal')}</Badge>}
      </div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
});
const nodeTypes = { state: StateCard };

function Graph({ wf, pos, setPos, sel, setSel, onConnect }: { wf: WorkflowDefinition; pos: Record<string, { x: number; y: number }>; setPos: (f: (p: Record<string, { x: number; y: number }>) => Record<string, { x: number; y: number }>) => void; sel: Sel; setSel: (s: Sel) => void; onConnect: (from: string, to: string) => void }) {
  const [measured, setMeasured] = useState<Map<string, { width: number; height: number }>>(() => new Map());
  const nodes: StateNode[] = wf.states.map((s, i) => ({ id: s.code, type: 'state', position: pos[s.code] ?? { x: i * 240, y: 0 }, data: { s, selected: sel?.kind === 'state' && sel.i === i }, measured: measured.get(s.code), ariaLabel: t('wb.stateAria', { name: labelOf(s.labels, s.code) }) }));
  const edges: Edge[] = wf.transitions.map((tr, i) => ({
    id: `t${i}`,
    source: tr.from,
    target: tr.to,
    label: labelOf(tr.labels, tr.action) + (tr.approvalRule ? ' ✓' : ''),
    markerEnd: { type: MarkerType.ArrowClosed },
    animated: sel?.kind === 'transition' && sel.i === i,
    style: { strokeWidth: sel?.kind === 'transition' && sel.i === i ? 2.5 : 1.5 },
    ariaLabel: t('wb.trAria', { action: tr.action, from: tr.from, to: tr.to }),
  }));
  const onNodesChange: OnNodesChange<StateNode> = useCallback(
    (changes) => {
      const dims = changes.getByType('dimensions').filter((c) => c.dimensions);
      if (dims.length) setMeasured((prev) => { const n = new Map(prev); for (const c of dims) n.set(c.id, c.dimensions!); return n; });
      const moves = changes.getByType('position').filter((c) => c.position);
      if (moves.length) setPos((p) => { const n = { ...p }; for (const c of moves) n[c.id] = c.position!; return n; });
    },
    [setPos],
  );
  return (
    <div className="h-[420px] w-full" data-testid="wb-canvas">
      <ReactFlow<StateNode>
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onNodeClick={(_, n) => setSel({ kind: 'state', i: wf.states.findIndex((s) => s.code === n.id) })}
        onEdgeClick={(_, e) => setSel({ kind: 'transition', i: Number(e.id.slice(1)) })}
        onConnect={(c: Connection) => c.source && c.target && onConnect(c.source, c.target)}
        fitView
        fitViewOptions={{ maxZoom: 1, padding: 0.2 }}
        minZoom={0.2}
        maxZoom={1.5}
        proOptions={{ hideAttribution: true }}
      >
        <Background />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}

/** Keyboard / screen-reader way to the same states and transitions. */
function ListsPanel({ wf, sel, setSel, onAddTransition, stateName }: { wf: WorkflowDefinition; sel: Sel; setSel: (s: Sel) => void; onAddTransition: () => void; stateName: (c: string) => string }) {
  return (
    <Card className="grid gap-4 md:grid-cols-2">
      <section aria-labelledby="wb-states-h">
        <h3 id="wb-states-h" className="mb-2 text-sm font-semibold text-ink-1">{t('wb.states')}</h3>
        <ul className="space-y-1" data-testid="wb-states">
          {wf.states.map((s, i) => (
            <li key={s.code}>
              <button type="button" onClick={() => setSel({ kind: 'state', i })} aria-current={sel?.kind === 'state' && sel.i === i ? 'true' : undefined} className={cn('flex w-full items-center gap-2 rounded px-2 py-1 text-left text-sm hover:bg-surface-2', sel?.kind === 'state' && sel.i === i && 'bg-brand-50')} data-testid={`wb-state-${s.code}`}>
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: s.color ?? CAT_COLOR[s.category] }} aria-hidden />
                {labelOf(s.labels, s.code)} <span className="font-mono text-xs text-ink-3">{s.code}</span>
                {s.initial && <Badge tone="blue">{t('wb.initial')}</Badge>}
                {s.terminal && <Badge>{t('wb.terminal')}</Badge>}
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="wb-tr-h">
        <div className="mb-2 flex items-center justify-between">
          <h3 id="wb-tr-h" className="text-sm font-semibold text-ink-1">{t('wb.transitions')}</h3>
          <Button size="xs" variant="secondary" icon={Plus} onClick={onAddTransition} disabled={!wf.states.length} data-testid="wb-add-transition">{t('wb.addTransition')}</Button>
        </div>
        {wf.transitions.length ? (
          <ul className="space-y-1" data-testid="wb-transitions">
            {wf.transitions.map((tr, i) => (
              <li key={i}>
                <button type="button" onClick={() => setSel({ kind: 'transition', i })} aria-current={sel?.kind === 'transition' && sel.i === i ? 'true' : undefined} className={cn('flex w-full flex-wrap items-center gap-1 rounded px-2 py-1 text-left text-sm hover:bg-surface-2', sel?.kind === 'transition' && sel.i === i && 'bg-brand-50')} data-testid={`wb-tr-${i}`}>
                  <span className="font-medium">{labelOf(tr.labels, tr.action)}</span>
                  <span className="text-xs text-ink-3">{stateName(tr.from)} <ArrowRight className="inline h-3 w-3" aria-label={t('wb.to')} /> {stateName(tr.to)}</span>
                  {tr.approvalRule && <Badge tone="amber">{t('wb.approval')}</Badge>}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-ink-3">{t('wb.noTransitions')}</p>
        )}
      </section>
    </Card>
  );
}

/* ---------------- inspectors ---------------- */
function StateInspector({ s, taken, onChange, onRemove }: { s: WfState; taken: Set<string>; onChange: (p: Partial<WfState>) => void; onRemove: () => void }) {
  const [code, setCode] = useState(s.code);
  const codeErr = !STATE_CODE_RE.test(code) ? t('wb.codeInvalid') : taken.has(code) ? t('wb.codeTaken') : null;
  return (
    <div className="space-y-3" data-testid="wb-state-inspector">
      <div className="flex items-center justify-between"><h3 className="text-sm font-semibold text-ink-1">{t('wb.state')}</h3><IconButton icon={Trash2} label={t('wb.removeState')} onClick={onRemove} data-testid="wb-remove-state" /></div>
      <Field label={t('wb.code')} hint={t('wb.codeHint')} error={codeErr} htmlFor="wb-state-code">
        <Input id="wb-state-code" value={code} maxLength={64} onChange={(e) => { const v = e.target.value.toUpperCase(); setCode(v); if (STATE_CODE_RE.test(v) && !taken.has(v)) onChange({ code: v }); }} data-testid="wb-state-code" invalid={Boolean(codeErr)} />
      </Field>
      <LabelsFields value={labelsDraft(s.labels)} onChange={(v) => onChange({ labels: labelsBody(v) })} testId="wb-state-labels" />
      <Field label={t('wb.category')}>
        <Select value={s.category} onChange={(v) => onChange({ category: v as StateCategory })} options={CATEGORIES.map((c) => ({ value: c, label: t(`wb.cat.${c}` as MessageKey) }))} data-testid="wb-state-category" />
      </Field>
      <Field label={t('st.color')}>
        <ColorInput value={s.color ?? CAT_COLOR[s.category]} onChange={(v) => onChange({ color: /^#[0-9a-fA-F]{6}$/.test(v) ? v : undefined })} />
      </Field>
      <Checkbox checked={Boolean(s.initial)} onChange={(v) => onChange({ initial: v || undefined })} label={t('wb.initialLabel')} />
      <Checkbox checked={Boolean(s.terminal)} onChange={(v) => onChange({ terminal: v || undefined })} label={t('wb.terminalLabel')} />
    </div>
  );
}

function TransitionInspector({ tr, wf, usedBy, onChange, onRemove, forms, rules, permKeys }: { tr: WfTransition; wf: WorkflowDefinition; usedBy: string[]; onChange: (p: Partial<WfTransition>) => void; onRemove: () => void; forms: { value: string; label: string }[]; rules: { value: string; label: string }[]; permKeys: Set<string> | null }) {
  const perms = useStudioPerms();
  const states = wf.states.map((s) => ({ value: s.code, label: labelOf(s.labels, s.code) }));
  const [perm, setPerm] = useState('');
  const ev = tr.evidence ?? {};
  const setEv = (p: Partial<NonNullable<WfTransition['evidence']>>) => onChange({ evidence: clean({ ...ev, ...p }) });
  // Guard data: { record, state, actor: { id }, today } — record fields of the first entity using this workflow.
  const entity = useStudioCached(`entity:${usedBy[0]}`, () => entitiesApi.get(usedBy[0]), Boolean(usedBy[0]) && perms.entityManage);
  const vars: ConditionVar[] = useMemo(() => {
    const schema = (entity.data?.published?.schema ?? entity.data?.draft.schema) as FormSchema | undefined;
    const fieldVars: ConditionVar[] = (schema?.fields ?? []).filter((f) => f.type !== 'section').map((f) => ({ path: `record.${f.key}`, label: fieldLabel(f), kind: ['number', 'decimal', 'currency', 'rating'].includes(f.type) ? 'number' : f.type === 'checkbox' ? 'bool' : f.type === 'date' ? 'date' : 'text' }));
    return [{ path: 'state', label: t('wb.var.state'), kind: 'choice', options: states }, { path: 'actor.id', label: t('wb.var.actor'), kind: 'text' }, ...fieldVars];
  }, [entity.data, states]);
  const effects = tr.sideEffects ?? [];
  return (
    <div className="space-y-3" data-testid="wb-tr-inspector">
      <div className="flex items-center justify-between"><h3 className="flex items-center gap-1 text-sm font-semibold text-ink-1"><GitBranch className="h-4 w-4" aria-hidden />{t('wb.transition')}</h3><IconButton icon={Trash2} label={t('wb.removeTransition')} onClick={onRemove} data-testid="wb-remove-transition" /></div>
      <div className="grid grid-cols-2 gap-2">
        <Field label={t('wb.from')}><Select value={tr.from} onChange={(v) => onChange({ from: v })} options={states} data-testid="wb-tr-from" /></Field>
        <Field label={t('wb.to')}><Select value={tr.to} onChange={(v) => onChange({ to: v })} options={states} data-testid="wb-tr-to" /></Field>
      </div>
      <Field label={t('wb.action')} hint={t('wb.actionHint')} error={ACTION_RE.test(tr.action) ? null : t('wb.codeInvalid')} htmlFor="wb-tr-action">
        <Input id="wb-tr-action" value={tr.action} maxLength={64} onChange={(e) => onChange({ action: e.target.value })} data-testid="wb-tr-action" />
      </Field>
      <LabelsFields label={t('wb.buttonLabel')} value={labelsDraft(tr.labels)} onChange={(v) => onChange({ labels: v.en.trim() ? labelsBody(v) : undefined })} testId="wb-tr-labels" />
      <fieldset>
        <legend className="mb-1 text-[13px] font-medium text-ink-2">{t('wb.permissions')}</legend>
        <p className="mb-1 text-xs text-ink-3">{t('wb.permissionsHint')}</p>
        <ul className="mb-1 flex flex-wrap gap-1">
          {(tr.permissions ?? []).map((k) => (
            <li key={k}><Badge>{k} <button type="button" className="ml-1" aria-label={t('wb.removePerm', { key: k })} onClick={() => onChange({ permissions: (tr.permissions ?? []).filter((x) => x !== k) })}>×</button></Badge></li>
          ))}
        </ul>
        <div className="flex gap-2">
          <Input value={perm} onChange={(e) => setPerm(e.target.value.trim())} placeholder="entity.asset.update" aria-label={t('wb.permAdd')} list="wb-perm-keys" data-testid="wb-tr-perm" />
          <datalist id="wb-perm-keys">{[...(permKeys ?? [])].map((k) => <option key={k} value={k} />)}</datalist>
          <Button size="sm" variant="secondary" disabled={!perm} onClick={() => { onChange({ permissions: [...new Set([...(tr.permissions ?? []), perm])] }); setPerm(''); }}>{t('st.add')}</Button>
        </div>
      </fieldset>
      <ConditionEditor value={(tr.guard ?? null) as Logic | null} onChange={(v) => onChange({ guard: v ?? undefined })} vars={vars} label={t('wb.guard')} testId="wb-tr-guard" />
      <fieldset className="space-y-1">
        <legend className="mb-1 text-[13px] font-medium text-ink-2">{t('wb.evidence')}</legend>
        <Checkbox checked={Boolean(ev.photo)} onChange={(v) => setEv({ photo: v })} label={t('rec.ev.photo')} />
        <Checkbox checked={Boolean(ev.gps)} onChange={(v) => setEv({ gps: v })} label={t('rec.ev.gps')} />
        <Checkbox checked={Boolean(ev.signature)} onChange={(v) => setEv({ signature: v })} label={t('rec.ev.signature')} />
        <Checkbox checked={Boolean(ev.comment)} onChange={(v) => setEv({ comment: v })} label={t('rec.ev.comment')} />
        <Checkbox checked={Boolean(tr.reasonRequired)} onChange={(v) => onChange({ reasonRequired: v })} label={t('wb.reasonRequired')} />
        <Field label={t('wb.evidenceForm')}><Select value={ev.form ?? ''} onChange={(v) => setEv({ form: v || undefined })} options={[{ value: '', label: t('wb.noForm') }, ...forms]} data-testid="wb-tr-form" /></Field>
      </fieldset>
      <Field label={t('wb.approvalRule')} hint={t('wb.approvalRuleHint')}>
        <Select value={tr.approvalRule ?? ''} onChange={(v) => onChange({ approvalRule: v || undefined })} options={[{ value: '', label: t('wb.noRule') }, ...rules, ...(tr.approvalRule && !rules.some((r) => r.value === tr.approvalRule) ? [{ value: tr.approvalRule, label: tr.approvalRule }] : [])]} data-testid="wb-tr-rule" />
      </Field>
      <Field label={t('wb.rejectTo')} hint={t('wb.rejectToHint')}>
        <Select value={tr.rejectTo ?? ''} onChange={(v) => onChange({ rejectTo: v || undefined })} options={[{ value: '', label: t('wb.rejectStay') }, ...states]} data-testid="wb-tr-reject" />
      </Field>
      <fieldset className="space-y-2">
        <legend className="mb-1 text-[13px] font-medium text-ink-2">{t('wb.sideEffects')}</legend>
        {effects.map((e, i) => (
          <SideEffectRow key={i} index={i} type={e.type} config={e.config} onChange={(x) => onChange({ sideEffects: effects.map((y, j) => (j === i ? x : y)) })} onRemove={() => onChange({ sideEffects: effects.filter((_, j) => j !== i) })} />
        ))}
        <Button size="xs" variant="secondary" icon={Plus} onClick={() => onChange({ sideEffects: [...effects, { type: 'notify', config: {} }] })} data-testid="wb-add-effect">{t('wb.addEffect')}</Button>
      </fieldset>
    </div>
  );
}

function SideEffectRow({ index, type, config, onChange, onRemove }: { index: number; type: (typeof SIDE_EFFECT_TYPES)[number]; config: Record<string, unknown>; onChange: (e: { type: (typeof SIDE_EFFECT_TYPES)[number]; config: Record<string, unknown> }) => void; onRemove: () => void }) {
  const [raw, setRaw] = useState(JSON.stringify(config));
  const [bad, setBad] = useState(false);
  return (
    <div className="space-y-1 rounded border border-line p-2">
      <div className="flex items-center gap-2">
        <Select value={type} onChange={(v) => onChange({ type: v as typeof type, config })} options={SIDE_EFFECT_TYPES.map((x) => ({ value: x, label: t(`wb.effect.${x}` as MessageKey) }))} aria-label={t('wb.effectType', { n: index + 1 })} />
        <IconButton icon={Trash2} size="sm" label={t('wb.removeEffect', { n: index + 1 })} onClick={onRemove} />
      </div>
      <Textarea
        rows={2}
        value={raw}
        aria-label={t('wb.effectConfig', { n: index + 1 })}
        className="font-mono text-xs"
        invalid={bad}
        onChange={(e) => {
          setRaw(e.target.value);
          try {
            const v = JSON.parse(e.target.value || '{}') as unknown;
            if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('object');
            setBad(false);
            onChange({ type, config: v as Record<string, unknown> });
          } catch {
            setBad(true);
          }
        }}
      />
      {bad && <p className="text-xs text-red-700">{t('wb.effectBad')}</p>}
    </div>
  );
}

/* ---------------- publish ---------------- */
function WorkflowPublishDialog({ def, onClose }: { def: WorkflowDetail; onClose: () => void }) {
  const [preview, setPreview] = useState<WorkflowPublishResult | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    let live = true;
    workflowsApi.publish(def.key, { version: def.version, reason: t('pub.previewReason'), dryRun: true }).then((p) => live && setPreview(p), (e) => live && setError(e));
    return () => {
      live = false;
    };
  }, [def.key, def.version]);
  const problems = problemDetails(error);
  const d = preview?.diff;
  return (
    <ReasonDialog
      open
      title={t('wb.publishTitle', { name: labelOf(def.labels, def.key) })}
      confirmLabel={t('pub.confirm')}
      onClose={onClose}
      canConfirm={Boolean(preview)}
      missing={preview ? [] : [t('pub.fixProblems')]}
      onConfirm={async (reason) => {
        await workflowsApi.publish(def.key, { version: def.version, reason });
        onClose();
        invalidateStudio();
        toast.success(t('fb.published'));
      }}
    >
      <div data-testid="publish-preview" className="space-y-2 text-sm">
        {problems ? (
          <Callout tone="danger" title={t('pub.problems')}><ProblemList details={problems} testId="publish-problems" /></Callout>
        ) : error ? (
          <ActionError error={error} />
        ) : !preview || !d ? (
          <LoadingState />
        ) : (
          <>
            <p>{preview.fromVersion ? t('pub.fromTo', { from: preview.fromVersion, n: preview.toVersion }) : t('pub.toVersion', { n: preview.toVersion })}</p>
            <ul className="space-y-0.5 font-mono text-xs text-ink-2" data-testid="publish-diff">
              {d.statesAdded.map((s) => <li key={`sa${s}`}>+ {t('wb.state')} {s}</li>)}
              {d.statesRemoved.map((s) => <li key={`sr${s}`}>− {t('wb.state')} {s}</li>)}
              {d.transitionsAdded.map((s) => <li key={`ta${s}`}>+ {s}</li>)}
              {d.transitionsRemoved.map((s) => <li key={`tr${s}`}>− {s}</li>)}
              {!d.statesAdded.length && !d.statesRemoved.length && !d.transitionsAdded.length && !d.transitionsRemoved.length && <li>{t('wb.noStructuralChange')}</li>}
            </ul>
            <div className="text-xs text-ink-2" data-testid="publish-impact">
              <p>{t('wb.impact', { n: preview.impact.records })}</p>
              {preview.impact.byVersionState.length > 0 && (
                <ul className="mt-1 list-disc pl-4">
                  {preview.impact.byVersionState.map((g, i) => <li key={i}>{t('wb.impactRow', { v: g.version, state: g.state ?? '—', n: g.records })}</li>)}
                </ul>
              )}
            </div>
          </>
        )}
      </div>
    </ReasonDialog>
  );
}

function NewWorkflowDialog({ existing, onClose, onCreated }: { existing: { key: string; labels: { en: string } }[]; onClose: () => void; onCreated: (k: string) => void }) {
  const [labels, setLabels] = useState<LabelsDraft>(labelsDraft());
  const [key, setKey] = useState('');
  const [touched, setTouched] = useState(false);
  const [from, setFrom] = useState('');
  const eff = touched ? key : keyFromLabel(labels.en, 64);
  const missing = [...(!labels.en.trim() ? [t('st.labels.en')] : []), ...(!WORKFLOW_KEY_RE.test(eff) ? [t('st.key')] : [])];
  return (
    <ReasonDialog
      open
      title={t('wb.new')}
      confirmLabel={t('st.add')}
      onClose={onClose}
      canConfirm={!missing.length}
      missing={missing}
      onConfirm={async (reason) => {
        const src = from ? await workflowsApi.get(from) : null;
        const definition = src ? structuredClone(src.draft ?? src.published ?? BLANK) : BLANK;
        await workflowsApi.create({ key: eff, labels: labelsBody(labels), definition, reason });
        invalidateStudio();
        toast.success(t('wb.created'));
        onCreated(eff);
      }}
    >
      <div className="space-y-3">
        <LabelsFields value={labels} onChange={setLabels} testId="wb-new-labels" />
        <Field label={t('st.key')} hint={t('st.key.hint')} required>
          <Input value={eff} maxLength={64} onChange={(e) => { setTouched(true); setKey(e.target.value); }} data-testid="wb-new-key" />
        </Field>
        <Field label={t('wb.startFrom')}>
          <Select value={from} onChange={setFrom} options={[{ value: '', label: t('wb.blank') }, ...existing.map((w) => ({ value: w.key, label: t('wb.copyOf', { name: labelOf(w.labels, w.key) }) }))]} data-testid="wb-new-from" />
        </Field>
      </div>
    </ReasonDialog>
  );
}
