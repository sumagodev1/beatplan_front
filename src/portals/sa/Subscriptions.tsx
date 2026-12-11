import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { CalendarPlus, CreditCard, Download, Eye, MoreHorizontal, Repeat, RefreshCw } from 'lucide-react';
import type { PaymentRecord, Tenant } from '@/types';
import { daysBetween, fmtDate, todayISO } from '@/lib/time';
import { fmtMoney, fmtMoneyCompact, humanize } from '@/lib/format';
import { downloadText, toCsv } from '@/lib/utils';
import { usePlatform } from '@/store/platform';
import { toast } from '@/store/toast';
import { Button, DataTable, FilterBar, IconButton, Menu, PageHeader, Panel, Progress, SearchInput, Select, StatCard, StatusBadge, Tabs, type Column, type MenuItem } from '@/components/ui';
import { ChangePlanDialog, TenantCell, changePlan, estimateMrr, extendTrial, recordPayment, renewSubscription } from '@/features/sa/shared';

interface InvoiceRow extends PaymentRecord {
  tenant: Tenant;
}

export default function SubscriptionsPage() {
  const { tenants, plans } = usePlatform();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'invoices' ? 'invoices' : 'subscriptions';
  const [q, setQ] = useState('');
  const [plan, setPlan] = useState('');
  const [status, setStatus] = useState('');
  const [renewWindow, setRenewWindow] = useState('');
  const [invStatus, setInvStatus] = useState('');
  const [planFor, setPlanFor] = useState<Tenant | null>(null);
  const today = todayISO();

  const mrr = tenants.reduce((a, t) => a + estimateMrr(t, plans), 0);
  const invoices: InvoiceRow[] = useMemo(() => tenants.flatMap((t) => t.payments.map((p) => ({ ...p, tenant: t }))), [tenants]);
  const overdue = invoices.filter((i) => i.status === 'OVERDUE');
  const licUsed = tenants.filter((t) => t.status !== 'ARCHIVED').reduce((a, t) => a + t.usage.activeUsers, 0);

  const subs = useMemo(() => {
    const s = q.trim().toLowerCase();
    return tenants.filter((t) => {
      if (s && !`${t.name} ${t.code}`.toLowerCase().includes(s)) return false;
      if (plan && t.planId !== plan) return false;
      if (status && t.status !== status) return false;
      const end = t.status === 'TRIAL' ? t.trialEndsAt ?? t.subscriptionEnd : t.subscriptionEnd;
      if (renewWindow === '30' && !(daysBetween(today, end) <= 30 && daysBetween(today, end) >= 0 && t.status !== 'ARCHIVED')) return false;
      if (renewWindow === 'past' && !(daysBetween(today, end) < 0 && t.status !== 'ARCHIVED')) return false;
      return true;
    });
  }, [tenants, q, plan, status, renewWindow, today]);

  const subActions = (t: Tenant): MenuItem[] => [
    { label: 'Open tenant', icon: Eye, onClick: () => navigate(`/sa/tenants/${t.id}?tab=subscription`) },
    { label: 'Change plan', icon: Repeat, disabled: t.status === 'ARCHIVED', onClick: () => setPlanFor(t) },
    { label: `Switch to ${t.billingCycle === 'ANNUAL' ? 'monthly' : 'annual'} billing`, icon: Repeat, disabled: t.status === 'ARCHIVED', onClick: () => changePlan(t.id, t.planId, t.billingCycle === 'ANNUAL' ? 'MONTHLY' : 'ANNUAL', false) && toast.success('Billing cycle changed') },
    { label: 'Renew subscription', icon: RefreshCw, disabled: t.status === 'ARCHIVED' || t.status === 'TRIAL', onClick: () => renewSubscription(t.id) && toast.success('Subscription renewed', `${t.name}: next period added.`) },
    ...(t.status === 'TRIAL' ? [{ label: 'Extend trial by 14 days', icon: CalendarPlus, onClick: () => extendTrial(t.id, 14) && toast.success('Trial extended by 14 days') }] : []),
  ];

  const subCols: Column<Tenant>[] = [
    { key: 'name', header: 'Organization', cell: (t) => <TenantCell tenant={t} />, sortValue: (t) => t.name },
    { key: 'plan', header: 'Plan', cell: (t) => `${plans.find((p) => p.id === t.planId)?.name ?? t.planId} · ${t.billingCycle === 'ANNUAL' ? 'Annual' : 'Monthly'}`, sortValue: (t) => t.planId },
    { key: 'status', header: 'Status', cell: (t) => <StatusBadge status={t.status} />, sortValue: (t) => t.status },
    {
      key: 'lic',
      header: 'Licences',
      cell: (t) => (
        <div className="w-28">
          <div className="text-xs tabular">
            {t.usage.activeUsers} / {t.limits.maxUsers ?? '∞'}
          </div>
          {t.limits.maxUsers ? <Progress value={t.usage.activeUsers} max={t.limits.maxUsers} auto size="sm" className="mt-1" /> : null}
        </div>
      ),
      sortValue: (t) => t.usage.activeUsers,
      hideBelow: 'md',
    },
    { key: 'period', header: 'Period', cell: (t) => <span className="whitespace-nowrap text-xs">{fmtDate(t.subscriptionStart)} → {fmtDate(t.subscriptionEnd)}</span>, sortValue: (t) => t.subscriptionEnd, hideBelow: 'lg' },
    {
      key: 'renew',
      header: 'Renewal / trial end',
      cell: (t) => {
        const end = t.status === 'TRIAL' ? t.trialEndsAt ?? t.subscriptionEnd : t.subscriptionEnd;
        const n = daysBetween(today, end);
        return (
          <span className={t.status === 'ARCHIVED' ? 'text-ink-4' : n < 0 ? 'text-red-700' : n <= 15 ? 'text-amber-700' : ''}>
            {t.status === 'ARCHIVED' ? 'Closed' : n < 0 ? `${-n}d overdue` : `${n}d`} <span className="text-xs text-ink-3">{fmtDate(end)}</span>
          </span>
        );
      },
      sortValue: (t) => (t.status === 'TRIAL' ? t.trialEndsAt ?? '' : t.subscriptionEnd),
    },
    { key: 'mrr', header: 'Est. MRR', align: 'right', cell: (t) => fmtMoney(estimateMrr(t, plans)), sortValue: (t) => estimateMrr(t, plans) },
    {
      key: 'act',
      header: '',
      sortable: false,
      align: 'right',
      cell: (t) => (
        <span onClick={(e) => e.stopPropagation()}>
          <Menu items={subActions(t)} trigger={(p) => <IconButton icon={MoreHorizontal} label="Subscription actions" size="sm" {...p} />} />
        </span>
      ),
    },
  ];

  const invRows = invoices.filter((i) => (!invStatus || i.status === invStatus) && (!q || `${i.tenant.name} ${i.invoiceNo}`.toLowerCase().includes(q.toLowerCase())));
  const invCols: Column<InvoiceRow>[] = [
    { key: 'invoiceNo', header: 'Invoice', cell: (i) => <span className="font-mono text-xs">{i.invoiceNo}</span> },
    { key: 'tenant', header: 'Organization', cell: (i) => <TenantCell tenant={i.tenant} />, sortValue: (i) => i.tenant.name },
    { key: 'period', header: 'Period', hideBelow: 'md' },
    { key: 'amount', header: 'Amount', align: 'right', cell: (i) => fmtMoney(i.amount), sortValue: (i) => i.amount },
    { key: 'dueOn', header: 'Due', cell: (i) => fmtDate(i.dueOn), sortValue: (i) => i.dueOn },
    { key: 'paidOn', header: 'Paid', cell: (i) => (i.paidOn ? `${fmtDate(i.paidOn)} · ${humanize(i.method)}` : '—'), hideBelow: 'lg' },
    { key: 'status', header: 'Status', cell: (i) => <StatusBadge status={i.status} />, sortValue: (i) => i.status },
    {
      key: 'act',
      header: '',
      sortable: false,
      align: 'right',
      cell: (i) =>
        i.status !== 'PAID' ? (
          <span onClick={(e) => e.stopPropagation()}>
            <Menu
              items={(['BANK_TRANSFER', 'UPI', 'CHEQUE'] as const).map((m) => ({ label: `Record ${humanize(m)}`, icon: CreditCard, onClick: () => recordPayment(i.tenant.id, i.id, m) && toast.success('Payment recorded (simulated)', `${i.invoiceNo} marked paid.`) }))}
              trigger={(p) => (
                <Button size="xs" {...p}>
                  Mark paid
                </Button>
              )}
            />
          </span>
        ) : null,
    },
  ];

  return (
    <>
      <PageHeader
        title="Subscriptions"
        description="Plans, billing cycles, renewals and invoices across all tenants. Prices are illustrative; no payment gateway is connected."
        actions={
          <Button
            icon={Download}
            onClick={() =>
              tab === 'invoices'
                ? downloadText(`invoices-${today}.csv`, toCsv(invRows.map((i) => ({ invoice: i.invoiceNo, tenant: i.tenant.name, code: i.tenant.code, period: i.period, amount: i.amount, due: i.dueOn, paid: i.paidOn ?? '', method: i.method ?? '', status: i.status }))), 'text/csv')
                : downloadText(`subscriptions-${today}.csv`, toCsv(subs.map((t) => ({ tenant: t.name, code: t.code, plan: t.planId, cycle: t.billingCycle, status: t.status, users: t.usage.activeUsers, maxUsers: t.limits.maxUsers ?? '', start: t.subscriptionStart, end: t.subscriptionEnd, trialEnds: t.trialEndsAt ?? '', estMrr: Math.round(estimateMrr(t, plans)) }))), 'text/csv')
            }
          >
            Export CSV
          </Button>
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard label="Est. MRR" value={fmtMoneyCompact(mrr)} hint="Active tenants · illustrative prices" />
        <StatCard label="Est. ARR" value={fmtMoneyCompact(mrr * 12)} hint="MRR × 12" />
        <StatCard label="Paying tenants" value={tenants.filter((t) => t.status === 'ACTIVE').length} hint={`${tenants.filter((t) => t.status === 'TRIAL').length} on trial`} />
        <StatCard label="Licences in use" value={licUsed} hint="Billable active users (assumption)" />
        <StatCard label="Overdue" value={fmtMoneyCompact(overdue.reduce((a, i) => a + i.amount, 0))} hint={`${overdue.length} invoice(s)`} onClick={() => { setParams({ tab: 'invoices' }); setInvStatus('OVERDUE'); }} />
      </div>
      <Panel>
        <div className="px-4 pt-1">
          <Tabs
            value={tab}
            onChange={(k) => setParams(k === 'subscriptions' ? {} : { tab: k })}
            items={[
              { key: 'subscriptions', label: 'Subscriptions', count: tenants.length },
              { key: 'invoices', label: 'Invoices', count: invoices.length },
            ]}
          />
        </div>
        <FilterBar className="px-4 py-3">
          <SearchInput value={q} onChange={setQ} placeholder={tab === 'invoices' ? 'Search tenant or invoice no.' : 'Search tenant'} className="w-full sm:w-64" />
          {tab === 'subscriptions' ? (
            <>
              <Select value={plan} onChange={setPlan} placeholder="All plans" options={plans.map((p) => ({ value: p.id, label: p.name }))} className="w-full sm:w-36" />
              <Select value={status} onChange={setStatus} placeholder="All statuses" options={['TRIAL', 'ACTIVE', 'SUSPENDED', 'EXPIRED', 'ARCHIVED'].map((s) => ({ value: s, label: humanize(s) }))} className="w-full sm:w-36" />
              <Select
                value={renewWindow}
                onChange={setRenewWindow}
                placeholder="Any renewal date"
                options={[
                  { value: '30', label: 'Renewing in ≤ 30 days' },
                  { value: 'past', label: 'Past end date' },
                ]}
                className="w-full sm:w-48"
              />
            </>
          ) : (
            <Select value={invStatus} onChange={setInvStatus} placeholder="All invoice statuses" options={['PAID', 'DUE', 'OVERDUE'].map((s) => ({ value: s, label: humanize(s) }))} className="w-full sm:w-44" />
          )}
        </FilterBar>
        {tab === 'subscriptions' ? (
          <DataTable rows={subs} columns={subCols} rowKey={(t) => t.id} onRowClick={(t) => navigate(`/sa/tenants/${t.id}?tab=subscription`)} initialSort={{ key: 'renew', dir: 'asc' }} emptyTitle="No subscriptions match" />
        ) : (
          <DataTable rows={invRows} columns={invCols} rowKey={(i) => i.id} initialSort={{ key: 'dueOn', dir: 'desc' }} emptyTitle="No invoices match" />
        )}
      </Panel>
      <ChangePlanDialog tenant={planFor} onClose={() => setPlanFor(null)} />
    </>
  );
}
