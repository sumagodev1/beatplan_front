/**
 * Phase 11 W6 (KPI half): /org/settings/kpis — §3.4, §9 and §13.B3a. Every KPI of the organization with how it is
 * counted in plain words, unit, direction, colour limits, order, state and the target types that use it; edit, add own
 * KPIs (limit from the server), version history. KPIs the upgrade could not translate are switched off and stand out
 * with the target types they affect; a switched-off weighted score shows its weights and that switching it on is the
 * organization's decision. Permission and module are checked by the route (`org-kpis`); the API's own 403 wins too.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { AlertTriangle, CalendarClock, History, Pencil, Plus, Sigma } from 'lucide-react';
import { invalidateStudio } from '@/features/studio/hooks';
import { t, getLocale } from '@/i18n';
import { Badge, Button, Callout, DataTable, EmptyState, PageHeader, type Column } from '@/components/ui';
import { useAsync } from '@/auth/hooks';
import { orgDayOf } from '@/lib/time';
import { toast } from '@/store/toast';
import { pickLabel } from '@/features/platform/errors';
import { ErrorState, LoadingState } from '@/features/platform/ui';
import { useOrgFormat } from '@/features/orgcore/ui';
import { masterOptionsApi } from '@/features/studio/api';
import { kpiDefinitionsApi } from './api';
import type { KpiDefinition } from './schemas';
import { formulaWords, measureNamer, plannedChange, ruleOfRow, rulesForRow, thresholdWords, versionsKeyOf, type KpiPlanned, type KpiRule } from './kpiModel';
import type { KpiNames } from './kpiErrors';
import { KpiEditor } from './KpiEditor';
import { KpiHistory } from './KpiHistory';

const share = (w: number) => new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 4 }).format(w);

export default function KpiSettings() {
  const fmt = useOrgFormat();
  const today = orgDayOf();
  const list = useAsync(() => kpiDefinitionsApi.list(), []);
  const catalogue = useAsync(() => kpiDefinitionsApi.measures(), []);
  const types = useAsync(() => masterOptionsApi.values('target_type'), []);
  const [editing, setEditing] = useState<KpiDefinition | 'new' | null>(null);
  const [history, setHistory] = useState<KpiDefinition | null>(null);

  const rows = useMemo(() => [...(list.data ?? [])].sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code)), [list.data]);
  // The row carries the last saved rule, which may start later: for a KPI with a planned change today's rule and every
  // planned change come from its versions (review of e427812, MUST 4).
  const plannedRows = useMemo(() => rows.filter((r) => plannedChange(r, today)), [rows, today]);
  const plannedKey = plannedRows.map(versionsKeyOf).join(',');
  // Keyed by code and row version: after a save the versions of the row before it are never used (review of 1287b86).
  const versions = useAsync(
    plannedRows.length ? () => Promise.all(plannedRows.map(async (r) => [versionsKeyOf(r), await kpiDefinitionsApi.versions(r.code)] as const)).then((e) => new Map(e)) : null,
    [plannedKey],
  );
  const names: KpiNames = useMemo(() => {
    const byCode = new Map(rows.map((r) => [r.code, r]));
    const typeLabels = new Map((types.data?.values ?? []).map((v) => [v.code, v.labels]));
    const locale = getLocale();
    return {
      measure: measureNamer(catalogue.data),
      kpi: (code) => {
        const r = byCode.get(code);
        return r ? pickLabel(r.labels, locale, code) : code;
      },
      targetType: (code) => pickLabel(typeLabels.get(code), locale, code),
      date: (day) => fmt.date(day),
    };
  }, [rows, catalogue.data, types.data, fmt]);

  const reload = () => {
    list.reload();
    catalogue.reload();
  };
  const saved = (_row: KpiDefinition, created: boolean) => {
    invalidateStudio(); // direction and colour limits are also used by the target pages
    toast.success(t(created ? 'insights.kpi.created' : 'insights.kpi.saved'));
    setEditing(null);
    reload();
  };

  const header = (actions?: ReactNode) => (
    <PageHeader
      icon={Sigma}
      title={t('insights.nav.kpis')}
      description={t('insights.kpi.subtitle')}
      breadcrumbs={[{ label: t('insights.kpi.breadSettings'), to: '/org/settings' }, { label: t('insights.nav.kpis') }]}
      actions={actions}
    />
  );
  if (list.error && !list.data)
    return (
      <>
        {header()}
        <ErrorState error={list.error} onRetry={reload} />
      </>
    );
  if (!list.data)
    return (
      <>
        {header()}
        <LoadingState label={t('insights.kpi.loading')} />
      </>
    );

  const limits = catalogue.data?.limits;
  const full = !!limits && limits.ownKpis >= limits.maxOwnKpis;
  const needs = rows.filter((r) => r.needsDefinition);
  const offMixes = rows.filter((r) => !r.active && r.standard && r.formula?.kind === 'COMPOSITE');
  const unitSuffix = (r: KpiDefinition) => (r.unit === 'PERCENT' ? t('insights.kpi.percentSuffix') : '');
  /** Today's rule and the planned changes; null while the versions of a KPI with a planned change are not loaded. */
  const rulesFor = (r: KpiDefinition): { inForce: KpiRule; planned: KpiPlanned[] } | null => rulesForRow(r, versions.data, today);

  const columns: Column<KpiDefinition>[] = [
    {
      key: 'name',
      header: t('insights.kpi.col.name'),
      sortValue: (r) => names.kpi(r.code),
      cell: (r) => {
        const planned = plannedChange(r, today);
        return (
          <div className="min-w-40">
            <div className="font-medium text-ink-1">{names.kpi(r.code)}</div>
            <div className="font-mono text-xs text-ink-3">{r.code}</div>
            <div className="mt-1 flex flex-wrap gap-1">
              <Badge tone={r.standard ? 'neutral' : 'blue'}>{t(r.standard ? 'insights.kpi.standard' : 'insights.kpi.own')}</Badge>
              {r.needsDefinition && (
                <Badge tone="red" icon={<AlertTriangle size={12} aria-hidden />}>
                  {t('insights.kpi.needsDefinition')}
                </Badge>
              )}
              {planned && (
                <Badge tone="blue" icon={<CalendarClock size={12} aria-hidden />}>
                  {t('insights.kpi.plannedFrom', { date: names.date(planned.from) })}
                </Badge>
              )}
            </div>
          </div>
        );
      },
    },
    {
      key: 'how',
      header: t('insights.kpi.col.how'),
      sortable: false,
      cell: (r) => {
        const rules = rulesFor(r);
        if (!rules) return <span className="text-xs text-ink-3">{t('insights.kpi.planned.loading')}</span>;
        return (
          <div className="text-[13px] text-ink-2">
            <span>{formulaWords(rules.inForce.formula, r.unit, names.measure, names.kpi)}</span>
            {rules.planned.map((p) => (
              <span key={p.version} className="mt-1 block text-xs text-blue-800" data-testid={`kpi-from-${r.code}-${p.version}`}>
                {t('insights.kpi.planned.listFrom', { date: names.date(p.from), how: formulaWords(p.rule.formula, r.unit, names.measure, names.kpi) })}
              </span>
            ))}
          </div>
        );
      },
    },
    { key: 'unit', header: t('insights.kpi.col.unit'), hideBelow: 'md', sortValue: (r) => r.unit, cell: (r) => t(`insights.kpi.unit.${r.unit as 'COUNT'}`) },
    {
      key: 'direction',
      header: t('insights.kpi.col.direction'),
      hideBelow: 'lg',
      sortValue: (r) => r.direction,
      cell: (r) => t(`insights.kpi.direction.${(rulesFor(r)?.inForce ?? ruleOfRow(r)).direction}`),
    },
    {
      key: 'thresholds',
      header: t('insights.kpi.col.thresholds'),
      hideBelow: 'lg',
      sortable: false,
      cell: (r) => {
        const rule = rulesFor(r)?.inForce;
        return rule ? <span className="text-xs text-ink-2">{thresholdWords(rule.thresholds, rule.direction, unitSuffix(r))}</span> : null;
      },
    },
    { key: 'sortOrder', header: t('insights.kpi.col.order'), hideBelow: 'md', align: 'right', sortValue: (r) => r.sortOrder, cell: (r) => r.sortOrder },
    {
      key: 'active',
      header: t('insights.kpi.col.state'),
      sortValue: (r) => (r.active ? 1 : 0),
      cell: (r) => <Badge tone={r.active ? 'green' : 'neutral'}>{t(r.active ? 'insights.kpi.on' : 'insights.kpi.off')}</Badge>,
    },
    {
      key: 'targetTypes',
      header: t('insights.kpi.col.targetTypes'),
      hideBelow: 'md',
      sortValue: (r) => r.targetTypes.length,
      cell: (r) => <span className="text-xs text-ink-2">{r.targetTypes.length ? r.targetTypes.map(names.targetType).join(', ') : t('insights.kpi.noTargetTypes')}</span>,
    },
    {
      key: 'actions',
      header: '',
      sortable: false,
      align: 'right',
      cell: (r) => (
        <div className="flex justify-end gap-1">
          <Button
            size="xs"
            variant="ghost"
            icon={Pencil}
            loading={!rulesFor(r) && versions.loading}
            disabled={!rulesFor(r)}
            onClick={() => setEditing(r)}
            aria-label={t('insights.kpi.editOf', { name: names.kpi(r.code) })}
            data-testid={`kpi-edit-${r.code}`}
          >
            {t('insights.kpi.edit')}
          </Button>
          <Button size="xs" variant="ghost" icon={History} onClick={() => setHistory(r)} aria-label={t('insights.kpi.historyOf', { name: names.kpi(r.code) })} data-testid={`kpi-history-${r.code}`}>
            {t('insights.kpi.history')}
          </Button>
        </div>
      ),
    },
  ];

  return (
    <>
      {header(
        <div className="flex flex-wrap items-center gap-2">
          {limits && (
            <span className="text-xs text-ink-3" data-testid="kpi-own-count">
              {t('insights.kpi.ownCount', { n: limits.ownKpis, max: limits.maxOwnKpis })}
            </span>
          )}
          <Button variant="primary" icon={Plus} disabled={!catalogue.data || full} onClick={() => setEditing('new')} data-testid="kpi-add">
            {t('insights.kpi.add')}
          </Button>
        </div>,
      )}
      <div className="space-y-4" data-testid="kpi-settings">
        {Boolean(catalogue.error) && !catalogue.data && <ErrorState compact error={catalogue.error} onRetry={catalogue.reload} />}
        {Boolean(versions.error) && !versions.data && <ErrorState compact error={versions.error} onRetry={versions.reload} />}
        {full && limits && <Callout tone="info">{t('insights.kpi.limitReached', { max: limits.maxOwnKpis })}</Callout>}
        {needs.length > 0 && (
          <Callout tone="danger" icon={AlertTriangle} title={t('insights.kpi.needs.title')}>
            <p>{t('insights.kpi.needs.body')}</p>
            <ul className="mt-2 space-y-2" data-testid="kpi-needs-definition">
              {needs.map((r) => (
                <li key={r.code} className="flex flex-wrap items-center gap-2" data-testid={`kpi-needs-${r.code}`}>
                  <span className="font-medium">{names.kpi(r.code)}</span>
                  <span className="text-xs">{r.targetTypes.length ? t('insights.kpi.needs.usedBy', { types: r.targetTypes.map(names.targetType).join(', ') }) : t('insights.kpi.needs.unused')}</span>
                  <Button size="xs" onClick={() => setEditing(r)} data-testid={`kpi-define-${r.code}`}>
                    {t('insights.kpi.needs.define', { name: names.kpi(r.code) })}
                  </Button>
                </li>
              ))}
            </ul>
          </Callout>
        )}
        {offMixes.map((r) => (
          <Callout key={r.code} tone="neutral" title={t('insights.kpi.score.title', { name: names.kpi(r.code) })}>
            <span data-testid={`kpi-score-${r.code}`}>
              {t('insights.kpi.score.body', {
                parts: Object.entries(r.formula?.components ?? {})
                  .map(([code, w]) => t('insights.kpi.words.share', { name: names.kpi(code), n: share(w) }))
                  .join(', '),
              })}
            </span>
          </Callout>
        ))}
        {rows.length === 0 ? (
          <EmptyState icon={Sigma} title={t('insights.kpi.empty')} description={t('insights.kpi.emptyBody')} />
        ) : (
          <DataTable rows={rows} columns={columns} rowKey={(r) => r.code} pageSize={100} rowClassName={(r) => (r.needsDefinition ? 'bg-red-50/60' : undefined)} />
        )}
      </div>
      {editing && (
        <KpiEditor
          row={editing === 'new' ? null : editing}
          rules={editing === 'new' ? undefined : (rulesFor(editing) ?? undefined)}
          rows={rows}
          catalogue={catalogue.data}
          names={names}
          today={today}
          onClose={() => setEditing(null)}
          onSaved={saved}
          onReload={() => {
            setEditing(null);
            reload();
          }}
        />
      )}
      {history && <KpiHistory row={history} names={names} today={today} dateTime={(iso) => fmt.dateTime(iso)} onClose={() => setHistory(null)} />}
    </>
  );
}
