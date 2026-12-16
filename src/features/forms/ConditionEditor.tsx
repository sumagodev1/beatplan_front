/**
 * Conditions editor (PHASE6_CONTRACT §7): a visual JSONLogic builder for the common shape — clauses
 * `{field} {operator} {value}` joined by "all" / "any" — plus a raw JSON view for anything else. Expressions are
 * checked with the engine's `checkLogic` (operator allow-list, size and depth limits) before they are accepted.
 */
import { useEffect, useId, useMemo, useState } from 'react';
import { Code2, ListFilter, Plus, Trash2 } from 'lucide-react';
import { t, type MessageKey } from '@/i18n';
import { Button, IconButton, Input, Segmented, Select, Textarea } from '@/components/ui';
import { checkLogic, type Logic } from './engine';

export interface ConditionVar {
  /** Path read by `var` (field key, `$ctx.actor.id`, …). */
  path: string;
  label: string;
  /** Value kind: decides the operators and the value input. */
  kind: 'text' | 'number' | 'bool' | 'choice' | 'multi' | 'date';
  options?: { value: string; label: string }[];
  /** Option source (`master:<list>`) loaded on demand when `options` is not given. */
  optionSource?: string;
}

/** Loads the options of an option source (the form designer's loader). */
export type ConditionOptionLoader = (source: string) => Promise<{ value: string; label: string }[]>;

/** Field type → condition value kind (number, yes / no, one choice, several choices, date, text). */
export function varKind(type: string): ConditionVar['kind'] {
  if (['number', 'decimal', 'currency', 'rating', 'calculated'].includes(type)) return 'number';
  if (type === 'checkbox') return 'bool';
  if (['dropdown', 'radio'].includes(type)) return 'choice';
  if (type === 'multiselect') return 'multi';
  if (['date', 'datetime'].includes(type)) return 'date';
  return 'text';
}

type Op = '==' | '!=' | '>' | '>=' | '<' | '<=' | 'in' | 'empty' | 'filled';
interface Clause {
  path: string;
  op: Op;
  value: string;
}
interface Model {
  join: 'and' | 'or';
  clauses: Clause[];
}

const OPS_BY_KIND: Record<ConditionVar['kind'], Op[]> = {
  text: ['==', '!=', 'empty', 'filled'],
  number: ['==', '!=', '>', '>=', '<', '<=', 'empty', 'filled'],
  date: ['==', '!=', '>', '>=', '<', '<=', 'empty', 'filled'],
  bool: ['==', '!='],
  choice: ['==', '!=', 'empty', 'filled'],
  multi: ['in', 'empty', 'filled'],
};

function literal(v: string, kind: ConditionVar['kind'] | undefined): unknown {
  if (kind === 'number') return v.trim() === '' ? null : Number(v);
  if (kind === 'bool') return v === 'true';
  return v;
}

/** Clause → JSONLogic. */
function toLogic(c: Clause, kind: ConditionVar['kind'] | undefined): Logic {
  const v = { var: c.path };
  if (c.op === 'empty') return { '!': v };
  if (c.op === 'filled') return { '!!': v };
  if (c.op === 'in') return { in: [c.value, v] };
  return { [c.op]: [v, literal(c.value, kind)] };
}

/** `true` / `{"==":[1,1]}`: the literal "always" some definitions carry (form rules used to start with it). */
export function isAlways(logic: unknown): boolean {
  if (logic === null || logic === undefined || logic === true) return true;
  if (!logic || typeof logic !== 'object' || Array.isArray(logic)) return false;
  const e = Object.entries(logic as Record<string, unknown>);
  if (e.length !== 1) return false;
  const [op, arg] = e[0];
  return (op === '==' || op === '===') && Array.isArray(arg) && arg.length === 2 && arg[0] === arg[1] && (typeof arg[0] === 'number' || typeof arg[0] === 'string' || typeof arg[0] === 'boolean');
}

/** JSONLogic → model, or null when the expression is not of the visual shape (edit it raw). */
export function parseCondition(logic: unknown): Model | null {
  if (isAlways(logic)) return { join: 'and', clauses: [] };
  const one = (n: unknown): Clause | null => {
    if (!n || typeof n !== 'object' || Array.isArray(n)) return null;
    const [op, arg] = Object.entries(n as Record<string, unknown>)[0] ?? [];
    if (Object.keys(n).length !== 1) return null;
    const isVar = (x: unknown): x is { var: string } => !!x && typeof x === 'object' && typeof (x as { var?: unknown }).var === 'string';
    if ((op === '!' || op === '!!') && isVar(arg)) return { path: arg.var, op: op === '!' ? 'empty' : 'filled', value: '' };
    if (op === 'in' && Array.isArray(arg) && arg.length === 2 && typeof arg[0] === 'string' && isVar(arg[1])) return { path: arg[1].var, op: 'in', value: arg[0] };
    if (['==', '!=', '>', '>=', '<', '<='].includes(op as string) && Array.isArray(arg) && arg.length === 2 && isVar(arg[0]) && (arg[1] === null || ['string', 'number', 'boolean'].includes(typeof arg[1])))
      return { path: arg[0].var, op: op as Op, value: arg[1] === null ? '' : String(arg[1]) };
    return null;
  };
  const o = logic as Record<string, unknown>;
  if (o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).length === 1 && (Array.isArray(o.and) || Array.isArray(o.or))) {
    const join = Array.isArray(o.and) ? 'and' : 'or';
    const parts = (o[join] as unknown[]).map(one);
    return parts.every(Boolean) ? { join, clauses: parts as Clause[] } : null;
  }
  const c = one(logic);
  return c ? { join: 'and', clauses: [c] } : null;
}

