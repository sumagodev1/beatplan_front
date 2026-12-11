import { useMemo } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { Employee } from '@/types';
import { addMonths, dateRange, dayOfWeek, endOfMonth, fmtMonth, fmtTime, startOfMonth, todayISO } from '@/lib/time';
import { cn } from '@/lib/utils';
import { useWorkspace } from '@/hooks';
import { IconButton } from '@/components/ui';
import { ATT_COLOR, ATT_LABEL, attendanceOn, bucketOf, type AttendanceBucket } from './helpers';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const LEGEND: AttendanceBucket[] = ['PRESENT', 'LATE', 'HALF_DAY', 'ABSENT', 'MISSED_PUNCH', 'ON_LEAVE', 'WEEKLY_OFF', 'HOLIDAY', 'NOT_MARKED'];

/** Month calendar of one employee's attendance with status colours and a legend. */
export function AttendanceCalendar({ employee, month, onMonthChange, selected, onSelect }: { employee: Employee; month: string; onMonthChange: (m: string) => void; selected?: string; onSelect?: (date: string) => void }) {
  const ws = useWorkspace();
  const today = todayISO();
  const first = startOfMonth(month);
  const days = dateRange(first, endOfMonth(first));
  const lead = (dayOfWeek(first) + 6) % 7;
  const counts = useMemo(() => {
    const c: Partial<Record<AttendanceBucket, number>> = {};
    for (const d of days) {
      if (d > today) continue;
      const b = bucketOf(ws, employee, d);
      c[b] = (c[b] ?? 0) + 1;
    }
    return c;
  }, [ws, employee, days, today]);

  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <IconButton icon={ChevronLeft} label="Previous month" size="sm" onClick={() => onMonthChange(addMonths(first, -1))} />
        <span className="text-sm font-semibold">{fmtMonth(first)}</span>
        <IconButton icon={ChevronRight} label="Next month" size="sm" disabled={first >= startOfMonth(today)} onClick={() => onMonthChange(addMonths(first, 1))} />
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-ink-3">
        {WEEKDAYS.map((w) => (
          <div key={w}>{w}</div>
        ))}
      </div>
      <div className="mt-1 grid grid-cols-7 gap-1">
        {Array.from({ length: lead }, (_, i) => (
          <div key={`l${i}`} />
        ))}
        {days.map((d) => {
          const future = d > today;
          const b = future ? null : bucketOf(ws, employee, d);
          const rec = attendanceOn(ws, employee.id, d);
          const leave = ws.leaves.find((l) => l.employeeId === employee.id && (l.status === 'APPROVED' || l.status === 'PENDING') && l.from <= d && l.to >= d);
          const hol = ws.holidays.find((h) => h.date === d);
          const color = b ? ATT_COLOR[b] : undefined;
          const light = b === 'WEEKLY_OFF' || b === 'HOLIDAY' || b === 'NOT_MARKED';
          return (
            <button
              key={d}
              type="button"
              onClick={() => onSelect?.(d)}
              title={`${d} · ${b ? ATT_LABEL[b] : future ? (leave ? `Leave ${leave.status.toLowerCase()}` : hol ? hol.name : 'Upcoming') : ''}${rec?.checkIn ? ` · in ${fmtTime(rec.checkIn.at)}` : ''}${rec?.checkOut ? ` · out ${fmtTime(rec.checkOut.at)}` : ''}`}
              className={cn(
                'relative flex aspect-square min-h-9 flex-col items-center justify-center rounded-lg border text-xs transition-colors',
                selected === d ? 'border-ink ring-1 ring-ink' : 'border-line',
                d === today && 'font-bold',
                future ? 'bg-surface text-ink-4' : 'hover:border-brand-300',
              )}
              style={b && !light ? { background: `${color}1f`, borderColor: selected === d ? undefined : `${color}66` } : b === 'WEEKLY_OFF' ? { background: '#f1f5f9' } : undefined}
            >
              <span className="tabular">{Number(d.slice(8))}</span>
              {b && <span className="mt-0.5 h-1.5 w-1.5 rounded-full" style={{ background: color }} />}
              {future && leave && <span className="mt-0.5 h-1.5 w-1.5 rounded-full border border-violet-500" style={{ background: leave.status === 'APPROVED' ? '#7c3aed' : 'transparent' }} />}
              {future && !leave && hol && <span className="mt-0.5 h-1.5 w-1.5 rounded-full bg-sky-300" />}
            </button>
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1.5 text-[11px] text-ink-2">
        {LEGEND.map((k) => (
          <span key={k} className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full" style={{ background: ATT_COLOR[k] }} />
            {ATT_LABEL[k]}
            {counts[k] ? <span className="tabular text-ink-4">{counts[k]}</span> : null}
          </span>
        ))}
      </div>
    </div>
  );
}
