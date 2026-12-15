/** Small shared pieces of the Phase 5 screens: level chips, status / assignment-state badges, date text, quota rows. */
import type { ReactNode } from 'react';
import { t } from '@/i18n';
import { cn } from '@/lib/utils';
import { fmtDate } from '@/lib/time';
import { Badge } from '@/components/ui';
import { assignmentState, quotaPct, quotaTone, type AssignmentState } from './engine';
import type { Assignment, NodeStatus } from './schemas';

const LEVEL_TONES = [
  'bg-brand-50 text-brand-800 ring-brand-200',
  'bg-sky-50 text-sky-800 ring-sky-200',
  'bg-violet-50 text-violet-800 ring-violet-200',
  'bg-amber-50 text-amber-900 ring-amber-200',
  'bg-emerald-50 text-emerald-800 ring-emerald-200',
  'bg-rose-50 text-rose-800 ring-rose-200',
  'bg-slate-100 text-slate-700 ring-slate-200',
];
export const levelTone = (position: number) => LEVEL_TONES[Math.max(0, position - 1) % LEVEL_TONES.length];

export function LevelChip({ position, name, short }: { position: number; name: string; short?: boolean }) {
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-px text-[11px] leading-4 font-medium ring-1 ring-inset', position ? levelTone(position) : 'bg-slate-100 text-slate-600 ring-slate-200')}>
      {position ? t('h.level.short', { n: position }) : '—'}
      {!short && <span className="max-w-[140px] truncate font-normal">{name}</span>}
    </span>
  );
}

export function NodeStatusBadge({ status }: { status: NodeStatus }) {
  return status === 'ACTIVE' ? null : <Badge tone="neutral">{t('h.node.inactive')}</Badge>;
}

const STATE_TONE: Record<AssignmentState, 'green' | 'sky' | 'neutral' | 'amber'> = { CURRENT: 'green', FUTURE: 'sky', ENDED: 'neutral', VOID: 'amber' };
export function AssignmentStateBadge({ row }: { row: Pick<Assignment, 'effectiveFrom' | 'effectiveTo'> }) {
  const s = assignmentState(row);
  return (
    <Badge tone={STATE_TONE[s]} className="shrink-0">
      <span data-testid="assignment-state" data-state={s}>
        {t(`h.asg.state.${s}`)}
      </span>
    </Badge>
  );
}

export const dateText = (iso: string | null | undefined) => fmtDate(iso);
export function DateRange({ from, to }: { from: string; to: string | null }) {
  return <span className="tabular-nums">{to ? t('h.asg.range', { from: dateText(from), to: dateText(to) }) : t('h.asg.from', { from: dateText(from) })}</span>;
}

const TONE_BAR = { ok: 'bg-brand-600', warn: 'bg-amber-500', full: 'bg-amber-600', over: 'bg-red-600', none: 'bg-slate-300' } as const;
const TONE_TEXT = { ok: 'text-ink-3', warn: 'text-amber-800', full: 'text-amber-800', over: 'text-red-700', none: 'text-ink-3' } as const;
/** "used of limit" with a thin meter; no limit → "used · no limit". */
export function QuotaLine({ label, used, limit, testId }: { label: ReactNode; used: number; limit: number | null; testId?: string }) {
  const tone = quotaTone(used, limit);
  const pct = quotaPct(used, limit);
  return (
    <div data-testid={testId} data-tone={tone} className="min-w-0">
      <div className="flex items-baseline justify-between gap-2 text-[12px]">
        <span className="truncate text-ink-2">{label}</span>
        <span className={cn('shrink-0 tabular-nums', TONE_TEXT[tone])}>{limit === null ? t('h.quota.noLimit', { used }) : t('h.quota.of', { used, limit })}</span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100" aria-hidden>
        <div className={cn('h-full rounded-full', TONE_BAR[tone])} style={{ width: `${pct ?? 0}%` }} />
      </div>
    </div>
  );
}
