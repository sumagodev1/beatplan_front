/**
 * Visual Tree Hierarchy Builder canvas (BUILD_GUIDE I.3) on React Flow: zoom / pan / minimap over the expanded part
 * of the tree (the same lazily loaded rows as the outline), one card per node with its level, people and an
 * expand / collapse button. Only visible elements are rendered; above CHART_CAP nodes the chart asks to narrow down.
 */
import { memo, useEffect, useMemo, useState } from 'react';
import { Background, Controls, Handle, MiniMap, Position, ReactFlow, type Edge, type Node, type NodeProps } from '@xyflow/react';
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

type CardData = { node: HNode; level: (Level & { position: number }) | undefined; expanded: boolean; selected: boolean; onToggle: (id: string) => void; onSelect: (id: string) => void };
type CardNode = Node<CardData, 'card'>;

const Card = memo(function Card({ data }: NodeProps<CardNode>) {
  const { node, level, expanded, selected } = data;
  return (
    <div
      data-testid="chart-node"
      data-node-id={node.id}
      className={cn('w-[220px] rounded-xl border bg-surface px-3 py-2 text-left shadow-xs', selected ? 'border-brand-600 ring-2 ring-brand-200' : 'border-line', node.status !== 'ACTIVE' && 'opacity-70')}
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
}: {
  rows: TreeRow[];
  levels: Map<string, Level & { position: number }>;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onToggle: (id: string) => void;
  label: string;
  height?: number;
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
        draggable: false,
        connectable: false,
        ariaLabel: t('h.tree.rowLabel', { name: r.node.name, code: r.node.code, level: levelName(levels.get(r.node.levelId)), people: tn('h.count.people', r.node.assignmentCount), children: r.node.childCount }),
      };
    });
    const edges: Edge[] = visible.filter((r) => r.node.parentId && ids.has(r.node.parentId)).map((r) => ({ id: `${r.node.parentId}>${r.node.id}`, source: r.node.parentId!, target: r.node.id, type: 'smoothstep', focusable: false }));
    return { nodes, edges };
  }, [visible, levels, selectedId, onSelect, onToggle]);

  return (
    <div data-testid="tree-chart" className="overflow-hidden rounded-xl border border-line bg-canvas" style={{ height }} role="region" aria-label={label}>
      {capped && (
        <Callout tone="warning" className="m-2">
          {t('h.chart.capped', { n: CHART_CAP })}
        </Callout>
      )}
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        fitView
        fitViewOptions={{ maxZoom: 1, padding: 0.15 }}
        minZoom={0.1}
        maxZoom={1.5}
        onlyRenderVisibleElements
        nodesDraggable={false}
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
