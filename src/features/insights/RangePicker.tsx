import { CalendarRange } from 'lucide-react';
import { Input, Segmented } from '@/components/ui';
import { todayISO } from '@/lib/time';
import { cn } from '@/lib/utils';
import { t } from '@/i18n';
import { rangeState, type RangePreset, type RangeState } from './range';

const OPTIONS: { key: RangePreset; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: '7d', label: '7 days' },
  { key: '30d', label: '30 days' },
  { key: 'mtd', label: 'MTD' },
  { key: 'custom', label: 'Custom' },
];

/** Date-range control shared by dashboards and reports (one row, above the content). */
export function RangePicker({ value, onChange, disabled, presets, className }: { value: RangeState; onChange: (v: RangeState) => void; disabled?: boolean; presets?: RangePreset[]; className?: string }) {
  const opts = presets ? OPTIONS.filter((o) => presets.includes(o.key)) : OPTIONS;
  return (
    <div className={cn('flex flex-wrap items-center gap-2', disabled && 'pointer-events-none opacity-50', className)} aria-disabled={disabled}>
      <Segmented ariaLabel={t('insights.period.label')}
        size="sm"
        value={value.preset}
        onChange={(k) => (k === 'custom' ? onChange({ ...value, preset: 'custom' }) : onChange(rangeState(k as Exclude<RangePreset, 'custom'>)))}
        options={opts}
      />
      {value.preset === 'custom' && (
        <div className="flex items-center gap-1.5">
          <CalendarRange size={14} className="text-ink-3" aria-hidden />
          <Input type="date" inputSize="sm" value={value.from} max={todayISO()} onChange={(e) => onChange({ ...value, from: e.target.value })} className="w-36" aria-label="From date" />
          <span className="text-xs text-ink-3">to</span>
          <Input type="date" inputSize="sm" value={value.to} max={todayISO()} onChange={(e) => onChange({ ...value, to: e.target.value })} className="w-36" aria-label="To date" />
        </div>
      )}
    </div>
  );
}
