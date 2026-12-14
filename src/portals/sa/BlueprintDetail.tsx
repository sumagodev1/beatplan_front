/**
 * Super Admin → one industry template (GET /platform/templates/:key, read-only): policies, terminology, masters,
 * workflows, roles and default hierarchy levels of its bundle. Editing arrives with the full Blueprint Studio (Phase 13).
 */
import { useNavigate, useParams } from 'react-router';
import { ArrowLeft, Layers, SearchX } from 'lucide-react';
import { z } from 'zod';
import { useAsync } from '@/auth/hooks';
import { t } from '@/i18n';
import { fmtDateTime } from '@/lib/time';
import { Badge, Button, Callout, DataTable, EmptyState, KeyValue, PageHeader, Panel } from '@/components/ui';
import { platformApi } from '@/features/platform/api';
import { codeLabel, isNotFound, pickLabel } from '@/features/platform/errors';
import { languageLabelsSchema } from '@/features/platform/schemas';
import { Async } from '@/features/platform/ui';

/** The parts of a TemplateBundle the shell shows (lenient: unknown extra fields are ignored). */
const bundleSchema = z.object({
  policies: z.record(z.string(), z.unknown()).optional(),
  terminology: z.array(z.object({ key: z.string(), labels: languageLabelsSchema })).optional(),
  masters: z.array(z.object({ key: z.string(), labels: languageLabelsSchema, values: z.array(z.object({ code: z.string(), labels: languageLabelsSchema })) })).optional(),
  workflows: z.array(z.object({ key: z.string(), definition: z.object({ states: z.array(z.unknown()), transitions: z.array(z.unknown()) }).partial() })).optional(),
  roles: z.array(z.object({ key: z.string(), name: z.string(), channel: z.string(), permissionKeys: z.array(z.string()) })).optional(),
  adminRoleKey: z.string().optional(),
  hierarchyLevels: z.array(z.object({ treeKey: z.string(), levelOrder: z.number(), name: z.string() })).optional(),
});
type Bundle = z.infer<typeof bundleSchema>;

const stateName = (s: unknown) => (s && typeof s === 'object' && 'key' in s ? String((s as { key: unknown }).key) : String(s));

