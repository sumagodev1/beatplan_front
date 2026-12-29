/** Phase 11 §13.B7b 4: why an export ended (or runs once more), in words; an unknown reason gets a general text. */
import { hasMessage, t, type MessageKey } from '@/i18n';
import type { ExportJob } from './schemas';

export function reasonText(j: Pick<ExportJob, 'status' | 'reason'>): string {
  const r = j.reason ?? '';
  // A job that runs a second time because the scope changed shows SCOPE_CHANGED while it waits or runs.
  if (r === 'SCOPE_CHANGED' && (j.status === 'QUEUED' || j.status === 'RUNNING')) return t('insights.export.reason.SCOPE_CHANGED.running');
  const key = `insights.export.reason.${r}`;
  return r && hasMessage(key) ? t(key as MessageKey) : t('insights.export.reason.unknown');
}
