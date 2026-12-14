/** Organization detail → payments (GET/POST /platform/tenants/:id/payments): manual payment records (no gateway). */
import { useState } from 'react';
import { Plus, ReceiptText } from 'lucide-react';
import { t, type MessageKey } from '@/i18n';
import { fmtDate } from '@/lib/time';
import { toast } from '@/store/toast';
import { Button, Checkbox, DataTable, EmptyState, Field, Input, Panel, Select } from '@/components/ui';
import { platformApi } from '../api';
import { codeLabel } from '../errors';
import { PAYMENT_METHODS, paymentRecordSchema, zodFieldErrors, type TenantDetail } from '../schemas';
import { ErrorState, LoadingState, Pager, ReasonDialog, money, usePaged } from '../ui';

type PaymentMethod = (typeof PAYMENT_METHODS)[number];


const today = () => new Date().toISOString().slice(0, 10);

export function PaymentsTab({ tenant }: { tenant: TenantDetail }) {
  const [nonce, setNonce] = useState(0);
  const payments = usePaged((page) => platformApi.payments(tenant.id, page), [tenant.id, nonce]);
  const [adding, setAdding] = useState(false);
  const blank = { amount: '', currency: tenant.subscription?.currency ?? 'INR', paidOn: today(), method: 'BANK_TRANSFER' as PaymentMethod, reference: '', notes: '', markPaid: true };
  const [form, setForm] = useState(blank);
  const body = (reason: string) => ({ ...form, reference: form.reference.trim() || undefined, notes: form.notes.trim() || undefined, reason });
  // The reason is collected by the dialog; validate the rest here with a placeholder reason.
  const parsed = paymentRecordSchema.safeParse(body('---'));
  const errs = parsed.success ? {} : zodFieldErrors(parsed.error);
  const set = <K extends keyof typeof blank>(k: K, v: (typeof blank)[K]) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <>
      <Panel
        title={t('sa.pay.title')}
        description={t('sa.pay.help')}
        bodyClassName="p-0"
        actions={
          <Button size="sm" icon={Plus} onClick={() => setAdding(true)} disabled={!tenant.subscription}>
            {t('sa.pay.record')}
          </Button>
        }
        footer={payments.data ? <Pager page={payments.page} pageSize={payments.data.pageSize} total={payments.data.total} hasMore={payments.data.hasMore} onPage={payments.setPage} className="p-0" /> : undefined}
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
        canConfirm={parsed.success}
        onClose={() => {
          setAdding(false);
          setForm(blank);
        }}
        onConfirm={async (reason) => {
          await platformApi.recordPayment(tenant.id, paymentRecordSchema.parse(body(reason)));
          toast.success(t('sa.pay.recorded'));
          setAdding(false);
          setForm(blank);
          setNonce((n) => n + 1);
        }}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('sa.pay.amount')} required error={form.amount !== '' && errs.amount ? t(errs.amount as MessageKey) : null}>
            <Input type="number" min={0} step="0.01" value={form.amount} onChange={(e) => set('amount', e.target.value)} />
          </Field>
          <Field label={t('sa.pay.currency')} required>
            <Input value={form.currency} maxLength={3} onChange={(e) => set('currency', e.target.value.toUpperCase())} />
          </Field>
          <Field label={t('sa.pay.paidOn')} required error={errs.paidOn ? t(errs.paidOn as MessageKey) : null}>
            <Input type="date" value={form.paidOn} onChange={(e) => set('paidOn', e.target.value)} />
          </Field>
          <Field label={t('sa.pay.method')}>
            <Select value={form.method} onChange={(v) => set('method', v as PaymentMethod)} options={PAYMENT_METHODS.map((m) => ({ value: m, label: codeLabel('p.method', m) }))} aria-label={t('sa.pay.method')} />
          </Field>
          <Field label={t('sa.pay.reference')}>
            <Input value={form.reference} maxLength={120} onChange={(e) => set('reference', e.target.value)} />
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