export function buildCondition(m: Model, vars: ConditionVar[]): Logic | null {
  const kind = (p: string) => vars.find((v) => v.path === p)?.kind;
  const parts = m.clauses.filter((c) => c.path).map((c) => toLogic(c, kind(c.path)));
  if (!parts.length) return null;
  if (parts.length === 1) return parts[0];
  return { [m.join]: parts };
}

/**
 * Plain-language sentence of a condition ("Category is Vehicle and Amount is more than 5000"); null = always. Field
 * and option codes become their labels. A condition outside the builder's shape reads "a custom condition".
 */
export function describeCondition(logic: unknown, vars: ConditionVar[]): string | null {
  const m = parseCondition(logic);
  if (!m) return t('cond.summary.custom');
  if (!m.clauses.length) return null;
  const parts = m.clauses.map((c) => {
    const v = vars.find((x) => x.path === c.path);
    const name = v?.label ?? c.path;
    const op = t(`cond.op.${c.op}` as MessageKey);
    if (c.op === 'empty' || c.op === 'filled') return `${name} ${op}`;
    const value = v?.kind === 'bool' ? (c.value === 'true' ? t('cond.yes') : t('cond.no')) : (v?.options?.find((o) => o.value === c.value)?.label ?? (c.value === '' ? '—' : c.value));
    return `${name} ${op} ${value}`;
  });
  return parts.join(m.join === 'and' ? t('cond.summary.and') : t('cond.summary.or'));
}

const optionCache = new Map<string, Promise<{ value: string; label: string }[]>>();
/** Vars with an option source get their options (loaded once per source). */
function useResolvedVars(vars: ConditionVar[], loadOptions?: ConditionOptionLoader): ConditionVar[] {
  const sources = useMemo(() => [...new Set(vars.filter((v) => !v.options?.length && v.optionSource).map((v) => v.optionSource!))], [vars]);
  const [loaded, setLoaded] = useState<Record<string, { value: string; label: string }[]>>({});
  useEffect(() => {
    if (!loadOptions) return;
    let live = true;
    for (const s of sources) {
      if (!optionCache.has(s)) {
        const p = loadOptions(s);
        optionCache.set(s, p);
        p.catch(() => optionCache.delete(s));
      }
      optionCache.get(s)!.then((rows) => live && setLoaded((x) => ({ ...x, [s]: rows })), () => undefined);
    }
    return () => {
      live = false;
    };
  }, [sources, loadOptions]);
  return useMemo(() => vars.map((v) => (!v.options?.length && v.optionSource && loaded[v.optionSource] ? { ...v, options: loaded[v.optionSource] } : v)), [vars, loaded]);
}

