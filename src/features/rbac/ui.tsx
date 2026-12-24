/**
 * Shared building blocks of the Phase 4 screens: role status / channel / scope badges, permission labels from the
 * server catalogue, and the "why you cannot" explanations for FORBIDDEN and CHANNEL_NOT_ALLOWED.
 */
import type { ReactNode } from 'react';
import { Lock, Monitor, MonitorSmartphone, Smartphone, Ban } from 'lucide-react';
import { ApiError } from '@/api';
import { hasMessage, t, tn, type MessageKey } from '@/i18n';
import { Badge, EmptyState } from '@/components/ui';
import type { Tone } from '@/types';
import { pickLabel, seedPermissionName, setPermissionNamer } from '@/features/platform/errors';
import type { DataScope, LoginChannel, RoleChannel, RoleStatus } from './channel';
import type { Catalogue } from './schemas';

/* ---------------- permission labels (server catalogue, seed as fallback) ---------------- */
const labels = new Map<string, string>();
const channels = new Map<string, string>();

export function rememberCatalogue(c: Catalogue | undefined) {
  if (!c) return;
  for (const g of c.groups)
    for (const p of g.permissions) {
      labels.set(p.key, pickLabel(p.labels, undefined, p.key));
      channels.set(p.key, p.channel);
    }
}

export function permissionName(key: string): string {
  return labels.get(key) ?? seedPermissionName(key);
}
setPermissionNamer(permissionName);

/**
 * What a permission allows, in words: the server's description when the catalogue carries one, else the web's
 * `rbac.permHelp.<key>` text (organization terms applied), else nothing.
 */
export function permissionHelp(key: string, descriptionLabels?: { en: string; hi?: string | null; mr?: string | null } | null): string | null {
  const own = descriptionLabels ? pickLabel({ en: descriptionLabels.en, hi: descriptionLabels.hi ?? undefined, mr: descriptionLabels.mr ?? undefined }) : '';
  if (own) return own;
  const k = `rbac.permHelp.${key}`;
  return hasMessage(k) ? t(k as MessageKey) : null;
}

/* ---------------- badges ---------------- */
const STATUS_TONE: Record<RoleStatus, Tone> = {
  DRAFT: 'neutral',
  PENDING_CHANNEL_CONFIRMATION: 'amber',
  ACTIVE: 'green',
  RECONFIRMATION_REQUIRED: 'amber',
  INACTIVE: 'neutral',
};

export function roleStatusLabel(s: RoleStatus): string {
  return t(`rbac.status.${s}` as MessageKey);
}

export function RoleStatusBadge({ status }: { status: RoleStatus }) {
  return (
    <Badge tone={STATUS_TONE[status]} dot>
      <span data-testid="role-status" data-status={status}>
        {roleStatusLabel(status)}
      </span>
    </Badge>
  );
}

export function channelLabel(c: RoleChannel | LoginChannel | null | undefined): string {
  return t(`rbac.channel.${c ?? 'NONE'}` as MessageKey);
}

const CHANNEL_ICON = { WEB: Monitor, MOBILE: Smartphone, BOTH: MonitorSmartphone, NONE: Ban } as const;
const CHANNEL_TONE: Record<RoleChannel, Tone> = { WEB: 'blue', MOBILE: 'teal', BOTH: 'violet', NONE: 'neutral' };

export function ChannelBadge({ channel, testId }: { channel: RoleChannel | null | undefined; testId?: string }) {
  const c = channel ?? 'NONE';
  const Icon = CHANNEL_ICON[c];
  return (
    <Badge tone={CHANNEL_TONE[c]} icon={<Icon size={11} aria-hidden />}>
      <span data-testid={testId} data-channel={c}>
        {channelLabel(c)}
      </span>
    </Badge>
  );
}

/** A user's login channels (union). */
export function ChannelsBadge({ channels: list, testId }: { channels: LoginChannel[]; testId?: string }) {
  const c: RoleChannel = list.includes('WEB') && list.includes('MOBILE') ? 'BOTH' : list.includes('WEB') ? 'WEB' : list.includes('MOBILE') ? 'MOBILE' : 'NONE';
  return <ChannelBadge channel={c} testId={testId} />;
}

const SCOPE_TONE: Record<DataScope, Tone> = { OWN: 'neutral', REPORTING_SUBTREE: 'violet', TERRITORY_SUBTREE: 'teal', ORG: 'blue' };

export function scopeLabel(s: DataScope | string): string {
  return t(`rbac.scope.${s}` as MessageKey);
}
export function scopeHint(s: DataScope): string {
  return t(`rbac.scope.${s}.hint` as MessageKey);
}

/** A scope with its depth limit (CR-002): "Reporting team, direct reports only". */
export function scopeText(scope: DataScope | string, depth?: number | null): string {
  return typeof depth === 'number' && depth >= 1 ? tn('rbac.scope.depth', depth, { scope: scopeLabel(scope) }) : scopeLabel(scope);
}

export function ScopeBadge({ scope, depth, testId }: { scope: DataScope; depth?: number | null; testId?: string }) {
  return (
    <Badge tone={SCOPE_TONE[scope]}>
      <span data-testid={testId}>{scopeText(scope, depth)}</span>
    </Badge>
  );
}

/* ---------------- denied states ---------------- */
function detailPermission(e: unknown): string | null {
  if (!(e instanceof ApiError)) return null;
  const p = (e.details as { permission?: unknown } | undefined)?.permission;
  return typeof p === 'string' ? p : null;
}

/** Title + explanation of a 403 FORBIDDEN / CHANNEL_NOT_ALLOWED (with the permission when the server names it). */
export function deniedText(e: unknown): { title: string; body: string } {
  const permission = detailPermission(e);
  const name = permission ? permissionName(permission) : null;
  // Phase 5: the permission is held, but with a scope narrower than the whole organization.
  if ((e as { details?: { reason?: string } } | null)?.details?.reason === 'SCOPE_TOO_NARROW') return { title: t('rbac.denied.title'), body: t('err.FORBIDDEN.SCOPE_TOO_NARROW') };
  if (e instanceof ApiError && e.code === 'CHANNEL_NOT_ALLOWED') return { title: t('rbac.denied.channel.title'), body: name ? t('rbac.denied.channel.perm', { name }) : t('rbac.denied.channel.body') };
  return { title: t('rbac.denied.title'), body: name ? t('rbac.denied.perm', { name }) : t('rbac.denied.body') };
}

export function DeniedState({ error, compact, action }: { error?: unknown; compact?: boolean; action?: ReactNode }) {
  const v = deniedText(error);
  return (
    <div data-testid="denied-state" data-code={error instanceof ApiError ? error.code : 'FORBIDDEN'}>
      <EmptyState icon={Lock} title={v.title} description={v.body} compact={compact} action={action} />
    </div>
  );
}

/** Read-only note shown above an editor the user may see but not change. */
export function ReadOnlyHint({ permission }: { permission: string }) {
  return (
    <p className="mb-3 flex items-center gap-1.5 text-[13px] text-ink-3" data-testid="read-only">
      <Lock size={13} aria-hidden /> {t('rbac.readOnly', { name: permissionName(permission) })}
    </p>
  );
}
