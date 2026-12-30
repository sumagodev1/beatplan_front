/**
 * Transfer and deactivate / exit wizards (PHASE7_CONTRACT §11.3): choose the move (new reporting position, territory,
 * team, date — or DEACTIVATE / EXIT with the last working day) → the server lists the person's open work per dependent
 * group (`GET /dependents`) → choose KEEP / REASSIGN (to a person) / UNASSIGN per group; AUTO groups (approvals,
 * territories, placements, teams) are handled by the server and only shown → the server previews the whole move in a
 * rolled-back savepoint (same errors as the commit) → commit with a reason and an Idempotency-Key. History is kept:
 * reports for past dates still show the old structure.
 */
import { useEffect, useMemo, useState } from 'react';
import { ArrowRightLeft, LogOut } from 'lucide-react';
import { hasMessage, t, tn, type MessageKey } from '@/i18n';
import { fmtDate } from '@/lib/time';
import { useUserNames } from '@/features/studio/userNames';
import { Button, Callout, Checkbox, Dialog, Field, Input, Select, StepperBar } from '@/components/ui';
import { ActionError, useAttemptKey } from '@/features/platform/ui';
import { REPORTING_TREE, TERRITORY_TREE } from '@/features/hierarchy/schemas';
import { invalidateStudio } from '@/features/studio/hooks';
import { toast } from '@/store/toast';
import { employeesApi, teamsApi, type EmployeeExit, type EmployeeTransfer, type Reassignment } from './api';
import { isReassignMode, type Coded, type EmployeeDependent, type EmployeeDetail, type EmployeeMoveResult, type MoveSnapshot, type ReassignMode } from './schemas';
import { MasterSelect, PersonSelect, TerritorySelect, todayIso } from './ui';
import { HANDOVER_WARNINGS, PhoneContactBlock, handoverWarningIds, handoverWarningLine, type UnsentAfter } from '@/features/handover/moveTexts';

type Mode = 'TRANSFER' | 'EXIT';
/** §11.8.5: dependent groups that change hands immediately (a future `effectiveFrom` is refused for them). */
const HANDS_OVER_AT_ONCE = new Set(['customers', 'records']);
type ExitKind = EmployeeExit['kind'];
const known = (key: string, fallback: string) => (t(key as MessageKey) === key ? fallback : t(key as MessageKey));
export const groupLabel = (k: string) => known(`p7.dep.${k}`, k);
export const modeLabel = (m: string) => known(`p7.opt.${m}`, m);
/** One warning in words; a code this web does not know yet gets a general sentence, never dropped and never raw. */
export const moveWarning = (w: Coded) =>
  hasMessage(`p7.life.warn.${w.code}`)
    ? t(`p7.life.warn.${w.code}` as MessageKey).replace(/\{(\w+)\}/g, (_, k: string) => (k === 'group' ? groupLabel(String(w.params.group ?? '')) : String(w.params[k] ?? '')))
    : t('p7.life.warn.unknown', { code: w.code });

/** Days of one load warning listed one by one up to this many; more are said as one summary line. */
export const LOAD_DAYS_LISTED = 3;
const LOAD_CODES = new Set(['CAPACITY_EXCEEDED', 'DUPLICATE_VISIT']);
const numOf = (v: unknown) => (typeof v === 'number' ? v : Number(v) || 0);
/**
 * §P11-C48 A3: what the hand-over adds to the new person's days — CAPACITY_EXCEEDED { toUserId, date, planned, max }
 * and DUPLICATE_VISIT { toUserId, date, count, customerIds }, one per day. Per person and code: up to three days one
 * line each, more as one line with the first and last day; every other warning as `moveWarning`.
 */
