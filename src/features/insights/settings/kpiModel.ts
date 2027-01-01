/**
 * Phase 11 §3.4 / §13.B3a: the KPI editor's model — a draft the screen edits, the formula in plain words, and the
 * PATCH body with only what the person changed. No formula language anywhere: parts are measures with a weight.
 */
import { formatList, t, getLocale, type MessageKey } from '@/i18n';
import { pickLabel } from '@/features/platform/errors';
import { KPI_SEED } from '@/api/generated/kpi-seed';
import type { KpiCreateBody, KpiDefinition, KpiDirection, KpiFormula, KpiThresholds, KpiUpdateBody, KpiVersion, MeasureCatalogue } from './schemas';

export type KpiKind = KpiFormula['kind'];
export type Part = { key: string; weight: number | null };
export type When = 'TODAY' | 'LATER' | 'RESTATE';
export interface KpiDraft {
  code: string;
  labels: { en: string; hi: string; mr: string };
  unit: string;
  kind: KpiKind;
  numerator: Part[];
  denominator: Part[];
  components: Part[];
  /** Kept from the saved formula; undefined = the server's default for kind and unit. */
  scale: number | undefined;
  direction: KpiDirection;
  thresholdsOn: boolean;
  good: number | null;
  warn: number | null;
  sortOrder: number | null;
  active: boolean;
  when: When;
  laterDay: string;
  restateMonth: string;
  reason: string;
}

/** How a KPI counts: formula, direction and thresholds of one version. */
export type KpiRule = { formula: KpiFormula | null; direction: KpiDirection; thresholds: KpiThresholds | null };
/** A change saved for a later day. */
export type KpiPlanned = { from: string; version: number; rule: KpiRule };
/**
 * The row's own rule is the last saved one — it may start later (§13.B3a). Without the versions the row is all we know;
 * the screens load the versions of a KPI with a planned change and use `rulesOf`.
 */
export const ruleOfRow = (row: KpiDefinition): KpiRule => ({ formula: row.formula, direction: row.direction, thresholds: row.thresholds });
const ruleOfVersion = (v: KpiVersion): KpiRule => ({ formula: v.formula, direction: v.direction, thresholds: v.thresholds });
/** Today's rule (the version in force) and every change planned after today, oldest first. */
/**
 * A version is overtaken when a newer version with a formula starts on the same day or earlier: a planned change that
 * was replaced, or taken back (the server writes the old rule again as a newer version), never comes into force.
 */
export function isOvertaken(v: Pick<KpiVersion, 'version' | 'effectiveFrom'>, versions: readonly Pick<KpiVersion, 'version' | 'effectiveFrom' | 'formula'>[]): boolean {
  return v.effectiveFrom !== null && versions.some((w) => w.formula && w.effectiveFrom !== null && w.version > v.version && w.effectiveFrom <= v.effectiveFrom!);
}

/** How the history names a version: in force, planned for later, or replaced (also a planned change that was overtaken). */
export function versionState(v: KpiVersion, versions: readonly KpiVersion[], today: string): 'inForce' | 'planned' | 'replaced' {
  if (v.inForce) return 'inForce';
  return v.effectiveFrom && v.effectiveFrom > today && !isOvertaken(v, versions) ? 'planned' : 'replaced';
}

export function rulesOf(row: KpiDefinition, versions: KpiVersion[] | null | undefined, today: string): { inForce: KpiRule; planned: KpiPlanned[] } {
  if (!versions?.length) return { inForce: ruleOfRow(row), planned: [] };
  const started = versions
    .filter((v) => v.effectiveFrom !== null && v.effectiveFrom <= today)
    .sort((a, b) => (a.effectiveFrom! < b.effectiveFrom! ? 1 : a.effectiveFrom! > b.effectiveFrom! ? -1 : b.version - a.version));
  const current = versions.find((v) => v.inForce) ?? started[0];
  const planned = versions
    .filter((v) => v.effectiveFrom !== null && v.effectiveFrom > today && !isOvertaken(v, versions))
    .sort((a, b) => (a.effectiveFrom! < b.effectiveFrom! ? -1 : a.effectiveFrom! > b.effectiveFrom! ? 1 : a.version - b.version))
    .map((v) => ({ from: v.effectiveFrom!, version: v.version, rule: ruleOfVersion(v) }));
  return { inForce: current ? ruleOfVersion(current) : ruleOfRow(row), planned };
}

