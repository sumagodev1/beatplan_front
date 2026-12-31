/**
 * Support access (J.2 SA-13, PHASE3_CONTRACT §6): grant time-boxed access (15–480 min) with a reason, list grants,
 * revoke with a reason, and the platform-wide overview of open grants.
 */
import { useState } from 'react';
import { LifeBuoy, ShieldOff } from 'lucide-react';
import { t } from '@/i18n';
import { fmtDateTime } from '@/lib/time';
import { toast } from '@/store/toast';
import { platformAuth } from '@/auth';
import { Badge, Button, DataTable, EmptyState, Field, Input, NumberInput, Panel } from '@/components/ui';
import { platformApi } from '../api';
import { codeLabel } from '../errors';
import type { SupportGrantRow } from '../schemas';
import { ErrorState, LoadingState, Pager, ReasonDialog, WriteButton, usePaged } from '../ui';

/** The caller's own active grant on this organization (no second grant while it lasts). */
export function ownActiveGrant(rows: SupportGrantRow[], userId: string | null | undefined, now = Date.now()): SupportGrantRow | null {
  return rows.find((g) => grantState(g, now) === 'ACTIVE' && (!userId || g.platformUserId === userId)) ?? null;
}

export function grantState(g: Pick<SupportGrantRow, 'revokedAt' | 'expiresAt'>, now = Date.now()): 'REVOKED' | 'EXPIRED' | 'ACTIVE' {
  if (g.revokedAt) return 'REVOKED';
  return new Date(g.expiresAt).getTime() <= now ? 'EXPIRED' : 'ACTIVE';
}

export function GrantStateBadge({ g }: { g: SupportGrantRow }) {
  const s = grantState(g);
  return <Badge tone={s === 'ACTIVE' ? 'green' : s === 'REVOKED' ? 'red' : 'neutral'}>{codeLabel('p.grant', s)}</Badge>;
}

export function SupportPanel({ tenantId, onChanged }: { tenantId: string; onChanged?: () => void }) {
  const [nonce, setNonce] = useState(0);
  const grants = usePaged((page) => platformApi.supportGrants(tenantId, page), [tenantId, nonce]);
  const [granting, setGranting] = useState(false);
  const [minutes, setMinutes] = useState<number | null>(60);
  const [ticketRef, setTicketRef] = useState('');
  const [revoking, setRevoking] = useState<SupportGrantRow | null>(null);
  const okMinutes = minutes !== null && minutes >= 15 && minutes <= 480;
  const userId = platformAuth.use((s) => s.user?.id ?? null);
  const active = grants.current ? ownActiveGrant(grants.current.rows, userId) : null;

  return (
    <>
      <Panel
        title={t('sa.support.title')}
        description={t('sa.support.help')}
        bodyClassName="p-0"
        actions={
          <WriteButton
            size="sm"
            variant="primary"
            icon={LifeBuoy}
            onClick={() => setGranting(true)}
            // Until the list is here nobody knows whether access runs already.
            disabled={!grants.current || Boolean(active)}
            title={active ? t('sa.support.activeAlready', { until: fmtDateTime(active.expiresAt) }) : undefined}
          >
            {t('sa.support.grant')}
          </WriteButton>
        }
        footer={grants.current ? <Pager page={grants.page} pageSize={grants.current.pageSize} total={grants.current.total} hasMore={grants.current.hasMore} onPage={grants.setPage} className="p-0" /> : undefined}
      >
        {grants.error ? (
          <ErrorState error={grants.error} onRetry={grants.reload} />
        ) : !grants.current ? (
          <LoadingState />
        ) : grants.current.rows.length === 0 ? (
          <EmptyState icon={LifeBuoy} title={t('sa.support.none')} compact />
        ) : (
          <GrantTable rows={grants.current.rows} onRevoke={setRevoking} />
        )}
      </Panel>
      <ReasonDialog
        open={granting}
        title={t('sa.support.grant')}
        description={t('sa.support.grantBody')}
        confirmLabel={t('sa.support.grant')}
        minReason={10}
        missing={okMinutes ? [] : [t('sa.support.duration')]}
        onClose={() => setGranting(false)}
        onConfirm={async (reason) => {
          const g = await platformApi.grantSupport(tenantId, { durationMinutes: minutes ?? 60, reason, ticketRef: ticketRef.trim() || undefined });
          setTicketRef('');
          toast.success(t('sa.support.granted', { until: fmtDateTime(g.expiresAt) }));
          setGranting(false);
          setNonce((n) => n + 1);
          onChanged?.();
        }}
      >
        <Field label={t('sa.support.duration')} required hint={t('sa.support.durationHint')} error={okMinutes ? null : t('v.duration')}>
          <NumberInput value={minutes} min={15} max={480} step={15} unit={t('p.minutes')} onChange={setMinutes} />
        </Field>
        <Field className="mt-3" label={t('sa.support.ticketRef')} hint={t('sa.support.ticketRefHint')}>
          <Input value={ticketRef} maxLength={64} onChange={(e) => setTicketRef(e.target.value)} />
        </Field>
      </ReasonDialog>
      <RevokeDialog
        grant={revoking}
        onClose={() => setRevoking(null)}
        onRevoke={async (id, reason) => {
          await platformApi.revokeSupport(tenantId, id, reason);
          toast.success(t('sa.support.revoked'));
          setRevoking(null);
          setNonce((n) => n + 1);
          onChanged?.();
        }}
      />
    </>
  );
}

