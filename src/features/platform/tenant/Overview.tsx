/** Organization detail → overview (profile, edit with reason, resend invite) and status (lifecycle + history). */
import { useState } from 'react';
import { Mail, Pencil, Power } from 'lucide-react';
import { t } from '@/i18n';
import { fmtDate, fmtDateTime } from '@/lib/time';
import { toast } from '@/store/toast';
import { Button, Callout, Card, CardHeader, DataTable, EmptyState, Field, Input, KeyValue, Panel } from '@/components/ui';
import { platformApi } from '../api';
import { codeLabel, errorMessage } from '../errors';
import { ORG_CODE, type TenantDetail, type TransitionOption } from '../schemas';
import { ErrorState, Pager, PaymentBadge, ReasonDialog, SubStatusBadge, TenantStatusBadge, money, usePaged } from '../ui';

const EDITABLE = ['name', 'legalName', 'industry', 'contactName', 'contactEmail', 'contactPhone', 'address', 'country', 'timezone'] as const;
type Editable = (typeof EDITABLE)[number];

export function OverviewTab({ tenant, onChanged }: { tenant: TenantDetail; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const [resending, setResending] = useState(false);
  const sub = tenant.subscription;
  const resend = async () => {
    setResending(true);
    try {
      const r = await platformApi.resendInvite(tenant.id);
      if (r.status === 'SENT') toast.success(t('sa.overview.inviteSent'));
      else toast.error(t('sa.overview.inviteFailed'));
    } catch (e) {
      toast.error(t('sa.overview.inviteFailed'), errorMessage(e));
    } finally {
      setResending(false);
    }
  };
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
      <Card className="xl:col-span-2">
        <CardHeader
          title={t('sa.overview.profile')}
          actions={
            <>
              <Button size="sm" icon={Mail} loading={resending} onClick={() => void resend()}>
                {t('sa.overview.resendInvite')}
              </Button>
              <Button size="sm" icon={Pencil} onClick={() => setEditing(true)}>
                {t('p.edit')}
              </Button>
            </>
          }
        />
        <KeyValue
          items={[
            { label: t('sa.f.code'), value: <span className="font-mono">{tenant.code}</span> },
            { label: t('sa.f.name'), value: tenant.name },
            { label: t('sa.f.legalName'), value: tenant.legalName ?? '—' },
            { label: t('sa.f.industry'), value: tenant.industry ?? '—' },
            { label: t('sa.f.country'), value: tenant.country },
            { label: t('sa.f.timezone'), value: tenant.timezone },
            { label: t('sa.f.contactName'), value: tenant.contactName ?? '—' },
            { label: t('sa.f.contactEmail'), value: tenant.contactEmail ?? '—' },
            { label: t('sa.f.contactPhone'), value: tenant.contactPhone ?? '—' },
            { label: t('sa.f.template'), value: tenant.templateKey ?? '—' },
            { label: t('sa.f.address'), value: tenant.address ?? '—', full: true },
            { label: t('sa.f.created'), value: fmtDateTime(tenant.createdAt) },
            { label: t('sa.f.activated'), value: fmtDateTime(tenant.activatedAt) },
          ]}
        />
      </Card>
      <Card>
        <CardHeader title={t('sa.overview.subscription')} />
        {sub ? (
          <KeyValue
            cols={1}
            items={[
              { label: t('p.col.plan'), value: `${sub.planName} · ${codeLabel('p.cycle', sub.billingCycle)}` },
              { label: t('p.col.status'), value: <SubStatusBadge status={sub.status} /> },
              { label: t('sa.sub.period'), value: `${fmtDate(sub.startDate)} – ${fmtDate(sub.endDate)}` },
              { label: t('sa.sub.price'), value: money(sub.priceAmount, sub.currency) },
              { label: t('p.col.payment'), value: <PaymentBadge status={sub.paymentStatus} /> },
              { label: t('sa.sub.daysLeft'), value: sub.daysToExpiry },
              { label: t('sa.f.levels'), value: tenant.maxHierarchyLevels },
              { label: t('sa.f.entitlementVersion'), value: tenant.entitlementVersion },
            ]}
          />
        ) : (
          <EmptyState title={t('sa.sub.none')} compact />
        )}
      </Card>
      {editing && <EditTenantDialog tenant={tenant} onClose={() => setEditing(false)} onSaved={onChanged} />}
    </div>
  );
}

