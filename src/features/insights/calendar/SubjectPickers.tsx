/**
 * Phase 11 W7: the three pickers of whose calendar or map (B9 PLACE_KINDS): a reporting unit, a territory, a person. One
 * at a time; each choice from the URL is checked by its picker first (useLayerSubject).
 */
import { t } from '@/i18n';
import { insightsApi } from '../api';
import { FilterPicker } from '../FilterPicker';
import type { FilterKind } from '../types';
import type { SubjectParam, useLayerSubject } from './useLayerSubject';

const PICKERS: readonly { param: SubjectParam; kind: FilterKind; label: 'insights.filters.node' | 'insights.filters.territory' | 'insights.filters.employee'; id: string }[] = [
  { param: 'nodeId', kind: 'NODE', label: 'insights.filters.node', id: 'node' },
  { param: 'territoryNodeId', kind: 'TERRITORY_NODE', label: 'insights.filters.territory', id: 'territory' },
  { param: 'userId', kind: 'EMPLOYEE', label: 'insights.filters.employee', id: 'person' },
];

export function SubjectPickers({ screen, prefix, subject }: { screen: 'CALENDAR' | 'MAP'; prefix: string; subject: ReturnType<typeof useLayerSubject> }) {
  return (
    <>
      {PICKERS.map((p) => (
        <FilterPicker
          key={p.param}
          id={`${prefix}-${p.id}`}
          className="w-56"
          label={t(p.label)}
          for={screen}
          kind={p.kind}
          value={subject[p.param]}
          onChange={(id) => subject.choose(p.param, id)}
          onChecked={(c) => subject.onChecked(p.param, c)}
          fetchOptions={insightsApi.filterOptions}
        />
      ))}
    </>
  );
}
