/**
 * Error state of the Phase 8 screens (P8-S6): a 403 from the server is shown as the same permission-denied state the
 * screens show when the user lacks the key locally (it names the permission when the server does); every other error
 * is the shared error state with its retry.
 */
import type { ComponentProps } from 'react';
import { isForbidden } from '@/features/platform/errors';
import { ErrorState as PlatformErrorState } from '@/features/platform/ui';
import { DeniedState } from '@/features/rbac/ui';

export function ErrorState(props: ComponentProps<typeof PlatformErrorState>) {
  if (isForbidden(props.error)) return <DeniedState error={props.error} compact={props.compact} />;
  return <PlatformErrorState {...props} />;
}
