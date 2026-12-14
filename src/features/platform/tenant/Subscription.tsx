/**
 * Organization detail → subscription (PHASE3_CONTRACT §3): current plan, change plan with the downgrade preflight
 * shown before confirming, scheduled change, renew, extend, auto-renew / payment status, add-ons and history.
 */
import { useEffect, useState } from 'react';
import { ArrowRightLeft, CalendarPlus, PackagePlus, RefreshCw, Settings2, Trash2, X } from 'lucide-react';
import { useAsync } from '@/auth/hooks';
import { t } from '@/i18n';
import { fmtDate, fmtDateTime } from '@/lib/time';
import { toast } from '@/store/toast';
import { Badge, Button, Callout, Card, CardHeader, Checkbox, DataTable, EmptyState, Field, Input, KeyValue, NumberInput, Panel, Select, Switch, Textarea } from '@/components/ui';
import { platformApi } from '../api';
import { codeLabel, featureName, preflightOf } from '../errors';
import { BILLING_CYCLES, SETTABLE_PAYMENT_STATUSES, type BillingCycle, type PlanPreflight, type TenantDetail, type TenantSubscriptionView } from '../schemas';
import { Async, ErrorState, LoadingState, Pager, PaymentBadge, PreflightView, ReasonDialog, SubStatusBadge, money, usePaged } from '../ui';

type Dialog = 'change' | 'renew' | 'extend' | 'settings' | 'assign' | 'addon' | 'cancelScheduled' | null;

