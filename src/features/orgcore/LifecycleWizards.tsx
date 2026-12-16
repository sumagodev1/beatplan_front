/**
 * Transfer and exit wizards (PHASE7_CONTRACT §2, I.3 "Transfer / deactivate"): choose the new node (transfer) or the
 * last working day (exit) → the server previews every dependent group (customers, beats, future visits, records,
 * pending approvals, teams, territories, placements) → choose what happens to each group (keep, move to a person,
 * unassign, end, re-route) → commit with an effective date and a reason in one server transaction. History is kept:
 * reports for past dates still show the old structure.
 */
import { useState } from 'react';
import { ArrowRightLeft, LogOut } from 'lucide-react';
import { t, type MessageKey } from '@/i18n';
import { Button, Callout, Dialog, Field, Input, StepperBar } from '@/components/ui';
import { ActionError } from '@/features/platform/ui';
import { REPORTING_TREE } from '@/features/hierarchy/schemas';
import { invalidateStudio } from '@/features/studio/hooks';
import { toast } from '@/store/toast';
import { employeesApi, type Reassignment } from './api';
import type { DependentsPreview, EmployeeDetail, ReassignOption } from './schemas';
import { MasterSelect, PersonSelect, TerritorySelect, todayIso } from './ui';

type Mode = 'TRANSFER' | 'EXIT';
const groupLabel = (k: string) => (t(`p7.dep.${k}` as MessageKey) === `p7.dep.${k}` ? k : t(`p7.dep.${k}` as MessageKey));
const optionLabel = (o: ReassignOption) => t(`p7.opt.${o}` as MessageKey);

