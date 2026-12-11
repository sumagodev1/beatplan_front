import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { useSearchParams } from 'react-router';
import {
  AlertTriangle, ArrowRight, Camera, CheckCircle2, CircleDot, FileText, GitBranch, LayoutGrid, Lock, MapPin, MessageSquare, Minus, MousePointer2, PenLine, Play, Plus, RotateCcw, Save,
  Scan, ShieldCheck, Spline, Trash2, Undo2, Workflow, XCircle,
} from 'lucide-react';
import type { EvidenceRules, Tone, WorkflowDef, WorkflowState, WorkflowTransition } from '@/types';
import { cn, slugify, uid } from '@/lib/utils';
import { fmtDateTime, nowISO } from '@/lib/time';
import { TONE_CLASS, TONE_HEX } from '@/lib/status';
import { mutateWs, useWriteBlock } from '@/store/workspaces';
import { confirm, toast } from '@/store/toast';
import { usePerms, useTenant, useWorkspace } from '@/hooks';
import { Badge, Button, Callout, Checkbox, Dialog, EmptyState, Field, Input, NumberInput, Panel, PageHeader, QuotaMeter, Select, Switch, Textarea } from '@/components/ui';
import { sameJson } from '@/features/studio/fieldUtils';

const NODE_W = 156;
const NODE_H = 54;
const TONES: Tone[] = ['neutral', 'sky', 'blue', 'violet', 'teal', 'green', 'amber', 'red'];

type Sel = { kind: 'state'; key: string } | { kind: 'transition'; id: string } | null;

interface Issue {
  level: 'error' | 'warn';
  text: string;
}

export function validateWorkflow(wf: WorkflowDef): Issue[] {
  const out: Issue[] = [];
  const keys = new Set(wf.states.map((s) => s.key));
  const initials = wf.states.filter((s) => s.isInitial);
  const finals = wf.states.filter((s) => s.isFinal);
  if (initials.length !== 1) out.push({ level: 'error', text: initials.length === 0 ? 'No initial state — mark exactly one state as initial.' : `${initials.length} initial states — only one is allowed.` });
  if (finals.length === 0) out.push({ level: 'error', text: 'No final state — records could never complete.' });
  for (const t of wf.transitions) if (!keys.has(t.from) || !keys.has(t.to)) out.push({ level: 'error', text: `Transition “${t.label}” points to a missing state.` });
  if (initials.length === 1) {
    const seen = new Set<string>([initials[0].key]);
    const queue = [initials[0].key];
    while (queue.length) {
      const k = queue.shift()!;
      for (const t of wf.transitions) if (t.from === k && !seen.has(t.to)) {
        seen.add(t.to);
        queue.push(t.to);
      }
    }
    for (const s of wf.states) if (!seen.has(s.key)) out.push({ level: 'error', text: `“${s.label}” is unreachable from the initial state.` });
  }
  for (const s of wf.states) {
    const outgoing = wf.transitions.filter((t) => t.from === s.key);
    if (!s.isFinal && outgoing.length === 0) out.push({ level: 'error', text: `“${s.label}” is a dead end — add a transition or mark it final.` });
    if (s.isFinal && outgoing.length > 0) out.push({ level: 'warn', text: `Final state “${s.label}” has outgoing transitions.` });
  }
  const pairs = new Set<string>();
  for (const t of wf.transitions) {
    const p = `${t.from}>${t.to}`;
    if (pairs.has(p)) out.push({ level: 'warn', text: `Duplicate transition ${t.from} → ${t.to}.` });
    pairs.add(p);
    if (!t.label.trim()) out.push({ level: 'warn', text: `Transition ${t.from} → ${t.to} has no label.` });
  }
  return out;
}

const EVIDENCE: { key: keyof Omit<EvidenceRules, 'formKey'>; label: string; icon: typeof Camera }[] = [
  { key: 'photo', label: 'Photo', icon: Camera },
  { key: 'gps', label: 'GPS', icon: MapPin },
  { key: 'signature', label: 'Signature', icon: PenLine },
  { key: 'comment', label: 'Comment', icon: MessageSquare },
];

