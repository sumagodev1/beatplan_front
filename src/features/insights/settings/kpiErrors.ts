/**
 * §13.B3a: the KPI endpoints' answers in plain words — 409 SCHEDULED_CHANGE / VERSION_CONFLICT / IN_USE /
 * LIMIT_REACHED, 409 DUPLICATE and the coded 400 issues ({path, code, params}, no message).
 */
import { ApiError, isAlreadySaved, isResultUnknown } from '@/api';
import { t, hasMessage, type MessageKey } from '@/i18n';
import { platformErrorView } from '@/features/platform/errors';

export type KpiIssue = { path: string; code: string; params?: Record<string, unknown> };
export type KpiSaveProblem =
  | { kind: 'SCHEDULED'; version: number; from: string }
  | { kind: 'STALE' }
  | { kind: 'MESSAGE'; text: string }
  | { kind: 'ISSUES'; issues: KpiIssue[] }
  /** P11-K25: the first attempt was saved, its answer is gone — a success; the editor closes, the list loads again. */
  | { kind: 'ALREADY_SAVED' }
  /** P11-K27: not known whether it was saved — check the list before saving again (offer to load it). */
  | { kind: 'UNKNOWN' };

export interface KpiNames {
  measure: (key: string) => string;
  kpi: (code: string) => string;
  targetType: (code: string) => string;
  date: (day: string) => string;
}

const reasonOf = (e: ApiError) => String((e.details as { reason?: unknown } | null)?.reason ?? '');
const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

export function kpiSaveProblem(e: unknown, names: KpiNames): KpiSaveProblem {
  if (isAlreadySaved(e)) return { kind: 'ALREADY_SAVED' };
  if (isResultUnknown(e)) return { kind: 'UNKNOWN' };
  if (e instanceof ApiError) {
    const d = (e.details ?? {}) as Record<string, unknown>;
    if (e.code === 'CONFLICT') {
      const reason = reasonOf(e);
      if (reason === 'SCHEDULED_CHANGE' && typeof d.effectiveFrom === 'string') return { kind: 'SCHEDULED', version: Number(d.version), from: d.effectiveFrom };
      if (reason === 'VERSION_CONFLICT') return { kind: 'STALE' };
      if (reason === 'IN_USE' && list(d.targetTypes).length) return { kind: 'MESSAGE', text: t('insights.kpi.inUse.targetTypes', { types: list(d.targetTypes).map(names.targetType).join(', ') }) };
      if (reason === 'IN_USE' && list(d.kpis).length) return { kind: 'MESSAGE', text: t('insights.kpi.inUse.kpis', { kpis: list(d.kpis).map(names.kpi).join(', ') }) };
      if (reason === 'LIMIT_REACHED') return { kind: 'MESSAGE', text: t('insights.kpi.limitReached', { max: String(d.max ?? '') }) };
    }
    if (e.code === 'DUPLICATE') return { kind: 'MESSAGE', text: t('insights.kpi.duplicate') };
    if (e.code === 'VALIDATION_FAILED' && Array.isArray(e.details)) {
      const issues = e.details.filter((x): x is KpiIssue => !!x && typeof x === 'object' && typeof (x as KpiIssue).path === 'string' && typeof (x as KpiIssue).code === 'string');
      if (issues.length) return { kind: 'ISSUES', issues };
    }
  }
  return { kind: 'MESSAGE', text: platformErrorView(e).message };
}

/** The part of the form a path names: a measure, a component KPI or a section. */
function partName(path: string, names: KpiNames): string {
  const segs = path.split('.');
  if (segs[0] === 'formula' && (segs[1] === 'numerator' || segs[1] === 'denominator') && segs.length > 2) return names.measure(segs.slice(2).join('.'));
  if (segs[0] === 'formula' && segs[1] === 'components' && segs.length > 2) return names.kpi(segs.slice(2).join('.'));
  const key = `insights.kpi.part.${segs[0]}`;
  return hasMessage(key) ? t(key) : segs[0];
}

export function issueText(i: KpiIssue, names: KpiNames): string {
  const p = i.params ?? {};
  const part = partName(i.path, names);
  const head = i.path.split('.')[0];
  const segs = i.path.split('.');
  switch (i.code) {
    case 'REQUIRED':
      if (typeof p.changedSince === 'string') return t('insights.kpi.issue.REQUIRED.changedSince', { date: names.date(p.changedSince), version: String(p.version ?? '') });
      return t('insights.kpi.issue.REQUIRED', { part });
    case 'NOT_ALLOWED':
      if (head === 'thresholds') return t('insights.kpi.issue.NOT_ALLOWED.thresholds');
      if (head === 'effectiveFrom') return t('insights.kpi.issue.NOT_ALLOWED.effectiveFrom');
      if (head === 'unit') return t('insights.kpi.issue.NOT_ALLOWED.unit');
      if (i.path === 'formula.kind' && p.unit) return t('insights.kpi.issue.NOT_ALLOWED.percentSum');
      if (segs[1] === 'components' && segs.length > 2) return p.expected ? t('insights.kpi.issue.NOT_ALLOWED.composite', { part }) : t('insights.kpi.issue.NOT_ALLOWED.self');
      return t('insights.kpi.issue.NOT_ALLOWED', { part });
    case 'OUT_OF_RANGE':
      if (head === 'effectiveFrom' && typeof p.min === 'string') return t('insights.kpi.issue.OUT_OF_RANGE.past', { min: names.date(p.min) });
      if (head === 'restateFrom' && typeof p.min === 'string' && typeof p.max === 'string') return t('insights.kpi.issue.OUT_OF_RANGE.restate', { min: names.date(p.min), max: names.date(p.max) });
      if (segs.length === 2 && typeof p.max === 'number' && p.min === 1) return t('insights.kpi.issue.OUT_OF_RANGE.parts', { max: p.max });
      if (segs.length > 2 && typeof p.max === 'number' && typeof p.min === 'number') return t('insights.kpi.issue.OUT_OF_RANGE.weight', { part, min: p.min, max: p.max });
      return t('insights.kpi.issue.OUT_OF_RANGE', { part });
    case 'WRONG_ORDER':
      return t(p.direction === 'DOWN' ? 'insights.kpi.issue.WRONG_ORDER.DOWN' : 'insights.kpi.issue.WRONG_ORDER.UP');
    case 'NOTHING_TO_CHANGE':
      if (head === 'replaceScheduled') return t('insights.kpi.issue.NOTHING_TO_CHANGE.replaceScheduled');
      return t('insights.kpi.issue.NOTHING_TO_CHANGE');
    case 'SUM_NOT_100':
      return t('insights.kpi.issue.SUM_NOT_100', { sum: String(p.sum ?? '') });
    default: {
      const key = `insights.kpi.issue.${i.code}`;
      return hasMessage(key) ? t(key as MessageKey, { part }) : t('insights.kpi.issue.other', { part });
    }
  }
}
