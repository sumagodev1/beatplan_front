/**
 * Super Admin → maintenance windows (J.2 SA-11; PHASE2_CONTRACT /platform/maintenance, wired in Phase 3): list, enable
 * (global or one organization, platforms, en/hi/mr message, window, allow login) and disable — both with a reason.
 */
import { useState } from 'react';
import { Construction, Plus, PowerOff } from 'lucide-react';
import { useAsync } from '@/auth/hooks';
import { t } from '@/i18n';
import { fmtDateTime, orgInputToInstant, orgInstantToInput } from '@/lib/time';
import { DEFAULT_ORG_FORMAT, formatOrgDateTime } from '@/lib/orgFormat';
import { toast } from '@/store/toast';
import { Badge, Callout, Checkbox, DataTable, EmptyState, Field, Input, PageHeader, Panel, Select, Switch, Textarea } from '@/components/ui';
import { platformApi } from '@/features/platform/api';
import { codeLabel, pickLabel } from '@/features/platform/errors';
import { CLOSEOUT_REASON_MIN, MAINTENANCE_PLATFORMS, PLATFORM_TIME_ZONE, type MaintenanceWindowRow } from '@/features/platform/schemas';
import { Async, ErrorState, Pager, ReasonDialog, TenantPicker, WriteButton, usePaged, useTenantNames } from '@/features/platform/ui';

type MPlatform = (typeof MAINTENANCE_PLATFORMS)[number];
/**
 * Maintenance windows are platform-wide: typed and shown on the platform clock (PLATFORM_TIME_ZONE, the server's
 * JOBS_TIMEZONE default), named next to the inputs — never the browser's own zone (Phase 10 review).
 */
const windowInput = (at: number) => orgInstantToInput(new Date(Math.floor(at / 60_000) * 60_000).toISOString(), PLATFORM_TIME_ZONE);
const windowInstant = (v: string) => orgInputToInstant(v, PLATFORM_TIME_ZONE);
const windowText = (iso: string) => formatOrgDateTime(iso, { ...DEFAULT_ORG_FORMAT, timeZone: PLATFORM_TIME_ZONE });