export function SubscriptionTab({ tenant, onChanged }: { tenant: TenantDetail; onChanged: () => void }) {
  const view = useAsync(() => platformApi.subscription(tenant.id), [tenant.id]);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [removing, setRemoving] = useState<TenantSubscriptionView['addons'][number] | null>(null);
  const history = usePaged((page) => platformApi.subscriptionHistory(tenant.id, page), [tenant.id, view.data]);
  const refresh = () => {
    view.reload();
    onChanged();
  };
  const close = () => setDialog(null);

  return (
    <Async state={view}>
      {(v) => {
        const sub = v.current;
        return (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
              <Card className="xl:col-span-2">
                <CardHeader
                  title={t('sa.sub.current')}
                  actions={
                    sub ? (
                      <>
                        <Button size="sm" variant="primary" icon={ArrowRightLeft} onClick={() => setDialog('change')}>
                          {t('sa.sub.changePlan')}
                        </Button>
                        <Button size="sm" icon={RefreshCw} onClick={() => setDialog('renew')}>
                          {t('sa.sub.renew')}
                        </Button>
                        <Button size="sm" icon={CalendarPlus} onClick={() => setDialog('extend')}>
                          {t('sa.sub.extend')}
                        </Button>
                        <Button size="sm" icon={Settings2} onClick={() => setDialog('settings')}>
                          {t('sa.sub.settings')}
                        </Button>
                      </>
                    ) : (
                      <Button size="sm" variant="primary" onClick={() => setDialog('assign')}>
                        {t('sa.sub.assign')}
                      </Button>
                    )
                  }
                />
                {sub ? (
                  <>
                    <KeyValue
                      cols={3}
                      items={[
                        { label: t('p.col.plan'), value: <span data-testid="sub-plan">{sub.planName}</span> },
                        { label: t('sa.sub.cycle'), value: codeLabel('p.cycle', sub.billingCycle) },
                        { label: t('p.col.status'), value: <SubStatusBadge status={sub.status} /> },
                        { label: t('sa.sub.period'), value: `${fmtDate(sub.startDate)} – ${fmtDate(sub.endDate)}` },
                        { label: t('sa.sub.daysLeft'), value: sub.daysToExpiry },
                        { label: t('sa.sub.trialEnds'), value: fmtDate(sub.trialEndsOn) },
                        { label: t('sa.sub.price'), value: money(sub.priceAmount, sub.currency) },
                        { label: t('sa.sub.band'), value: sub.levelsBand },
                        { label: t('p.col.payment'), value: <PaymentBadge status={sub.paymentStatus} /> },
                        { label: t('p.col.autoRenew'), value: sub.autoRenew ? t('p.yes') : t('p.no') },
                        { label: t('sa.sub.nextReminder'), value: fmtDate(v.nextReminderOn) },
                        { label: t('sa.sub.reminderDays'), value: v.reminderDays.join(' / ') },
                      ]}
                    />
                    {sub.scheduledChange && (
                      <Callout
                        tone="info"
                        className="mt-3"
                        title={t('sa.sub.scheduled')}
                        action={
                          <Button size="xs" icon={X} onClick={() => setDialog('cancelScheduled')}>
                            {t('sa.sub.cancelScheduled')}
                          </Button>
                        }
                      >
                        <span data-testid="scheduled-change">{t('sa.sub.scheduledBody', { plan: sub.scheduledChange.planKey, cycle: codeLabel('p.cycle', sub.scheduledChange.billingCycle), date: fmtDate(sub.scheduledChange.effectiveDate) })}</span>
                      </Callout>
                    )}
                  </>
                ) : (
                  <EmptyState title={t('sa.sub.none')} description={t('sa.sub.noneBody')} compact />
                )}
              </Card>
              <Panel
                title={t('sa.sub.addons')}
                bodyClassName="p-0"
                actions={
                  sub ? (
                    <Button size="xs" icon={PackagePlus} onClick={() => setDialog('addon')}>
                      {t('sa.sub.addAddon')}
                    </Button>
                  ) : undefined
                }
              >
                {v.addons.filter((a) => a.status === 'ACTIVE').length === 0 ? (
                  <EmptyState title={t('sa.sub.noAddons')} compact />
                ) : (
                  <ul className="divide-y divide-line">
                    {v.addons
                      .filter((a) => a.status === 'ACTIVE')
                      .map((a) => (
                        <li key={a.id} className="flex items-center justify-between gap-2 px-4 py-2 text-[13px]">
                          <span>
                            <span className="font-medium">{a.name}</span> × {a.quantity}
                            <span className="block text-xs text-ink-3">
                              {featureName(a.featureKey)} · {t('sa.sub.since', { date: fmtDate(a.startDate) })}
                            </span>
                          </span>
                          <Button size="xs" variant="ghost" icon={Trash2} aria-label={t('sa.sub.removeAddonNamed', { name: a.name })} onClick={() => setRemoving(a)}>
                            {t('p.remove')}
                          </Button>
                        </li>
                      ))}
                  </ul>
                )}
              </Panel>
            </div>

            <Panel title={t('sa.sub.history')} bodyClassName="p-0" footer={history.data ? <Pager page={history.page} pageSize={history.data.pageSize} total={history.data.total} hasMore={history.data.hasMore} onPage={history.setPage} className="p-0" /> : undefined}>
              {history.error ? (
                <ErrorState error={history.error} onRetry={history.reload} />
              ) : (
                <DataTable
                  rows={history.data?.rows ?? []}
                  rowKey={(r) => r.id}
                  dense
                  pageSize={100}
                  emptyTitle={history.loading ? t('common.loading') : t('sa.sub.noHistory')}
                  columns={[
                    { key: 'at', header: t('p.col.when'), cell: (r) => fmtDateTime(r.createdAt), sortable: false },
                    { key: 'action', header: t('p.col.action'), cell: (r) => codeLabel('p.subAction', r.action), sortable: false },
                    { key: 'eff', header: t('sa.sub.effective'), cell: (r) => fmtDate(r.effectiveDate), sortable: false, hideBelow: 'md' },
                    { key: 'reason', header: t('p.col.reason'), cell: (r) => r.reason ?? '—', sortable: false },
                  ]}
                />
              )}
            </Panel>

            {dialog === 'change' && sub && <ChangePlanDialog tenantId={tenant.id} currentPlanKey={sub.planKey} currentCycle={sub.billingCycle} trial={sub.status === 'TRIAL'} onClose={close} onDone={refresh} />}
            {dialog === 'renew' && sub && (
              <RenewDialog
                cycle={sub.billingCycle}
                onClose={close}
                onConfirm={async (billingCycle, reason) => {
                  await platformApi.renew(tenant.id, { billingCycle, reason });
                  toast.success(t('sa.sub.renewed'));
                  close();
                  refresh();
                }}
              />
            )}
            {dialog === 'extend' && sub && (
              <ExtendDialog
                endDate={sub.endDate}
                onClose={close}
                onConfirm={async (endDate, reason) => {
                  await platformApi.extend(tenant.id, { endDate, reason });
                  toast.success(t('sa.sub.extended', { date: fmtDate(endDate) }));
                  close();
                  refresh();
                }}
              />
            )}
            {dialog === 'settings' && sub && (
              <SettingsDialog
                autoRenew={sub.autoRenew}
                paymentStatus={sub.paymentStatus}
                onClose={close}
                onConfirm={async (body) => {
                  await platformApi.updateSubscription(tenant.id, body);
                  toast.success(t('sa.sub.updated'));
                  close();
                  refresh();
                }}
              />
            )}
            {dialog === 'assign' && <AssignDialog tenantId={tenant.id} onClose={close} onDone={refresh} />}
            {dialog === 'addon' && <AddonDialog tenantId={tenant.id} onClose={close} onDone={refresh} />}
            <ReasonDialog
              open={dialog === 'cancelScheduled'}
              title={t('sa.sub.cancelScheduled')}
              confirmLabel={t('sa.sub.cancelScheduled')}
              onClose={close}
              onConfirm={async (reason) => {
                await platformApi.cancelScheduledChange(tenant.id, reason);
                toast.success(t('sa.sub.scheduledCancelled'));
                close();
                refresh();
              }}
            />
            {removing && <RemoveAddonDialog tenantId={tenant.id} addon={removing} onClose={() => setRemoving(null)} onDone={refresh} />}
          </div>
        );
      }}
    </Async>
  );
}