/** The key of a KPI's loaded versions: code and row version, so versions loaded before a save are never used after it. */
export const versionsKeyOf = (row: Pick<KpiDefinition, 'code' | 'version'>): string => `${row.code}@${row.version}`;

/**
 * Today's rule and the planned changes of a row; null while the versions of a KPI with a planned change are not loaded
 * for this row version (review of 1287b86: after a save the editor must not start from the rule before it).
 */
export function rulesForRow(row: KpiDefinition, loaded: ReadonlyMap<string, KpiVersion[]> | null | undefined, today: string): { inForce: KpiRule; planned: KpiPlanned[] } | null {
  if (!plannedChange(row, today)) return { inForce: ruleOfRow(row), planned: [] };
  const v = loaded?.get(versionsKeyOf(row));
  return v ? rulesOf(row, v, today) : null;
}

const SEED = new Map(KPI_SEED.kpis.map((k) => [k.code, k]));
/** The delivered definition of a standard KPI (generated from the backend's seed), the starting point to define it again. */
export const standardFormulaOf = (code: string): KpiFormula | null => (SEED.get(code)?.formula as KpiFormula | undefined) ?? null;

const partsOf = (w: Record<string, number> | undefined): Part[] => Object.entries(w ?? {}).map(([key, weight]) => ({ key, weight }));
const weightsOf = (parts: Part[]): Record<string, number> => Object.fromEntries(parts.filter((p) => p.key).map((p) => [p.key, p.weight ?? 0]));

/**
 * The draft starts from today's rule (`base`, the version in force), never from a change planned for later: what the
 * editor shows is what saving keeps.
 */
export function draftOf(row: KpiDefinition | null, today: string, base: KpiRule | null = row ? ruleOfRow(row) : null): KpiDraft {
  const f = row ? (base?.formula ?? standardFormulaOf(row.code)) : null;
  const kind: KpiKind = f?.kind ?? 'SUM';
  return {
    code: row?.code ?? '',
    labels: { en: row?.labels.en ?? '', hi: row?.labels.hi ?? '', mr: row?.labels.mr ?? '' },
    unit: row?.unit ?? 'COUNT',
    kind,
    numerator: f ? partsOf(f.numerator) : [{ key: '', weight: 1 }],
    denominator: f ? partsOf(f.denominator) : [{ key: '', weight: 1 }],
    components: partsOf(f?.components),
    scale: f?.scale,
    direction: base?.direction ?? 'UP',
    thresholdsOn: !!base?.thresholds,
    good: base?.thresholds?.good ?? null,
    warn: base?.thresholds?.warn ?? null,
    sortOrder: row?.sortOrder ?? null,
    active: row ? row.active : true,
    when: 'TODAY',
    laterDay: '',
    restateMonth: `${today.slice(0, 7)}-01`,
    reason: '',
  };
}

/** The formula the draft describes (only the parts its kind uses; scale only when one was saved). */
export function formulaOf(d: KpiDraft): KpiCreateBody['formula'] {
  const scale = d.scale === undefined ? {} : { scale: d.scale };
  if (d.kind === 'COMPOSITE') return { kind: d.kind, components: weightsOf(d.components), ...scale };
  if (d.kind === 'SUM') return { kind: d.kind, numerator: weightsOf(d.numerator), ...scale };
  return { kind: d.kind, numerator: weightsOf(d.numerator), denominator: weightsOf(d.denominator), ...scale };
}
export const thresholdsOf = (d: KpiDraft): KpiThresholds | null => (d.direction !== 'NONE' && d.thresholdsOn && d.good !== null && d.warn !== null ? { good: d.good, warn: d.warn } : null);

function sameWeights(a: Record<string, number> | undefined, b: Record<string, number> | undefined) {
  const ea = Object.entries(a ?? {}).sort(([x], [y]) => (x < y ? -1 : 1));
  const eb = Object.entries(b ?? {}).sort(([x], [y]) => (x < y ? -1 : 1));
  return JSON.stringify(ea) === JSON.stringify(eb);
}
export function sameFormula(a: Partial<KpiFormula> | null, b: Partial<KpiFormula> | null): boolean {
  if (!a || !b) return a === b;
  return (
    a.kind === b.kind &&
    sameWeights(a.numerator, b.numerator) &&
    sameWeights(a.denominator, b.denominator) &&
    sameWeights(a.components, b.components) &&
    (a.scale === undefined || b.scale === undefined || a.scale === b.scale)
  );
}
const sameThresholds = (a: KpiThresholds | null, b: KpiThresholds | null) => (a && b ? a.good === b.good && a.warn === b.warn : a === b);

