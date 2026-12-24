/** Review of 9e7203e: the data scope names and descriptions come from the message catalogue, not from code. */
import { describe, expect, it } from 'vitest';
import { t, type MessageKey } from '@/i18n';
import { scopeMeta } from './rbac';
import type { DataScope } from '@/types';

describe('scopeMeta', () => {
  it('names and describes every scope with the catalogue texts', () => {
    for (const s of ['OWN', 'REPORTING_SUBTREE', 'TERRITORY_SUBTREE', 'ORG'] as DataScope[]) {
      expect(scopeMeta(s)).toEqual({ label: t(`rbac.scope.${s}` as MessageKey), description: t(`rbac.scope.${s}.hint` as MessageKey) });
      expect(scopeMeta(s).label).not.toBe(`rbac.scope.${s}`);
    }
  });
});