export default function WorkflowBuilderPage() {
  const ws = useWorkspace();
  const tenant = useTenant();
  const perms = usePerms();
  const block = useWriteBlock();
  const canManage = perms.has('studio.workflow.manage') && !block;
  const [params, setParams] = useSearchParams();
  const selectedId = params.get('id') ?? ws.workflows[0]?.id;
  const saved = ws.workflows.find((w) => w.id === selectedId);
  const [draft, setDraft] = useState<WorkflowDef | null>(null);
  const [sel, setSel] = useState<Sel>(null);
  const [connectMode, setConnectMode] = useState(false);
  const [connectFrom, setConnectFrom] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [sim, setSim] = useState<{ roleId: string; state: string; path: string[] } | null>(null);

  useEffect(() => {
    setDraft(saved ? structuredClone(saved) : null);
    setSel(null);
    setConnectMode(false);
    setConnectFrom(null);
    setSim(null);
  }, [saved?.id, saved?.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setConnectFrom(null);
        setConnectMode(false);
      }
    };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, []);

  const dirty = !!draft && !!saved && !sameJson(draft, saved);
  const issues = useMemo(() => (draft ? validateWorkflow(draft) : []), [draft]);
  const errors = issues.filter((i) => i.level === 'error');
  const locked = !!draft?.isCore;
  const readOnly = !canManage;
  const customCount = ws.workflows.filter((w) => !w.isCore).length;
  const maxWf = tenant.limits.maxWorkflows;

  const select = async (id: string) => {
    if (id === selectedId) return;
    if (dirty && !(await confirm({ title: 'Discard unsaved changes?', message: `“${draft?.name}” has unsaved edits.`, confirmLabel: 'Discard', tone: 'danger' }))) return;
    setParams({ id });
  };

  const setStates = (fn: (s: WorkflowState[]) => WorkflowState[]) => setDraft((d) => (d ? { ...d, states: fn(d.states) } : d));
  const setTransitions = (fn: (t: WorkflowTransition[]) => WorkflowTransition[]) => setDraft((d) => (d ? { ...d, transitions: fn(d.transitions) } : d));

  const addState = () => {
    if (!draft) return;
    const n = draft.states.length + 1;
    let key = `STATE_${n}`;
    let i = n;
    while (draft.states.some((s) => s.key === key)) key = `STATE_${++i}`;
    const maxX = Math.max(0, ...draft.states.map((s) => s.x));
    const st: WorkflowState = { key, label: 'New state', tone: 'neutral', x: Math.min(maxX + 200, 1240), y: 50 + 140 * (draft.states.length % 3), isInitial: draft.states.length === 0 };
    setStates((s) => [...s, st]);
    setSel({ kind: 'state', key });
  };

  const nodeClick = (key: string) => {
    if (!draft) return;
    if (connectMode && !locked && !readOnly) {
      if (!connectFrom) {
        setConnectFrom(key);
        return;
      }
      if (connectFrom === key) {
        setConnectFrom(null);
        return;
      }
      if (draft.transitions.some((t) => t.from === connectFrom && t.to === key)) {
        toast.info('That transition already exists');
        setConnectFrom(null);
        return;
      }
      const to = draft.states.find((s) => s.key === key);
      const t: WorkflowTransition = { id: uid('tr'), from: connectFrom, to: key, label: to ? to.label.replace(/^(.)/, (m) => m.toUpperCase()) : 'Move', allowedRoleIds: [], evidence: { photo: false, gps: false, signature: false, comment: false }, requiresApproval: false };
      setTransitions((ts) => [...ts, t]);
      setConnectFrom(null);
      setSel({ kind: 'transition', id: t.id });
      return;
    }
    setSel({ kind: 'state', key });
  };

  const save = () => {
    if (!draft || !saved) return;
    if (errors.length) {
      toast.error('Workflow has errors', errors[0].text);
      return;
    }
    const next: WorkflowDef = { ...draft, version: saved.version + 1, status: 'PUBLISHED', updatedAt: nowISO() };
    const summary = `Workflow “${next.name}” v${next.version}: ${next.states.length} states, ${next.transitions.length} transitions`;
    const ok = mutateWs(
      (w) => {
        const i = w.workflows.findIndex((x) => x.id === next.id);
        if (i < 0) throw new Error('Workflow no longer exists');
        w.workflows[i] = next;
      },
      { config: { area: 'WORKFLOWS', summary }, audit: { module: 'Workflow Builder', action: 'workflow.published', target: next.name, before: { version: saved.version, transitions: saved.transitions.length }, after: { version: next.version, transitions: next.transitions.length } } },
    );
    if (ok) toast.success(`Published v${next.version}`, 'New transitions and guards apply to records immediately.');
  };

  const remove = async () => {
    if (!saved || saved.isCore) return;
    const users = ws.entities.filter((e) => e.workflowKey === saved.key);
    if (!(await confirm({ title: `Delete “${saved.name}”?`, message: users.length ? `${users.map((e) => e.displayName).join(', ')} will no longer have a workflow; existing record statuses are kept.` : 'The workflow definition is removed (a config version is recorded for rollback).', confirmLabel: 'Delete workflow', tone: 'danger' }))) return;
    const ok = mutateWs(
      (w) => {
        w.workflows = w.workflows.filter((x) => x.id !== saved.id);
        for (const e of w.entities) if (e.workflowKey === saved.key) e.workflowKey = undefined;
      },
      { config: { area: 'WORKFLOWS', summary: `Deleted workflow “${saved.name}”` }, audit: { module: 'Workflow Builder', action: 'workflow.deleted', target: saved.name } },
    );
    if (ok) {
      toast.success('Workflow deleted');
      setParams({});
    }
  };

  const entityName = (key: string) => ws.entities.find((e) => e.key === key)?.displayName ?? key.replace(/_/g, ' ');
  const selState = sel?.kind === 'state' ? draft?.states.find((s) => s.key === sel.key) : undefined;
  const selTransition = sel?.kind === 'transition' ? draft?.transitions.find((t) => t.id === sel.id) : undefined;

  return (
    <>
      <PageHeader
        icon={Workflow}
        title="Workflow builder"
        description="Design status lifecycles as state machines: custom states, allowed transitions, role guards and mandatory evidence (photo, GPS, signature, comment)."
        actions={
          <>
            {maxWf !== null && <QuotaMeter used={customCount} limit={maxWf} label="Custom workflows (plan limit)" className="w-48" />}
            <Button variant="primary" icon={Plus} disabled={!canManage || (maxWf !== null && customCount >= maxWf)} title={!perms.has('studio.workflow.manage') ? 'Requires studio.workflow.manage' : undefined} onClick={() => setCreating(true)}>
              New workflow
            </Button>
          </>
        }
      />
      {block && <Callout tone="warning" className="mb-4">{block}</Callout>}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[240px_minmax(0,1fr)] 2xl:grid-cols-[240px_minmax(0,1fr)_330px]">
        <Panel title="Workflows" description={`${ws.workflows.length} defined`} bodyClassName="p-2" className="lg:row-span-2 lg:self-start 2xl:row-span-1">
          <ul className="space-y-1">
            {ws.workflows.map((w) => (
              <li key={w.id}>
                <button type="button" onClick={() => select(w.id)} className={cn('w-full rounded-lg px-2.5 py-2 text-left', w.id === selectedId ? 'bg-brand-50 ring-1 ring-brand-200' : 'hover:bg-slate-50')}>
                  <div className="flex items-center gap-1.5">
                    <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{w.name}</span>
                    {w.isCore && <Lock size={11} className="shrink-0 text-ink-4" />}
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-ink-3">
                    {entityName(w.entityKey)} · {w.states.length} states · {w.transitions.length} transitions
                  </div>
                  <Badge tone={w.source === 'CORE' ? 'neutral' : w.source === 'TENANT' ? 'blue' : 'violet'} className="mt-1">
                    {w.source === 'CORE' ? 'Core module' : w.source === 'TENANT' ? 'Custom' : 'Blueprint'}
                  </Badge>
                </button>
              </li>
            ))}
          </ul>
        </Panel>

        {!draft || !saved ? (
          <Panel className="2xl:col-span-2">
            <EmptyState icon={Workflow} title="No workflow selected" />
          </Panel>
        ) : (
          <>
            <div className="min-w-0 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface px-4 py-3 shadow-card">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h2 className="truncate text-[15px] font-semibold">{draft.name}</h2>
                    <Badge tone="neutral">v{saved.version}</Badge>
                    {dirty ? <Badge tone="amber" dot>Unsaved</Badge> : <Badge tone="green" dot>Published</Badge>}
                    {errors.length > 0 ? <Badge tone="red">{errors.length} error{errors.length > 1 ? 's' : ''}</Badge> : <Badge tone="green">Valid</Badge>}
                  </div>
                  <div className="text-xs text-ink-3">
                    Entity: {entityName(draft.entityKey)} · updated {fmtDateTime(saved.updatedAt)}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" icon={Undo2} disabled={!dirty} onClick={() => setDraft(structuredClone(saved))}>
                    Discard
                  </Button>
                  <Button size="sm" variant="primary" icon={Save} disabled={!dirty || readOnly} onClick={save}>
                    Save & publish
                  </Button>
                </div>
              </div>

              {locked && (
                <Callout tone="neutral" icon={Lock}>
                  Core module workflow — states and transitions are fixed because platform modules depend on them. You can still configure transition labels, role guards, evidence, approval requirements, SLA hours and layout.
                </Callout>
              )}

              <div className="rounded-xl border border-line bg-surface shadow-card">
                <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
                  <Button size="sm" icon={Plus} disabled={locked || readOnly} onClick={addState}>
                    Add state
                  </Button>
                  <Button
                    size="sm"
                    variant={connectMode ? 'subtle' : 'secondary'}
                    icon={Spline}
                    disabled={locked || readOnly}
                    onClick={() => {
                      setConnectMode((m) => !m);
                      setConnectFrom(null);
                    }}
                  >
                    {connectMode ? 'Connecting…' : 'Connect states'}
                  </Button>
                  <span className="text-xs text-ink-3">
                    {connectMode ? (connectFrom ? `From “${draft.states.find((s) => s.key === connectFrom)?.label}” — click the target state (Esc to cancel)` : 'Click the source state') : 'Drag states to arrange · click a state or an arrow label to edit'}
                  </span>
                  <Button size="sm" variant="ghost" icon={LayoutGrid} className="ml-auto" disabled={readOnly} title="Arrange states in layers from the initial state" onClick={() => setStates((ss) => autoLayout(ss, draft.transitions))}>
                    Auto-arrange
                  </Button>
                </div>
                <DesignerCanvas
                  wf={draft}
                  sel={sel}
                  connectFrom={connectFrom}
                  connectMode={connectMode}
                  simState={sim?.state ?? null}
                  readOnly={readOnly}
                  onMove={(key, x, y) => setStates((ss) => ss.map((s) => (s.key === key ? { ...s, x, y } : s)))}
                  onNodeClick={nodeClick}
                  onEdgeClick={(id) => setSel({ kind: 'transition', id })}
                  onBackground={() => setSel(null)}
                />
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 2xl:grid-cols-1">
                <ValidationPanel issues={issues} />
                <Simulator wf={draft} sim={sim} setSim={setSim} />
              </div>
            </div>

            <div className="min-w-0 lg:col-start-2 2xl:col-start-3 2xl:row-start-1">
              {selState ? (
                <StatePanel
                  key={selState.key}
                  state={selState}
                  wf={draft}
                  savedKeys={saved.states.map((s) => s.key)}
                  locked={locked}
                  readOnly={readOnly}
                  onClose={() => setSel(null)}
                  onChange={(patch) => {
                    if (patch.key && patch.key !== selState.key) {
                      const oldKey = selState.key;
                      setDraft((d) => (d ? { ...d, states: d.states.map((s) => (s.key === oldKey ? { ...s, ...patch } : s)), transitions: d.transitions.map((t) => ({ ...t, from: t.from === oldKey ? patch.key! : t.from, to: t.to === oldKey ? patch.key! : t.to })) } : d));
                      setSel({ kind: 'state', key: patch.key });
                      return;
                    }
                    setStates((ss) => ss.map((s) => (s.key === selState.key ? { ...s, ...patch } : patch.isInitial ? { ...s, isInitial: false } : s)));
                  }}
                  onDelete={() => {
                    setDraft((d) => (d ? { ...d, states: d.states.filter((s) => s.key !== selState.key), transitions: d.transitions.filter((t) => t.from !== selState.key && t.to !== selState.key) } : d));
                    setSel(null);
                  }}
                />
              ) : selTransition ? (
                <TransitionPanel
                  key={selTransition.id}
                  t={selTransition}
                  wf={draft}
                  locked={locked}
                  readOnly={readOnly}
                  onClose={() => setSel(null)}
                  onChange={(patch) => setTransitions((ts) => ts.map((t) => (t.id === selTransition.id ? { ...t, ...patch } : t)))}
                  onDelete={() => {
                    setTransitions((ts) => ts.filter((t) => t.id !== selTransition.id));
                    setSel(null);
                  }}
                />
              ) : (
                <WorkflowSettings wf={draft} saved={saved} readOnly={readOnly} update={(p) => setDraft((d) => (d ? { ...d, ...p } : d))} onDelete={remove} />
              )}
            </div>
          </>
        )}
      </div>

      <NewWorkflowDialog
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(id) => {
          setCreating(false);
          setParams({ id });
        }}
      />
    </>
  );
}

