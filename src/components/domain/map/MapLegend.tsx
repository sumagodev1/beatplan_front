import { t } from '@/i18n';
import { MAP_VARS } from './types';

export type LegendItem = { key: string; label: string; color: string; shape: 'area' | 'dashed' | 'dotted' | 'ring' | 'dot' | 'stop' };
/** Swatches explaining the map's feature kinds by shape / pattern and colour (pass as `legend`). */
export function MapLegend({ items, testId = 'map-legend' }: { items: LegendItem[]; testId?: string }) {
  return (
    <ul className="flex flex-wrap gap-x-3 gap-y-1" aria-label={t('map.legend')} data-testid={testId} style={MAP_VARS}>
      {items.map((i) => (
        <li key={i.key} className="flex items-center gap-1.5 text-ink-2">
          <svg width="18" height="14" viewBox="0 0 18 14" aria-hidden>
            {i.shape === 'dot' ? (
              <circle cx="9" cy="7" r="3.5" style={{ fill: i.color }} />
            ) : i.shape === 'stop' ? (
              <circle cx="9" cy="7" r="5.5" style={{ fill: i.color, stroke: 'white' }} strokeWidth={1} />
            ) : i.shape === 'ring' ? (
              <circle cx="9" cy="7" r="5.5" style={{ fill: i.color, fillOpacity: 0.12, stroke: i.color }} strokeWidth={1.5} />
            ) : (
              <rect x="1.5" y="1.5" width="15" height="11" rx="1.5" style={{ fill: i.color, fillOpacity: i.shape === 'area' ? 0.25 : 0.08, stroke: i.color }} strokeWidth={i.shape === 'area' ? 2 : 1.5} strokeDasharray={i.shape === 'dashed' ? '4 2.5' : i.shape === 'dotted' ? '1.5 2' : undefined} />
            )}
          </svg>
          {i.label}
        </li>
      ))}
    </ul>
  );
}