export function LifecycleWizard({ mode, employee, onClose, onDone }: { mode: Mode; employee: EmployeeDetail; onClose: () => void; onDone: (e: EmployeeDetail) => void }) {
  const [step, setStep] = useState(0);
  const [toNode, setToNode] = useState<{ id: string | null; name: string | null }>({ id: null, name: null });
  const [date, setDate] = useState(todayIso());
  const [exitReason, setExitReason] = useState<string | null>(null);
  const [preview, setPreview] = useState<DependentsPreview | null>(null);
  const [choices, setChoices] = useState<Reassignment>({});
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [tried, setTried] = useState(false);
  const transfer = mode === 'TRANSFER';

  const loadPreview = async () => {
    setTried(true);
    if (!date || (transfer && !toNode.id)) return;
    setBusy(true);
    setError(null);
    try {
      const p = transfer ? await employeesApi.transferPreview(employee.id, { toNodeId: toNode.id!, effectiveFrom: date }) : await employeesApi.exitPreview(employee.id, { effectiveDate: date });
      setPreview(p);
      setChoices(Object.fromEntries(p.groups.map((g) => [g.key, { option: g.defaultOption, targetUserId: null, targetNodeId: null }])));
      setStep(1);
      setTried(false);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const missingTarget = preview?.groups.filter((g) => g.count > 0 && choices[g.key]?.option === 'MOVE_TO_USER' && !choices[g.key]?.targetUserId) ?? [];
  const commit = async () => {
    setTried(true);
    if (!reason.trim() || missingTarget.length) return;
    setBusy(true);
    setError(null);
    try {
      const r = transfer ? await employeesApi.transfer(employee.id, { toNodeId: toNode.id!, effectiveFrom: date, reassign: choices, reason }) : await employeesApi.exit(employee.id, { effectiveDate: date, exitReasonCode: exitReason, reassign: choices, reason });
      invalidateStudio();
      toast.success(transfer ? t('p7.life.transferred', { name: employee.name }) : t('p7.life.exited', { name: employee.name }));
      onDone(r.employee);
      onClose();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const steps = [transfer ? t('p7.life.stepWhere') : t('p7.life.stepWhen'), t('p7.life.stepDependents'), t('p7.life.stepConfirm')];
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
            <Button variant="primary" loading={busy} onClick={loadPreview} data-testid="p7-life-preview">
              {t('p7.life.preview')}
            </Button>
          )}
          {step === 1 && (
            <Button variant="primary" onClick={() => (missingTarget.length ? setTried(true) : setStep(2))} data-testid="p7-life-next">
              {t('p7.life.next')}
            </Button>
          )}
          {step === 2 && (
            <Button variant={transfer ? 'primary' : 'danger'} loading={busy} onClick={commit} data-testid="p7-life-commit">
              {transfer ? t('p7.life.commitTransfer') : t('p7.life.commitExit')}
            </Button>
          )}
        </>
      }
    >
      <div data-testid={`p7-life-${mode.toLowerCase()}`}>
        <StepperBar steps={steps} current={step} label={t('p7.life.steps')} />
        <div className="mt-4 space-y-3">
          {step === 0 && (
            <>
              {transfer && <TerritorySelect treeKey={REPORTING_TREE} label={t('p7.life.toNode')} value={toNode.id} name={toNode.name} onChange={(id, name) => setToNode({ id, name })} allowNone={false} error={tried && !toNode.id ? t('common.required') : null} testId="p7-life-node" />}
              <Field label={transfer ? t('p7.life.from') : t('p7.life.lastDay')} required hint={transfer ? t('p7.life.fromHint') : t('p7.life.lastDayHint')} error={tried && !date ? t('common.required') : null}>
                <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} data-testid="p7-life-date" />
              </Field>
              {!transfer && <MasterSelect listKey="exit_reason" label={t('p7.life.exitReason')} value={exitReason} onChange={setExitReason} testId="p7-life-exit-reason" />}
              {!transfer && <Callout tone="warning">{t('p7.life.exitWarning')}</Callout>}
            </>
          )}
          {step === 1 && preview && (
            <>
              <p className="text-sm text-ink-2">{t('p7.life.dependentsHint')}</p>
              <ul className="space-y-2" data-testid="p7-life-groups">
                {preview.groups.map((g) => {
                  const ch = choices[g.key];
                  return (
                    <li key={g.key} className="rounded-xl border border-line p-3" data-testid={`p7-life-group-${g.key}`}>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-medium text-ink-1">
                          {groupLabel(g.key)} <span className="text-ink-3">({g.count})</span>
                        </p>
                        {g.count > 0 && (
                          <fieldset className="ml-auto flex flex-wrap gap-3">
                            <legend className="sr-only">{t('p7.life.whatHappens', { group: groupLabel(g.key) })}</legend>
                            {g.options.map((o) => (
                              <label key={o} className="flex items-center gap-1.5 text-[13px]">
                                <input type="radio" name={`opt-${g.key}`} checked={ch?.option === o} onChange={() => setChoices((c) => ({ ...c, [g.key]: { ...c[g.key], option: o } }))} className="accent-[var(--brand)]" data-testid={`p7-life-${g.key}-${o}`} />
                                {optionLabel(o)}
                              </label>
                            ))}
                          </fieldset>
                        )}
                      </div>
                      {g.sample.length > 0 && <p className="mt-1 text-xs text-ink-3">{g.sample.map((s) => s.label).join(' · ')}{g.count > g.sample.length ? ' …' : ''}</p>}
                      {ch?.option === 'MOVE_TO_USER' && g.count > 0 && (
                        <div className="mt-2">
                          <PersonSelect label={t('p7.life.moveTo')} value={ch.targetUserId ?? null} onChange={(id) => setChoices((c) => ({ ...c, [g.key]: { ...c[g.key], targetUserId: id } }))} exclude={[employee.id]} allowNone={false} error={tried && !ch.targetUserId ? t('common.required') : null} testId={`p7-life-${g.key}-target`} />
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          {step === 2 && preview && (
            <>
              <ul className="list-disc space-y-0.5 pl-5 text-sm text-ink-2" data-testid="p7-life-summary">
                {transfer && <li>{t('p7.life.sumTransfer', { node: toNode.name ?? '', date })}</li>}
                {!transfer && <li>{t('p7.life.sumExit', { date })}</li>}
                {preview.groups
                  .filter((g) => g.count > 0)
                  .map((g) => (
                    <li key={g.key}>
                      {groupLabel(g.key)} ({g.count}): {optionLabel(choices[g.key]?.option ?? g.defaultOption)}
                    </li>
                  ))}
                {!transfer && <li>{t('p7.life.sumRevoke')}</li>}
              </ul>
              <Field label={t('p7.reason')} required error={tried && !reason.trim() ? t('common.required') : null}>
                <Input value={reason} onChange={(e) => setReason(e.target.value)} data-testid="p7-life-reason" />
              </Field>
            </>
          )}
          <ActionError error={error} />
        </div>
      </div>
    </Dialog>
  );
}