export function moveWarningLines(ws: readonly Coded[], nameOf: (id: string) => string | undefined, done = false, after?: UnsentAfter): string[] {
  // review of 83b947a S9: the preview says what would happen, the answer after the change what is so now
  const k = (key: string) => (done ? `${key}.done` : key) as MessageKey;
  const out: string[] = [];
  const groups = new Map<string, Coded[]>();
  for (const w of ws) {
    if (HANDOVER_WARNINGS.has(w.code)) {
      out.push(handoverWarningLine(w, nameOf, done, after));
      continue;
    }
    if (!LOAD_CODES.has(w.code)) {
      out.push(moveWarning(w));
      continue;
    }
    const g = `${w.code}|${String(w.params.toUserId ?? '')}`;
    groups.set(g, [...(groups.get(g) ?? []), w]);
  }
  for (const [g, list] of groups) {
    const [code, to] = g.split('|');
    const name = (to && nameOf(to)) || t('p7.life.warn.newPerson');
    const days = [...list].sort((a, b) => String(a.params.date).localeCompare(String(b.params.date)));
    if (days.length <= LOAD_DAYS_LISTED) {
      for (const w of days)
        out.push(
          code === 'CAPACITY_EXCEEDED'
            ? t(k('p7.life.warn.CAPACITY_EXCEEDED'), { name, planned: numOf(w.params.planned), max: numOf(w.params.max), date: fmtDate(String(w.params.date)) })
              : tn(k('p7.life.warn.DUPLICATE_VISIT'), numOf(w.params.count), { name, date: fmtDate(String(w.params.date)) }),
        );
      continue;
    }
    const first = fmtDate(String(days[0].params.date));
    const last = fmtDate(String(days[days.length - 1].params.date));
    if (code === 'CAPACITY_EXCEEDED') {
      const top = days.reduce((a, b) => (numOf(b.params.planned) > numOf(a.params.planned) ? b : a));
      out.push(t(k('p7.life.warn.CAPACITY_EXCEEDED.many'), { name, days: days.length, first, last, planned: numOf(top.params.planned), max: numOf(top.params.max) }));
    } else {
      const total = days.reduce((a, b) => a + numOf(b.params.count), 0);
      out.push(t(k('p7.life.warn.DUPLICATE_VISIT.many'), { name, days: days.length, first, last, count: total }));
    }
  }
  return out;
}

/** One line per snapshot: status · reporting node · territories · team. */
export function SnapshotText({ s }: { s: MoveSnapshot | null }) {
  if (!s) return <span className="text-ink-3">—</span>;
  const terr = s.territories.map((x) => `${x.name}${x.isPrimary ? ` (${t('p7.terr.primary')})` : ''}`).join(', ');
  return (
    <span>
      {known(`status.${s.status}`, s.status)} · {s.reporting?.name ?? t('p7.life.noPosition')} · {terr || t('p7.life.noTerritory')} · {s.team?.name ?? t('p7.life.noTeam')}
    </span>
  );
}

