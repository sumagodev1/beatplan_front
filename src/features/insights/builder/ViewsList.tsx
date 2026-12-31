/**
 * Phase 11 §5.4 (W5): saved views as a list — mine, or those shared with me and the system's. Each opens by a link
 * (keyboard, new tab, Back) and runs with my own access. States: loading, error with Retry, no permission, none.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ChevronRight } from 'lucide-react';
import { useAsync } from '@/auth/hooks';
import { t } from '@/i18n';
import { Card, EmptyState, SearchInput } from '@/components/ui';
import { InsightAnswer } from '../InsightAnswer';
import { useInsightFormat } from '../useInsightFormat';
import { builderApi, type BuilderApi } from './api';
import { ViewBadge } from './ViewActions';

export function ViewsList({ which, linkTo, emptyAction, reportTitles, api = builderApi }: { which: 'mine' | 'shared'; linkTo: (id: string) => string; emptyAction?: ReactNode; reportTitles?: ReadonlyMap<string, string>; api?: Pick<BuilderApi, 'views'> }) {
  const list = useAsync(() => api.views(), []);
  const fmt = useInsightFormat();
  const [q, setQ] = useState('');
  const all = useMemo(() => (list.data ?? []).filter((v) => (which === 'mine' ? v.mine : !v.mine)), [list.data, which]);
  const s = q.trim().toLocaleLowerCase();
  const shown = all.filter((v) => !s || [v.name, v.owner.name].some((x) => x.toLocaleLowerCase().includes(s)));
  return (
    <InsightAnswer loading={list.loading && !list.data} error={list.error} onRetry={list.reload} skeleton={<div className="h-48 animate-pulse rounded-2xl bg-mint" aria-hidden />}>
      {all.length === 0 ? (
        <div data-testid="views-none">
          <EmptyState title={t(which === 'mine' ? 'insights.views.noneMine' : 'insights.views.noneShared')} description={t(which === 'mine' ? 'insights.views.noneMineHint' : 'insights.views.noneSharedHint')} action={emptyAction} />
        </div>
      ) : (
        <div className="space-y-4">
          <SearchInput value={q} onChange={setQ} placeholder={t('insights.views.search')} className="w-full sm:w-80" />
          {shown.length === 0 ? (
            <EmptyState compact title={t('insights.views.noMatch')} />
          ) : (
            <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3" data-testid={`views-${which}`}>
              {shown.map((v) => (
                <li key={v.id}>
                  <Card className="h-full p-0">
                    <Link to={linkTo(v.id)} className="flex h-full items-start gap-3 rounded-2xl p-4 hover:bg-mint focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none" data-testid={`view-link-${v.id}`}>
                      <span className="min-w-0 flex-1 space-y-1">
                        <span className="block font-medium break-words text-ink-1">{v.name}</span>
                        <span className="block text-xs text-ink-2">{v.source === 'STANDARD' ? (reportTitles?.get(v.report ?? '') ?? v.report) : t('insights.views.ofBuilder')}</span>
                        <span className="flex flex-wrap items-center gap-2 text-xs text-ink-3">
                          <ViewBadge view={v} />
                          {!v.system && <span>{t('insights.views.changedOn', { date: fmt.date(v.updatedAt) })}</span>}
                        </span>
                      </span>
                      <ChevronRight size={16} className="mt-0.5 shrink-0 text-ink-3" aria-hidden />
                    </Link>
                  </Card>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </InsightAnswer>
  );
}