/** What of the counting changed against `base` (today's rule) — formula, direction, thresholds make a new version. */
export function definitionChanges(row: KpiDefinition, d: KpiDraft, base: KpiRule = ruleOfRow(row)) {
  const formula = (base.formula ?? row.formula)?.kind === 'TARGET' ? false : !sameFormula(base.formula, formulaOf(d));
  const direction = d.direction !== base.direction;
  const thresholds = !sameThresholds(thresholdsOf(d), base.thresholds);
  return { formula, direction, thresholds, any: formula || direction || thresholds };
}
const labelsOf = (d: KpiDraft) => ({ en: d.labels.en.trim(), ...(d.labels.hi.trim() ? { hi: d.labels.hi.trim() } : {}), ...(d.labels.mr.trim() ? { mr: d.labels.mr.trim() } : {}) });

/**
 * PATCH body with only the changed fields (§13.B3a review), or null when nothing changed. A restatement sends the whole
 * definition (formula, direction, thresholds), so an older part can never come back unnoticed; so does any change of
 * the counting while a change is planned (`planned`), so that what the editor showed is exactly what is saved.
 */
export function updateBodyOf(row: KpiDefinition, d: KpiDraft, replaceScheduled = false, ctx: { base?: KpiRule; planned?: boolean } = {}): KpiUpdateBody | null {
  const body: KpiUpdateBody = { version: row.version };
  const labels = labelsOf(d);
  if (labels.en !== row.labels.en || (labels.hi ?? '') !== (row.labels.hi ?? '') || (labels.mr ?? '') !== (row.labels.mr ?? '')) body.labels = labels;
  if (d.active !== row.active) body.active = d.active;
  if (d.sortOrder !== null && d.sortOrder !== row.sortOrder) body.sortOrder = d.sortOrder;
  const ch = definitionChanges(row, d, ctx.base);
  // A target figure's formula is fixed: only its direction and thresholds are sent.
  const target = (ctx.base?.formula ?? row.formula)?.kind === 'TARGET';
  const whole = ch.any && !!ctx.planned;
  if (d.when === 'RESTATE') {
    body.formula = formulaOf(d);
    body.direction = d.direction;
    body.thresholds = thresholdsOf(d);
    body.restateFrom = d.restateMonth;
  } else {
    if (ch.formula || (whole && !target)) body.formula = formulaOf(d);
    if (ch.direction || whole) body.direction = d.direction;
    if (ch.thresholds || whole) body.thresholds = thresholdsOf(d);
    if (ch.any && d.when === 'LATER' && d.laterDay) body.effectiveFrom = d.laterDay;
  }
  if (replaceScheduled) body.replaceScheduled = true;
  if (Object.keys(body).length === 1) return null;
  if (d.reason.trim()) body.reason = d.reason.trim();
  return body;
}

export function createBodyOf(d: KpiDraft): KpiCreateBody {
  const thresholds = thresholdsOf(d);
  return {
    code: d.code,
    labels: labelsOf(d),
    unit: d.unit as KpiCreateBody['unit'],
    formula: formulaOf(d),
    direction: d.direction,
    ...(thresholds ? { thresholds } : {}),
    active: d.active,
    ...(d.sortOrder !== null ? { sortOrder: d.sortOrder } : {}),
    ...(d.when === 'LATER' && d.laterDay ? { effectiveFrom: d.laterDay } : {}),
    ...(d.reason.trim() ? { reason: d.reason.trim() } : {}),
  };
}

/** Keys that appear on more than one line of a part list (the second line would silently replace the first). */
export function repeatedKeys(parts: Part[]): string[] {
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const p of parts) if (p.key) (seen.has(p.key) ? twice : seen).add(p.key);
  return [...twice];
}

/**
 * What the screen checks before it sends (the server checks everything again): empty parts, missing weights, the same
 * figure on two lines (`names` gives them their names in the message).
 */
