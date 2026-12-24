/**
 * Super Admin → subscriptions & renewals (J.2 SA-8): renewal reminders (GET /platform/renewal-reminders) with tenant
 * and date filters, plus the subscriptions expiring in 30 days from the platform dashboard.
 */
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { BellRing, ReceiptText } from 'lucide-react';
import { useAsync } from '@/auth/hooks';
import { t } from '@/i18n';
import { fmtDate, fmtDateTime } from '@/lib/time';
import { Badge, Callout, DataTable, EmptyState, Field, FilterBar, Input, PageHeader, Panel } from '@/components/ui';
import { platformApi } from '@/features/platform/api';
import { codeLabel, planName, rememberPlanNames } from '@/features/platform/errors';
import { Async, ErrorState, LoadingState, Pager, PaymentBadge, TenantPicker, usePaged } from '@/features/platform/ui';

export default function SubscriptionsPage() {
  const [params, setParams] = useSearchParams();
  const tenantId = params.get('tenant') ?? '';
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const set = (k: string, v: string) =>
    setParams(
      (prev) => {
        const n = new URLSearchParams(prev);
        if (v) n.set(k, v);
        else n.delete(k);
        return n;
      },
      { replace: true },
    );
  const bad = Boolean(from && to && from > to);
  const reminders = usePaged(bad ? null : (page) => platformApi.reminders({ tenantId: tenantId || undefined, from: from || undefined, to: to || undefined, page }), [tenantId, from, to]);
  const dash = useAsync(() => platformApi.dashboard(), []);
  const plans = useAsync(() => platformApi.plans(), []);
  if (plans.data) rememberPlanNames(plans.data);

  return (
    <>
      <PageHeader title={t('sa.subs.title')} icon={ReceiptText} description={t('sa.subs.description')} />
      <Panel title={t('sa.subs.expiring')} description={t('sa.dash.expiringHint')} bodyClassName="p-0" className="mb-4">
        <Async state={dash} isEmpty={(d) => d.expiringIn30Days.length === 0} empty={<EmptyState title={t('sa.dash.noExpiring')} compact />}>
          {(d) => (
            <DataTable
              rows={d.expiringIn30Days}
              rowKey={(r) => r.tenantId}
              dense
              columns={[
                {
                  key: 'org',
                  header: t('p.col.org'),
                  cell: (r) => (
                    <Link to={`/sa/tenants/${r.tenantId}?tab=subscription`} className="font-medium text-brand-700 hover:underline">
                      {r.name} <span className="font-mono text-xs text-ink-3">{r.code}</span>
                    </Link>
                  ),
                  sortValue: (r) => r.name,
                },
                { key: 'plan', header: t('p.col.plan'), cell: (r) => planName(r.planKey) },
                { key: 'end', header: t('p.col.endDate'), cell: (r) => fmtDate(r.endDate), sortValue: (r) => r.endDate },
                { key: 'auto', header: t('p.col.autoRenew'), cell: (r) => (r.autoRenew ? t('p.yes') : t('p.no')), hideBelow: 'md' },
                { key: 'pay', header: t('p.col.payment'), cell: (r) => <PaymentBadge status={r.paymentStatus} /> },
              ]}
            />
          )}
        </Async>
      </Panel>
      <Panel
        title={t('sa.subs.reminders')}
        description={t('sa.subs.remindersHint')}
        bodyClassName="p-0"
        footer={reminders.data ? <Pager page={reminders.page} pageSize={reminders.data.pageSize} total={reminders.data.total} hasMore={reminders.data.hasMore} onPage={reminders.setPage} className="p-0" /> : undefined}
      >
        <FilterBar className="border-b border-line px-4 py-3">
          <TenantPicker allowAll value={tenantId} onChange={(v) => set('tenant', v)} className="w-60" />
          <Field label={t('p.from')}>
            <Input filter type="date" inputSize="sm" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label={t('p.to')} error={bad ? t('v.dateOrder') : null}>
            <Input filter type="date" inputSize="sm" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
          </Field>
        </FilterBar>
        {bad ? (
          <Callout tone="warning" className="m-4">
            {t('v.dateOrder')}
          </Callout>
        ) : reminders.error ? (
          <ErrorState error={reminders.error} onRetry={reminders.reload} />
        ) : !reminders.data ? (
          <LoadingState />
        ) : reminders.data.rows.length === 0 ? (
          <EmptyState icon={BellRing} title={t('sa.subs.noReminders')} description={t('sa.subs.noRemindersBody')} compact />
        ) : (
          <DataTable
            rows={reminders.data.rows}
            rowKey={(r) => r.id ?? `${r.subscriptionId}:${r.daysBefore}:${r.periodEnd}`}
            dense
            pageSize={100}
            columns={[
              { key: 'org', header: t('p.col.org'), cell: (r) => <Link to={`/sa/tenants/${r.tenantId}?tab=subscription`} className="text-brand-700 hover:underline">{r.tenantName}</Link>, sortable: false },
              { key: 'due', header: t('sa.subs.dueOn'), cell: (r) => fmtDate(r.dueOn), sortable: false },
              { key: 'days', header: t('sa.subs.daysBefore'), cell: (r) => r.daysBefore, sortable: false, hideBelow: 'md' },
              { key: 'end', header: t('p.col.endDate'), cell: (r) => fmtDate(r.periodEnd), sortable: false, hideBelow: 'md' },
              { key: 'status', header: t('p.col.status'), cell: (r) => <Badge tone={r.status === 'SENT' ? 'green' : r.status === 'FAILED' ? 'red' : r.status === 'SCHEDULED' ? 'sky' : 'neutral'}>{codeLabel('p.reminder', r.status)}</Badge>, sortable: false },
              { key: 'sent', header: t('sa.subs.sentAt'), cell: (r) => fmtDateTime(r.sentAt), sortable: false, hideBelow: 'lg' },
            ]}
          />
        )}
      </Panel>
    </>
  );
}