export function LifecycleWizard({ mode, employee, onClose, onDone }: { mode: Mode; employee: EmployeeDetail; onClose: () => void; onDone: (r: EmployeeMoveResult) => void }) {
  const transfer = mode === 'TRANSFER';
  const [step, setStep] = useState(0);
  // step 0 — transfer
  const [toNode, setToNode] = useState<{ id: string | null; name: string | null }>({ id: null, name: null });
  const [changeTerritory, setChangeTerritory] = useState(false);
  const [territory, setTerritory] = useState<{ id: string | null; name: string | null }>({ id: null, name: null });
  const [teamChoice, setTeamChoice] = useState<string>('');
  const [teams, setTeams] = useState<{ id: string; name: string }[]>([]);
  const [date, setDate] = useState(todayIso());
  // step 0 — exit
  const [kind, setKind] = useState<ExitKind>('EXIT');
  const [exitReason, setExitReason] = useState<string | null>(null);
  const [revokeDevices, setRevokeDevices] = useState(true);
  const [wipe, setWipe] = useState(false);
  // step 1
  const [groups, setGroups] = useState<EmployeeDependent[] | null>(null);
  const [choices, setChoices] = useState<Record<string, { mode: ReassignMode; toUserId: string | null }>>({});
  // step 2
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<EmployeeMoveResult | null>(null);
  const [previewFor, setPreviewFor] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [tried, setTried] = useState(false);
  const attemptKey = useAttemptKey();

  useEffect(() => {
    if (!transfer) return;
    let live = true;
    teamsApi
      .list({ active: 'true' })
      .then((r) => live && setTeams(r.map((x) => ({ id: x.id, name: x.name }))))
      .catch(() => live && setTeams([]));
    return () => {
      live = false;
    };
  }, [transfer]);
  useEffect(() => setRevokeDevices(kind === 'EXIT'), [kind]);

  const editable = (g: EmployeeDependent) => g.modes.some(isReassignMode);
  const reassignments: Reassignment[] = useMemo(
    () => (groups ?? []).filter(editable).map((g) => ({ group: g.group, mode: choices[g.group]?.mode ?? 'KEEP', ...(choices[g.group]?.mode === 'REASSIGN' ? { toUserId: choices[g.group]?.toUserId ?? null } : {}) })),
    [groups, choices],
  );
  const body = useMemo((): EmployeeTransfer | EmployeeExit => {
    if (transfer)
      return {
        effectiveFrom: date,
        ...(toNode.id ? { reporting: { toNodeId: toNode.id } } : {}),
        ...(changeTerritory ? { territories: { primaryNodeId: territory.id, additionalNodeIds: [] } } : {}),
        ...(teamChoice ? { teamId: teamChoice === '-' ? null : teamChoice } : {}),
        reassignments,
        reason: reason.trim(),
      };
    return { kind, lastWorkingDay: date, reassignments, revokeDevices, wipe: revokeDevices && wipe, ...(exitReason ? { exitReasonCode: exitReason } : {}), reason: reason.trim() };
  }, [transfer, date, toNode.id, changeTerritory, territory.id, teamChoice, reassignments, reason, kind, revokeDevices, wipe, exitReason]);
  const bodyKey = JSON.stringify(body);
  const fresh = preview !== null && previewFor === bodyKey;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const loadDependents = () => {
    setTried(true);
    if (!date) return;
    return run(async () => {
      const d = await employeesApi.dependents(employee.id, date);
      setGroups(d.groups);
      setChoices(
        Object.fromEntries(
          d.groups.filter(editable).map((g) => {
            const def = transfer ? g.defaultTransferMode : g.defaultExitMode;
            return [g.group, { mode: isReassignMode(def) ? def : 'KEEP', toUserId: null }];
          }),
        ),
      );
      setStep(1);
      setTried(false);
    });
  };
  const missingTarget = reassignments.filter((r) => r.mode === 'REASSIGN' && !r.toUserId);
  const loadPreview = () => {
    setTried(true);
    if (!reason.trim()) return;
    return run(async () => {
      const r = transfer ? await employeesApi.transferPreview(employee.id, body as EmployeeTransfer) : await employeesApi.exitPreview(employee.id, body as EmployeeExit);
      setPreview(r);
      setPreviewFor(bodyKey);
    });
  };
  const commit = () =>
    run(async () => {
      const key = attemptKey(transfer ? 'employee.transfer' : 'employee.exit', employee.id, body);
      const r = transfer ? await employeesApi.transfer(employee.id, body as EmployeeTransfer, key) : await employeesApi.exit(employee.id, body as EmployeeExit, key);
      invalidateStudio();
      toast.success(transfer ? t('p7.life.transferred', { name: employee.name }) : kind === 'EXIT' ? t('p7.life.exited', { name: employee.name }) : t('p7.life.deactivated', { name: employee.name }));
      onDone(r);
      onClose();
    });

  const steps = [transfer ? t('p7.life.stepWhere') : t('p7.life.stepWhen'), t('p7.life.stepDependents'), t('p7.life.stepConfirm')];
  const personDays = transfer ? t('p7.life.from') : t('p7.life.lastDay');
  return (
    <Dialog
      open
      size="xl"
      onClose={onClose}
      icon={transfer ? ArrowRightLeft : LogOut}
      tone={transfer ? 'default' : 'danger'}
      title={transfer ? t('p7.life.transferTitle', { name: employee.name }) : t('p7.life.exitTitle', { name: employee.name })}
      footer={
        <>
          {step > 0 && (
            <Button variant="ghost" onClick={() => setStep(step - 1)} className="mr-auto">
              {t('common.back')}
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          {step === 0 && (
            <Button variant="primary" loading={busy} onClick={loadDependents} data-testid="p7-life-preview">
              {t('p7.life.showWork')}
            </Button>
          )}
          {step === 1 && (
            <Button variant="primary" onClick={() => (missingTarget.length ? setTried(true) : (setTried(false), setStep(2)))} data-testid="p7-life-next">
              {t('p7.life.next')}
            </Button>
          )}
          {step === 2 && !fresh && (
            <Button variant="primary" loading={busy} onClick={loadPreview} data-testid="p7-life-check">
              {t('p7.life.check')}
            </Button>
          )}
          {step === 2 && fresh && (
            <Button variant={transfer ? 'primary' : 'danger'} loading={busy} onClick={commit} data-testid="p7-life-commit">
              {transfer ? t('p7.life.commitTransfer') : kind === 'EXIT' ? t('p7.life.commitExit') : t('p7.life.commitDeactivate')}
            </Button>
          )}
        </>
      }
    >
      <div data-testid={`p7-life-${mode.toLowerCase()}`}>
        <StepperBar steps={steps} current={step} label={t('p7.life.steps')} />
        <div className="mt-4 space-y-3">
          {step === 0 && transfer && (
            <>
              <TerritorySelect treeKey={REPORTING_TREE} label={t('p7.life.toNode')} value={toNode.id} name={toNode.name} onChange={(id, name) => setToNode({ id, name })} testId="p7-life-node" />
              <Checkbox checked={changeTerritory} onChange={setChangeTerritory} label={t('p7.life.changeTerritory')} data-testid="p7-life-change-territory" />
              {changeTerritory && <TerritorySelect treeKey={TERRITORY_TREE} label={t('p7.life.toTerritory')} value={territory.id} name={territory.name} onChange={(id, name) => setTerritory({ id, name })} testId="p7-life-territory" />}
              <Field label={t('p7.life.team')} hint={t('p7.life.teamHint')}>
                <Select value={teamChoice} onChange={setTeamChoice} options={[{ value: '', label: t('p7.life.teamKeep') }, { value: '-', label: t('p7.life.teamLeave') }, ...teams.map((x) => ({ value: x.id, label: x.name }))]} data-testid="p7-life-team" />
              </Field>
              <Field label={personDays} required hint={t('p7.life.fromHint')} error={tried && !date ? t('common.required') : null}>
                <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} data-testid="p7-life-date" />
              </Field>
            </>
          )}
          {step === 0 && !transfer && (
            <>
              <fieldset className="flex flex-wrap gap-4" data-testid="p7-life-kind">
                <legend className="mb-1 text-sm font-medium text-ink-1">{t('p7.life.kind')}</legend>
                {(['DEACTIVATE', 'EXIT'] as const).map((k) => (
                  <label key={k} className="flex items-start gap-2 text-sm">
                    <input type="radio" name="exit-kind" checked={kind === k} onChange={() => setKind(k)} className="mt-1 accent-[var(--brand)]" data-testid={`p7-life-kind-${k}`} />
                    <span>
                      <span className="font-medium text-ink-1">{t(`p7.life.kind.${k}` as MessageKey)}</span>
                      <span className="block text-xs text-ink-3">{t(`p7.life.kindHint.${k}` as MessageKey)}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
              <Field label={personDays} required hint={t('p7.life.lastDayHint')} error={tried && !date ? t('common.required') : null}>
                <Input type="date" value={date} max={todayIso()} onChange={(e) => setDate(e.target.value)} data-testid="p7-life-date" />
              </Field>
              <MasterSelect listKey="exit_reason" label={t('p7.life.exitReason')} value={exitReason} onChange={setExitReason} testId="p7-life-exit-reason" />
              <Checkbox checked={revokeDevices} onChange={setRevokeDevices} label={t('p7.life.revokeDevices')} data-testid="p7-life-revoke" />
              {revokeDevices && <Checkbox checked={wipe} onChange={setWipe} label={t('p7.life.wipe')} data-testid="p7-life-wipe" />}
              <Callout tone="warning">{kind === 'EXIT' ? t('p7.life.exitWarning') : t('p7.life.deactivateWarning')}</Callout>
            </>
          )}
          {step === 1 && groups && (
            <>
              <p className="text-sm text-ink-2">{t('p7.life.dependentsHint')}</p>
              <ul className="space-y-2" data-testid="p7-life-groups">
                {groups.map((g) => {
                  const ch = choices[g.group];
                  const auto = !editable(g);
                  const fixed = transfer ? g.defaultTransferMode : g.defaultExitMode;
                  return (
                    <li key={g.group} className="rounded-xl border border-line p-3" data-testid={`p7-life-group-${g.group}`}>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-medium text-ink-1">
                          {groupLabel(g.group)} <span className="text-ink-3">({g.count})</span>
                        </p>
                        {auto ? (
                          <span className="ml-auto text-[13px] text-ink-3" data-testid={`p7-life-${g.group}-auto`}>
                            {modeLabel(fixed)}
                          </span>
                        ) : (
                          g.count > 0 && (
                            <fieldset className="ml-auto flex flex-wrap gap-3">
                              <legend className="sr-only">{t('p7.life.whatHappens', { group: groupLabel(g.group) })}</legend>
                              {g.modes.filter(isReassignMode).map((o) => (
                                <label key={o} className="flex items-center gap-1.5 text-[13px]">
                                  <input type="radio" name={`opt-${g.group}`} checked={ch?.mode === o} onChange={() => setChoices((c) => ({ ...c, [g.group]: { mode: o, toUserId: c[g.group]?.toUserId ?? null } }))} className="accent-[var(--brand)]" data-testid={`p7-life-${g.group}-${o}`} />
                                  {modeLabel(o)}
                                </label>
                              ))}
                            </fieldset>
                          )
                        )}
                      </div>
                      {g.sample.length > 0 && (
                        <p className="mt-1 text-xs text-ink-3">
                          {g.sample.map((x) => x.label).join(' · ')}
                          {g.count > g.sample.length ? ' …' : ''}
                        </p>
                      )}
                      {/* UI review M19: work kept with a person who is leaving is called out, with hand-over recommended. */}
                      {!transfer && kind === 'EXIT' && !auto && ch?.mode === 'KEEP' && g.count > 0 && (
                        <div className="mt-2" data-testid={`p7-life-${g.group}-keep-warning`}>
                          <Callout tone="warning">{t('p7.life.keepOnExit', { count: g.count, group: groupLabel(g.group).toLowerCase(), handOver: modeLabel('REASSIGN') })}</Callout>
                        </div>
                      )}
                      {/* §11.8.5: customers and records change hands at once — a future transfer date cannot move them. */}
                      {transfer && date > todayIso() && HANDS_OVER_AT_ONCE.has(g.group) && !auto && (ch?.mode === 'REASSIGN' || ch?.mode === 'UNASSIGN') && g.count > 0 && (
                        <p className="mt-2 text-xs text-amber-800" data-testid={`p7-life-${g.group}-future`}>
                          {t('err.field.FUTURE_HANDOVER_NOT_SUPPORTED', { group: groupLabel(g.group).toLowerCase() })}
                        </p>
                      )}
                      {!auto && ch?.mode === 'REASSIGN' && g.count > 0 && (
                        <div className="mt-2">
                          <PersonSelect label={t('p7.life.moveTo')} value={ch.toUserId} onChange={(id) => setChoices((c) => ({ ...c, [g.group]: { mode: 'REASSIGN', toUserId: id } }))} exclude={[employee.id]} allowNone={false} error={tried && !ch.toUserId ? t('common.required') : null} testId={`p7-life-${g.group}-target`} />
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          {step === 2 && (
            <>
              <Field label={t('p7.reason')} required error={tried && !reason.trim() ? t('common.required') : null}>
                <Input value={reason} onChange={(e) => setReason(e.target.value)} data-testid="p7-life-reason" />
              </Field>
              {!fresh && <p className="text-sm text-ink-2">{t('p7.life.checkHint')}</p>}
              {fresh && preview && <MoveSummary r={preview} />}
            </>
          )}
          <ActionError error={error} />
        </div>
      </div>
    </Dialog>
  );
}

/** The server's preview (or commit) of a move: before → after, work handed over, approvals, sessions, warnings. */
export function MoveSummary({ r }: { r: EmployeeMoveResult }) {
  const names = useUserNames([...r.warnings.map((w) => (typeof w.params.toUserId === 'string' ? w.params.toUserId : '')).filter(Boolean), ...handoverWarningIds(r.warnings)]);
  return (
    <div className="space-y-2 text-sm" data-testid="p7-life-summary">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <dt className="text-ink-3">{t('p7.life.before')}</dt>
        <dd data-testid="p7-life-before">
          <SnapshotText s={r.before} />
        </dd>
        <dt className="text-ink-3">{t('p7.life.after')}</dt>
        <dd data-testid="p7-life-after">
          <SnapshotText s={r.after} />
        </dd>
        <dt className="text-ink-3">{t('p7.life.effective')}</dt>
        <dd>{r.effectiveFrom}</dd>
      </dl>
      <ul className="list-disc space-y-0.5 pl-5 text-ink-2">
        {r.reassignments
          .filter((x) => x.count > 0)
          .map((x) => (
            <li key={x.group}>
              {groupLabel(x.group)} ({x.count}): {modeLabel(x.mode)}
            </li>
          ))}
        {r.approvalsRerouted > 0 && <li>{t('p7.life.approvalsRerouted', { count: r.approvalsRerouted })}</li>}
        {r.revokedSessions > 0 && <li>{t('p7.life.revokedSessions', { count: r.revokedSessions })}</li>}
        {r.revokedDevices > 0 && <li>{t('p7.life.revokedDevices', { count: r.revokedDevices })}</li>}
      </ul>
      {r.warnings.length > 0 && (
        <Callout tone="warning">
          <ul className="space-y-0.5" data-testid="p7-life-warnings">
            {moveWarningLines(r.warnings, (id) => names.get(id), !r.preview, r.contact?.unsentAfter).map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </Callout>
      )}
      {r.contact && <PhoneContactBlock contact={r.contact} />}
    </div>
  );
}
