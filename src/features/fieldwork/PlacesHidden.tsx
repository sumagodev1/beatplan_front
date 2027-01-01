/** B6d (P11-B173, P11-B179): the server left places out, because the viewer may not see where this person was. */
import { MapPinOff } from 'lucide-react';
import { t } from '@/i18n';
import { Callout } from '@/components/ui';

export function PlacesHidden({ className }: { className?: string }) {
  return (
    <div className={className} data-testid="places-hidden">
      <Callout tone="info" icon={MapPinOff}>
        {t('p11.place.hidden')}
      </Callout>
    </div>
  );
}
