/** Organization detail → payments (GET/POST /platform/tenants/:id/payments): manual payment records (no gateway). */
import { useState } from 'react';
import { Plus, ReceiptText } from 'lucide-react';
import { t, type MessageKey } from '@/i18n';
import { fmtDate } from '@/lib/time';
import { toast } from '@/store/toast';
import { Checkbox, DataTable, EmptyState, Field, Input, Panel, Select } from '@/components/ui';
import { platformApi } from '../api';
import { codeLabel } from '../errors';
import { PAYMENT_METHODS, tenantToday, paymentRecordSchema, paymentRuleErrors, zodFieldErrors, type TenantDetail } from '../schemas';
import { ErrorState, LoadingState, Pager, ReasonDialog, WriteButton, money, useAttemptKey, usePaged } from '../ui';

type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export function PaymentsTab({ tenant }: { tenant: TenantDetail }) {
  const [nonce, setNonce] = useState(0);
  const payments = usePaged((page) => platformApi.payments(tenant.id, page), [tenant.id, nonce]);
  const [adding, setAdding] = useState(false);
  // The server checks paidOn against the tenant's own day (subscriptions.service recordPayment).
  const today = tenantToday(tenant.timezone);
  const subCurrency = tenant.subscription?.currency ?? 'INR';
  const blank = { amount: '', currency: subCurrency, paidOn: today, method: 'BANK_TRANSFER' as PaymentMethod, reference: '', notes: '', periodStart: '', periodEnd: '', markPaid: true };
  const [form, setForm] = useState(blank);
  const attemptKey = useAttemptKey();
  const body = (reason: string) => ({
    ...form,
    reference: form.reference.trim() || undefined,
    notes: form.notes.trim() || undefined,
    periodStart: form.periodStart || undefined,
    periodEnd: form.periodEnd || undefined,
    reason,
  });
  // The reason is collected by the dialog; validate the rest here with a placeholder reason. D5 rules on top.
  const parsed = paymentRecordSchema.safeParse(body('---'));
  const errs: Record<string, string> = { ...(parsed.success ? {} : zodFieldErrors(parsed.error)), ...paymentRuleErrors(form, { currency: subCurrency, today }) };
  delete errs.reason;
  const errText = (k: string) => (errs[k] ? t(errs[k] as MessageKey, { currency: subCurrency }) : null);
  const labels: Record<string, string> = {
    amount: t('sa.pay.amount'),
    currency: t('sa.pay.currency'),
    paidOn: t('sa.pay.paidOn'),
    periodEnd: t('sa.pay.periodEnd'),
    periodStart: t('sa.pay.periodStart'),
  };
  const missing = Object.keys(errs).map((k) => labels[k] ?? k);
  const set = <K extends keyof typeof blank>(k: K, v: (typeof blank)[K]) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <>
      <Panel
        title={t('sa.pay.title')}
        description={t('sa.pay.help')}
        bodyClassName="p-0"
        actions={
          <WriteButton size="sm" icon={Plus} onClick={() => setAdding(true)} disabled={!tenant.subscription}>
            {t('sa.pay.record')}
          </WriteButton>
        }
        footer={
          payments.data ? (
            <Pager page={payments.page} pageSize={payments.data.pageSize} total={payments.data.total} hasMore={payments.data.hasMore} onPage={payments.setPage} className="p-0" />
          ) : undefined
        }
      >
        {payments.error ? (
          <ErrorState error={payments.error} onRetry={payments.reload} />
        ) : !payments.data ? (
          <LoadingState />
        ) : payments.data.rows.length === 0 ? (
          <EmptyState icon={ReceiptText} title={t('sa.pay.none')} compact />
        ) : (
          <DataTable
            rows={payments.data.rows}
            rowKey={(r) => r.id}
            dense
            pageSize={100}
            columns={[
              { key: 'paid', header: t('sa.pay.paidOn'), cell: (r) => fmtDate(r.paidOn), sortable: false },
              { key: 'amount', header: t('sa.pay.amount'), cell: (r) => money(r.amount, r.currency), sortable: false, align: 'right' },
              { key: 'method', header: t('sa.pay.method'), cell: (r) => codeLabel('p.method', r.method), sortable: false, hideBelow: 'md' },
              { key: 'ref', header: t('sa.pay.reference'), cell: (r) => r.reference ?? '—', sortable: false, hideBelow: 'lg' },
              { key: 'period', header: t('sa.pay.period'), cell: (r) => (r.periodStart ? `${fmtDate(r.periodStart)} – ${fmtDate(r.periodEnd)}` : '—'), sortable: false, hideBelow: 'lg' },
              { key: 'notes', header: t('sa.pay.notes'), cell: (r) => r.notes ?? '—', sortable: false, hideBelow: 'md' },
            ]}
          />
        )}
      </Panel>
      <ReasonDialog
        open={adding}
        title={t('sa.pay.record')}
        confirmLabel={t('sa.pay.record')}
        missing={missing}
        onClose={() => {
          setAdding(false);
          setForm(blank);
        }}
        onConfirm={async (reason) => {
          const b = paymentRecordSchema.parse(body(reason));
          // D3: one key per action (the reason included, it is part of the request) — a retry of the same submit reuses it, so
          // a payment is never recorded twice; after a success an equal payment is a new one.
          await platformApi.recordPayment(tenant.id, b, attemptKey('payment.record', tenant.id, b));
          toast.success(t('sa.pay.recorded'));
          setAdding(false);
          setForm(blank);
          setNonce((n) => n + 1);
        }}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('sa.pay.amount')} required error={form.amount !== '' ? errText('amount') : null}>
            <Input type="number" min={0.01} step="0.01" value={form.amount} onChange={(e) => set('amount', e.target.value)} />
          </Field>
          <Field label={t('sa.pay.currency')} required hint={t('sa.pay.currencyHint', { currency: subCurrency })} error={errText('currency')}>
            <Input value={form.currency} maxLength={3} onChange={(e) => set('currency', e.target.value.toUpperCase())} />
          </Field>
          <Field label={t('sa.pay.paidOn')} required error={errText('paidOn')}>
            <Input type="date" value={form.paidOn} max={today} onChange={(e) => set('paidOn', e.target.value)} />
          </Field>
          <Field label={t('sa.pay.method')}>
            <Select
              value={form.method}
              onChange={(v) => set('method', v as PaymentMethod)}
              options={PAYMENT_METHODS.map((m) => ({ value: m, label: codeLabel('p.method', m) }))}
              aria-label={t('sa.pay.method')}
            />
          </Field>
          <Field label={t('sa.pay.reference')}>
            <Input value={form.reference} maxLength={120} onChange={(e) => set('reference', e.target.value)} />
          </Field>
          <Field label={t('sa.pay.periodStart')}>
            <Input type="date" value={form.periodStart} onChange={(e) => set('periodStart', e.target.value)} />
          </Field>
          <Field label={t('sa.pay.periodEnd')} error={errText('periodEnd')}>
            <Input type="date" value={form.periodEnd} min={form.periodStart || undefined} onChange={(e) => set('periodEnd', e.target.value)} />
          </Field>
          <Field label={t('sa.pay.notes')} className="sm:col-span-2">
            <Input value={form.notes} maxLength={500} onChange={(e) => set('notes', e.target.value)} />
          </Field>
        </div>
        <Checkbox className="mt-3" checked={form.markPaid} onChange={(v) => set('markPaid', v)} label={t('sa.pay.markPaid')} description={t('sa.pay.markPaidHint')} />
      </ReasonDialog>
    </>
  );
}
