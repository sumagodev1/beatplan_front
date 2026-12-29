import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { useSession } from '@/store/session';
import { tenantById, usePlatform } from '@/store/platform';
import { switchTenant } from '@/hooks';
import { bootstrapAuth } from '@/auth';
import { installMapsSession } from '@/features/maps/session';
import { flushSaves } from '@/store/persist';
import { isChunkLoadError } from '@/lib/lazyRetry';

// Make sure the session points at an existing tenant (if any) and its workspace is ready before first paint.
// After a clean start there are no organizations yet: the session stays empty until Super Admin onboards one.
const s = useSession.getState();
if (tenantById(s.tenantId)) switchTenant(s.tenantId, s.userId || undefined);
else {
  const first = usePlatform.getState().tenants[0];
  if (first) switchTenant(first.id);
  else useSession.setState({ tenantId: '', userId: '' });
}

// Debounced local saves are written before the page goes away (reload, navigation, tab close).
window.addEventListener('pagehide', flushSaves);

// Restore this tab's platform / tenant sessions (refresh token in sessionStorage → /auth/me).
installMapsSession();
void bootstrapAuth();

// Dev-only helpers for automated smoke tests: __bp.actAs('MANAGER'), __bp.setTenant('ten_medisure').
if (import.meta.env.DEV) {
  void import('./devtools').then((m) => m.installDevtools());
}

// The entry script runs. If index.html already shows its "could not start" message (the stylesheet did not download),
// the app is not started unstyled: the message with its Try again stays. Otherwise the message is not needed.
document.documentElement.dataset.booted = '';
const bootError = document.getElementById('boot-error');
const styleLost = !!bootError && !bootError.hidden;
if (!styleLost) bootError?.remove();

if (!styleLost) createRoot(document.getElementById('root')!, {
  // A screen chunk that could not be downloaded is shown on the page with "Try again" (ChunkErrorBoundary): it is an
  // expected network condition, not an application error, so it is logged as a warning. Other caught errors are logged
  // as errors with their component stack.
  onCaughtError(error, info) {
    if (isChunkLoadError(error)) console.warn(error.message);
    else console.error(error, info.componentStack);
  },
}).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
