/**
 * Phase 11 §5.4 (W5): a saved view, `/org/reports/saved/:viewId` and `/mgr/reports/saved/:viewId` — run on the server
 * with my own access, scope and language. A view of a standard report opens as that report's page with its filters (the
 * same tools as there); one whose filters name something outside my access shows the note and no rows.
 *
 * Actions follow the server's `canEdit` / `canShare`; "Change in the builder" needs `report.builder.use`. A file
 * (`report.export.run`) holds the view as it is saved. States: loading, not found (private, unshared, deleted or about
 * something I may not open: 404, all alike), no permission, busy, too slow, error with Retry.
 */
import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { EyeOff, FileDown, FileQuestion, Pencil, Table2 } from 'lucide-react';
import { ApiError } from '@/api';
import { useAsyncFor } from '@/auth/hooks';
import { usePerms } from '@/hooks';
import { t } from '@/i18n';
import { Button, EmptyState, PageHeader } from '@/components/ui';
import { FileExportDialog } from '../exports/FileExportDialog';
import { InsightAnswer } from '../InsightAnswer';
import { Outdated, useAnswer } from '../useAnswer';
import { builderApi, type BuilderApi } from './api';
import { BuilderAnswer } from './BuilderPage';
import { queryOfView } from './model';
import { ResultView } from './ResultView';
import type { SavedView } from './schemas';
import { searchOfStandardView } from './standardView';
import { ViewActions } from './ViewActions';

export interface SavedViewPageProps {
  id: string;
  /** Root of the reports in this portal, e.g. `/org/reports`. */
  base: string;
  /** Only the organization portal has the builder. */
  builder: boolean;
  exportsPath: string;
  api?: BuilderApi;
}

export function SavedViewPage({ id, base, builder, exportsPath, api = builderApi }: SavedViewPageProps) {
  const view = useAsyncFor(id, () => api.view(id));
  const [changed, setChanged] = useState<SavedView | null>(null);
  // my own change is shown at once; what is read later and newer than that counts again
  const v = changed?.id === id && !(view.data && view.data.version > changed.version) ? { ...changed, query: view.data?.query, withheld: view.data?.withheld ?? false } : view.data;
  const back = { label: t('insights.reports.title'), to: base };
  if (view.error instanceof ApiError && view.error.code === 'NOT_FOUND')
    return (
      <>
        <PageHeader icon={Table2} title={t('insights.views.one')} breadcrumbs={[back, { label: t('insights.views.one') }]} />
        <EmptyState
          icon={FileQuestion}
          title={t('insights.views.notFound')}
          description={t('insights.views.notFoundHint')}
          action={
            <Link to={base} className="text-sm font-medium text-brand-700 underline">
              {t('insights.reports.back', { list: back.label })}
            </Link>
          }
        />
      </>
    );
  if (v?.source === 'STANDARD' && v.report && !v.withheld) return <Navigate replace to={`${base}/view/${encodeURIComponent(v.report)}?${searchOfStandardView(v.query, v.id)}`} />;
  return (
    <InsightAnswer loading={view.loading && !v} error={v ? null : view.error} onRetry={view.reload} skeleton={<div className="h-64 animate-pulse rounded-2xl bg-mint" aria-hidden />}>
      {v && <Shown key={v.id} v={v} base={base} builder={builder} exportsPath={exportsPath} api={api} back={back} onView={setChanged} onStale={view.reload} />}
    </InsightAnswer>
  );
}

function Shown({ v, base, builder, exportsPath, api, back, onView, onStale }: { v: SavedView; base: string; builder: boolean; exportsPath: string; api: BuilderApi; back: { label: string; to: string }; onView: (v: SavedView) => void; onStale: () => void }) {
  const perms = usePerms();
  const navigate = useNavigate();
  const [at, setAt] = useState<{ page: number; pageSize: 25 | 50 | 100 }>({ page: 1, pageSize: 50 });
  const [file, setFile] = useState(false);
  // another question from somebody else (found out by a 409): the rows on screen are outdated at once, from page 1 again
  const [round, setRound] = useState(0);
  const res = useAnswer(() => api.runView(v.id, at.page, at.pageSize), JSON.stringify([v.id, at, round]));
  const a = res.data?.builder ?? null;
  const restricted = Boolean(res.data?.restricted);
  const mayBuild = builder && perms.has('report.builder.use') && v.source === 'BUILDER';
  return (
    <>
      <PageHeader
        icon={Table2}
        title={v.name}
        breadcrumbs={[back, { label: v.name }]}
        actions={
          <div className="flex flex-wrap items-center gap-2" data-testid="view-actions">
            {perms.has('report.export.run') && res.data && !restricted && (
              <Button size="sm" variant="secondary" icon={FileDown} onClick={() => setFile(true)} data-testid="view-export">
                {t('insights.export.dialog.open')}
              </Button>
            )}
            {mayBuild && (
              <Button size="sm" variant="secondary" icon={Pencil} onClick={() => void navigate(`/org/reports/builder?view=${encodeURIComponent(v.id)}`)} data-testid="view-build">
                {t('insights.views.change')}
              </Button>
            )}
            <ViewActions
              view={v}
              api={api}
              onStale={() => {
                onStale();
                setRound((n) => n + 1);
                setAt((x) => ({ ...x, page: 1 }));
              }}
              onView={(x) => {
                if (x.id === v.id) onView(x);
                else void navigate(`${base}/saved/${encodeURIComponent(x.id)}`);
              }}
              onDeleted={() => void navigate(`${base}?tab=${v.mine ? 'mine' : 'shared'}`)}
            />
          </div>
        }
      />
      <BuilderAnswer res={res} reload={res.reload}>
        {restricted ? (
          <div data-testid="builder-restricted">
            <EmptyState icon={EyeOff} title={t('insights.views.restricted')} description={t('insights.views.restrictedHint')} />
          </div>
        ) : (
          a && (
            <Outdated stale={res.stale}>
              <ResultView result={a} title={v.name} chart={queryOfView(v.query)?.chart} withheld={v.withheld} onPage={(page) => setAt({ ...at, page })} onPageSize={(pageSize) => setAt({ page: 1, pageSize })} />
            </Outdated>
          )
        )}
      </BuilderAnswer>
      {file && <FileExportDialog open onClose={() => setFile(false)} name={v.name} subject={{ source: { view: v.id } }} filterWords={null} rows={a?.total ?? null} exportsPath={exportsPath} />}
    </>
  );
}
