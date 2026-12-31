/**
 * The map of every web screen. It picks who draws it: Google Maps when there is a key (lib/googleMaps.ts) and Google accepted
 * it, else the simulated map. Without a key nothing is asked from Google. When Google does not answer or refuses
 * the key, the simulated map takes over and says so.
 */
import { cn } from '@/lib/utils';
import { t } from '@/i18n';
import { useGoogleMapsStatus } from '@/lib/googleMaps';
import { GoogleMap } from './GoogleMap';
import { SketchMap } from './SketchMap';
import type { MapProvider, MapViewProps } from './types';

const simulated = (note: () => string): MapProvider => ({ id: 'simulated', render: (p) => <SketchMap {...p} note={note()} /> });
const PROVIDERS = {
  ready: { id: 'google', render: (p) => <GoogleMap {...p} /> },
  off: simulated(() => t('map.provider')),
  failed: simulated(() => t('map.googleFailed')),
} satisfies Record<string, MapProvider>;

export function MapView(props: MapViewProps) {
  const google = useGoogleMapsStatus(true);
  if (google === 'loading')
    return (
      <div role="status" className={cn('grid place-items-center rounded-xl border border-line bg-slate-100 text-sm text-ink-2', props.className)} style={{ height: props.height ?? 420 }}>
        {t('map.loading')}
      </div>
    );
  return PROVIDERS[google].render(props);
}
