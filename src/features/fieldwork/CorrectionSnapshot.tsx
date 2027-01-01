/**
 * An attendance correction decided in the approvals inbox (rule `attendance_correction_manager`) has no form: the
 * approver sees the request's snapshot (server: record.data) — what to correct, each time before → after, the reason
 * and the remark. A time that lies on another day (night shift) is written with its date.
 */
import { z } from 'zod';
import { t } from '@/i18n';
import { orgDayOf } from '@/lib/time';
import { KeyValue } from '@/components/ui';
import { useMaster } from '@/features/orgcore/ui';
import { codeWord, useFieldFormat } from './ui';

const times = z.object({ checkInAt: z.string().nullish(), checkOutAt: z.string().nullish(), workTypeCode: z.string().nullish() }).loose();
const correctionSnapshotSchema = z
  .object({ date: z.string(), kind: z.string(), reasonCode: z.string().nullish(), remark: z.string().nullish(), original: times, requested: times })
  .loose();

export function CorrectionRequestSnapshot({ data }: { data: Record<string, unknown> }) {
  const fmt = useFieldFormat();
  const reasons = useMaster('attendance_correction_reason');
  const workTypes = useMaster('work_type');
  const r = correctionSnapshotSchema.safeParse(data);
  if (!r.success) return <p className="text-sm text-ink-3">{t('ai.noForm')}</p>;
  const d = r.data;
  const at = (v: string | null | undefined) => (v && orgDayOf(new Date(v)) !== d.date ? fmt.dateTime(v) : fmt.time(v ?? null));
  // what is not asked for stays as it is
  const change = (before: string | null | undefined, asked: string | null | undefined, text: (v: string | null | undefined) => string) => (asked && asked !== before ? `${text(before)} → ${text(asked)}` : text(before));
  return (
    <div className="space-y-1.5 text-sm" data-testid="ai-correction-snapshot">
      <p className="text-xs text-ink-3">{t('p11.leaveSnap.asOf')}</p>
      <KeyValue
        items={[
          { label: t('p9.date'), value: fmt.date(d.date) },
          { label: t('p9.att.corrKind'), value: codeWord('corrKind', d.kind) },
          { label: t('p9.att.checkIn'), value: change(d.original.checkInAt, d.requested.checkInAt, at) },
          { label: t('p9.att.checkOut'), value: change(d.original.checkOutAt, d.requested.checkOutAt, at) },
          ...(d.requested.workTypeCode ? [{ label: t('p9.att.workType'), value: change(d.original.workTypeCode, d.requested.workTypeCode, (v) => (v ? workTypes.label(v) : '—')) }] : []),
          { label: t('p9.reason'), value: [d.reasonCode && reasons.label(d.reasonCode), d.remark].filter(Boolean).join(' — ') || '—' },
        ]}
      />
    </div>
  );
}
