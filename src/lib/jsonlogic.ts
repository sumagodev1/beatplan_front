import type { ConditionRow, JsonLogic } from '@/types';

/**
 * Minimal JSONLogic evaluator supporting the operators the Approval & Rule Engine emits:
 * var, ==, !=, >, >=, <, <=, and, or, !, in.
 */
export function evaluate(logic: unknown, data: Record<string, unknown>): unknown {
  if (logic === null || typeof logic !== 'object' || Array.isArray(logic)) {
    return logic;
  }
  const [op] = Object.keys(logic as object);
  const rawArgs = (logic as Record<string, unknown>)[op];
  const args = Array.isArray(rawArgs) ? rawArgs : [rawArgs];
  const val = (i: number) => evaluate(args[i], data);
  const num = (v: unknown) => (typeof v === 'number' ? v : Number(v));
  switch (op) {
    case 'var': {
      const path = String(args[0] ?? '');
      return path.split('.').reduce<unknown>((acc, k) => (acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[k] : undefined), data);
    }
    case '==':
      // eslint-disable-next-line eqeqeq
      return val(0) == val(1);
    case '!=':
      // eslint-disable-next-line eqeqeq
      return val(0) != val(1);
    case '>':
      return num(val(0)) > num(val(1));
    case '>=':
      return num(val(0)) >= num(val(1));
    case '<':
      return num(val(0)) < num(val(1));
    case '<=':
      return num(val(0)) <= num(val(1));
    case 'and':
      return args.every((a) => !!evaluate(a, data));
    case 'or':
      return args.some((a) => !!evaluate(a, data));
    case '!':
      return !val(0);
    case 'in': {
      const needle = val(0);
      const hay = val(1);
      if (Array.isArray(hay)) return hay.map(String).includes(String(needle));
      if (typeof hay === 'string') return hay.includes(String(needle));
      return false;
    }
    default:
      return false;
  }
}

export function truthy(logic: JsonLogic | null | undefined, data: Record<string, unknown>): boolean {
  if (!logic) return true;
  return !!evaluate(logic, data);
}

function coerce(value: string): string | number {
  const n = Number(value);
  return value.trim() !== '' && !Number.isNaN(n) ? n : value;
}

/** Compile condition-builder rows into JSONLogic. */
export function compileConditions(rows: ConditionRow[], combinator: 'and' | 'or'): JsonLogic | null {
  const valid = rows.filter((r) => r.field && r.value !== '');
  if (valid.length === 0) return null;
  const parts = valid.map((r) => {
    if (r.operator === 'in') {
      return { in: [{ var: r.field }, r.value.split(',').map((s) => s.trim()).filter(Boolean)] };
    }
    return { [r.operator]: [{ var: r.field }, coerce(r.value)] };
  });
  return parts.length === 1 ? parts[0] : { [combinator]: parts };
}

export function describeConditions(rows: ConditionRow[], combinator: 'and' | 'or', labels: Record<string, string> = {}): string {
  const valid = rows.filter((r) => r.field && r.value !== '');
  if (valid.length === 0) return 'Always (default route)';
  const opText: Record<ConditionRow['operator'], string> = { '>': '>', '>=': '≥', '<': '<', '<=': '≤', '==': '=', '!=': '≠', in: 'is one of' };
  return valid.map((r) => `${labels[r.field] ?? r.field} ${opText[r.operator]} ${r.value}`).join(combinator === 'and' ? ' AND ' : ' OR ');
}
