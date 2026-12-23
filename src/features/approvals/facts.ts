/**
 * PHASE9 §11.13: the structured `facts` of an approval inbox row in words — master codes as their names (leave type,
 * correction reason, task category, visit purpose), dates in the organization's format, never raw codes or ISO dates.
 * A master is read only when some row carries one of its codes (cached per session).
 */
import { useCallback, useMemo } from 'react';
import { t, tn } from '@/i18n';
import { masterOptionsApi } from '@/features/studio/api';
import { labelOf, useStudioCached } from '@/features/studio/hooks';
import type { ApprovalFacts, ApprovalInboxItem } from '@/features/studio/schemas';
import { codeWord } from '@/features/fieldwork/ui';
import type { PlanFormat } from '@/features/planning/ui';
import { humanize } from './labels';

type Row = Pick<ApprovalInboxItem, 'entityKey' | 'facts'>;

/** Which master names a code of a row (null: no master — a readable form of the code). */
export function masterOfFact(entityKey: string, fact: 'leaveTypeCode' | 'reasonCode' | 'categoryCode' | 'purposeCode'): string | null {
  if (fact === 'leaveTypeCode') return 'leave_type';
  if (fact === 'purposeCode') return 'visit_purpose';
  if (fact === 'reasonCode') return entityKey === 'attendance_correction' ? 'attendance_correction_reason' : null;
  if (fact === 'categoryCode') return entityKey === 'task' ? 'task_category' : null;
  return null;
}

function useMasterNames(listKey: string, enabled: boolean) {
  const res = useStudioCached(`p7-master:${listKey}`, () => masterOptionsApi.values(listKey), enabled);
  return useMemo(() => new Map((res.data?.values ?? []).map((v) => [v.code, labelOf(v.labels, v.code)])), [res.data]);
}

/** Master list key → code → name, for the master codes the rows carry. */
function useFactNames(rows: Row[]): Record<string, Map<string, string>> {
  const need = useMemo(() => {
    const s = new Set<string>();
    for (const r of rows) {
      const f = r.facts;
      if (!f) continue;
      for (const k of FACT_CODES) {
        const m = f[k] ? masterOfFact(r.entityKey, k) : null;
        if (m) s.add(m);
      }
    }
    return s;
  }, [rows]);
  const leave = useMasterNames('leave_type', need.has('leave_type'));
  const reason = useMasterNames('attendance_correction_reason', need.has('attendance_correction_reason'));
  const category = useMasterNames('task_category', need.has('task_category'));
  const purpose = useMasterNames('visit_purpose', need.has('visit_purpose'));
  return useMemo(() => ({ leave_type: leave, attendance_correction_reason: reason, task_category: category, visit_purpose: purpose }), [leave, reason, category, purpose]);
}

const FACT_CODES = ['leaveTypeCode', 'reasonCode', 'categoryCode', 'purposeCode'] as const;

/** `(row) => "Casual leave · 22 Dec – 24 Dec · 3 days"` (empty string when the row has no facts). */
export function useFactsLine(rows: Row[], fmt: Fmt) {
  const names = useFactNames(rows);
  return useCallback((r: Row) => factsText(r, names, fmt), [names, fmt]);
}

/**
 * Simulator run 2: a request title as words, for every approval type. The server's title joins codes and ISO dates
 * with " · " (e.g. "CASUAL · 2026-12-30–2026-12-30"); each part that is one of the row's master codes reads as its
 * name, a date as the organization's date, a range as one date when it is one day. Other parts stay as written.
 */
export function useTitleText(rows: Row[], fmt: Fmt) {
  const names = useFactNames(rows);
  return useCallback((title: string, r: Row) => titleText(title, r, names, fmt), [names, fmt]);
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const ISO_RANGE = /^(\d{4}-\d{2}-\d{2})\s*[–—-]\s*(\d{4}-\d{2}-\d{2})$/;

export function titleText(title: string, r: Row, names: Record<string, Map<string, string> | undefined>, fmt: Pick<Fmt, 'date' | 'range'>): string {
  const f = r.facts ?? {};
  const codes = new Map<string, string>();
  for (const k of FACT_CODES) {
    const code = f[k];
    if (!code) continue;
    const m = masterOfFact(r.entityKey, k);
    codes.set(code, (m && names[m]?.get(code)) || humanize(code));
  }
  return title
    .split(' · ')
    .map((part) => {
      const p = part.trim();
      const named = codes.get(p);
      if (named) return named;
      const range = ISO_RANGE.exec(p);
      if (range) return range[1] === range[2] ? fmt.date(range[1]) : fmt.range(range[1], range[2]);
      return ISO_DAY.test(p) ? fmt.date(p) : part;
    })
    .join(' · ');
}

/** The facts line without the parts the title already says. */
export function factsBesideTitle(line: string, title: string): string {
  const said = new Set(title.split(' · ').map((x) => x.trim()));
  return line
    .split(' · ')
    .filter((x) => !said.has(x.trim()))
    .join(' · ');
}

type Fmt = Pick<PlanFormat, 'date' | 'dateTime' | 'range' | 'num'>;
/** The facts of one row in words; `names`: master list key → code → name. */
export function factsText(r: Row, names: Record<string, Map<string, string> | undefined>, fmt: Fmt): string {
  const f: ApprovalFacts | null | undefined = r.facts;
  if (!f) return '';
  const name = (k: 'leaveTypeCode' | 'reasonCode' | 'categoryCode' | 'purposeCode') => {
    const code = f[k];
    if (!code) return null;
    const m = masterOfFact(r.entityKey, k);
    return (m && names[m]?.get(code)) || humanize(code);
  };
  const parts = [
    name('leaveTypeCode'),
    f.kindCode ? codeWord('corrKind', f.kindCode) : null,
    name('categoryCode'),
    name('purposeCode'),
    f.number,
    f.from && f.to && f.from !== f.to ? fmt.range(f.from, f.to) : f.from ? fmt.date(f.from) : f.date ? fmt.date(f.date) : null,
    typeof f.days === 'number' ? tn('ai.fact.days', f.days, { n: fmt.num(f.days) }) : null,
    name('reasonCode'),
    f.dueAt ? t('ai.fact.due', { at: fmt.dateTime(f.dueAt) }) : null,
  ];
  return parts.filter((p): p is string => Boolean(p)).join(' · ');
}
