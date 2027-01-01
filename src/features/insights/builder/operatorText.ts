import { t, type MessageKey } from '@/i18n';
import type { BuilderField, BuilderOperator } from './schemas';

const COMPARES: readonly BuilderOperator[] = ['gt', 'gte', 'lt', 'lte'];
/** Dates and times are compared with "before / after", numbers with "less / more". */
export const operatorText = (op: BuilderOperator, field: Pick<BuilderField, 'type'>) =>
  t(`insights.builder.op.${op}${COMPARES.includes(op) && ['date', 'datetime', 'time'].includes(field.type) ? '.date' : ''}` as MessageKey);
