/**
 * Super Admin → Blueprint Studio shell (Phase 3): the industry templates organizations are onboarded from, read from
 * GET /platform/templates. Read-only here — the full studio (editing, versions, publishing) is Phase 13.
 */
import { Link } from 'react-router';
import { Layers } from 'lucide-react';
import { useAsync } from '@/auth/hooks';
import { t } from '@/i18n';
import { fmtDate } from '@/lib/time';
import { Badge, Callout, Card, EmptyState, PageHeader, SearchInput } from '@/components/ui';
import { platformApi } from '@/features/platform/api';
import type { TemplateRow } from '@/features/platform/schemas';
import { Async, useUrlText } from '@/features/platform/ui';

export default function BlueprintsPage() {
  const list = useAsync(() => platformApi.templates(), []);
  const [search, setSearch, q] = useUrlText('q');
  const match = (b: TemplateRow) => !q || `${b.key} ${b.name} ${b.industry ?? ''} ${b.description ?? ''}`.toLowerCase().includes(q.toLowerCase());
  return (
    <>
      <PageHeader title={t('sa.bp.title')} icon={Layers} description={t('sa.bp.description')} actions={<SearchInput value={search} onChange={setSearch} placeholder={t('sa.bp.search')} className="w-56" />} />
      <Callout tone="info" className="mb-4" title={t('sa.bp.phaseTitle')}>
        <span data-testid="bp-phase13">{t('sa.bp.phaseBody')}</span>
      </Callout>
      <Async state={list} isEmpty={(r) => r.length === 0} empty={<EmptyState icon={Layers} title={t('sa.bp.empty')} />}>
        {(rows) => {
          const shown = rows.filter(match);
          if (shown.length === 0) return <EmptyState icon={Layers} title={t('sa.bp.noMatch')} compact />;
          return (
            <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3" aria-label={t('sa.bp.list')}>
              {shown.map((b) => (
                <li key={b.key}>
                  <Card className="h-full">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <Link to={`/sa/blueprints/${encodeURIComponent(b.key)}`} className="font-semibold text-brand-700 hover:underline">
                          {b.name}
                        </Link>
                        <div className="font-mono text-xs text-ink-3">{b.key}</div>
                      </div>
                      <span className="flex shrink-0 gap-1">
                        <Badge tone="neutral">{t('sa.bp.version', { v: b.version })}</Badge>
                        {b.isActive ? <Badge tone="green">{t('p.active')}</Badge> : <Badge tone="neutral">{t('p.inactive')}</Badge>}
                      </span>
                    </div>
                    {b.description && <p className="mt-2 text-[13px] text-ink-2">{b.description}</p>}
                    <dl className="mt-3 grid grid-cols-4 gap-2 text-center text-xs">
                      {(['terminology', 'masters', 'workflows', 'roles'] as const).map((k) => (
                        <div key={k} className="rounded-md bg-slate-50 px-1 py-1.5">
                          <dt className="text-ink-3">{t(`sa.bp.${k}`)}</dt>
                          <dd className="text-sm font-semibold tabular-nums">{b.summary[k]}</dd>
                        </div>
                      ))}
                    </dl>
                    <p className="mt-3 text-xs text-ink-3">
                      {b.industry ? `${b.industry} · ` : ''}
                      {t('sa.bp.updated', { date: fmtDate(b.updatedAt) })}
                    </p>
                  </Card>
                </li>
              ))}
            </ul>
          );
        }}
      </Async>
    </>
  );
}