/** Change plan: pick plan → preflight loads and is shown → confirm with reason (force + remediation plan for a blocked downgrade). */
function ChangePlanDialog({ tenantId, currentPlanKey, currentCycle, trial, onClose, onDone }: { tenantId: string; currentPlanKey: string; currentCycle: BillingCycle; trial: boolean; onClose: () => void; onDone: () => void }) {
  const plans = useAsync(() => platformApi.plans(), []);
  const [planKey, setPlanKey] = useState('');
  const [cycle, setCycle] = useState<BillingCycle>(currentCycle);
  const [effective, setEffective] = useState<'NEXT_CYCLE' | 'IMMEDIATE'>('NEXT_CYCLE');
  const [force, setForce] = useState(false);
  const [remediation, setRemediation] = useState('');
  const [preflight, setPreflight] = useState<PlanPreflight | null>(null);
  const [pfError, setPfError] = useState<unknown>(null);
  const [pfLoading, setPfLoading] = useState(false);

  useEffect(() => {
    if (!planKey) return;
    let live = true;
    setPfLoading(true);
    setPfError(null);
    setPreflight(null);
    platformApi
      .preflight(tenantId, planKey)
      .then(
        (p) => {
          if (live) setPreflight(p);
        },
        (e) => {
          if (live) setPfError(e);
        },
      )
      .finally(() => {
        if (live) setPfLoading(false);
      });
    return () => {
      live = false;
    };
  }, [tenantId, planKey]);

  const blocked = Boolean(preflight && !preflight.ok && preflight.direction === 'DOWNGRADE');
  const ready = Boolean(preflight) && (!blocked || (force && remediation.trim().length >= 10));
  const options = (plans.data ?? []).filter((p) => p.isActive && p.key !== currentPlanKey).map((p) => ({ value: p.key, label: `${p.name} (${p.key})` }));

  const confirm = async (reason: string) => {
    try {
      const r = await platformApi.changePlan(tenantId, { planKey, billingCycle: cycle, effective: trial ? 'IMMEDIATE' : effective, force: blocked ? force : undefined, remediationPlan: blocked && force ? remediation.trim() : undefined, reason });
      toast.success(r.applied === 'IMMEDIATE' ? t('sa.sub.changedNow', { plan: r.subscription.planName }) : t('sa.sub.changeScheduled', { date: fmtDate(r.subscription.scheduledChange?.effectiveDate) }));
      onClose();
      onDone();
    } catch (e) {
      // The server re-runs the preflight: show its result in place of ours.
      const pf = preflightOf(e);
      if (pf && 'direction' in pf) setPreflight(pf);
      throw e;
    }
  };

  return (
    <ReasonDialog open title={t('sa.sub.changePlan')} description={t('sa.sub.changeBody', { plan: currentPlanKey })} confirmLabel={t('sa.sub.confirmChange')} tone={blocked ? 'danger' : 'primary'} canConfirm={ready} onClose={onClose} onConfirm={confirm}>
      <div className="space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('sa.sub.newPlan')} required>
            <Select value={planKey} onChange={setPlanKey} placeholder={plans.loading ? t('common.loading') : t('sa.sub.pickPlan')} options={options} aria-label={t('sa.sub.newPlan')} />
          </Field>
          <Field label={t('sa.sub.cycle')}>
            <Select value={cycle} onChange={(v) => setCycle(v as BillingCycle)} options={BILLING_CYCLES.map((c) => ({ value: c, label: codeLabel('p.cycle', c) }))} aria-label={t('sa.sub.cycle')} />
          </Field>
        </div>
        {!trial && (
          <Field label={t('sa.sub.effectiveWhen')}>
            <Select
              value={effective}
              onChange={(v) => setEffective(v as 'NEXT_CYCLE' | 'IMMEDIATE')}
              options={[
                { value: 'NEXT_CYCLE', label: t('sa.sub.nextCycle') },
                { value: 'IMMEDIATE', label: t('sa.sub.immediate') },
              ]}
              aria-label={t('sa.sub.effectiveWhen')}
            />
          </Field>
        )}
        {trial && <Callout tone="info">{t('sa.sub.trialImmediate')}</Callout>}
        {pfLoading && <LoadingState label={t('sa.sub.preflightLoading')} />}
        {Boolean(pfError) && <ErrorState error={pfError} compact />}
        {preflight && <PreflightView preflight={preflight} />}
        {blocked && (
          <div className="space-y-2 rounded-lg border border-red-200 p-3">
            <Checkbox checked={force} onChange={setForce} label={t('sa.sub.force')} description={t('sa.sub.forceHint')} />
            {force && (
              <Field label={t('sa.sub.remediation')} required hint={t('p.reasonMin', { n: 10 })}>
                <Textarea value={remediation} onChange={(e) => setRemediation(e.target.value)} rows={2} maxLength={2000} aria-label={t('sa.sub.remediation')} />
              </Field>
            )}
          </div>
        )}
      </div>
    </ReasonDialog>
  );
}