/* ------------------------------------------------------------------ canvas */
/** Layered layout: column = shortest distance from the initial state; final states pushed right of their sources. */
export function autoLayout(states: WorkflowState[], transitions: WorkflowTransition[]): WorkflowState[] {
  const start = states.find((s) => s.isInitial) ?? states[0];
  if (!start) return states;
  const layer = new Map<string, number>([[start.key, 0]]);
  const queue = [start.key];
  while (queue.length) {
    const k = queue.shift()!;
    for (const t of transitions.filter((x) => x.from === k)) {
      if (!layer.has(t.to)) {
        layer.set(t.to, layer.get(k)! + 1);
        queue.push(t.to);
      }
    }
  }
  const maxLayer = Math.max(0, ...layer.values());
  const cols = new Map<number, WorkflowState[]>();
  for (const s of states) {
    const l = layer.get(s.key) ?? maxLayer + 1; // unreachable states go to a trailing column
    cols.set(l, [...(cols.get(l) ?? []), s]);
  }
  const pos = new Map<string, { x: number; y: number }>();
  for (const [l, list] of cols) {
    // non-final states first so the "happy path" stays on the top row
    list.sort((a, b) => Number(a.isFinal) - Number(b.isFinal) || states.indexOf(a) - states.indexOf(b));
    list.forEach((s, i) => pos.set(s.key, { x: 40 + l * 230, y: 40 + i * 120 }));
  }
  return states.map((s) => ({ ...s, ...pos.get(s.key)! }));
}

