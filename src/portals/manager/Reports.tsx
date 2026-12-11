import { useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { FileBarChart, Lock } from 'lucide-react';
import { REPORT_CATALOG } from '@/data/reports';
import { SCOPE_META } from '@/lib/rbac';
import { cn } from '@/lib/utils';
import { useMe, usePerms, useScope, useTenant } from '@/hooks';
import { EmptyState, PageHeader, Panel, Select } from '@/components/ui';
import { ReportRunner } from '@/features/insights/ReportRunner';
import { TEAM_REPORT_IDS } from '@/features/insights/presets';

export default function TeamReportsPage() {
  const perms = usePerms();
  const scope = useScope();
  const me = useMe();
  const tenant = useTenant();
  const [params, setParams] = useSearchParams();

  // Team-relevant standard reports: every per-employee core report plus the industry reports of this tenant's blueprint.
  const reports = useMemo(
    () => REPORT_CATALOG.filter((r) => TEAM_REPORT_IDS.includes(r.id) || (r.kind === 'INDUSTRY' && !!tenant.blueprintCode && r.blueprints?.includes(tenant.blueprintCode))),
    [tenant.blueprintCode],
  );
  const teamIds = useMemo(() => {
    const s = new Set(scope.employeeIds);
    s.delete(me.id);
    return s;
  }, [scope.employeeIds, me.id]);
  const groups = useMemo(() => {
    const m = new Map<string, typeof reports>();
    for (const r of reports) m.set(r.category, [...(m.get(r.category) ?? []), r]);
    return [...m.entries()];
  }, [reports]);

  const active = reports.find((r) => r.id === params.get('report')) ?? reports[0];

  if (!perms.has('report.standard.view')) {
    return (
      <>
        <PageHeader title="Team reports" icon={FileBarChart} />
        <EmptyState icon={Lock} title="Reports are not available for your role" description="Your role needs the “Standard reports” permission (report.standard.view)." />
      </>
    );
  }

  return (
    <>
      <PageHeader title="Team reports" icon={FileBarChart} description={`${reports.length} standard reports, limited to your ${SCOPE_META[scope.scope].label.toLowerCase()} scope (${teamIds.size} people).`} />
      <div className="mb-4 lg:hidden">
        <Select
          value={active.id}
          onChange={(id) => setParams({ report: id })}
          options={reports.map((r) => ({ value: r.id, label: `${r.id} · ${r.name}` }))}
          aria-label="Choose report"
        />
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
        <Panel className="hidden self-start lg:block" bodyClassName="max-h-[calc(100vh-180px)] overflow-y-auto py-1">
          {groups.map(([cat, list]) => (
            <div key={cat} className="py-1">
              <div className="px-3 pt-1.5 pb-1 text-[11px] font-medium tracking-wide text-ink-3 uppercase">
                {cat} <span className="text-ink-4">· {list.length}</span>
              </div>
              {list.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setParams({ report: r.id })}
                  className={cn('flex w-full items-start gap-2 px-3 py-1.5 text-left text-[13px] hover:bg-slate-50', r.id === active.id && 'bg-brand-50 text-brand-800 hover:bg-brand-50')}
                  aria-current={r.id === active.id ? 'page' : undefined}
                >
                  <span className="w-12 shrink-0 font-mono text-[11px] text-ink-3">{r.id}</span>
                  <span className="min-w-0 flex-1 leading-snug">{r.name}</span>
                </button>
              ))}
            </div>
          ))}
        </Panel>
        <div className="min-w-0">
          <ReportRunner key={active.id} report={active} portal="MANAGER" header={false} scopeIds={teamIds} />
        </div>
      </div>
    </>
  );
}
