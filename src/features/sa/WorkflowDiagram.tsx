import type { Tone, WorkflowDef } from '@/types';

const BOX_W = 150;
const BOX_H = 46;
const SX = 1.4;

const TONE_HEX: Record<Tone, { fill: string; stroke: string; text: string }> = {
  neutral: { fill: '#f8fafc', stroke: '#94a3b8', text: '#334155' },
  blue: { fill: '#eff6ff', stroke: '#3b82f6', text: '#1d4ed8' },
  sky: { fill: '#f0f9ff', stroke: '#0ea5e9', text: '#0369a1' },
  teal: { fill: '#f0fdfa', stroke: '#14b8a6', text: '#0f766e' },
  green: { fill: '#f0fdf4', stroke: '#22c55e', text: '#15803d' },
  amber: { fill: '#fffbeb', stroke: '#f59e0b', text: '#b45309' },
  red: { fill: '#fef2f2', stroke: '#ef4444', text: '#b91c1c' },
  violet: { fill: '#f5f3ff', stroke: '#8b5cf6', text: '#6d28d9' },
};

/** Point on the border of a box centred at (cx, cy) in direction (dx, dy). */
function edgePoint(cx: number, cy: number, dx: number, dy: number, pad = 4) {
  const hw = BOX_W / 2 + pad;
  const hh = BOX_H / 2 + pad;
  const t = Math.min(dx === 0 ? Infinity : hw / Math.abs(dx), dy === 0 ? Infinity : hh / Math.abs(dy));
  return { x: cx + dx * t, y: cy + dy * t };
}