function EditTenantDialog({ tenant, onClose, onSaved }: { tenant: TenantDetail; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState<Record<Editable | 'code', string>>(() => ({ code: tenant.code, ...Object.fromEntries(EDITABLE.map((k) => [k, tenant[k] ?? ''])) }) as Record<Editable | 'code', string>);
  const codeOk = ORG_CODE.test(form.code.trim().toUpperCase());
  const nameOk = form.name.trim().length >= 2;
  const set = (k: Editable | 'code', v: string) => setForm((f) => ({ ...f, [k]: v }));
  const save = async (reason: string) => {
    const body: Record<string, unknown> = { reason };
    for (const k of EDITABLE) {
      const v = form[k].trim();
      const before = tenant[k] ?? '';
      if (v !== before) body[k] = v === '' && k !== 'name' && k !== 'country' && k !== 'timezone' ? null : v;
    }
    if (tenant.codeEditable && form.code.trim().toUpperCase() !== tenant.code) body.code = form.code.trim().toUpperCase();
    await platformApi.updateTenant(tenant.id, body as { reason: string });
    toast.success(t('sa.overview.saved'));
    onSaved();
    onClose();
  };
  return (
    <ReasonDialog open title={t('sa.overview.editTitle')} confirmLabel={t('p.save')} canConfirm={codeOk && nameOk} onClose={onClose} onConfirm={save}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label={t('sa.f.code')} hint={tenant.codeEditable ? t('sa.f.codeHint') : t('sa.f.codeLocked')} error={codeOk ? null : t('v.orgCode')}>
          <Input value={form.code} disabled={!tenant.codeEditable} onChange={(e) => set('code', e.target.value.toUpperCase())} className="font-mono" />
        </Field>
        {EDITABLE.map((k) => (
          <Field key={k} label={t(`sa.f.${k}`)} required={k === 'name'} error={k === 'name' && !nameOk ? t('v.name') : null} className={k === 'address' ? 'sm:col-span-2' : undefined}>
            <Input value={form[k]} onChange={(e) => set(k, e.target.value)} />
          </Field>
        ))}
      </div>
    </ReasonDialog>
  );
}

export function StatusTab({ tenant, onChanged }: { tenant: TenantDetail; onChanged: () => void }) {
  const [target, setTarget] = useState<TransitionOption | null>(null);
  const history = usePaged((page) => platformApi.statusHistory(tenant.id, page), [tenant.id, tenant.status]);
  const apply = async (reason: string) => {
    if (!target) return;
    const r = await platformApi.changeStatus(tenant.id, target.toStatus, reason);
    toast.success(t('sa.status.changed', { status: codeLabel('p.status', r.status) }), r.revokedSessions ? t('sa.status.revoked', { n: r.revokedSessions }) : undefined);
    setTarget(null);
    onChanged();
  };
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
      <Card>
        <CardHeader title={t('sa.status.current')} />
        <div className="mb-3">
          <TenantStatusBadge status={tenant.status} />
        </div>
        {tenant.allowedTransitions.length === 0 ? (
          <p className="text-[13px] text-ink-3">{t('sa.status.none')}</p>
        ) : (
          <div className="flex flex-col gap-2">
            {tenant.allowedTransitions.map((tr) => (
              <Button key={tr.toStatus} icon={Power} variant={tr.revokesSessions ? 'danger' : 'secondary'} onClick={() => setTarget(tr)}>
                {tr.labels.en ?? codeLabel('p.action', tr.action)} → {codeLabel('p.status', tr.toStatus)}
              </Button>
            ))}
          </div>
        )}
      </Card>
      <Panel className="xl:col-span-2" title={t('sa.status.history')} bodyClassName="p-0" footer={history.data ? <Pager page={history.page} pageSize={history.data.pageSize} total={history.data.total} hasMore={history.data.hasMore} onPage={history.setPage} className="p-0" /> : undefined}>
        {history.error ? (
          <ErrorState error={history.error} onRetry={history.reload} />
        ) : (
          <DataTable
            rows={history.data?.rows ?? []}
            rowKey={(r) => r.id}
            dense
            pageSize={100}
            emptyTitle={history.loading ? t('common.loading') : t('sa.status.noHistory')}
            columns={[
              { key: 'at', header: t('p.col.when'), cell: (r) => fmtDateTime(r.createdAt), sortable: false },
              { key: 'from', header: t('sa.status.from'), cell: (r) => (r.fromStatus ? <TenantStatusBadge status={r.fromStatus} /> : '—'), sortable: false, hideBelow: 'md' },
              { key: 'to', header: t('sa.status.to'), cell: (r) => <TenantStatusBadge status={r.toStatus} />, sortable: false },
              { key: 'actor', header: t('p.col.actor'), cell: (r) => codeLabel('p.actor', r.actorType), sortable: false, hideBelow: 'lg' },
              { key: 'reason', header: t('p.col.reason'), cell: (r) => r.reason ?? '—', sortable: false },
            ]}
          />
        )}
      </Panel>
      <ReasonDialog
        open={Boolean(target)}
        title={target ? t('sa.status.confirmTitle', { status: codeLabel('p.status', target.toStatus) }) : ''}
        description={t('sa.status.confirmBody', { name: tenant.name })}
        confirmLabel={target?.labels.en ?? t('common.confirm')}
        tone={target?.revokesSessions ? 'danger' : 'primary'}
        onClose={() => setTarget(null)}
        onConfirm={apply}
      >
        {target?.revokesSessions && <Callout tone="warning">{t('sa.status.revokesSessions')}</Callout>}
      </ReasonDialog>
    </div>
  );
}
