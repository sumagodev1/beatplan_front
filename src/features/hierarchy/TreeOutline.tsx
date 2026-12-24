/**
 * Keyboard-accessible, virtualized outline of a lazily loaded tree (WAI-ARIA tree pattern, roving tabindex):
 * ↑/↓ move, → opens a node or moves to its first child, ← closes it or moves to its parent, Home/End jump, Enter or
 * Space opens the node's details, `*` is not offered (a 50k-node tree must never expand everything at once).
 * Only the rows in view (plus an overscan) are rendered, so a node with thousands of loaded children stays fast.
 * With the manage permission a row can be dragged onto another row (native drag and drop): a valid drop opens the
 * Move dialog prefilled with that parent, an invalid one is explained; the keyboard path is the drawer's Move.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, Loader2, MoreHorizontal, Users } from 'lucide-react';
import { t, tn } from '@/i18n';
import { cn } from '@/lib/utils';
import { platformErrorView } from '@/features/platform/errors';
import { LevelChip, NodeStatusBadge } from './ui';
import type { TreeRow } from './useLazyTree';
import type { Level } from './schemas';
import { levelName } from './hooks';

export const ROW_H = 36;
const OVERSCAN = 8;

const rowKey = (r: TreeRow) => (r.kind === 'node' ? r.node.id : `${r.kind}:${r.parentKey}`);

export function TreeOutline({
  rows,
  levels,
  selectedId,
  onSelect,
  onToggle,
  onExpand,
  onCollapse,
  onLoadMore,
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
  onExpand: (id: string) => void;
  onCollapse: (id: string) => void;
  onLoadMore: (parentKey: string) => void;
  label: string;
  height?: number;
  canDrag?: boolean;
  checkDrop?: (draggedId: string, targetId: string) => string | null;
  onDropMove?: (draggedId: string, targetId: string) => void;
  onDropRefused?: (message: string) => void;
}) {
  const dragged = useRef<string | null>(null);
  const [over, setOver] = useState<{ id: string; ok: boolean } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const wantFocus = useRef(false);
  const index = useMemo(() => new Map(rows.map((r, i) => [rowKey(r), i])), [rows]);
  // The roving tab stop: the focused row, else the selected node, else the first row.
  const activeKey = focusKey && index.has(focusKey) ? focusKey : selectedId && index.has(selectedId) ? selectedId : rows[0] ? rowKey(rows[0]) : null;

  const first = Math.max(0, Math.floor(scrollTop / ROW_H) - OVERSCAN);
  // UI review L2: a short tree gets a short box (at most `height`).
  const boxH = Math.min(height, Math.max(rows.length, 3) * ROW_H + 2);
  const count = Math.ceil(boxH / ROW_H) + OVERSCAN * 2;
  let slice = rows.slice(first, first + count);
  // Keep the tab stop rendered even when it scrolled out of view (so Tab always reaches the tree).
  const activeIdx = activeKey ? (index.get(activeKey) ?? -1) : -1;
  const extra = activeIdx >= 0 && (activeIdx < first || activeIdx >= first + count) ? rows[activeIdx] : null;
  if (extra) slice = activeIdx < first ? [extra, ...slice] : [...slice, extra];

  const scrollIntoView = useCallback(
    (i: number) => {
      const el = scroller.current;
      if (!el) return;
      const top = i * ROW_H;
      if (top < el.scrollTop) el.scrollTop = top;
      else if (top + ROW_H > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW_H - el.clientHeight;
      setScrollTop(el.scrollTop);
    },
    [],
  );

  // Move DOM focus after the target row is rendered.
  useEffect(() => {
    if (!wantFocus.current || !activeKey) return;
    const el = scroller.current?.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(activeKey)}"]`);
    if (el) {
      el.focus({ preventScroll: true });
      wantFocus.current = false;
    }
  });

  const moveTo = (i: number) => {
    const r = rows[Math.max(0, Math.min(rows.length - 1, i))];
    if (!r) return;
    wantFocus.current = true;
    setFocusKey(rowKey(r));
    scrollIntoView(index.get(rowKey(r))!);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>, r: TreeRow, i: number) => {
    switch (e.key) {
      case 'ArrowDown':
        moveTo(i + 1);
        break;
      case 'ArrowUp':
        moveTo(i - 1);
        break;
      case 'Home':
        moveTo(0);
        break;
      case 'End':
        moveTo(rows.length - 1);
        break;
      case 'ArrowRight':
        if (r.kind !== 'node') return;
        if (r.node.childCount > 0 && !r.expanded) onExpand(r.node.id);
        else if (r.expanded) moveTo(i + 1);
        break;
      case 'ArrowLeft': {
        if (r.kind === 'node' && r.expanded) onCollapse(r.node.id);
        else if (r.parentKey) moveTo(index.get(r.parentKey) ?? i);
        break;
      }
      case 'Enter':
      case ' ':
        if (r.kind === 'node') onSelect(r.node.id);
        else if (r.kind === 'more' || r.kind === 'error') onLoadMore(r.parentKey);
        break;
      default:
        return;
    }
    e.preventDefault();
  };

  return (
    <div
      ref={scroller}
      role="tree"
      aria-label={label}
      data-testid="tree-outline"
      className="relative overflow-auto rounded-xl border border-line bg-surface"
      style={{ height: boxH }}
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
    >
      <div role="none" style={{ height: rows.length * ROW_H, position: 'relative' }}>
        {slice.map((r) => {
          const i = index.get(rowKey(r))!;
          const key = rowKey(r);
          const tabIndex = key === activeKey ? 0 : -1;
          const style = { position: 'absolute' as const, top: i * ROW_H, left: 0, right: 0, height: ROW_H, paddingLeft: 8 + (r.depth - 1) * 20 };
          if (r.kind === 'node') {
            const lvl = levels.get(r.node.levelId);
            const selected = r.node.id === selectedId;
            return (
              <div
                key={key}
                role="treeitem"
                data-row-key={key}
                data-testid="tree-row"
                data-node-id={r.node.id}
                aria-level={r.depth}
                aria-setsize={r.size}
                aria-posinset={r.pos}
                aria-selected={selected}
                aria-expanded={r.node.childCount > 0 ? r.expanded : undefined}
                aria-label={t('h.tree.rowLabel', { name: r.node.name, code: r.node.code, level: levelName(lvl), people: tn('h.count.people', r.node.assignmentCount), children: r.node.childCount })}
                tabIndex={tabIndex}
                style={style}
                onKeyDown={(e) => onKeyDown(e, r, i)}
                onFocus={() => setFocusKey(key)}
                onClick={() => {
                  setFocusKey(key);
                  onSelect(r.node.id);
                }}
                draggable={canDrag || undefined}
                data-drop={over?.id === r.node.id ? (over.ok ? 'ok' : 'bad') : undefined}
                onDragStart={
                  canDrag
                    ? (e) => {
                        dragged.current = r.node.id;
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', r.node.id);
                      }
                    : undefined
                }
                onDragEnd={
                  canDrag
                    ? () => {
                        dragged.current = null;
                        setOver(null);
                      }
                    : undefined
                }
                onDragOver={
                  canDrag
                    ? (e) => {
                        const from = dragged.current;
                        if (!from) return;
                        // Every row accepts the drop so a refused one can be explained on release.
                        e.preventDefault();
                        if (over?.id !== r.node.id) setOver({ id: r.node.id, ok: !checkDrop?.(from, r.node.id) });
                      }
                    : undefined
                }
                onDrop={
                  canDrag
                    ? (e) => {
                        const from = dragged.current;
                        dragged.current = null;
                        setOver(null);
                        if (!from) return;
                        e.preventDefault();
                        const why = checkDrop?.(from, r.node.id) ?? null;
                        if (why) onDropRefused?.(why);
                        else onDropMove?.(from, r.node.id);
                      }
                    : undefined
                }
                className={cn(
                  'flex cursor-pointer items-center gap-2 pr-3 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-inset',
                  selected ? 'bg-brand-50' : 'hover:bg-slate-50',
                  r.node.status !== 'ACTIVE' && 'text-ink-3',
                  over?.id === r.node.id && (over.ok ? 'bg-mint ring-2 ring-brand-500 ring-inset' : 'bg-red-50 ring-2 ring-red-400 ring-inset'),
                )}
              >
                <span
                  aria-hidden
                  className={cn('grid size-6 shrink-0 place-items-center rounded text-ink-3', r.node.childCount > 0 && 'hover:bg-mint')}
                  onClick={(e) => {
                    if (r.node.childCount === 0) return;
                    e.stopPropagation();
                    setFocusKey(key);
                    onToggle(r.node.id);
                  }}
                >
                  {r.loading ? <Loader2 size={14} className="animate-spin" /> : r.node.childCount > 0 ? r.expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} /> : null}
                </span>
                <LevelChip position={lvl?.position ?? 0} name={levelName(lvl)} short />
                <span className="min-w-0 truncate font-medium text-ink">{r.node.name}</span>
                <span className="shrink-0 font-mono text-[11px] text-ink-3">{r.node.code}</span>
                <NodeStatusBadge status={r.node.status} />
                <span className="ml-auto flex shrink-0 items-center gap-3 text-[12px] text-ink-3" aria-hidden>
                  <span className="inline-flex items-center gap-1">
                    <Users size={12} /> {r.node.assignmentCount}
                  </span>
                  {r.node.childCount > 0 && <span>{t('h.tree.children', { n: r.node.childCount })}</span>}
                </span>
              </div>
            );
          }
          if (r.kind === 'error') {
            return (
              <div key={key} role="treeitem" aria-level={r.depth} aria-selected={false} data-row-key={key} tabIndex={tabIndex} style={style} onKeyDown={(e) => onKeyDown(e, r, i)} onFocus={() => setFocusKey(key)} onClick={() => onLoadMore(r.parentKey)} className="flex cursor-pointer items-center gap-2 pr-3 text-[13px] text-red-700 outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-inset">
                <AlertTriangle size={14} aria-hidden /> {platformErrorView(r.error).message} · {t('common.retry')}
              </div>
            );
          }
          return (
            <div
              key={key}
              role="treeitem"
              aria-level={r.depth}
              aria-selected={false}
              data-row-key={key}
              data-testid="tree-more"
              tabIndex={tabIndex}
              style={style}
              onKeyDown={(e) => onKeyDown(e, r, i)}
              onFocus={() => setFocusKey(key)}
              onClick={() => onLoadMore(r.parentKey)}
              className="flex cursor-pointer items-center gap-2 pr-3 text-[13px] text-brand-700 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-inset"
            >
              {r.loading ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <MoreHorizontal size={14} aria-hidden />}
              {r.loading ? t('common.loading') : t('h.tree.more', { shown: r.shown, total: r.total })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
