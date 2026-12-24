/** Organization detail → overview (profile, edit with reason, resend invite) and status (lifecycle + history). */
import { useState } from 'react';
import { Mail, Pencil, Power } from 'lucide-react';
import { t, tn, type MessageKey } from '@/i18n';
import { fmtDate, fmtDateTime } from '@/lib/time';
import { toast } from '@/store/toast';
import { Callout, Card, CardHeader, DataTable, EmptyState, Field, Input, KeyValue, Panel, Select } from '@/components/ui';
import { platformApi } from '../api';
import { codeLabel, errorMessage, pickLabel } from '../errors';
import { ORG_CODE, type TenantDetail, type TransitionOption } from '../schemas';
import { ErrorState, Pager, PaymentBadge, ReasonDialog, SubStatusBadge, TenantStatusBadge, WriteButton, timeZoneOptions, usePaged } from '../ui';
import { pricePerCycle } from './Subscription';

const EDITABLE = ['name', 'legalName', 'industry', 'contactName', 'contactEmail', 'contactPhone', 'address', 'country', 'timezone'] as const;
type Editable = (typeof EDITABLE)[number];

/** Edit-organization validation (same rules as the onboarding wizard; the server validates again). Field → i18n key. */
export function editTenantErrors(f: Record<Editable | 'code', string>): Partial<Record<Editable | 'code', MessageKey>> {
  const out: Partial<Record<Editable | 'code', MessageKey>> = {};
  if (!ORG_CODE.test(f.code.trim().toUpperCase())) out.code = 'v.orgCode';
  if (f.name.trim().length < 2) out.name = 'v.name';
  if (f.contactEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.contactEmail.trim())) out.contactEmail = 'v.email';
  if (f.contactPhone.trim() && !/^\+?[\d\s-]{6,20}$/.test(f.contactPhone.trim())) out.contactPhone = 'v.contactPhone';
  if (!/^[A-Za-z]{2}$/.test(f.country.trim())) out.country = 'v.country';
  if (f.timezone.trim().length < 3) out.timezone = 'v.timezone';
  return out;
}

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
      toast.failed(e, t('sa.overview.inviteFailed'), errorMessage(e));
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
              <WriteButton size="sm" icon={Mail} loading={resending} onClick={() => void resend()}>
                {t('sa.overview.resendInvite')}
              </WriteButton>
              <WriteButton size="sm" icon={Pencil} onClick={() => setEditing(true)} aria-label={t('sa.overview.editTitle')}>
                {t('p.edit')}
              </WriteButton>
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
              { label: t('sa.sub.price'), value: pricePerCycle(sub) },
              { label: t('p.col.payment'), value: <PaymentBadge status={sub.paymentStatus} /> },
              { label: t('sa.sub.daysLeft'), value: tn('p.days', Math.max(0, sub.daysToExpiry)) },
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
  const [form, setForm] = useState<Record<Editable | 'code', string>>(
    () => ({ code: tenant.code, ...Object.fromEntries(EDITABLE.map((k) => [k, tenant[k] ?? ''])) }) as Record<Editable | 'code', string>,
  );
  const errs = editTenantErrors(form);
  const err = (k: Editable | 'code') => (errs[k] ? t(errs[k]!) : null);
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
    <ReasonDialog
      open
      title={t('sa.overview.editTitle')}
      confirmLabel={t('p.save')}
      missing={(Object.keys(errs) as (Editable | 'code')[]).map((k) => t(`sa.f.${k}`))}
      onClose={onClose}
      onConfirm={save}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label={t('sa.f.code')} hint={tenant.codeEditable ? t('sa.f.codeHint') : t('sa.f.codeLocked')} error={err('code')}>
          <Input value={form.code} disabled={!tenant.codeEditable} onChange={(e) => set('code', e.target.value.toUpperCase())} className="font-mono" />
        </Field>
        {EDITABLE.map((k) => (
          <Field key={k} label={t(`sa.f.${k}`)} required={k === 'name' || k === 'country' || k === 'timezone'} error={err(k)} className={k === 'address' ? 'sm:col-span-2' : undefined}>
            {k === 'timezone' ? (
              <Select value={form.timezone} onChange={(v) => set('timezone', v)} options={timeZoneOptions(form.timezone)} />
            ) : (
              <Input
                value={form[k]}
                type={k === 'contactEmail' ? 'email' : undefined}
                maxLength={k === 'country' ? 2 : undefined}
                onChange={(e) => set(k, k === 'country' ? e.target.value.toUpperCase() : e.target.value)}
              />
            )}
          </Field>
        ))}
      </div>
    </ReasonDialog>
  );
}

export function StatusTab({ tenant, onChanged }: { tenant: TenantDetail; onChanged: () => void }) {
  const [target, setTarget] = useState<TransitionOption | null>(null);
  const history = usePaged((page) => platformApi.statusHistory(tenant.id, page), [tenant.id, tenant.status]);
  const hasCurrentSubscription = Boolean(tenant.subscription && ['ACTIVE', 'TRIAL'].includes(tenant.subscription.status));
  const apply = async (reason: string) => {
    if (!target) return;
    const r = await platformApi.changeStatus(tenant.id, target.toStatus, reason);
    toast.success(t('sa.status.changed', { status: codeLabel('p.status', r.status) }), r.revokedSessions ? tn('sa.status.revoked', r.revokedSessions) : undefined);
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
            {tenant.allowedTransitions.map((tr) => {
              // Data flag from the transition table: the server refuses (409) without a current subscription.
              const needsSub = tr.requiresActiveSubscription && !hasCurrentSubscription;
              return (
                <div key={tr.toStatus} className="flex flex-col gap-1">
                  <WriteButton
                    icon={Power}
                    variant={tr.revokesSessions ? 'danger' : 'secondary'}
                    disabled={needsSub}
                    title={needsSub ? t('sa.status.needsSubscription') : undefined}
                    onClick={() => setTarget(tr)}
                  >
                    {pickLabel(tr.labels, undefined, codeLabel('p.action', tr.action))} → {codeLabel('p.status', tr.toStatus)}
                  </WriteButton>
                  {needsSub ? <p className="text-[12px] text-ink-3">{t('sa.status.needsSubscription')}</p> : null}
                </div>
              );
            })}
          </div>
        )}
      </Card>
      <Panel
        className="xl:col-span-2"
        title={t('sa.status.history')}
        bodyClassName="p-0"
        footer={
          history.data ? <Pager page={history.page} pageSize={history.data.pageSize} total={history.data.total} hasMore={history.data.hasMore} onPage={history.setPage} className="p-0" /> : undefined
        }
      >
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
        confirmLabel={target ? pickLabel(target.labels, undefined, t('common.confirm')) : t('common.confirm')}
        tone={target?.revokesSessions ? 'danger' : 'primary'}
        onClose={() => setTarget(null)}
        onConfirm={apply}
      >
        {target?.revokesSessions && <Callout tone="warning">{t('sa.status.revokesSessions')}</Callout>}
      </ReasonDialog>
    </div>
  );
}
