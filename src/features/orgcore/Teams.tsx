/**
 * Teams (PHASE7_CONTRACT §2, I.3): teams with a lead and effective-dated members, used for assigning beats, plans,
 * tasks and reports alongside the reporting tree. Changes carry a reason; ended memberships stay in history.
 */
import { useState } from 'react';
import { Plus, UserMinus, UserPlus, UsersRound } from 'lucide-react';
import { t } from '@/i18n';
import { useTerm } from '@/hooks';
import { Badge, Button, Card, Checkbox, EmptyState, Field, Input, ListRow, PageHeader, Switch } from '@/components/ui';
import { ErrorState, LoadingState, ReasonDialog, useDialog } from '@/features/platform/ui';
import { DeniedState, ReadOnlyHint } from '@/features/rbac/ui';
import { invalidateStudio, useStudioCached } from '@/features/studio/hooks';
import { toast } from '@/store/toast';
import { teamsApi } from './api';
import type { Team, TeamMember } from './schemas';
import { PersonSelect, TerritorySelect, todayIso, useP7 } from './ui';

export default function TeamsPage() {
  const p = useP7();
  const term = useTerm();
  const teams = useStudioCached('p7-teams', () => teamsApi.list(), p.teamView);
  const [sel, setSel] = useState<string | null>(null);
  const [editing, setEditing] = useState<Team | 'new' | null>(null);
  if (!p.teamView) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'team.record.view' } }} />;
  const team = teams.data?.find((x) => x.id === sel) ?? teams.data?.[0] ?? null;
  return (
    <>
      <PageHeader
        icon={UsersRound}
        title={t('p7.teams.title')}
        description={t('p7.teams.subtitle')}
        breadcrumbs={[{ label: term.employees, to: '/org/employees' }, { label: t('p7.teams.title') }]}
        actions={
          p.teamManage && (
            <Button variant="primary" icon={Plus} onClick={() => setEditing('new')} data-testid="p7-team-add">
              {t('p7.teams.add')}
            </Button>
          )
        }
      />
      {!p.teamManage && <ReadOnlyHint permission="team.record.manage" />}
      {teams.error && !teams.data ? (
        <ErrorState error={teams.error} onRetry={teams.reload} />
      ) : !teams.data ? (
        <LoadingState />
      ) : teams.data.length === 0 ? (
        <EmptyState icon={UsersRound} title={t('p7.teams.empty')} description={t('p7.teams.emptyHint')} />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
          <Card padded={false}>
            <ul aria-label={t('p7.teams.title')} data-testid="p7-team-list">
              {teams.data.map((x) => (
                <li key={x.id}>
                  <ListRow active={team?.id === x.id} onClick={() => setSel(x.id)} title={x.name} subtitle={`${x.code} · ${t('p7.teams.members', { n: x.memberCount })}${x.lead?.name ? ` · ${t('p7.teams.leadIs', { name: x.lead.name })}` : ''}`} right={!x.active ? <Badge>{t('st.inactive')}</Badge> : undefined} />
                </li>
              ))}
            </ul>
          </Card>
          {team && <TeamPanel key={team.id} team={team} canEdit={p.teamManage} onEdit={() => setEditing(team)} />}
        </div>
      )}
      {editing && <TeamDialog team={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={(x) => setSel(x.id)} />}
    </>
  );
}