function RenewDialog({ cycle, onClose, onConfirm }: { cycle: BillingCycle; onClose: () => void; onConfirm: (c: BillingCycle, reason: string) => Promise<void> }) {
  const [c, setC] = useState<BillingCycle>(cycle);
  return (
    <ReasonDialog open title={t('sa.sub.renew')} description={t('sa.sub.renewBody')} confirmLabel={t('sa.sub.renew')} onClose={onClose} onConfirm={(r) => onConfirm(c, r)}>
      <Field label={t('sa.sub.cycle')}>
        <Select value={c} onChange={(v) => setC(v as BillingCycle)} options={BILLING_CYCLES.map((x) => ({ value: x, label: codeLabel('p.cycle', x) }))} aria-label={t('sa.sub.cycle')} />
      </Field>
    </ReasonDialog>
  );
}

function ExtendDialog({ endDate, onClose, onConfirm }: { endDate: string; onClose: () => void; onConfirm: (d: string, reason: string) => Promise<void> }) {
  const [d, setD] = useState('');
  const ok = /^\d{4}-\d{2}-\d{2}$/.test(d) && d > endDate;
  return (
    <ReasonDialog open title={t('sa.sub.extend')} description={t('sa.sub.extendBody', { date: fmtDate(endDate) })} confirmLabel={t('sa.sub.extend')} canConfirm={ok} onClose={onClose} onConfirm={(r) => onConfirm(d, r)}>
      <Field label={t('sa.sub.newEndDate')} required error={d && !ok ? t('sa.sub.laterDate') : null}>
        <Input type="date" value={d} min={endDate} onChange={(e) => setD(e.target.value)} aria-label={t('sa.sub.newEndDate')} />
      </Field>
    </ReasonDialog>
  );
}

function SettingsDialog({ autoRenew, paymentStatus, onClose, onConfirm }: { autoRenew: boolean; paymentStatus: string; onClose: () => void; onConfirm: (b: { autoRenew?: boolean; paymentStatus?: string; reason: string }) => Promise<void> }) {
  const [ar, setAr] = useState(autoRenew);
  const [ps, setPs] = useState(paymentStatus);
  const changed = ar !== autoRenew || ps !== paymentStatus;
  return (
    <ReasonDialog open title={t('sa.sub.settings')} confirmLabel={t('p.save')} canConfirm={changed} onClose={onClose} onConfirm={(reason) => onConfirm({ autoRenew: ar !== autoRenew ? ar : undefined, paymentStatus: ps !== paymentStatus ? ps : undefined, reason })}>
      <div className="space-y-3">
        <Switch checked={ar} onChange={setAr} label={t('p.col.autoRenew')} description={t('sa.sub.autoRenewHint')} />
        <Field label={t('p.col.payment')}>
          <Select value={SETTABLE_PAYMENT_STATUSES.includes(ps as never) ? ps : ''} placeholder={codeLabel('p.payment', paymentStatus)} onChange={setPs} options={SETTABLE_PAYMENT_STATUSES.map((s) => ({ value: s, label: codeLabel('p.payment', s) }))} aria-label={t('p.col.payment')} />
        </Field>
      </div>
    </ReasonDialog>
  );
}

