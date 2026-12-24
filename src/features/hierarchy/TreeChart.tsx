/**
 * Visual Tree Hierarchy Builder canvas (BUILD_GUIDE I.3) on React Flow: zoom / pan / minimap over the expanded part
 * of the tree (the same lazily loaded rows as the outline), one card per node with its level, people and an
 * expand / collapse button. Only visible elements are rendered; above CHART_CAP nodes the chart asks to narrow down.
 * With the manage permission a card can be dragged onto another card: a valid drop opens the Move dialog prefilled
 * with that parent (`onDropMove`); an invalid one snaps back with the reason (`onDropRefused`). The Move dialog in the
 * node drawer stays the keyboard path.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Background, Controls, Handle, MiniMap, Position, ReactFlow, type Edge, type Node, type NodeProps, type OnNodeDrag, type OnNodesChange, type ReactFlowInstance } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { ChevronDown, ChevronRight, Users } from 'lucide-react';
import { t, tn } from '@/i18n';
import { cn } from '@/lib/utils';
import { Callout } from '@/components/ui';
import { layoutTree } from './engine';
import { levelName } from './hooks';
import { LevelChip, levelColor } from './ui';
import type { TreeRow } from './useLazyTree';
import type { HNode, Level } from './schemas';

export const CHART_CAP = 1500;
const W = 220;
const GAP_X = 24;
const GAP_Y = 110;

type CardData = {
  node: HNode;
  level: (Level & { position: number }) | undefined;
  expanded: boolean;
  selected: boolean;
  onToggle: (id: string) => void;
  onSelect: (id: string) => void;
  /** While a card is dragged over this one: whether dropping here would be accepted. */
  drop?: 'ok' | 'bad';
  dragging?: boolean;
};
type CardNode = Node<CardData, 'card'>;

const Card = memo(function Card({ data }: NodeProps<CardNode>) {
  const { node, level, expanded, selected, drop, dragging } = data;
  return (
    <div
      data-testid="chart-node"
      data-node-id={node.id}
      data-drop={drop}
      className={cn(
        'w-[220px] rounded-xl border bg-surface px-3 py-2 text-left shadow-xs',
        selected ? 'border-brand-600 ring-2 ring-brand-200' : 'border-line',
        node.status !== 'ACTIVE' && 'opacity-70',
        drop === 'ok' && 'border-brand-600 ring-2 ring-brand-400',
        drop === 'bad' && 'border-red-500 ring-2 ring-red-300',
        dragging && 'shadow-pop',
      )}
    >
      <Handle type="target" position={Position.Top} className="!size-1.5 !min-h-0 !min-w-0 !border-0 !bg-line-strong" isConnectable={false} />
      <div className="flex items-center gap-1.5">
        <LevelChip position={level?.position ?? 0} name={levelName(level)} />
        <span className="ml-auto inline-flex items-center gap-1 text-[11px] text-ink-3">
          <Users size={11} aria-hidden /> {node.assignmentCount}
        </span>
      </div>
      <button type="button" className="nodrag mt-1 block w-full truncate text-left text-[13px] font-semibold text-ink hover:underline" onClick={() => data.onSelect(node.id)}>
        {node.name}
      </button>
      <div className="flex items-center justify-between text-[11px] text-ink-3">
        <span className="font-mono">{node.code}</span>
        {node.childCount > 0 && (
          <button
            type="button"
            className="nodrag inline-flex min-h-6 min-w-6 items-center gap-0.5 rounded px-1.5 text-brand-700 hover:bg-mint"
            aria-expanded={expanded}
            aria-label={t(expanded ? 'h.chart.collapse' : 'h.chart.expand', { name: node.name, n: node.childCount })}
            onClick={(e) => {
              // UI review H3: opening the branch must not also select the node (and open the drawer).
              e.stopPropagation();
              data.onToggle(node.id);
            }}
          >
            {expanded ? <ChevronDown size={12} aria-hidden /> : <ChevronRight size={12} aria-hidden />}
            {t('h.tree.children', { n: node.childCount })}
          </button>
        )}
      </div>
      <Handle type="source" position={Position.Bottom} className="!size-1.5 !min-h-0 !min-w-0 !border-0 !bg-line-strong" isConnectable={false} />
    </div>
  );
});
const nodeTypes = { card: Card };