function edgeAnchor(cx: number, cy: number, tx: number, ty: number) {
  const dx = tx - cx;
  const dy = ty - cy;
  if (dx === 0 && dy === 0) return { x: cx, y: cy };
  const s = Math.min(NODE_W / 2 / Math.abs(dx || 1e-6), NODE_H / 2 / Math.abs(dy || 1e-6));
  return { x: cx + dx * s, y: cy + dy * s };
}

function DesignerCanvas({
  wf, sel, connectFrom, connectMode, simState, readOnly, onMove, onNodeClick, onEdgeClick, onBackground,
}: {
  wf: WorkflowDef;
  sel: Sel;
  connectFrom: string | null;
  connectMode: boolean;
  simState: string | null;
  readOnly: boolean;
  onMove: (key: string, x: number, y: number) => void;
  onNodeClick: (key: string) => void;
  onEdgeClick: (id: string) => void;
  onBackground: () => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ key: string; dx: number; dy: number; moved: boolean } | null>(null);
  const [boxW, setBoxW] = useState(0);
  const [zoom, setZoom] = useState<number | null>(null); // null = fit to width
  const width = Math.max(560, ...wf.states.map((s) => s.x + NODE_W + 50));
  const height = Math.max(300, ...wf.states.map((s) => s.y + NODE_H + 60));
  const byKey = new Map(wf.states.map((s) => [s.key, s]));
  const fit = boxW ? Math.min(1, Math.max(0.75, (boxW - 2) / width)) : 1;
  const scale = zoom ?? fit;

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBoxW(el.clientWidth));
    ro.observe(el);
    setBoxW(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const edges = wf.transitions.flatMap((t) => {
    const a = byKey.get(t.from);
    const b = byKey.get(t.to);
    if (!a || !b || a === b) return [];
    const ax = a.x + NODE_W / 2;
    const ay = a.y + NODE_H / 2;
    const bx = b.x + NODE_W / 2;
    const by = b.y + NODE_H / 2;
    const reverse = wf.transitions.some((o) => o.from === t.to && o.to === t.from);
    const len = Math.hypot(bx - ax, by - ay) || 1;
    const nx = -(by - ay) / len;
    const ny = (bx - ax) / len;
    const bend = reverse ? 26 : 0;
    const cx = (ax + bx) / 2 + nx * bend;
    const cy = (ay + by) / 2 + ny * bend;
    const p0 = edgeAnchor(ax, ay, cx, cy);
    const p2 = edgeAnchor(bx, by, cx, cy);
    const ev = EVIDENCE.filter((e) => t.evidence[e.key]);
    return [{
      t,
      d: `M ${p0.x} ${p0.y} Q ${cx} ${cy} ${p2.x} ${p2.y}`,
      lx: 0.25 * p0.x + 0.5 * cx + 0.25 * p2.x,
      ly: 0.25 * p0.y + 0.5 * cy + 0.25 * p2.y,
      selected: sel?.kind === 'transition' && sel.id === t.id,
      simActive: simState === t.from,
      dots: [...ev.map((e) => e.key as string), ...(t.requiresApproval ? ['approval'] : []), ...(t.allowedRoleIds.length ? ['role'] : [])],
    }];
  });

  const toSvg = (e: RPointerEvent) => {
    const svg = svgRef.current!;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const m = svg.getScreenCTM();
    const p = m ? pt.matrixTransform(m.inverse()) : pt;
    return { x: p.x, y: p.y };
  };

  return (
    <div className="rounded-b-xl">
      <div ref={boxRef} className="dot-grid overflow-auto" style={{ maxHeight: 520 }}>
      <svg
        ref={svgRef}
        width={Math.round(width * scale)}
        height={Math.round(height * scale)}
        viewBox={`0 0 ${width} ${height}`}
        className="block touch-none select-none"
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const p = toSvg(e);
          d.moved = true;
          onMove(d.key, Math.max(0, Math.round((p.x - d.dx) / 10) * 10), Math.max(0, Math.round((p.y - d.dy) / 10) * 10));
        }}
        onPointerUp={() => {
          const d = drag.current;
          drag.current = null;
          if (d && !d.moved) onNodeClick(d.key);
        }}
        onPointerLeave={() => (drag.current = null)}
        onClick={(e) => {
          if (e.target === svgRef.current) onBackground();
        }}
        role="img"
        aria-label={`State diagram of ${wf.name}`}
      >
        <defs>
          <marker id="wf-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 0 L10 5 L0 10 z" fill="#98a2b3" />
          </marker>
          <marker id="wf-arrow-sel" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 0 L10 5 L0 10 z" fill="var(--brand)" />
          </marker>
        </defs>

        {edges.map(({ t, d, selected, simActive }) => (
          <g key={t.id}>
            <path d={d} fill="none" stroke={selected ? 'var(--brand)' : simActive ? '#7c3aed' : '#98a2b3'} strokeWidth={selected ? 2.5 : 1.75} markerEnd={`url(#${selected ? 'wf-arrow-sel' : 'wf-arrow'})`} strokeDasharray={t.requiresApproval ? '5 4' : undefined} />
            <path d={d} fill="none" stroke="transparent" strokeWidth={14} className="cursor-pointer" onClick={() => onEdgeClick(t.id)} />
          </g>
        ))}

        {wf.states.map((s) => {
          const hex = TONE_HEX[s.tone];
          const selected = sel?.kind === 'state' && sel.key === s.key;
          const isFrom = connectFrom === s.key;
          const isSim = simState === s.key;
          return (
            <g
              key={s.key}
              transform={`translate(${s.x} ${s.y})`}
              className={cn(readOnly ? 'cursor-pointer' : connectMode ? 'cursor-crosshair' : 'cursor-grab')}
              onPointerDown={(e) => {
                e.stopPropagation();
                if (connectMode || readOnly) {
                  drag.current = { key: s.key, dx: 0, dy: 0, moved: false };
                  return;
                }
                const p = toSvg(e);
                drag.current = { key: s.key, dx: p.x - s.x, dy: p.y - s.y, moved: false };
                (e.currentTarget.ownerSVGElement as SVGSVGElement).setPointerCapture(e.pointerId);
              }}
            >
              {(isSim || isFrom) && <rect x={-5} y={-5} width={NODE_W + 10} height={NODE_H + 10} rx={14} fill="none" stroke={isSim ? '#7c3aed' : 'var(--brand)'} strokeWidth={2} strokeDasharray="4 3" />}
              <rect width={NODE_W} height={NODE_H} rx={10} fill="#fff" stroke={selected ? 'var(--brand)' : hex} strokeWidth={selected ? 2.5 : 1.5} />
              {s.isFinal && <rect x={3} y={3} width={NODE_W - 6} height={NODE_H - 6} rx={8} fill="none" stroke={hex} strokeWidth={1} />}
              <rect x={0} y={0} width={6} height={NODE_H} rx={3} fill={hex} />
              <text x={16} y={23} fontSize={12.5} fontWeight={600} fill="#101828">
                {s.label.length > 18 ? s.label.slice(0, 17) + '…' : s.label}
              </text>
              <text x={16} y={40} fontSize={10} fill="#667085" fontFamily="ui-monospace, monospace">
                {s.key.length > 16 ? s.key.slice(0, 15) + '…' : s.key}
                {s.slaHours ? `  · SLA ${s.slaHours}h` : ''}
              </text>
              {s.isInitial && (
                <g transform={`translate(${NODE_W - 44} -9)`}>
                  <rect width={40} height={16} rx={8} fill={hex} />
                  <text x={20} y={11.5} textAnchor="middle" fontSize={9} fontWeight={700} fill="#fff">
                    START
                  </text>
                </g>
              )}
              {s.isFinal && (
                <g transform={`translate(${NODE_W - 40} ${NODE_H - 7})`}>
                  <rect width={36} height={16} rx={8} fill="#101828" />
                  <text x={18} y={11.5} textAnchor="middle" fontSize={9} fontWeight={700} fill="#fff">
                    END
                  </text>
                </g>
              )}
            </g>
          );
        })}

        {/* labels last so they stay readable above nodes */}
        {edges.map(({ t, lx, ly, selected, dots }) => {
          const labelW = Math.max(54, t.label.length * 6.2 + 16 + dots.length * 13);
          return (
            <g key={t.id} transform={`translate(${lx - labelW / 2} ${ly - 10})`} className="cursor-pointer" onClick={() => onEdgeClick(t.id)}>
              <rect width={labelW} height={20} rx={10} fill="#fff" stroke={selected ? 'var(--brand)' : '#d0d5dd'} />
              <text x={8} y={14} fontSize={11} fontWeight={500} fill="#344054">
                {t.label}
              </text>
              {dots.map((k, i) => (
                <circle key={k} cx={labelW - 9 - i * 13} cy={10} r={4.5} fill={k === 'approval' ? '#7c3aed' : k === 'role' ? '#0d9488' : '#d97706'}>
                  <title>{k === 'approval' ? 'Requires approval' : k === 'role' ? 'Role-guarded' : `${k} required`}</title>
                </circle>
              ))}
            </g>
          );
        })}
      </svg>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line bg-surface px-3 py-1.5 text-[11px] text-ink-3">
        <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-amber-600" /> evidence required</span>
        <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-teal-600" /> role-guarded</span>
        <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-violet-600" /> requires approval (dashed)</span>
        <span>Double border = final state</span>
        <div className="ml-auto flex items-center gap-0.5 rounded-lg border border-line bg-surface p-0.5">
          <button type="button" className="grid h-6 w-6 place-items-center rounded-md text-ink-2 hover:bg-slate-100" title="Zoom out" aria-label="Zoom out" onClick={() => setZoom(Math.max(0.4, +(scale - 0.1).toFixed(2)))}>
            <Minus size={14} />
          </button>
          <button type="button" className="tabular min-w-11 rounded-md px-1 text-[11px] font-medium text-ink-2 hover:bg-slate-100" title="Fit to width" onClick={() => setZoom(null)}>
            {zoom === null ? 'Fit' : `${Math.round(scale * 100)}%`}
          </button>
          <button type="button" className="grid h-6 w-6 place-items-center rounded-md text-ink-2 hover:bg-slate-100" title="Zoom in" aria-label="Zoom in" onClick={() => setZoom(Math.min(1.5, +(scale + 0.1).toFixed(2)))}>
            <Plus size={14} />
          </button>
          <button type="button" className="grid h-6 w-6 place-items-center rounded-md text-ink-2 hover:bg-slate-100" title="Actual size (100%)" aria-label="Actual size" onClick={() => setZoom(1)}>
            <Scan size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ side panels */
