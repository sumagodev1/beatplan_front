/* Dynamic forms on mobile: published forms assigned to my roles (offline flag), rendered from metadata and saved as entity records. */
import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { CheckCircle2, FileText, Lock, Send, WifiOff } from 'lucide-react';
import type { FormDef } from '@/types';
import { entityPerm } from '@/data/permissions';
import { displayValue, isFieldVisible, validateValues } from '@/lib/forms';
import { fmtDateTime, nowISO } from '@/lib/time';
import { uid } from '@/lib/utils';
import { Badge } from '@/components/ui';
import { DynamicForm } from '@/components/domain/DynamicForm';
import { toast } from '@/store/toast';
import { perform } from '../actions';
import { useMobile } from '../store';
import { formsFor, lastKnownPosition, referenceOptions, useMobileCtx } from '../lib';
import { ChipGroup, KV, MButton, MCard, MEmpty, MHeader, MList, MRow, MScreen, MSection } from '../ui';

const PURPOSE_LABEL: Record<FormDef['purpose'], string> = { VISIT: 'Visit', ENTITY: 'Record', TASK: 'Task', EXPENSE: 'Expense', ATTENDANCE: 'Attendance', SURVEY: 'Survey', INSPECTION: 'Inspection', ORDER: 'Order' };

function useFormAccess() {
  const { ws, perms } = useMobileCtx();
  return (f: FormDef) => {
    const ent = f.entityKey ? ws.entities.find((e) => e.key === f.entityKey && e.isActive) : undefined;
    const allowed = !ent || ent.isSystem || perms.has(entityPerm(ent.key, 'create'));
    return { ent, allowed };
  };
}

