/**
 * Phase 11 §4, §9 (W5): the standard reports I may open, from `GET /reports` — in the server's order, under the server's
 * group headings, titles and descriptions in my language with the organization's words. Reports from RPT-08 on appear by
 * themselves once the server has them. Search on title, code and description. States: loading, error with Retry, no
 * permission, module off, none to open. A report is opened by a link (keyboard, new tab, back button).
 *
 * §5.4: two more tabs (in the address, `?tab=`) — my saved views, and those shared with me with the system's. With
 * `report.builder.use` the way to the builder stands in the header.
 */
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { ChevronRight, FileBarChart, Wand2 } from 'lucide-react';
import { t } from '@/i18n';
import { useAsync } from '@/auth/hooks';
import { usePerms } from '@/hooks';
import { Button, Card, EmptyState, PageHeader, SearchInput, Tabs } from '@/components/ui';
import type { BuilderApi } from '../builder/api';
import { ViewsList } from '../builder/ViewsList';
import { InsightAnswer } from '../InsightAnswer';
import { reportsApi } from './api';
import type { ReportHead } from './schemas';

export interface ReportsCatalogueProps {
  /** Address of one report in this portal. */
  linkTo: (code: string) => string;
  title: string;
  description?: string;
  api?: Pick<typeof reportsApi, 'list'>;
  /** Address of a saved view in this portal. */
  viewLinkTo: (id: string) => string;
  /** The builder, where this portal has one. */
  builderPath?: string;
  viewsApi?: Pick<BuilderApi, 'views'>;
}
const TABS = ['standard', 'mine', 'shared'] as const;
type Tab = (typeof TABS)[number];

export function ReportsCatalogue({ linkTo, title, description, api = reportsApi, viewLinkTo, builderPath, viewsApi }: ReportsCatalogueProps) {
  const [search, setSearch] = useSearchParams();
  const navigate = useNavigate();
  const mayBuild = usePerms().has('report.builder.use') && Boolean(builderPath);
  const asked = search.get('tab');
  const tab: Tab = (TABS as readonly string[]).includes(asked ?? '') ? (asked as Tab) : 'standard';
  const list = useAsync(() => api.list(), []);
  const [q, setQ] = useState('');
  const groups = useMemo(() => {
    const s = q.trim().toLocaleLowerCase();
    const found = (list.data?.reports ?? []).filter((r) => !s || [r.code, r.title, r.description ?? ''].some((x) => x.toLocaleLowerCase().includes(s)));
    const out = new Map<string, { label: string; reports: ReportHead[] }>();
    for (const r of found) {
      const g = out.get(r.group.code) ?? { label: r.group.label, reports: [] };
      g.reports.push(r);
      out.set(r.group.code, g);
    }
    return [...out.entries()];
  }, [list.data, q]);
  const none = !!list.data && list.data.reports.length === 0;
  return (
    <>
      <PageHeader
        title={title}
        description={description}
        icon={FileBarChart}
        actions={
          mayBuild ? (
            <Button variant="primary" icon={Wand2} onClick={() => void navigate(builderPath!)} data-testid="reports-new">
              {t('insights.views.new')}
            </Button>
          ) : undefined
        }
      />
      <Tabs<Tab>
        className="mb-4"
        value={tab}
        onChange={(k) => setSearch(k === 'standard' ? {} : { tab: k })}
        items={TABS.map((k) => ({ key: k, label: t(`insights.reports.tab.${k}`) }))}
      />
      {tab !== 'standard' && (
        <ViewsList
          key={tab}
          which={tab}
          linkTo={viewLinkTo}
          reportTitles={new Map((list.data?.reports ?? []).map((r) => [r.code, r.title]))}
          api={viewsApi}
          emptyAction={
            tab === 'mine' && mayBuild ? (
              <Link to={builderPath!} className="text-sm font-medium text-brand-700 underline">
                {t('insights.views.new')}
              </Link>
            ) : undefined
          }
        />
      )}
      {tab === 'standard' && (
      <InsightAnswer
        loading={list.loading && !list.data}
        error={list.error}
        empty={none}
        onRetry={list.reload}
        emptyTitle={t('insights.reports.none')}
        emptyHint={t('insights.reports.noneHint')}
        skeleton={<div className="h-48 animate-pulse rounded-2xl bg-mint" aria-hidden />}
      >
        <div className="mb-4">
          <SearchInput value={q} onChange={setQ} placeholder={t('insights.reports.search')} className="w-full sm:w-80" />
        </div>
        {groups.length === 0 ? (
          <EmptyState compact title={t('insights.reports.noMatch')} />
        ) : (
          <div className="space-y-5" data-testid="reports-catalogue">
            {groups.map(([code, g]) => (
              <section key={code} aria-labelledby={`report-group-${code}`}>
                <h2 id={`report-group-${code}`} className="mb-2 text-sm font-semibold text-ink-2">
                  {g.label}
                </h2>
                <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                  {g.reports.map((r) => (
                    <Card key={r.code} className="p-0">
                      <Link
                        to={linkTo(r.code)}
                        className="flex h-full items-start gap-3 rounded-2xl p-4 hover:bg-mint focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none"
                        data-testid={`report-link-${r.code}`}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block font-medium text-ink-1">{r.title}</span>
                          <span className="block text-xs text-ink-3">{r.code}</span>
                          {r.description && <span className="mt-1 block text-xs text-ink-2">{r.description}</span>}
                        </span>
                        <ChevronRight size={16} className="mt-0.5 shrink-0 text-ink-3" aria-hidden />
                      </Link>
                    </Card>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </InsightAnswer>
      )}
    </>
  );
}