function AssignDialog({ tenantId, onClose, onDone }: { tenantId: string; onClose: () => void; onDone: () => void }) {
  const plans = useAsync(() => platformApi.plans(), []);
  const [planKey, setPlanKey] = useState('');
  const [cycle, setCycle] = useState<BillingCycle>('ANNUAL');
  const [trial, setTrial] = useState(false);
  return (
    <ReasonDialog
      open
      title={t('sa.sub.assign')}
      confirmLabel={t('sa.sub.assign')}
      canConfirm={Boolean(planKey)}
      onClose={onClose}
      onConfirm={async (reason) => {
        await platformApi.assignSubscription(tenantId, { planKey, billingCycle: cycle, trial, reason });
        toast.success(t('sa.sub.assigned'));
        onClose();
        onDone();
      }}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label={t('p.col.plan')} required>
          <Select value={planKey} onChange={setPlanKey} placeholder={t('sa.sub.pickPlan')} options={(plans.data ?? []).filter((p) => p.isActive).map((p) => ({ value: p.key, label: p.name }))} aria-label={t('p.col.plan')} />
        </Field>
        <Field label={t('sa.sub.cycle')}>
          <Select value={cycle} onChange={(v) => setCycle(v as BillingCycle)} options={BILLING_CYCLES.map((x) => ({ value: x, label: codeLabel('p.cycle', x) }))} aria-label={t('sa.sub.cycle')} />
        </Field>
      </div>
      <Checkbox className="mt-3" checked={trial} onChange={setTrial} label={t('sa.sub.trial')} />
    </ReasonDialog>
  );
}

function AddonDialog({ tenantId, onClose, onDone }: { tenantId: string; onClose: () => void; onDone: () => void }) {
  const addons = useAsync(() => platformApi.addons(), []);
  const [key, setKey] = useState('');
  const [qty, setQty] = useState<number | null>(1);
  return (
    <ReasonDialog
      open
      title={t('sa.sub.addAddon')}
      confirmLabel={t('sa.sub.addAddon')}
      canConfirm={Boolean(key) && (qty ?? 0) >= 1}
      onClose={onClose}
      onConfirm={async (reason) => {
        await platformApi.attachAddon(tenantId, { addonKey: key, quantity: qty ?? 1, reason });
        toast.success(t('sa.sub.addonAdded'));
        onClose();
        onDone();
      }}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_120px]">
        <Field label={t('sa.sub.addon')} required>
          <Select value={key} onChange={setKey} placeholder={t('sa.sub.pickAddon')} options={(addons.data ?? []).filter((a) => a.isActive).map((a) => ({ value: a.key, label: `${a.name} · ${featureName(a.featureKey)}` }))} aria-label={t('sa.sub.addon')} />
        </Field>
        <Field label={t('sa.sub.quantity')}>
          <NumberInput value={qty} min={1} max={100} onChange={setQty} />
        </Field>
      </div>
    </ReasonDialog>
  );
}

function RemoveAddonDialog({ tenantId, addon, onClose, onDone }: { tenantId: string; addon: { id: string; name: string }; onClose: () => void; onDone: () => void }) {
  const [blocked, setBlocked] = useState<PlanPreflight | null>(null);
  const [force, setForce] = useState(false);
  return (
    <ReasonDialog
      open
      tone="danger"
      title={t('sa.sub.removeAddonNamed', { name: addon.name })}
      description={t('sa.sub.removeAddonBody')}
      confirmLabel={t('p.remove')}
      canConfirm={!blocked || force}
      onClose={onClose}
      onConfirm={async (reason) => {
        try {
          await platformApi.removeAddon(tenantId, addon.id, { reason, force: blocked ? force : undefined });
          toast.success(t('sa.sub.addonRemoved'));
          onClose();
          onDone();
        } catch (e) {
          const pf = preflightOf(e);
          if (pf && 'direction' in pf) setBlocked(pf);
          throw e;
        }
      }}
    >
      {blocked && (
        <div className="space-y-2">
          <PreflightView preflight={blocked} />
          <Checkbox checked={force} onChange={setForce} label={t('sa.sub.force')} description={t('sa.sub.forceHint')} />
        </div>
      )}
      {!blocked && <Badge tone="amber">{t('sa.sub.preflightOnRemove')}</Badge>}
    </ReasonDialog>
  );
}