export function draftProblems(d: KpiDraft, isNew: boolean, names?: { measure: (key: string) => string; kpi: (code: string) => string }): string[] {
  const out: string[] = [];
  if (!d.labels.en.trim()) out.push(t('insights.kpi.f.name'));
  if (isNew && !/^x_[a-z0-9][a-z0-9_]{0,57}$/.test(d.code)) out.push(t('insights.kpi.f.code'));
  const incomplete = (parts: Part[]) => parts.length === 0 || parts.some((p) => !p.key || p.weight === null);
  if (d.kind === 'COMPOSITE' ? incomplete(d.components) : incomplete(d.numerator) || (d.kind !== 'SUM' && incomplete(d.denominator))) out.push(t('insights.kpi.f.parts'));
  const lists = d.kind === 'COMPOSITE' ? [d.components] : d.kind === 'SUM' ? [d.numerator] : [d.numerator, d.denominator];
  for (const key of new Set(lists.flatMap(repeatedKeys))) out.push(t('insights.kpi.f.twice', { name: d.kind === 'COMPOSITE' ? (names?.kpi(key) ?? key) : (names?.measure(key) ?? key) }));
  if (d.direction !== 'NONE' && d.thresholdsOn && (d.good === null || d.warn === null)) out.push(t('insights.kpi.f.thresholds'));
  if (d.when === 'LATER' && !d.laterDay) out.push(t('insights.kpi.f.laterDay'));
  if (d.when === 'RESTATE' && !d.reason.trim()) out.push(t('p.reason'));
  return out;
}

/** First of the month 13 months back up to this month (§13.B3a RESTATE_MONTHS), newest first. */
export function restateMonths(today: string, months = 13): string[] {
  const [y, m] = today.split('-').map(Number);
  return Array.from({ length: months + 1 }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    return d.toISOString().slice(0, 10);
  });
}

/* ───────── plain words ───────── */

export type MeasureNames = (key: string) => string;
/** Names of measures: the catalogue the server sent, then the delivered ones (target figures), then the key. */
export function measureNamer(catalogue: MeasureCatalogue | null | undefined): MeasureNames {
  const known = new Map<string, { en: string; hi?: string; mr?: string }>();
  for (const m of KPI_SEED.measures) known.set(m.key, m.labels);
  for (const m of catalogue?.measures ?? []) known.set(m.key, m.labels);
  for (const m of catalogue?.dynamic ?? []) known.set(m.key, m.labels);
  return (key) => {
    const l = known.get(key);
    if (l) return pickLabel(l, getLocale(), key);
    const i = key.indexOf(':');
    return i > 0 ? key.slice(i + 1) : key;
  };
}

const num = (n: number) => new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 4 }).format(Math.abs(n));
/** A limit keeps its sign (a good result may be below zero, e.g. a net change). */
const signed = (n: number) => new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 4 }).format(n);
/** A sum of several parts inside a longer sentence is put in brackets, so "a − b divided by c + d" is not misread. */
const grouped = (w: Record<string, number> | undefined, name: MeasureNames) => {
  const text = sumWords(w, name);
  return counted(w).length > 1 ? t('insights.kpi.words.group', { text }) : text;
};
/** The parts that count: a part with weight 0 is said once after the formula instead of as "0 × …". */
const counted = (w: Record<string, number> | undefined) => {
  const all = Object.entries(w ?? {});
  const some = all.filter(([, weight]) => weight !== 0);
  return some.length ? some : all;
};
const zeroParts = (f: KpiFormula) =>
  [f.numerator, f.denominator].flatMap((w) => {
    const all = Object.entries(w ?? {});
    return all.some(([, weight]) => weight !== 0) ? all.filter(([, weight]) => weight === 0).map(([key]) => key) : [];
  });
function sumWords(w: Record<string, number> | undefined, name: MeasureNames): string {
  const entries = counted(w);
  return entries
    .map(([key, weight], i) => {
      const part = Math.abs(weight) === 1 ? name(key) : t('insights.kpi.words.times', { n: num(weight), name: name(key) });
      if (i === 0) return weight < 0 ? t('insights.kpi.words.minusFirst', { part }) : part;
      return t(weight < 0 ? 'insights.kpi.words.minus' : 'insights.kpi.words.plus', { part });
    })
    .join(' ');
}

