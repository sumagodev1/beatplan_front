/**
 * Manager → Records (PHASE10_CONTRACT §11.8, web review H5): the studio entities whose records the manager may view
 * (`GET /entities` answers only those, with the person's actions). Each opens the same records workspace as the
 * organization portal; the server applies the data scope.
 */
import { Link } from 'react-router';
import { Boxes, ChevronRight } from 'lucide-react';
import { t } from '@/i18n';
import { useAsync } from '@/auth/hooks';
import { Card, EmptyState, PageHeader } from '@/components/ui';
import { ErrorState, LoadingState } from '@/features/platform/ui';
import { recordsApi } from '@/features/studio/api';
import { labelOf } from '@/features/studio/hooks';

export default function ManagerRecordsPage() {
  const list = useAsync(() => recordsApi.entities(), []);
  return (
    <>
      <PageHeader icon={Boxes} title={t('p10.mgrRec.title')} description={t('p10.mgrRec.subtitle')} />
      {list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : list.data.length === 0 ? (
        <EmptyState icon={Boxes} title={t('p10.mgrRec.none')} description={t('p10.mgrRec.noneBody')} />
      ) : (
        <Card padded={false}>
          <ul className="divide-y divide-line" data-testid="mgr-records-list">
            {list.data.map((e) => (
              <li key={e.key}>
                <Link to={`/mgr/records/${encodeURIComponent(e.key)}`} className="flex min-h-11 items-center gap-3 px-4 py-3 text-sm hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-brand-600" data-testid={`mgr-records-${e.key}`}>
                  <Boxes className="h-4 w-4 shrink-0 text-ink-3" aria-hidden />
                  <span className="min-w-0 flex-1 truncate font-medium text-ink-1">{labelOf(e.pluralLabels, e.key)}</span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-ink-3" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
