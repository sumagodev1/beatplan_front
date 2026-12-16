/**
 * Formula builder of a calculated field (UI review M4): `field|number [+ − × ÷] field|number …`, written as
 * JSONLogic (`{"*": [{"var": "qty"}, {"var": "price"}]}`), with a live "= result" line on sample values. Anything the
 * builder cannot show stays editable as JSON under "Advanced". Evaluated left to right, as typed (no precedence:
 * "a + b × c" means "(a + b) × c" — the sentence under the builder says so).
 */
import { orgDayOf } from '@/lib/time';
import { useId, useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { t, type MessageKey } from '@/i18n';
import { Button, Field as FieldBox, IconButton, Input, Select, Textarea } from '@/components/ui';
import { applyLogic, checkLogic, type Logic } from './engine';
import type { ConditionVar } from './ConditionEditor';

export type FormulaOp = '+' | '-' | '*' | '/';
export type Operand = { kind: 'field'; path: string } | { kind: 'number'; value: string };
export interface Formula {
  first: Operand;
  rest: { op: FormulaOp; operand: Operand }[];
}
const OPS: FormulaOp[] = ['+', '-', '*', '/'];
const SYMBOL: Record<FormulaOp, string> = { '+': '+', '-': '−', '*': '×', '/': '÷' };

const operandLogic = (o: Operand): Logic => (o.kind === 'field' ? { var: o.path } : Number(o.value || 0));

/** Formula → JSONLogic (left to right). */
export function formulaToLogic(f: Formula): Logic {
  let acc = operandLogic(f.first);
  for (const { op, operand } of f.rest) {
    const right = operandLogic(operand);
    // a + b + c stays one flat list (the engine sums / multiplies every argument)
    const flat = (op === '+' || op === '*') && acc && typeof acc === 'object' && !Array.isArray(acc) && Object.keys(acc)[0] === op;
    acc = flat ? { [op]: [...(acc as Record<string, unknown[]>)[op], right] } : { [op]: [acc, right] };
  }
  return acc;
}

function toOperand(n: unknown): Operand | null {
  if (typeof n === 'number' && Number.isFinite(n)) return { kind: 'number', value: String(n) };
  if (n && typeof n === 'object' && !Array.isArray(n) && Object.keys(n).length === 1 && typeof (n as { var?: unknown }).var === 'string') return { kind: 'field', path: (n as { var: string }).var };
  return null;
}

/** JSONLogic → formula, or null when it has another shape (edit it as JSON). */
export function logicToFormula(l: unknown): Formula | null {
  const single = toOperand(l);
  if (single) return { first: single, rest: [] };
  if (!l || typeof l !== 'object' || Array.isArray(l) || Object.keys(l).length !== 1) return null;
  const [op, args] = Object.entries(l as Record<string, unknown>)[0];
  if (!OPS.includes(op as FormulaOp) || !Array.isArray(args) || args.length < 2) return null;
  if ((op === '-' || op === '/') && args.length !== 2) return null;
  const left = logicToFormula(args[0]);
  if (!left) return null;
  const rest = [...left.rest];
  for (const a of args.slice(1)) {
    const o = toOperand(a);
    if (!o) return null;
    rest.push({ op: op as FormulaOp, operand: o });
  }
  return { first: left.first, rest };
}

export function FormulaEditor({ value, onChange, vars, testId = 'designer-expression' }: { value: Logic | undefined; onChange: (l: Logic | null) => void; vars: ConditionVar[]; testId?: string }) {
  const numeric = useMemo(() => vars.filter((v) => v.kind === 'number'), [vars]);
  const parsed = useMemo(() => logicToFormula(value), [value]);
  const [advanced, setAdvanced] = useState(!parsed && value !== undefined);
  const [text, setText] = useState(value === undefined ? '' : JSON.stringify(value));
  const [err, setErr] = useState<string | null>(null);
  const [sample, setSample] = useState<Record<string, string>>({});
  const id = useId();
  const f: Formula = parsed ?? { first: { kind: 'number', value: '0' }, rest: [] };
  const emit = (next: Formula) => {
    const l = formulaToLogic(next);
    setText(JSON.stringify(l));
    setErr(null);
    onChange(l);
  };
  const fieldsUsed = [f.first, ...f.rest.map((r) => r.operand)].flatMap((o) => (o.kind === 'field' ? [o.path] : []));
  const result = useMemo(() => {
    if (!parsed) return null;
    const data: Record<string, unknown> = {};
    for (const p of new Set(fieldsUsed)) data[p] = Number(sample[p] ?? '10');
    try {
      // `today` is the organization's calendar day, as on the server (code review H1).
      const r = applyLogic(value, data, { today: orgDayOf() });
      return typeof r === 'number' && Number.isFinite(r) ? String(Math.round(r * 1e6) / 1e6) : '—';
    } catch {
      return '—';
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, sample, parsed]);

  const operandInput = (o: Operand, set: (o: Operand) => void, label: string, tid: string) => (
    <span className="flex items-center gap-1">
      <Select
        selectSize="sm"
        aria-label={label}
        value={o.kind === 'field' ? `f:${o.path}` : 'n'}
        onChange={(v) => set(v === 'n' ? { kind: 'number', value: o.kind === 'number' ? o.value : '0' } : { kind: 'field', path: v.slice(2) })}
        options={[{ value: 'n', label: t('fx.number') }, ...numeric.map((v) => ({ value: `f:${v.path}`, label: v.label }))]}
        className="min-w-32"
        data-testid={tid}
      />
      {o.kind === 'number' && <Input aria-label={t('fx.numberOf', { label })} inputMode="decimal" className="h-8 w-20 text-[13px]" value={o.value} onChange={(e) => set({ kind: 'number', value: e.target.value.replace(/[^0-9.-]/g, '') })} data-testid={`${tid}-n`} />}
    </span>
  );

  return (
    <fieldset className="rounded-md border border-line p-2.5" data-testid={`${testId}-builder`}>
      <legend className="px-1 text-[13px] font-medium text-ink-2">{t('fx.title')}</legend>
      {!advanced ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {operandInput(f.first, (o) => emit({ ...f, first: o }), t('fx.operand', { n: 1 }), `${testId}-op0`)}
            {f.rest.map((r, i) => (
              <span key={i} className="flex flex-wrap items-center gap-1">
                <Select selectSize="sm" aria-label={t('fx.operator', { n: i + 1 })} value={r.op} onChange={(v) => emit({ ...f, rest: f.rest.map((x, j) => (j === i ? { ...x, op: v as FormulaOp } : x)) })} options={OPS.map((o) => ({ value: o, label: `${SYMBOL[o]} ${t(`fx.op.${o}` as MessageKey)}` }))} className="w-32" data-testid={`${testId}-sym${i + 1}`} />
                {operandInput(r.operand, (o) => emit({ ...f, rest: f.rest.map((x, j) => (j === i ? { ...x, operand: o } : x)) }), t('fx.operand', { n: i + 2 }), `${testId}-op${i + 1}`)}
                <IconButton icon={Trash2} size="sm" label={t('fx.remove', { n: i + 2 })} onClick={() => emit({ ...f, rest: f.rest.filter((_, j) => j !== i) })} />
              </span>
            ))}
          </div>
          <Button size="xs" variant="ghost" icon={Plus} disabled={f.rest.length >= 9} onClick={() => emit({ ...f, rest: [...f.rest, { op: '+', operand: numeric[0] ? { kind: 'field', path: numeric[0].path } : { kind: 'number', value: '0' } }] })} data-testid={`${testId}-add`}>
            {t('fx.add')}
          </Button>
          {f.rest.length > 1 && <p className="text-xs text-ink-3">{t('fx.order')}</p>}
          {!numeric.length && <p className="text-xs text-ink-3">{t('fx.noNumbers')}</p>}
          {parsed && (
            <div className="rounded bg-surface-2 p-2 text-xs text-ink-2" data-testid={`${testId}-try`}>
              <p className="mb-1 font-medium">{t('fx.try')}</p>
              <div className="flex flex-wrap items-center gap-2">
                {[...new Set(fieldsUsed)].map((p) => (
                  <label key={p} className="flex items-center gap-1">
                    <span>{numeric.find((v) => v.path === p)?.label ?? p}</span>
                    <Input inputMode="decimal" className="h-7 w-16 text-xs" value={sample[p] ?? '10'} onChange={(e) => setSample((s) => ({ ...s, [p]: e.target.value }))} />
                  </label>
                ))}
                <span className="font-semibold text-ink-1" data-testid={`${testId}-result`}>= {result}</span>
              </div>
            </div>
          )}
        </div>
      ) : (
        <FieldBox label={t('fd.expression')} hint={t('fd.expressionHint', { vars: numeric.map((v) => v.path).slice(0, 4).join(', ') || '—' })} error={err} htmlFor={id}>
          <Textarea
            id={id}
            rows={3}
            className="font-mono text-xs"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              try {
                const l = JSON.parse(e.target.value) as Logic;
                const issues = checkLogic(l);
                if (issues.length) return setErr(t('cond.issue.INVALID_LOGIC'));
                onChange(l);
                setErr(null);
              } catch {
                setErr(t('cond.invalidJson'));
              }
            }}
            data-testid={testId}
          />
        </FieldBox>
      )}
      <button type="button" className="mt-2 text-xs font-medium text-brand-700 hover:underline disabled:text-ink-4" disabled={advanced && !parsed} onClick={() => setAdvanced((a) => !a)} data-testid={`${testId}-advanced`}>
        {advanced ? (parsed ? t('fx.backToBuilder') : t('fx.noBuilder')) : t('fx.advanced')}
      </button>
    </fieldset>
  );
}