export function ConditionEditor({ value, onChange, vars: rawVars, label, testId, loadOptions, hint }: { value: Logic | null | undefined; onChange: (v: Logic | null) => void; vars: ConditionVar[]; label: string; testId?: string; loadOptions?: ConditionOptionLoader; hint?: string }) {
  const vars = useResolvedVars(rawVars, loadOptions);
  const parsed = useMemo(() => parseCondition(value), [value]);
  const summary = useMemo(() => describeCondition(value, vars), [value, vars]);
  const [mode, setMode] = useState<'visual' | 'raw'>(parsed ? 'visual' : 'raw');
  const [raw, setRaw] = useState(isAlways(value) ? '' : JSON.stringify(value, null, 2));
  const [rawError, setRawError] = useState<string | null>(null);
  const id = useId();
  const model = parsed ?? { join: 'and' as const, clauses: [] };
  const emit = (m: Model) => {
    const l = buildCondition(m, vars);
    setRaw(l ? JSON.stringify(l, null, 2) : '');
    onChange(l);
  };
  const applyRaw = (text: string) => {
    setRaw(text);
    if (!text.trim()) {
      setRawError(null);
      return onChange(null);
    }
    try {
      const l = JSON.parse(text) as Logic;
      const issues = checkLogic(l);
      if (issues.length) {
        const k = `cond.issue.${issues[0].code}` as MessageKey;
        return setRawError(t(k) === k ? issues[0].code : t(k, { operator: String(issues[0].params?.operator ?? '') }));
      }
      setRawError(null);
      onChange(l);
    } catch {
      setRawError(t('cond.invalidJson'));
    }
  };

  return (
    <fieldset className="rounded-md border border-line p-2.5" data-testid={testId}>
      <legend className="px-1 text-[13px] font-medium text-ink-2">{label}</legend>
      <p className="mb-2 text-xs text-ink-2" data-testid={testId ? `${testId}-summary` : undefined}>
        {summary ? t('cond.summary', { text: summary }) : t('cond.always')}
      </p>
      {hint && <p className="-mt-1 mb-2 text-xs text-ink-3">{hint}</p>}
      <div className="mb-2 flex items-center justify-between gap-2">
        {parsed ? (
          <Segmented
            size="sm"
            value={mode}
            onChange={(m) => setMode(m)}
            options={[
              { key: 'visual', label: t('cond.visual'), icon: ListFilter },
              { key: 'raw', label: t('cond.raw'), icon: Code2 },
            ]}
          />
        ) : (
          <span className="text-xs text-ink-3">{t('cond.rawOnly')}</span>
        )}
        {mode === 'visual' && model.clauses.length > 1 && (
          <Select selectSize="sm" aria-label={t('cond.join')} value={model.join} onChange={(j) => emit({ ...model, join: j as 'and' | 'or' })} options={[{ value: 'and', label: t('cond.all') }, { value: 'or', label: t('cond.any') }]} className="w-44" />
        )}
      </div>
      {mode === 'visual' && parsed ? (
        <div className="space-y-2">
          {model.clauses.map((c, i) => {
            const v = vars.find((x) => x.path === c.path);
            const ops = OPS_BY_KIND[v?.kind ?? 'text'];
            const set = (patch: Partial<Clause>) => emit({ ...model, clauses: model.clauses.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
            return (
              <div key={i} className="flex flex-wrap items-center gap-1.5" data-testid={testId ? `${testId}-clause-${i}` : undefined}>
                <Select selectSize="sm" aria-label={t('cond.field')} value={c.path} onChange={(p) => set({ path: p, op: OPS_BY_KIND[vars.find((x) => x.path === p)?.kind ?? 'text'][0], value: '' })} options={vars.map((x) => ({ value: x.path, label: x.label }))} className="min-w-36 flex-1" />
                <Select selectSize="sm" aria-label={t('cond.operator')} value={c.op} onChange={(o) => set({ op: o as Op })} options={ops.map((o) => ({ value: o, label: t(`cond.op.${o}` as MessageKey) }))} className="w-36" />
                {c.op !== 'empty' && c.op !== 'filled' &&
                  (v?.options?.length || v?.kind === 'bool' ? (
                    <Select
                      selectSize="sm"
                      aria-label={t('cond.value')}
                      value={c.value}
                      onChange={(x) => set({ value: x })}
                      placeholder="—"
                      options={v?.kind === 'bool' ? [{ value: 'true', label: t('cond.yes') }, { value: 'false', label: t('cond.no') }] : v!.options!}
                      className="min-w-32 flex-1"
                    />
                  ) : (
                    <Input aria-label={t('cond.value')} type={v?.kind === 'date' ? 'date' : 'text'} inputMode={v?.kind === 'number' ? 'decimal' : undefined} value={c.value} onChange={(e) => set({ value: e.target.value })} className="h-8 min-w-28 flex-1 text-[13px]" data-testid={testId ? `${testId}-value-${i}` : undefined} />
                  ))}
                <IconButton icon={Trash2} size="sm" label={t('cond.remove', { n: i + 1 })} onClick={() => emit({ ...model, clauses: model.clauses.filter((_, j) => j !== i) })} />
              </div>
            );
          })}
          <Button variant="ghost" size="xs" icon={Plus} disabled={!vars.length} onClick={() => emit({ ...model, clauses: [...model.clauses, { path: vars[0]?.path ?? '', op: OPS_BY_KIND[vars[0]?.kind ?? 'text'][0], value: '' }] })} data-testid={testId ? `${testId}-add` : undefined}>
            {t('cond.add')}
          </Button>
        </div>
      ) : (
        <div>
          <label htmlFor={id} className="sr-only">{t('cond.raw')}</label>
          <Textarea id={id} rows={5} className="font-mono text-xs" value={raw} onChange={(e) => applyRaw(e.target.value)} placeholder='{"==": [{"var": "category"}, "VEHICLE"]}' invalid={Boolean(rawError)} data-testid={testId ? `${testId}-raw` : undefined} />
          {rawError ? <p className="mt-1 text-xs text-red-700" role="alert">{rawError}</p> : <p className="mt-1 text-xs text-ink-3">{t('cond.rawHint')}</p>}
        </div>
      )}
    </fieldset>
  );
}