export default function MaintenancePage() {
  const windows = useAsync(() => platformApi.maintenance(), []);
  const [nonce, setNonce] = useState(0);
  const history = usePaged((page) => platformApi.maintenanceHistory(page), [nonce]);
  const [enabling, setEnabling] = useState(false);
  const [disabling, setDisabling] = useState<MaintenanceWindowRow | null>(null);
  const names = useTenantNames();
  const changed = () => {
    windows.reload();
    setNonce((n) => n + 1);
  };
  return (
    <>
      <PageHeader
        title={t('sa.mnt.title')}
        icon={Construction}
        description={t('sa.mnt.description')}
        actions={
          <WriteButton variant="primary" icon={Plus} onClick={() => setEnabling(true)} data-testid="mnt-start">
            {t('sa.mnt.enable')}
          </WriteButton>
        }
      />
      <Panel title={t('sa.mnt.windows')} bodyClassName="p-0">
        <Async state={windows} isEmpty={(r) => r.length === 0} empty={<EmptyState icon={Construction} title={t('sa.mnt.none')} compact />}>
          {(rows) => (
            <DataTable
              rows={rows}
              rowKey={(r) => r.id}
              dense
              columns={[
                { key: 'state', header: t('p.col.status'), cell: (r) => (r.active ? <Badge tone="red">{t('sa.mnt.active')}</Badge> : r.disabledAt ? <Badge tone="neutral">{t('sa.mnt.disabled')}</Badge> : <Badge tone="sky">{t('sa.mnt.scheduled')}</Badge>), sortable: false },
                { key: 'scope', header: t('sa.mnt.scope'), cell: (r) => (r.scope === 'GLOBAL' ? t('sa.mnt.global') : t('sa.mnt.tenant', { id: names.get(r.tenantId ?? '') ?? r.tenantId ?? '' })), sortable: false },
                { key: 'platforms', header: t('sa.mnt.platforms'), cell: (r) => r.platforms.map((p) => codeLabel('p.platform', p)).join(', '), sortable: false, hideBelow: 'md' },
                { key: 'msg', header: t('sa.mnt.message'), cell: (r) => pickLabel(r.message, undefined, '—'), sortable: false },
                { key: 'window', header: t('sa.mnt.window'), cell: (r) => `${windowText(r.startsAt)} – ${r.endsAt ? windowText(r.endsAt) : t('sa.mnt.open')}`, sortable: false, hideBelow: 'lg' },
                { key: 'login', header: t('sa.mnt.allowLogin'), cell: (r) => (r.allowLogin ? t('p.yes') : t('p.no')), sortable: false, hideBelow: 'lg' },
                {
                  key: 'actions',
                  header: <span className="sr-only">{t('p.col.actions')}</span>,
                  sortable: false,
                  cell: (r) =>
                    r.disabledAt ? null : (
                      <WriteButton size="xs" variant="danger" icon={PowerOff} onClick={() => setDisabling(r)} aria-label={t('sa.mnt.disableNamed', { message: pickLabel(r.message, undefined, r.id) })}>
                        {t('sa.mnt.disable')}
                      </WriteButton>
                    ),
                },
              ]}
            />
          )}
        </Async>
      </Panel>
      <Panel className="mt-4" title={t('sa.mnt.history')} bodyClassName="p-0" footer={history.data ? <Pager page={history.page} pageSize={history.data.pageSize} total={history.data.total} hasMore={history.data.hasMore} onPage={history.setPage} className="p-0" /> : undefined}>
        {history.error ? (
          <ErrorState error={history.error} onRetry={history.reload} />
        ) : (
          <DataTable
            rows={history.data?.rows ?? []}
            rowKey={(r) => r.id}
            dense
            pageSize={100}
            emptyTitle={history.loading ? t('common.loading') : t('sa.mnt.noHistory')}
            columns={[
              { key: 'at', header: t('p.col.when'), cell: (r) => fmtDateTime(r.createdAt), sortable: false },
              { key: 'action', header: t('p.col.action'), cell: (r) => codeLabel('p.auditAction', r.action.replace(/^platform\./, '')), sortable: false },
              { key: 'actor', header: t('p.col.actor'), cell: (r) => r.actorName ?? '—', sortable: false, hideBelow: 'md' },
              { key: 'reason', header: t('p.col.reason'), cell: (r) => r.reason ?? '—', sortable: false },
            ]}
          />
        )}
      </Panel>
      {enabling && <EnableDialog onClose={() => setEnabling(false)} onDone={changed} />}
      <ReasonDialog
        open={Boolean(disabling)}
        tone="danger"
        title={t('sa.mnt.disable')}
        description={disabling ? pickLabel(disabling.message) : undefined}
        confirmLabel={t('sa.mnt.disable')}
        minReason={CLOSEOUT_REASON_MIN}
        onClose={() => setDisabling(null)}
        onConfirm={async (reason) => {
          await platformApi.disableMaintenance(disabling!.id, reason);
          toast.success(t('sa.mnt.disabledToast'));
          setDisabling(null);
          changed();
        }}
      />
    </>
  );
}

function EnableDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState(() => ({ scope: 'GLOBAL' as 'GLOBAL' | 'TENANT', tenantId: '', platforms: ['android', 'ios', 'web'] as MPlatform[], en: '', hi: '', mr: '', startsAt: windowInput(Date.now()), endsAt: '', allowLogin: true }));
  const missing = [
    ...(f.en.trim().length >= 5 ? [] : [t('sa.mnt.messageEn')]),
    ...(f.platforms.length > 0 ? [] : [t('sa.mnt.platforms')]),
    ...(windowInstant(f.startsAt) ? [] : [t('sa.mnt.starts')]),
    ...(f.scope === 'GLOBAL' || f.tenantId ? [] : [t('p.col.org')]),
    ...(!f.endsAt || f.endsAt > f.startsAt ? [] : [t('sa.mnt.ends')]),
  ];
  return (
    <ReasonDialog
      open
      tone="danger"
      title={t('sa.mnt.enable')}
      confirmLabel={t('sa.mnt.enable')}
      minReason={CLOSEOUT_REASON_MIN}
      missing={missing}
      onClose={onClose}
      onConfirm={async (reason) => {
        await platformApi.enableMaintenance({
          scope: f.scope,
          tenantId: f.scope === 'TENANT' ? f.tenantId : undefined,
          platforms: f.platforms,
          message: { en: f.en.trim(), ...(f.hi.trim() ? { hi: f.hi.trim() } : {}), ...(f.mr.trim() ? { mr: f.mr.trim() } : {}) },
          startsAt: windowInstant(f.startsAt) ?? '',
          endsAt: (f.endsAt && windowInstant(f.endsAt)) || undefined,
          allowLogin: f.allowLogin,
          reason,
        });
        toast.success(t('sa.mnt.enabledToast'));
        onClose();
        onDone();
      }}
    >
      <div className="space-y-3">
        <Callout tone="warning">{t('sa.mnt.warning')}</Callout>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" data-testid="mnt-when">
          <Field label={t('sa.mnt.scope')}>
            <Select
              value={f.scope}
              onChange={(v) => setF((x) => ({ ...x, scope: v as 'GLOBAL' | 'TENANT' }))}
              options={[
                { value: 'GLOBAL', label: t('sa.mnt.global') },
                { value: 'TENANT', label: t('sa.mnt.oneTenant') },
              ]}
            />
          </Field>
          {f.scope === 'TENANT' && (
            <Field label={t('p.col.org')} required>
              <TenantPicker value={f.tenantId} onChange={(v) => setF((x) => ({ ...x, tenantId: v }))} />
            </Field>
          )}
          <p className="text-xs text-ink-3 sm:col-span-2" data-testid="mnt-zone">{t('sa.mnt.zone', { zone: PLATFORM_TIME_ZONE })}</p>
          <Field label={t('sa.mnt.starts')} required>
            <Input type="datetime-local" value={f.startsAt} onChange={(e) => setF((x) => ({ ...x, startsAt: e.target.value }))} />
          </Field>
          <Field label={t('sa.mnt.ends')} hint={t('p.optional')} error={f.endsAt && f.endsAt <= f.startsAt ? t('v.range') : null}>
            <Input type="datetime-local" value={f.endsAt} onChange={(e) => setF((x) => ({ ...x, endsAt: e.target.value }))} />
          </Field>
        </div>
        <fieldset>
          <legend className="mb-1 text-[13px] font-medium text-ink-2">{t('sa.mnt.platforms')}</legend>
          <div className="flex flex-wrap gap-4">
            {MAINTENANCE_PLATFORMS.map((p) => (
              <Checkbox key={p} checked={f.platforms.includes(p)} onChange={(v) => setF((x) => ({ ...x, platforms: v ? [...x.platforms, p] : x.platforms.filter((y) => y !== p) }))} label={codeLabel('p.platform', p)} />
            ))}
          </div>
        </fieldset>
        <Field label={t('sa.mnt.messageEn')} required error={f.en && f.en.trim().length < 5 ? t('v.message') : null}>
          <Textarea value={f.en} rows={2} data-testid="mnt-message" onChange={(e) => setF((x) => ({ ...x, en: e.target.value }))} />
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('sa.mnt.messageHi')}>
            <Textarea value={f.hi} rows={2} lang="hi" onChange={(e) => setF((x) => ({ ...x, hi: e.target.value }))} />
          </Field>
          <Field label={t('sa.mnt.messageMr')}>
            <Textarea value={f.mr} rows={2} lang="mr" onChange={(e) => setF((x) => ({ ...x, mr: e.target.value }))} />
          </Field>
        </div>
        <Switch checked={f.allowLogin} onChange={(v) => setF((x) => ({ ...x, allowLogin: v }))} label={t('sa.mnt.allowLogin')} description={t('sa.mnt.allowLoginHint')} />
      </div>
    </ReasonDialog>
  );
}