/** `orgSide`: shown in the organization portal, where revoking is the org admin's right (not a platform write). */
export function GrantTable({
  rows,
  onRevoke,
  showTenant,
  orgSide,
}: {
  rows: SupportGrantRow[];
  onRevoke?: (g: SupportGrantRow) => void;
  showTenant?: (g: SupportGrantRow) => string;
  orgSide?: boolean;
}) {
  const RevokeButton = orgSide ? Button : WriteButton;
  return (
    <DataTable
      rows={rows}
      rowKey={(r) => r.id}
      dense
      pageSize={100}
      columns={[
        ...(showTenant ? [{ key: 'tenant', header: t('p.col.org'), cell: (r: SupportGrantRow) => showTenant(r), sortable: false }] : []),
        { key: 'state', header: t('p.col.status'), cell: (r) => <GrantStateBadge g={r} />, sortable: false },
        { key: 'user', header: t('sa.support.user'), cell: (r) => r.platformUserName ?? r.platformUserId, sortable: false, hideBelow: 'md' },
        { key: 'granted', header: t('sa.support.grantedAt'), cell: (r) => fmtDateTime(r.startsAt), sortable: false, hideBelow: 'lg' },
        { key: 'expires', header: t('sa.support.expires'), cell: (r) => fmtDateTime(r.expiresAt), sortable: false },
        { key: 'reason', header: t('p.col.reason'), cell: (r) => (r.ticketRef ? `${r.reason} · ${r.ticketRef}` : r.reason), sortable: false },
        { key: 'revoked', header: t('sa.support.revokedCol'), cell: (r) => (r.revokedAt ? `${fmtDateTime(r.revokedAt)} · ${r.revokeReason ?? ''}` : '—'), sortable: false, hideBelow: 'lg' },
        ...(onRevoke
          ? [
              {
                key: 'actions',
                header: <span className="sr-only">{t('p.col.actions')}</span>,
                sortable: false,
                cell: (r: SupportGrantRow) =>
                  grantState(r) === 'ACTIVE' ? (
                    <RevokeButton size="xs" variant="danger" icon={ShieldOff} onClick={() => onRevoke(r)} aria-label={t('sa.support.revokeFor', { name: r.platformUserName ?? r.platformUserId })}>
                      {t('sa.support.revoke')}
                    </RevokeButton>
                  ) : null,
              },
            ]
          : []),
      ]}
    />
  );
}

export function RevokeDialog({ grant, onClose, onRevoke }: { grant: SupportGrantRow | null; onClose: () => void; onRevoke: (id: string, reason: string) => Promise<void> }) {
  return (
    <ReasonDialog
      open={Boolean(grant)}
      tone="danger"
      title={t('sa.support.revoke')}
      description={grant ? t('sa.support.revokeBody', { until: fmtDateTime(grant.expiresAt) }) : undefined}
      confirmLabel={t('sa.support.revoke')}
      onClose={onClose}
      onConfirm={(reason) => onRevoke(grant!.id, reason)}
    />
  );
}