/** Read-only state-machine diagram. Positions come from each state's x/y (as laid out in the workflow builder). */
export function WorkflowDiagram({ wf, highlight }: { wf: WorkflowDef; highlight?: string | null }) {
  if (wf.states.length === 0) return <div className="py-8 text-center text-[13px] text-ink-3">No states defined.</div>;
  // Stored positions use a 200px column pitch; stretch horizontally so transition labels fit between boxes.
  const states = wf.states.map((s) => ({ ...s, x: s.x * SX }));
  const maxX = Math.max(...states.map((s) => s.x)) + BOX_W + 40;
  const maxY = Math.max(...states.map((s) => s.y)) + BOX_H + 40;
  const byKey = new Map(states.map((s) => [s.key, s]));
  const pairs = new Set(wf.transitions.map((t) => `${t.from}>${t.to}`));
  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-white focus-visible:outline-2 focus-visible:outline-brand-500" tabIndex={0} role="region" aria-label={`${wf.name} state diagram`}>
      <svg width={maxX} height={maxY} viewBox={`0 0 ${maxX} ${maxY}`} role="img" aria-label={`${wf.name} state diagram`} className="block">
        <defs>
          <marker id={`arrow-${wf.id}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" fill="#64748b" />
          </marker>
          <marker id={`arrow-hl-${wf.id}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" fill="var(--brand)" />
          </marker>
        </defs>
        {wf.transitions.map((t) => {
          const a = byKey.get(t.from);
          const b = byKey.get(t.to);
          if (!a || !b) return null;
          const hl = highlight === t.id;
          const stroke = hl ? 'var(--brand)' : '#94a3b8';
          const marker = `url(#${hl ? 'arrow-hl-' : 'arrow-'}${wf.id})`;
          const ax = a.x + BOX_W / 2;
          const ay = a.y + BOX_H / 2;
          const bx = b.x + BOX_W / 2;
          const by = b.y + BOX_H / 2;
          if (a.key === b.key) {
            // self loop above the box
            const d = `M ${ax - 20} ${a.y - 2} C ${ax - 30} ${a.y - 40}, ${ax + 30} ${a.y - 40}, ${ax + 20} ${a.y - 2}`;
            return (
              <g key={t.id}>
                <path d={d} fill="none" stroke={stroke} strokeWidth={hl ? 2 : 1.4} markerEnd={marker} />
                <text x={ax} y={a.y - 34} textAnchor="middle" fontSize="10" fill="#475569">
                  {t.label}
                </text>
              </g>
            );
          }
          const len = Math.hypot(bx - ax, by - ay) || 1;
          const dx = (bx - ax) / len;
          const dy = (by - ay) / len;
          // offset parallel edges when both directions exist
          const off = pairs.has(`${t.to}>${t.from}`) ? 7 : 0;
          const ox = -dy * off;
          const oy = dx * off;
          const p1 = edgePoint(ax, ay, dx, dy);
          const p2 = edgePoint(bx, by, -dx, -dy);
          const vertical = Math.abs(dy) > Math.abs(dx);
          // Labels sit beside vertical edges and above/below horizontal ones, on the edge's own side.
          const mx = (p1.x + p2.x) / 2 + (vertical ? ox * 0.8 : 0);
          const my = (p1.y + p2.y) / 2 + (vertical ? 0 : off ? oy * 1.6 : 0);
          const anchor = vertical ? (off ? (ox < 0 ? 'end' : 'start') : 'start') : 'middle';
          const lx = vertical && !off ? mx + 6 : mx;
          const evidence = [t.evidence.photo && 'photo', t.evidence.gps && 'GPS', t.evidence.signature && 'sign', t.evidence.comment && 'comment'].filter(Boolean);
          return (
            <g key={t.id}>
              <line x1={p1.x + ox} y1={p1.y + oy} x2={p2.x + ox} y2={p2.y + oy} stroke={stroke} strokeWidth={hl ? 2 : 1.4} strokeDasharray={t.requiresApproval ? '5 3' : undefined} markerEnd={marker} />
              <text x={lx} y={my - 3} textAnchor={anchor} fontSize="10" fill={hl ? '#1d4ed8' : '#475569'} fontWeight={hl ? 600 : 400} paintOrder="stroke" stroke="#fff" strokeWidth={3}>
                {t.label}
              </text>
              {evidence.length > 0 && (
                <text x={lx} y={my + 9} textAnchor={anchor} fontSize="9" fill="#94a3b8" paintOrder="stroke" stroke="#fff" strokeWidth={3}>
                  {evidence.join(' · ')}
                </text>
              )}
            </g>
          );
        })}
        {states.map((s) => {
          const c = TONE_HEX[s.tone] ?? TONE_HEX.neutral;
          return (
            <g key={s.key}>
              <rect x={s.x} y={s.y} width={BOX_W} height={BOX_H} rx={8} fill={c.fill} stroke={c.stroke} strokeWidth={s.isInitial || s.isFinal ? 2 : 1.2} />
              {s.isFinal && <rect x={s.x + 3} y={s.y + 3} width={BOX_W - 6} height={BOX_H - 6} rx={6} fill="none" stroke={c.stroke} strokeWidth={0.8} />}
              <text x={s.x + BOX_W / 2} y={s.y + (s.slaHours ? 20 : 27)} textAnchor="middle" fontSize="12" fontWeight={600} fill={c.text}>
                {s.label.length > 20 ? `${s.label.slice(0, 19)}…` : s.label}
              </text>
              {s.slaHours ? (
                <text x={s.x + BOX_W / 2} y={s.y + 35} textAnchor="middle" fontSize="9.5" fill="#64748b">
                  SLA {s.slaHours}h
                </text>
              ) : null}
              {s.isInitial && <circle cx={s.x - 10} cy={s.y + BOX_H / 2} r={5} fill={c.stroke} />}
            </g>
          );
        })}
      </svg>
      <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-line px-3 py-2 text-[11px] text-ink-3">
        <span>● initial state</span>
        <span>double border = final</span>
        <span>dashed arrow = requires approval</span>
        <span>small text = mandatory evidence</span>
      </div>
    </div>
  );
}

/** Grid position used by the workflow builder for the n-th state. */
export function gridPos(i: number) {
  return { x: 40 + (i % 4) * 200, y: 50 + Math.floor(i / 4) * 140 };
}