function StatePanel({ state, wf, savedKeys, locked, readOnly, onChange, onDelete, onClose }: { state: WorkflowState; wf: WorkflowDef; savedKeys: string[]; locked: boolean; readOnly: boolean; onChange: (p: Partial<WorkflowState>) => void; onDelete: () => void; onClose: () => void }) {
  const [keyText, setKeyText] = useState(state.key);
  const isSavedKey = savedKeys.includes(state.key);
  const incoming = wf.transitions.filter((t) => t.to === state.key);
  const outgoing = wf.transitions.filter((t) => t.from === state.key);
  const keyClash = keyText !== state.key && wf.states.some((s) => s.key === keyText);
  return (
    <Panel title="State" actions={<Button size="xs" variant="ghost" onClick={onClose}>Close</Button>} bodyClassName="p-4 space-y-4">
      <Field label="Label">
        <Input value={state.label} disabled={readOnly || locked} onChange={(e) => onChange({ label: e.target.value })} />
      </Field>
      <Field label="Key" hint={isSavedKey ? 'Published state keys are immutable — records store them.' : 'Uppercase identifier stored on records.'} error={keyClash ? 'Key already used' : null}>
        <Input
          value={keyText}
          disabled={readOnly || locked || isSavedKey}
          className="font-mono"
          onChange={(e) => setKeyText(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '_'))}
          onBlur={() => {
            if (keyText && !keyClash && keyText !== state.key) onChange({ key: keyText });
            else setKeyText(state.key);
          }}
        />
      </Field>
      <Field label="Colour">
        <div className="flex flex-wrap gap-1.5">
          {TONES.map((t) => (
            <button key={t} type="button" disabled={readOnly} onClick={() => onChange({ tone: t })} className={cn('rounded-md px-2 py-1 text-[11px] font-medium capitalize ring-1 ring-inset', TONE_CLASS[t], state.tone === t && 'outline-2 outline-offset-1 outline-[var(--brand)]')}>
              {t}
            </button>
          ))}
        </div>
      </Field>
      <div className="space-y-3 rounded-lg border border-line p-3">
        <Switch checked={!!state.isInitial} disabled={readOnly || locked} onChange={(v) => onChange({ isInitial: v })} label="Initial state" description="New records start here (only one)" />
        <Switch checked={!!state.isFinal} disabled={readOnly || locked} onChange={(v) => onChange({ isFinal: v })} label="Final state" description="Records here are complete" />
      </div>
      <Field label="SLA (hours)" hint="Records waiting longer are flagged and can escalate.">
        <NumberInput value={state.slaHours ?? null} min={0} disabled={readOnly} onChange={(v) => onChange({ slaHours: v ?? undefined })} unit="h" />
      </Field>
      <div className="text-xs text-ink-3">
        {incoming.length} incoming · {outgoing.length} outgoing transitions
      </div>
      {!locked && !readOnly && (
        <Button size="sm" variant="ghost" icon={Trash2} className="text-red-600 hover:bg-red-50" onClick={onDelete}>
          Delete state & its transitions
        </Button>
      )}
    </Panel>
  );
}