function TeamPanel({ team, canEdit, onEdit }: { team: Team; canEdit: boolean; onEdit: () => void }) {
  const [all, setAll] = useState(false);
  const members = useStudioCached(`p7-team-members:${team.id}:${all}`, () => teamsApi.members(team.id, { history: all }));
  const [adding, setAdding] = useState(false);
  const end = useDialog<TeamMember>();
  const [endDate, setEndDate] = useState(todayIso());
  const today = todayIso();
  return (
    <Card data-testid="p7-team-panel">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-base font-semibold text-ink-1">{team.name}</h2>
        <Switch size="sm" checked={all} onChange={setAll} label={t('p7.teams.showEnded')} />
        {canEdit && (
          <>
            <Button size="sm" variant="ghost" onClick={onEdit}>
              {t('st.edit')}
            </Button>
            <Button size="sm" icon={UserPlus} onClick={() => setAdding(true)} data-testid="p7-team-member-add">
              {t('p7.teams.addMember')}
            </Button>
          </>
        )}
      </div>
      {members.error && !members.data ? (
        <ErrorState error={members.error} onRetry={members.reload} compact />
      ) : !members.data ? (
        <LoadingState />
      ) : members.data.length === 0 ? (
        <EmptyState compact title={t('p7.teams.noMembers')} />
      ) : (
        <ul data-testid="p7-team-members">
          {members.data.map((m) => {
            const ended = m.effectiveTo !== null && m.effectiveTo < today;
            return (
              <li key={m.membershipId} className="flex flex-wrap items-center gap-2 border-b border-line py-2 last:border-0">
                <span className="font-medium text-ink-1">{m.name}</span>
                {m.isPrimary && <Badge tone="green">{t('p7.terr.primary')}</Badge>}
                {m.employeeCode && <span className="font-mono text-xs text-ink-3">{m.employeeCode}</span>}
                <span className="text-xs text-ink-3">{t('p7.dates', { from: m.effectiveFrom, to: m.effectiveTo ?? t('p7.open') })}</span>
                {ended && <Badge>{t('p7.ended')}</Badge>}
                {canEdit && !ended && (
                  <Button size="xs" variant="ghost" icon={UserMinus} className="ml-auto" onClick={() => end.open(m)} aria-label={t('p7.teams.removeOf', { name: m.name })}>
                    {t('p7.teams.remove')}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {adding && <AddMemberDialog team={team} onClose={() => setAdding(false)} />}
      <ReasonDialog
        open={end.isOpen}
        title={t('p7.teams.removeOf', { name: end.item?.name ?? '' })}
        confirmLabel={t('p7.teams.remove')}
        onClose={end.close}
        onConfirm={async (reason) => {
          // §11.2: removal applies from `effectiveFrom` (the membership ends the day before).
          await teamsApi.changeMembers(team.id, { remove: [end.item!.userId], effectiveFrom: endDate, reason });
          end.close();
          invalidateStudio();
          toast.success(t('p7.saved'));
        }}
      >
        <Field label={t('p7.teams.removeFrom')} required>
          <Input type="date" value={endDate} min={todayIso()} onChange={(e) => setEndDate(e.target.value)} />
        </Field>
      </ReasonDialog>
    </Card>
  );
}

function AddMemberDialog({ team, onClose }: { team: Team; onClose: () => void }) {
  const [user, setUser] = useState<string | null>(null);
  const [from, setFrom] = useState(todayIso());
  const [primary, setPrimary] = useState(true);
  return (
    <ReasonDialog
      open
      title={t('p7.teams.addMemberTo', { team: team.name })}
      confirmLabel={t('st.add')}
      canConfirm={Boolean(user && from)}
      missing={[!user && t('p7.teams.person')].filter((x): x is string => Boolean(x))}
      onClose={onClose}
      onConfirm={async (reason) => {
        await teamsApi.changeMembers(team.id, { add: [{ userId: user!, isPrimary: primary }], effectiveFrom: from, reason });
        invalidateStudio();
        toast.success(t('p7.saved'));
        onClose();
      }}
    >
      <div className="space-y-3">
        <PersonSelect label={t('p7.teams.person')} value={user} onChange={(id) => setUser(id)} allowNone={false} testId="p7-team-member-user" />
        <Field label={t('p7.terr.from')} required>
          <Input type="date" value={from} min={todayIso()} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Checkbox checked={primary} onChange={setPrimary} label={t('p7.teams.primary')} description={t('p7.teams.primaryHint')} />
      </div>
    </ReasonDialog>
  );
}

function TeamDialog({ team, onClose, onSaved }: { team: Team | null; onClose: () => void; onSaved: (t: Team) => void }) {
  const [code, setCode] = useState(team?.code ?? '');
  const [name, setName] = useState(team?.name ?? '');
  const term = useTerm();
  const [lead, setLead] = useState<string | null>(team?.lead?.id ?? null);
  const [node, setNode] = useState<{ id: string | null; name: string | null }>({ id: team?.territory?.nodeId ?? null, name: team?.territory?.name ?? null });
  const [active, setActive] = useState(team?.active ?? true);
  return (
    <ReasonDialog
      open
      title={team ? t('p7.teams.editOf', { name: team.name }) : t('p7.teams.add')}
      confirmLabel={t('p7.save')}
      canConfirm={Boolean(code.trim() && name.trim())}
      missing={[!code.trim() && t('p7.code'), !name.trim() && t('p7.name')].filter((x): x is string => Boolean(x))}
      onClose={onClose}
      onConfirm={async (reason) => {
        const saved = team
          ? await teamsApi.update(team.id, { name, leadUserId: lead, territoryNodeId: node.id, active, version: team.version, reason })
          : await teamsApi.create({ code, name, leadUserId: lead, territoryNodeId: node.id, reason });
        invalidateStudio();
        toast.success(t('p7.saved'));
        onSaved(saved);
        onClose();
      }}
    >
      <div className="space-y-3" data-testid="p7-team-dialog">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('p7.code')} required>
            <Input value={code} disabled={Boolean(team)} onChange={(e) => setCode(e.target.value.toUpperCase())} data-testid="p7-team-code" />
          </Field>
          <Field label={t('p7.name')} required>
            <Input value={name} onChange={(e) => setName(e.target.value)} data-testid="p7-team-name" />
          </Field>
        </div>
        <PersonSelect label={t('p7.teams.lead')} value={lead} name={team?.lead?.name} onChange={(id) => setLead(id)} testId="p7-team-lead" />
        <TerritorySelect label={term.territory} value={node.id} name={node.name} onChange={(id, name) => setNode({ id, name })} testId="p7-team-node" />
        {team && <Switch checked={active} onChange={setActive} label={t('st.active')} />}
      </div>
    </ReasonDialog>
  );
}