export default function BlueprintDetailPage() {
  const { code = '' } = useParams();
  const navigate = useNavigate();
  const tpl = useAsync(() => platformApi.template(code), [code]);
  if (isNotFound(tpl.error)) {
    return (
      <>
        <PageHeader title={t('sa.bp.notFound')} icon={Layers} breadcrumbs={[{ label: t('sa.bp.title'), to: '/sa/blueprints' }, { label: code }]} />
        <EmptyState
          icon={SearchX}
          title={t('sa.bp.notFound')}
          action={
            <Button variant="primary" icon={ArrowLeft} onClick={() => navigate('/sa/blueprints')}>
              {t('sa.bp.back')}
            </Button>
          }
        />
      </>
    );
  }
  return (
    <>
      <PageHeader
        title={tpl.data?.name ?? t('sa.bp.title')}
        icon={Layers}
        breadcrumbs={[{ label: t('sa.bp.title'), to: '/sa/blueprints' }, { label: code }]}
        badge={tpl.data ? <Badge tone="neutral">{t('sa.bp.version', { v: tpl.data.version })}</Badge> : undefined}
        description={tpl.data?.description ?? undefined}
      />
      <Callout tone="info" className="mb-4" title={t('sa.bp.readOnlyTitle')}>
        {t('sa.bp.phaseBody')}
      </Callout>
      <Async state={tpl}>
        {(row) => {
          const parsed = bundleSchema.safeParse(row.bundle ?? {});
          const b: Bundle = parsed.success ? parsed.data : {};
          return (
            <div className="space-y-4" data-testid="bp-detail">
              <Panel title={t('sa.bp.overview')}>
                <KeyValue
                  cols={3}
                  items={[
                    { label: t('sa.bp.key'), value: <code>{row.key}</code> },
                    { label: t('p.col.industry'), value: row.industry ?? '—' },
                    { label: t('p.col.status'), value: row.isActive ? t('p.active') : t('p.inactive') },
                    { label: t('sa.bp.adminRole'), value: b.adminRoleKey ?? '—' },
                    { label: t('sa.bp.updatedAt'), value: fmtDateTime(row.updatedAt) },
                    { label: t('sa.bp.policies'), value: b.policies ? <code className="text-xs break-all">{JSON.stringify(b.policies)}</code> : '—', full: true },
                  ]}
                />
              </Panel>
              <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                <Panel title={t('sa.bp.terminology')} bodyClassName="p-0">
                  <DataTable
                    rows={b.terminology ?? []}
                    rowKey={(r) => r.key}
                    dense
                    emptyTitle={t('sa.bp.none')}
                    columns={[
                      { key: 'key', header: t('sa.bp.key'), cell: (r) => <code className="text-xs">{r.key}</code>, sortable: false },
                      { key: 'en', header: 'English', cell: (r) => r.labels.en ?? '—', sortable: false },
                      { key: 'hi', header: 'हिन्दी', cell: (r) => <span lang="hi">{r.labels.hi ?? '—'}</span>, sortable: false, hideBelow: 'md' },
                      { key: 'mr', header: 'मराठी', cell: (r) => <span lang="mr">{r.labels.mr ?? '—'}</span>, sortable: false, hideBelow: 'md' },
                    ]}
                  />
                </Panel>
                <Panel title={t('sa.bp.roles')} bodyClassName="p-0">
                  <DataTable
                    rows={b.roles ?? []}
                    rowKey={(r) => r.key}
                    dense
                    emptyTitle={t('sa.bp.none')}
                    columns={[
                      { key: 'name', header: t('sa.bp.role'), cell: (r) => (<span><span className="font-medium">{r.name}</span> <code className="text-xs text-ink-3">{r.key}</code></span>), sortable: false },
                      { key: 'channel', header: t('sa.bp.channel'), cell: (r) => codeLabel('p.channel', r.channel), sortable: false },
                      { key: 'perms', header: t('sa.bp.permissions'), cell: (r) => r.permissionKeys.length, align: 'right', sortable: false },
                    ]}
                  />
                </Panel>
                <Panel title={t('sa.bp.masters')} bodyClassName="p-0">
                  <ul className="divide-y divide-line text-[13px]">
                    {(b.masters ?? []).length === 0 && <li className="px-4 py-3 text-ink-3">{t('sa.bp.none')}</li>}
                    {(b.masters ?? []).map((m) => (
                      <li key={m.key} className="px-4 py-2.5">
                        <div className="font-medium">
                          {pickLabel(m.labels, undefined, m.key)} <code className="text-xs text-ink-3">{m.key}</code>
                        </div>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {m.values.map((v) => (
                            <Badge key={v.code} tone="neutral">
                              {pickLabel(v.labels, undefined, v.code)}
                            </Badge>
                          ))}
                        </div>
                      </li>
                    ))}
                  </ul>
                </Panel>
                <Panel title={t('sa.bp.workflows')} bodyClassName="p-0">
                  <ul className="divide-y divide-line text-[13px]">
                    {(b.workflows ?? []).length === 0 && <li className="px-4 py-3 text-ink-3">{t('sa.bp.none')}</li>}
                    {(b.workflows ?? []).map((w) => (
                      <li key={w.key} className="px-4 py-2.5">
                        <div className="font-medium">
                          <code>{w.key}</code>
                        </div>
                        <div className="mt-1 text-ink-2">{(w.definition.states ?? []).map(stateName).join(' → ')}</div>
                        <div className="text-xs text-ink-3">{t('sa.bp.transitions', { n: (w.definition.transitions ?? []).length })}</div>
                      </li>
                    ))}
                  </ul>
                </Panel>
              </div>
              <Panel title={t('sa.bp.levels')} bodyClassName="p-0">
                <DataTable
                  rows={b.hierarchyLevels ?? []}
                  rowKey={(r) => `${r.treeKey}-${r.levelOrder}`}
                  dense
                  emptyTitle={t('sa.bp.none')}
                  columns={[
                    { key: 'tree', header: t('sa.hier.tree'), cell: (r) => codeLabel('p.tree', r.treeKey), sortable: false },
                    { key: 'level', header: t('sa.hier.level'), cell: (r) => r.levelOrder, align: 'right', sortable: false },
                    { key: 'name', header: t('sa.hier.levelName'), cell: (r) => r.name, sortable: false },
                  ]}
                />
              </Panel>
            </div>
          );
        }}
      </Async>
    </>
  );
}