export function FormsScreen() {
  const { ws, me, term } = useMobileCtx();
  const navigate = useNavigate();
  const offline = useMobile((s) => s.offline);
  const access = useFormAccess();
  const [tab, setTab] = useState<'fill' | 'sent'>('fill');
  const forms = formsFor(ws, me);
  const fillable = forms.filter((f) => f.purpose !== 'VISIT');
  const visitForms = forms.filter((f) => f.purpose === 'VISIT');
  const entKeys = new Set(forms.map((f) => f.entityKey).filter(Boolean));
  const sent = ws.records.filter((r) => r.ownerUserId === me.id && entKeys.has(r.entityKey)).slice(0, 30);
  return (
    <MScreen header={<MHeader title="Forms" subtitle={`${forms.length} published for your role`} back />}>
      <div className="border-b border-line bg-surface px-4 py-2.5">
        <ChipGroup value={tab} onChange={setTab} options={[{ key: 'fill', label: 'Fill a form' }, { key: 'sent', label: 'My submissions', count: sent.length }]} />
      </div>
      {tab === 'fill' ? (
        <>
          <MSection title="Stand-alone forms">
            {fillable.length === 0 ? (
              <p className="text-[13px] text-ink-3">No stand-alone forms are assigned to your role.</p>
            ) : (
              <MList>
                {fillable.map((f) => {
                  const { ent, allowed } = access(f);
                  const blockedOffline = offline && !f.availableOffline;
                  return (
                    <MRow
                      key={f.id}
                      onClick={allowed ? () => navigate(`/m/forms/${f.key}`) : undefined}
                      left={<span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700">{allowed ? <FileText size={19} /> : <Lock size={18} />}</span>}
                      title={f.name}
                      subtitle={`${PURPOSE_LABEL[f.purpose]} · v${f.version}${ent ? ` · saves a ${ent.displayName.toLowerCase()}` : ''}`}
                      meta={
                        <div className="flex flex-wrap gap-1">
                          {f.availableOffline ? <Badge tone="green">offline ready</Badge> : <Badge tone={blockedOffline ? 'red' : 'neutral'}>online only</Badge>}
                          {!allowed && <Badge tone="neutral">no create permission</Badge>}
                        </div>
                      }
                    />
                  );
                })}
              </MList>
            )}
          </MSection>
          <MSection title={`${term.visit} forms`} className="pb-6">
            <MList>
              {visitForms.map((f) => (
                <MRow key={f.id} left={<span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-600"><FileText size={19} /></span>} title={f.name} subtitle={`Filled during a ${term.visit.toLowerCase()} · v${f.version} · ${f.fields.length} fields`} meta={f.availableOffline ? <Badge tone="green">offline ready</Badge> : <Badge tone="neutral">online only</Badge>} />
              ))}
              {visitForms.length === 0 && <p className="px-4 py-3 text-[13px] text-ink-3">None assigned.</p>}
            </MList>
          </MSection>
        </>
      ) : sent.length === 0 ? (
        <MEmpty icon={FileText} title="No submissions yet" />
      ) : (
        <div className="px-4 py-3">
          <MList>
            {sent.map((r) => {
              const ent = ws.entities.find((e) => e.key === r.entityKey);
              const first = ent?.fields.find((f) => f.type !== 'photo' && f.type !== 'signature' && r.data[f.key] !== undefined);
              return <MRow key={r.id} title={ent?.displayName ?? r.entityKey} subtitle={`${first ? `${first.label}: ${displayValue(first, r.data[first.key])} · ` : ''}${fmtDateTime(r.createdAt)}`} right={<Badge tone="blue">{r.status.toLowerCase()}</Badge>} />;
            })}
          </MList>
        </div>
      )}
    </MScreen>
  );
}

export function FormFillScreen() {
  const { key = '' } = useParams();
  const { ws, me } = useMobileCtx();
  const navigate = useNavigate();
  const offline = useMobile((s) => s.offline);
  const access = useFormAccess();
  const form = formsFor(ws, me).find((f) => f.key === key);
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [doneId, setDoneId] = useState<string | null>(null);
  const refOpts = useMemo(() => referenceOptions(ws, me.id), [ws, me.id]);
  const here = lastKnownPosition(ws, me.id);
  if (!form) return <MScreen header={<MHeader title="Form" back />}><MEmpty icon={FileText} title="Form not available" text="It may be unpublished or not assigned to your role." /></MScreen>;
  const { ent, allowed } = access(form);
  const blockedOffline = offline && !form.availableOffline;
  const visible = form.fields.filter((f) => isFieldVisible(f, values, form.fields));

  const submit = () => {
    const e = validateValues(form.fields, values);
    setErrors(e);
    if (Object.keys(e).length) return toast.error('Check the form', `${Object.keys(e).length} field(s) need attention`);
    const data = Object.fromEntries(visible.map((f) => [f.key, values[f.key]]));
    const amountField = form.fields.find((f) => f.type === 'currency' && /order_value|amount|total|value/i.test(f.key)) ?? (form.purpose === 'ORDER' ? form.fields.find((f) => f.type === 'currency') : undefined);
    const amount = amountField ? Number(values[amountField.key]) || undefined : undefined;
    const recordId = uid('rec');
    const ok = perform(
      { kind: 'FORM_SUBMIT', employeeId: me.id, formKey: form.key, formName: form.name, purpose: form.purpose, entityKey: ent?.key, recordId, values: data, at: nowISO(), location: here, nodeId: me.territoryNodeIds[0] ?? me.orgNodeId, amount },
      { successMessage: `${form.name} submitted` },
    );
    if (ok) setDoneId(recordId);
  };

  if (doneId) {
    const rec = ws.records.find((r) => r.id === doneId);
    const apr = ws.approvals.find((a) => a.refId === doneId);
    return (
      <MScreen header={<MHeader title={form.name} back="/m/forms" />} footer={<div className="grid grid-cols-2 gap-2"><MButton variant="secondary" onClick={() => { setValues({}); setDoneId(null); }}>Fill another</MButton><MButton onClick={() => navigate('/m/forms')}>Done</MButton></div>}>
        <div className="space-y-3 px-4 py-6">
          <div className="flex flex-col items-center text-center">
            <CheckCircle2 size={44} className="text-emerald-600" />
            <p className="mt-2 text-[16px] font-semibold">{offline ? 'Saved on this device' : 'Submitted'}</p>
            <p className="text-[13px] text-ink-3">{offline ? 'It will upload with your next sync.' : ent ? `A ${ent.displayName.toLowerCase()} record was created${rec ? ` with status “${rec.status.toLowerCase()}”` : ''}.` : 'Your answers were recorded.'}</p>
          </div>
          {apr && (
            <MCard>
              <KV label="Approval" value={`${apr.code} · ${apr.status.toLowerCase()}`} />
              <KV label="Route" value={apr.ruleName ?? 'Default'} />
            </MCard>
          )}
        </div>
      </MScreen>
    );
  }

  return (
    <MScreen header={<MHeader title={form.name} subtitle={`v${form.version} · ${PURPOSE_LABEL[form.purpose]}`} back />} footer={<MButton icon={Send} disabled={!allowed || blockedOffline} onClick={submit}>{offline ? 'Save offline' : 'Submit'}</MButton>}>
      <div className="space-y-3 px-4 py-4">
        {form.description && <p className="text-[13px] text-ink-3">{form.description}</p>}
        {!allowed && <div className="rounded-xl bg-red-50 px-3 py-2 text-[13px] text-red-800">Your roles cannot create {ent?.pluralName.toLowerCase()} — ask your admin for the “create” permission.</div>}
        {blockedOffline && (
          <div className="flex items-center gap-2 rounded-xl bg-slate-100 px-3 py-2 text-[13px] text-ink-2">
            <WifiOff size={16} /> This form isn't cached for offline use. Reconnect to fill it.
          </div>
        )}
        <MCard>
          <DynamicForm
            fields={form.fields}
            values={values}
            onChange={(v) => {
              setValues(v);
              if (Object.keys(errors).length) setErrors(validateValues(form.fields, v));
            }}
            errors={errors}
            mobile
            readOnly={!allowed || blockedOffline}
            referenceOptions={refOpts}
            currentLocation={here}
          />
        </MCard>
        <p className="text-center text-[12px] text-ink-3">
          {visible.length} of {form.fields.length} fields shown · conditional fields appear as you answer
        </p>
      </div>
    </MScreen>
  );
}
