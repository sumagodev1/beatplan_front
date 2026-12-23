import type { ConditionRow, JsonLogic } from '@/types';
import { applyLogic, truthy as engineTruthy } from '@/generated/form-engine';
import { orgDayOf } from '@/lib/time';

/**
 * JSONLogic for the sample-data screens, evaluated by the generated form engine (src/generated/form-engine — the
 * backend's own package), so conditions behave exactly as on the server and the phone. Invalid logic or an unknown
 * operator evaluates to false instead of throwing (the old screens expect a value).
 */
export function evaluate(logic: unknown, data: Record<string, unknown>): unknown {
  try {
    return applyLogic(logic, data, { today: orgDayOf() });
  } catch {
    return false;
  }
}

export function truthy(logic: JsonLogic | null | undefined, data: Record<string, unknown>): boolean {
  if (!logic) return true;
  return engineTruthy(evaluate(logic, data));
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
