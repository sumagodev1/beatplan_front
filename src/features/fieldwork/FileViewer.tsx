/**
 * Review UI L5: selfies, receipts and visit evidence open in a dialog on the page (Esc closes it) instead of a new
 * tab. The server records every download ticket, and the dialog says so.
 */
import { useState, type ReactNode } from 'react';
import { ExternalLink } from 'lucide-react';
import { t } from '@/i18n';
import { Dialog, Spinner } from '@/components/ui';
import { toast } from '@/store/toast';
import { errorMessage } from '@/features/platform/errors';
import { filesApi } from './api';

interface Viewing {
  title: string;
  url: string | null;
  broken: boolean;
  /** This copy of the photo is without the place it was taken (I may not see exact places). */
  noPlace?: boolean;
}

/** `[open(fileId, title), element]` — render `element` once in the screen. */
export function useFileViewer(): [(fileId: string, title: string) => Promise<void>, ReactNode] {
  const [v, setV] = useState<Viewing | null>(null);
  const open = async (fileId: string, title: string) => {
    setV({ title, url: null, broken: false });
    try {
      const ticket = await filesApi.download(fileId);
      setV({ title, url: ticket.url, broken: false, noPlace: ticket.positionRemoved });
    } catch (e) {
      setV(null);
      toast.failed(e, errorMessage(e));
    }
  };
  const element = v ? (
    <Dialog open onClose={() => setV(null)} title={v.title} description={t('p9.file.audited')} size="lg">
      <div className="flex min-h-48 items-center justify-center" data-testid="p9-file-viewer">
        {!v.url ? (
          <Spinner />
        ) : v.broken ? (
          <p className="text-sm text-ink-2">{t('p9.file.noPreview')}</p>
        ) : (
          <img src={v.url} alt={v.title} className="max-h-[70vh] max-w-full rounded-md object-contain" onError={() => setV({ ...v, broken: true })} />
        )}
      </div>
      {v.noPlace && (
        <p className="mt-3 text-sm text-ink-2" data-testid="p9-file-no-place">
          {t('p11.file.noPlace')}
        </p>
      )}
      {v.url && (
        <p className="mt-3 text-right text-sm">
          <a href={v.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-brand-700 hover:underline">
            {t('p9.file.openNewTab')} <ExternalLink size={14} aria-hidden />
          </a>
        </p>
      )}
    </Dialog>
  ) : null;
  return [open, element];
}
