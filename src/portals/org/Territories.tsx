/**
 * Organization → Territories (J.2 #16): the territory tree in the same builder as the reporting tree (lazy outline,
 * chart, drawer, levels, quotas, history, as of). Boundaries and the map editor arrive in Phase 7 (Territory map).
 */
import { Link } from 'react-router';
import { Map as MapIcon, MapPin } from 'lucide-react';
import { t } from '@/i18n';
import { useTerm } from '@/hooks';
import { HierarchyWorkspace } from '@/features/hierarchy/HierarchyWorkspace';
import { TERRITORY_TREE } from '@/features/hierarchy/schemas';

export default function TerritoriesPage() {
  const term = useTerm();
  return (
    <HierarchyWorkspace
      fixedTree={TERRITORY_TREE}
      icon={MapPin}
      title={term.territories}
      description={t('h.territories.subtitle', { territories: term.territories })}
      actions={
        <Link to="/org/territories/map" className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium text-brand-700 ring-1 ring-line hover:bg-mint">
          <MapIcon size={15} aria-hidden /> {t('h.territories.map', { territory: term.territory })}
        </Link>
      }
    />
  );
}