/**
 * The formula in plain words, e.g. "Completed visits as a share of planned visits". A part with weight 0 is not read
 * out as "0 × …" but said after the formula ("…; X not taken into account"); the half-day correction of attended days
 * says what a half day counts. The editor keeps every part with its weight.
 */
export function formulaWords(f: KpiFormula | null, unit: string, name: MeasureNames, kpiName: (code: string) => string): string {
  // §2.3 attendance_pct: attended days already count a half day as 1; half days is only the correction of it, so its
  // weight is said as what a half day counts (0 → a full day, −0.5 → half, −1 → nothing), never as "0 × Half days".
  const half = f && f.kind !== 'COMPOSITE' ? halfDayWeight(f) : null;
  const g = half === null || !f ? f : { ...f, numerator: Object.fromEntries(Object.entries(f.numerator ?? {}).filter(([k]) => k !== HALF_DAYS.correction)) };
  const text = formulaCore(g, unit, name, kpiName);
  const zero = g && g.kind !== 'COMPOSITE' ? [...new Set(zeroParts(g))] : [];
  const withZero = zero.length ? t('insights.kpi.words.notCounted', { text, parts: formatList(zero.map(name)) }) : text;
  return half === null ? withZero : t('insights.kpi.words.withHalfDay', { text: withZero, half: halfDayWords(half) });
}

/** The measure pair of §2.3: days attended (a half day as 1) and its half-day correction. */
const HALF_DAYS = { attended: 'attended_days', correction: 'half_days' } as const;
function halfDayWeight(f: KpiFormula): number | null {
  const n = f.numerator ?? {};
  return Object.hasOwn(n, HALF_DAYS.attended) && Object.hasOwn(n, HALF_DAYS.correction) ? n[HALF_DAYS.correction] : null;
}
function halfDayWords(w: number): string {
  if (w === 0) return t('insights.kpi.words.halfDay.full');
  if (w === -0.5) return t('insights.kpi.words.halfDay.half');
  if (w === -1) return t('insights.kpi.words.halfDay.none');
  return t('insights.kpi.words.halfDay.share', { n: signed(1 + w) });
}
function formulaCore(f: KpiFormula | null, unit: string, name: MeasureNames, kpiName: (code: string) => string): string {
  if (!f) return t('insights.kpi.words.none');
  if (f.kind === 'COMPOSITE')
    return t('insights.kpi.words.composite', {
      parts: Object.entries(f.components ?? {})
        .map(([code, w]) => t('insights.kpi.words.share', { name: kpiName(code), n: num(w) }))
        .join(', '),
    });
  if (f.kind === 'SUM') return f.scale !== 1 ? t('insights.kpi.words.scaled', { text: grouped(f.numerator, name), n: num(f.scale) }) : sumWords(f.numerator, name);
  // the gap (target − actual) is a difference: there is nothing it is compared with
  if (f.kind === 'TARGET' && !Object.keys(f.denominator ?? {}).length) return sumWords(f.numerator, name);
  const top = grouped(f.numerator, name);
  const bottom = grouped(f.denominator, name);
  const key: MessageKey = f.kind === 'TARGET' ? 'insights.kpi.words.target' : unit === 'PERCENT' ? 'insights.kpi.words.percent' : 'insights.kpi.words.ratio';
  const text = t(key, { top, bottom });
  return unit !== 'PERCENT' && f.scale !== 1 ? t('insights.kpi.words.scaled', { text, n: num(f.scale) }) : text;
}

export function thresholdWords(th: KpiThresholds | null, direction: KpiDirection, unitSuffix: string): string {
  if (!th || direction === 'NONE') return t('insights.kpi.noThresholds');
  return t(direction === 'UP' ? 'insights.kpi.thresholdsUp' : 'insights.kpi.thresholdsDown', { good: `${signed(th.good)}${unitSuffix}`, warn: `${signed(th.warn)}${unitSuffix}` });
}

/** A change saved for a later day that has not started yet (§13.B3a: the last saved version may start later). */
export const plannedChange = (row: KpiDefinition, today: string) =>
  row.effectiveFrom && row.effectiveFrom > today && row.definitionVersion !== null && row.definitionVersion !== row.versionInForce ? { from: row.effectiveFrom, version: row.definitionVersion } : null;