export default function TreeChart({
  rows,
  levels,
  selectedId,
  onSelect,
  onToggle,
  label,
  height = 560,
  canDrag = false,
  checkDrop,
  onDropMove,
  onDropRefused,
}: {
  rows: TreeRow[];
  levels: Map<string, Level & { position: number }>;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onToggle: (id: string) => void;
  label: string;
  height?: number;
  /** Cards can be dragged onto a new parent (hierarchy.node.manage / territory.node.manage, today's tree only). */
  canDrag?: boolean;
  /** Why dropping `draggedId` on `targetId` is refused (null = allowed). */
  checkDrop?: (draggedId: string, targetId: string) => string | null;
  onDropMove?: (draggedId: string, targetId: string) => void;
  onDropRefused?: (message: string) => void;
}) {
  // UI review L8: the minimap only from md up (on a tablet it covers the tree).
  const [wide, setWide] = useState(() => typeof window === 'undefined' || !window.matchMedia || window.matchMedia('(min-width: 768px)').matches);
  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia('(min-width: 768px)');
    const on = () => setWide(mq.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  const visible = useMemo(() => rows.filter((r): r is Extract<TreeRow, { kind: 'node' }> => r.kind === 'node').slice(0, CHART_CAP), [rows]);
  const capped = rows.filter((r) => r.kind === 'node').length > CHART_CAP;
  const { nodes, edges } = useMemo(() => {
    const pos = layoutTree(visible.map((r) => ({ id: r.node.id, parentId: r.node.parentId })));
    const ids = new Set(visible.map((r) => r.node.id));
    const nodes: CardNode[] = visible.map((r) => {
      const p = pos.get(r.node.id)!;
      return {
        id: r.node.id,
        type: 'card',
        position: { x: p.x * (W + GAP_X), y: p.depth * GAP_Y },
        data: { node: r.node, level: levels.get(r.node.levelId), expanded: r.expanded, selected: r.node.id === selectedId, onToggle, onSelect },
        draggable: canDrag,
        connectable: false,
        ariaLabel: t('h.tree.rowLabel', { name: r.node.name, code: r.node.code, level: levelName(levels.get(r.node.levelId)), people: tn('h.count.people', r.node.assignmentCount), children: r.node.childCount }),
      };
    });
    const edges: Edge[] = visible.filter((r) => r.node.parentId && ids.has(r.node.parentId)).map((r) => ({ id: `${r.node.parentId}>${r.node.id}`, source: r.node.parentId!, target: r.node.id, type: 'smoothstep', focusable: false }));
    return { nodes, edges };
  }, [visible, levels, selectedId, onSelect, onToggle, canDrag]);

  // Drag: the dragged card follows the pointer (only drag moves are applied — never keyboard nudges), the card under
  // the pointer shows whether it accepts the drop, and on release the card always snaps back to its place in the tree.
  const rf = useRef<ReactFlowInstance<CardNode> | null>(null);
  const [drag, setDrag] = useState<{ id: string; x: number; y: number } | null>(null);
  const [over, setOver] = useState<{ id: string; ok: boolean } | null>(null);
  const targetAt = useCallback((e: MouseEvent | TouchEvent, draggedId: string): string | null => {
    const inst = rf.current;
    const pt = 'changedTouches' in e ? e.changedTouches[0] : (e as MouseEvent);
    if (!inst || !pt) return null;
    const p = inst.screenToFlowPosition({ x: pt.clientX, y: pt.clientY });
    return inst.getIntersectingNodes({ x: p.x, y: p.y, width: 1, height: 1 }).find((n) => n.id !== draggedId)?.id ?? null;
  }, []);
  // Controlled nodes: the measured sizes React Flow reports are kept (a node must be measured to be dragged).
  const [measured, setMeasured] = useState<Map<string, { width: number; height: number }>>(() => new Map());
  const onNodesChange: OnNodesChange<CardNode> = useCallback((changes) => {
    const dims = changes.getByType('dimensions').filter((c) => c.dimensions);
    if (dims.length)
      setMeasured((prev) => {
        let next: Map<string, { width: number; height: number }> | null = null;
        for (const c of dims) {
          const old = prev.get(c.id);
          if (old && old.width === c.dimensions!.width && old.height === c.dimensions!.height) continue;
          next ??= new Map(prev);
          next.set(c.id, c.dimensions!);
        }
        return next ?? prev;
      });
    for (const c of changes.getByType('position')) if (c.dragging && c.position) setDrag({ id: c.id, x: c.position.x, y: c.position.y });
  }, []);
  const onNodeDrag: OnNodeDrag<CardNode> = useCallback(
    (e, n) => {
      const id = targetAt(e, n.id);
      setOver((prev) => (id ? (prev?.id === id ? prev : { id, ok: !checkDrop?.(n.id, id) }) : null));
    },
    [targetAt, checkDrop],
  );
  const onNodeDragStop: OnNodeDrag<CardNode> = useCallback(
    (e, n) => {
      const id = targetAt(e, n.id);
      setDrag(null);
      setOver(null);
      if (!id) return;
      const why = checkDrop?.(n.id, id) ?? null;
      if (why) onDropRefused?.(why);
      else onDropMove?.(n.id, id);
    },
    [targetAt, checkDrop, onDropMove, onDropRefused],
  );
  const sized = useMemo(() => (canDrag ? nodes.map((n) => (measured.has(n.id) ? { ...n, measured: measured.get(n.id) } : n)) : nodes), [nodes, measured, canDrag]);
  const shown = useMemo(
    () =>
      drag || over
        ? sized.map((n) =>
            n.id === drag?.id
              ? { ...n, position: { x: drag.x, y: drag.y }, zIndex: 10, data: { ...n.data, dragging: true } }
              : n.id === over?.id
                ? { ...n, data: { ...n.data, drop: over.ok ? ('ok' as const) : ('bad' as const) } }
                : n,
          )
        : sized,
    [sized, drag, over],
  );

  return (
    <div data-testid="tree-chart" className="overflow-hidden rounded-xl border border-line bg-canvas" style={{ height }} role="region" aria-label={label}>
      {capped && (
        <Callout tone="warning" className="m-2">
          {t('h.chart.capped', { n: CHART_CAP })}
        </Callout>
      )}
      <ReactFlow<CardNode>
        nodes={shown}
        edges={edges}
        nodeTypes={nodeTypes}
        fitView
        fitViewOptions={{ maxZoom: 1, padding: 0.15 }}
        minZoom={0.1}
        maxZoom={1.5}
        onlyRenderVisibleElements
        nodesDraggable={canDrag}
        nodeDragThreshold={4}
        onInit={(inst) => {
          rf.current = inst;
        }}
        onNodesChange={canDrag ? onNodesChange : undefined}
        onNodeDrag={canDrag ? onNodeDrag : undefined}
        onNodeDragStop={canDrag ? onNodeDragStop : undefined}
        nodesConnectable={false}
        edgesFocusable={false}
      >
        <Background gap={24} />
        <Controls showInteractive={false} />
        {wide && <MiniMap pannable zoomable nodeColor={(n) => levelColor((n.data as CardData).level?.position ?? 0)} ariaLabel={t('h.chart.minimap')} />}
      </ReactFlow>
    </div>
  );
}