function TransitionPanel({ t, wf, locked, readOnly, onChange, onDelete, onClose }: { t: WorkflowTransition; wf: WorkflowDef; locked: boolean; readOnly: boolean; onChange: (p: Partial<WorkflowTransition>) => void; onDelete: () => void; onClose: () => void }) {
  const ws = useWorkspace();
  const from = wf.states.find((s) => s.key === t.from);
  const to = wf.states.find((s) => s.key === t.to);
  const roles = ws.roles.filter((r) => r.isActive);
  const forms = ws.forms.filter((f) => f.status !== 'ARCHIVED');
  return (
    <Panel title="Transition" actions={<Button size="xs" variant="ghost" onClick={onClose}>Close</Button>} bodyClassName="p-4 space-y-4">
      <div className="flex items-center gap-2 text-[13px]">
        <Badge tone={from?.tone ?? 'neutral'}>{from?.label ?? t.from}</Badge>
        <ArrowRight size={14} className="text-ink-4" />
        <Badge tone={to?.tone ?? 'neutral'}>{to?.label ?? t.to}</Badge>
      </div>
      <Field label="Action label" hint="Shown as the button users press">
        <Input value={t.label} disabled={readOnly} onChange={(e) => onChange({ label: e.target.value })} />
      </Field>
      <Field label="Who can perform it" hint="No role selected = any role with edit permission on the entity.">
        <div className="max-h-48 space-y-1.5 overflow-y-auto rounded-lg border border-line p-2.5">
          {roles.map((r) => (
            <Checkbox key={r.id} checked={t.allowedRoleIds.includes(r.id)} disabled={readOnly} onChange={(v) => onChange({ allowedRoleIds: v ? [...t.allowedRoleIds, r.id] : t.allowedRoleIds.filter((x) => x !== r.id) })} label={r.name} />
          ))}
        </div>
      </Field>
      <Field label="Mandatory evidence">
        <div className="grid grid-cols-2 gap-2">
          {EVIDENCE.map((e) => (
            <button
              key={e.key}
              type="button"
              disabled={readOnly}
              onClick={() => onChange({ evidence: { ...t.evidence, [e.key]: !t.evidence[e.key] } })}
              className={cn('flex items-center gap-2 rounded-lg border px-2.5 py-2 text-[13px] font-medium', t.evidence[e.key] ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-line text-ink-2 hover:bg-slate-50')}
            >
              <e.icon size={14} /> {e.label}
            </button>
          ))}
        </div>
      </Field>
      <Field label="Evidence form (optional)">
        <Select value={t.evidence.formKey ?? ''} disabled={readOnly} onChange={(v) => onChange({ evidence: { ...t.evidence, formKey: v || undefined } })} placeholder="No form" options={forms.map((f) => ({ value: f.key, label: f.name }))} />
      </Field>
      <Switch checked={t.requiresApproval} disabled={readOnly} onChange={(v) => onChange({ requiresApproval: v })} label="Requires approval" description="Routed through the Approval & Rule Engine before the state changes" />
      {!locked && !readOnly && (
        <Button size="sm" variant="ghost" icon={Trash2} className="text-red-600 hover:bg-red-50" onClick={onDelete}>
          Delete transition
        </Button>
      )}
    </Panel>
  );
}

function WorkflowSettings({ wf, saved, readOnly, update, onDelete }: { wf: WorkflowDef; saved: WorkflowDef; readOnly: boolean; update: (p: Partial<WorkflowDef>) => void; onDelete: () => void }) {
  const ws = useWorkspace();
  const users = ws.entities.filter((e) => e.workflowKey === wf.key);
  return (
    <Panel title="Workflow settings" bodyClassName="p-4 space-y-4">
      <Field label="Name">
        <Input value={wf.name} disabled={readOnly} onChange={(e) => update({ name: e.target.value })} />
      </Field>
      <Field label="Description">
        <Textarea rows={3} value={wf.description} disabled={readOnly} onChange={(e) => update({ description: e.target.value })} />
      </Field>
      <div className="text-xs text-ink-2">
        <div className="mb-1 font-medium text-ink-3">Used by</div>
        {users.length ? users.map((e) => <Badge key={e.id} className="mr-1">{e.displayName}</Badge>) : <span className="text-ink-3">{wf.isCore ? 'Core module records' : 'Not linked to an entity — set it in Entity builder › Settings'}</span>}
      </div>
      <div className="grid grid-cols-2 gap-2 text-center">
        <div className="rounded-lg bg-slate-50 py-2">
          <div className="tabular text-lg font-semibold">{wf.states.length}</div>
          <div className="text-[11px] text-ink-3">States</div>
        </div>
        <div className="rounded-lg bg-slate-50 py-2">
          <div className="tabular text-lg font-semibold">{wf.transitions.length}</div>
          <div className="text-[11px] text-ink-3">Transitions</div>
        </div>
      </div>
      <div className="text-xs text-ink-3">
        Key <span className="font-mono">{wf.key}</span> · version {saved.version} · {wf.source.toLowerCase()}
      </div>
      <p className="text-xs text-ink-3">Select a state or transition on the canvas to edit it.</p>
      {!wf.isCore && (
        <Button size="sm" variant="ghost" icon={Trash2} className="text-red-600 hover:bg-red-50" disabled={readOnly} onClick={onDelete}>
          Delete workflow
        </Button>
      )}
    </Panel>
  );
}

function ValidationPanel({ issues }: { issues: Issue[] }) {
  return (
    <Panel title="Validation" description="Checked live against the draft">
      {issues.length === 0 ? (
        <div className="flex items-center gap-2 px-4 py-3 text-[13px] text-emerald-700">
          <CheckCircle2 size={16} /> Valid state machine: one start, reachable states, no dead ends.
        </div>
      ) : (
        <ul className="divide-y divide-line">
          {issues.map((i, n) => (
            <li key={n} className="flex items-start gap-2 px-4 py-2 text-[13px]">
              {i.level === 'error' ? <XCircle size={15} className="mt-0.5 shrink-0 text-red-600" /> : <AlertTriangle size={15} className="mt-0.5 shrink-0 text-amber-600" />}
              <span className="text-ink-2">{i.text}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Simulator({ wf, sim, setSim }: { wf: WorkflowDef; sim: { roleId: string; state: string; path: string[] } | null; setSim: (s: { roleId: string; state: string; path: string[] } | null) => void }) {
  const ws = useWorkspace();
  const roles = ws.roles.filter((r) => r.isActive);
  const initial = wf.states.find((s) => s.isInitial)?.key ?? wf.states[0]?.key ?? '';
  const cur = sim ?? { roleId: roles.find((r) => !r.isSystem)?.id ?? roles[0]?.id ?? '', state: initial, path: [initial] };
  const state = wf.states.find((s) => s.key === cur.state);
  const outgoing = wf.transitions.filter((t) => t.from === cur.state);
  const roleName = (id: string) => ws.roles.find((r) => r.id === id)?.name ?? id;
  return (
    <Panel
      title="Simulator"
      description="Preview what a role can do from a state"
      actions={
        <Button size="xs" icon={RotateCcw} onClick={() => setSim(null)}>
          Reset
        </Button>
      }
      bodyClassName="p-4 space-y-3"
    >
      <div className="grid grid-cols-2 gap-2">
        <Field label="Acting role">
          <Select selectSize="sm" value={cur.roleId} onChange={(v) => setSim({ ...cur, roleId: v })} options={roles.map((r) => ({ value: r.id, label: r.name }))} />
        </Field>
        <Field label="Current state">
          <Select selectSize="sm" value={cur.state} onChange={(v) => setSim({ ...cur, state: v, path: [v] })} options={wf.states.map((s) => ({ value: s.key, label: s.label }))} />
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-1 text-xs text-ink-3">
        <CircleDot size={12} />
        {cur.path.map((k, i) => (
          <span key={i} className="inline-flex items-center gap-1">
            {i > 0 && <ArrowRight size={11} />}
            <span className={cn(i === cur.path.length - 1 && 'font-semibold text-ink')}>{wf.states.find((s) => s.key === k)?.label ?? k}</span>
          </span>
        ))}
      </div>
      {state?.isFinal ? (
        <Callout tone="success">“{state.label}” is a final state — the record is complete.</Callout>
      ) : outgoing.length === 0 ? (
        <Callout tone="warning">No transitions leave this state.</Callout>
      ) : (
        <ul className="space-y-2">
          {outgoing.map((t) => {
            const allowed = t.allowedRoleIds.length === 0 || t.allowedRoleIds.includes(cur.roleId) || ws.roles.find((r) => r.id === cur.roleId)?.name === 'Org Admin';
            const ev = EVIDENCE.filter((e) => t.evidence[e.key]);
            const form = t.evidence.formKey ? ws.forms.find((f) => f.key === t.evidence.formKey) : undefined;
            return (
              <li key={t.id} className={cn('rounded-lg border px-3 py-2', allowed ? 'border-line' : 'border-dashed border-line bg-slate-50')}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2 text-[13px]">
                    {allowed ? <ShieldCheck size={14} className="text-emerald-600" /> : <Lock size={14} className="text-ink-4" />}
                    <span className="font-medium">{t.label}</span>
                    <ArrowRight size={12} className="text-ink-4" />
                    <span className="text-ink-2">{wf.states.find((s) => s.key === t.to)?.label ?? t.to}</span>
                  </div>
                  <Button size="xs" variant={allowed ? 'subtle' : 'ghost'} icon={Play} disabled={!allowed} onClick={() => setSim({ ...cur, state: t.to, path: [...cur.path, t.to] })}>
                    Fire
                  </Button>
                </div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {!allowed && <Badge tone="neutral">Only: {t.allowedRoleIds.map(roleName).join(', ')}</Badge>}
                  {ev.map((e) => (
                    <Badge key={e.key} tone="amber" icon={<e.icon size={10} />}>
                      {e.label}
                    </Badge>
                  ))}
                  {form && <Badge tone="sky" icon={<FileText size={10} />}>{form.name}</Badge>}
                  {t.requiresApproval && <Badge tone="violet" icon={<GitBranch size={10} />}>Needs approval</Badge>}
                  {allowed && ev.length === 0 && !t.requiresApproval && <span className="text-[11px] text-ink-3">No evidence needed</span>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="flex items-center gap-1 text-[11px] text-ink-3">
        <MousePointer2 size={11} /> The highlighted state on the canvas follows the simulation.
      </p>
    </Panel>
  );
}

/* ------------------------------------------------------------------ create */
function NewWorkflowDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const ws = useWorkspace();
  const [name, setName] = useState('');
  const [entityKey, setEntityKey] = useState('');
  const [template, setTemplate] = useState('blank');
  const [link, setLink] = useState(true);
  useEffect(() => {
    if (open) {
      setName('');
      setTemplate('blank');
      setEntityKey(ws.entities.find((e) => !e.isSystem && !e.workflowKey)?.key ?? ws.entities[0]?.key ?? '');
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const key = slugify(name);
  const clash = ws.workflows.some((w) => w.key === key);
  const ent = ws.entities.find((e) => e.key === entityKey);
  const create = () => {
    const now = nowISO();
    let states: WorkflowState[];
    let transitions: WorkflowTransition[];
    const src = ws.workflows.find((w) => w.id === template);
    if (src) {
      states = structuredClone(src.states);
      transitions = src.transitions.map((t) => ({ ...structuredClone(t), id: uid('tr') }));
    } else {
      states = [
        { key: 'OPEN', label: 'Open', tone: 'sky', x: 40, y: 60, isInitial: true },
        { key: 'IN_PROGRESS', label: 'In progress', tone: 'violet', x: 240, y: 60 },
        { key: 'DONE', label: 'Done', tone: 'green', x: 440, y: 60, isFinal: true },
        { key: 'CANCELLED', label: 'Cancelled', tone: 'neutral', x: 240, y: 200, isFinal: true },
      ];
      const ev = { photo: false, gps: false, signature: false, comment: false };
      transitions = [
        { id: uid('tr'), from: 'OPEN', to: 'IN_PROGRESS', label: 'Start', allowedRoleIds: [], evidence: { ...ev, gps: true }, requiresApproval: false },
        { id: uid('tr'), from: 'IN_PROGRESS', to: 'DONE', label: 'Complete', allowedRoleIds: [], evidence: { ...ev, photo: true }, requiresApproval: false },
        { id: uid('tr'), from: 'OPEN', to: 'CANCELLED', label: 'Cancel', allowedRoleIds: [], evidence: { ...ev, comment: true }, requiresApproval: false },
      ];
    }
    const wf: WorkflowDef = { id: uid('wf'), key, entityKey, name: name.trim(), description: src ? `Copied from ${src.name}` : 'Custom workflow', states, transitions, version: 1, status: 'PUBLISHED', isCore: false, updatedAt: now, source: 'TENANT' };
    const ok = mutateWs(
      (w) => {
        w.workflows.push(wf);
        if (link) {
          const e = w.entities.find((x) => x.key === entityKey);
          if (e && !e.isSystem) e.workflowKey = key;
        }
      },
      { config: { area: 'WORKFLOWS', summary: `Created workflow “${wf.name}”` }, audit: { module: 'Workflow Builder', action: 'workflow.created', target: wf.name, after: { states: states.length } } },
    );
    if (ok) {
      toast.success('Workflow created');
      onCreated(wf.id);
    }
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="New workflow"
      icon={Workflow}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={name.trim().length < 2 || clash || !entityKey} onClick={create}>
            Create
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Name" required error={clash ? 'Key already used' : null} hint={key ? `Key: ${key}` : undefined}>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Asset inspection" />
        </Field>
        <Field label="Entity">
          <Select value={entityKey} onChange={setEntityKey} options={ws.entities.map((e) => ({ value: e.key, label: `${e.displayName}${e.workflowKey ? ` (has ${e.workflowKey})` : ''}` }))} />
        </Field>
        <Field label="Start from">
          <Select value={template} onChange={setTemplate} options={[{ value: 'blank', label: 'Template: Open → In progress → Done' }, ...ws.workflows.map((w) => ({ value: w.id, label: `Copy of ${w.name}` }))]} />
        </Field>
        {ent && !ent.isSystem && <Checkbox checked={link} onChange={setLink} label={`Use for ${ent.pluralName} records`} />}
      </div>
    </Dialog>
  );
}
