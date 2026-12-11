/* Offline sync queue and field-level conflict resolution. */
import { useState } from 'react';
import { AlertOctagon, CheckCircle2, CloudOff, CloudUpload, GitMerge, RotateCw, Trash2, Wifi, WifiOff, Zap } from 'lucide-react';
import { fmtDateTime, relativeTime } from '@/lib/time';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui';
import { toast } from '@/store/toast';
import { createConflictScenario, resolveConflict, syncNow } from '../actions';
import { mobile, useMobile, type ConflictChoice, type SyncConflict } from '../store';
import { useMobileCtx } from '../lib';
import { ChipGroup, MButton, MCard, MEmpty, MHeader, MInput, MList, MRow, MScreen, MSwitchRow, Sheet, SimTag } from '../ui';

const STATUS_TONE = { PENDING: 'amber', FAILED: 'red', CONFLICT: 'red', SYNCED: 'green' } as const;

export function SyncScreen() {
  const { me } = useMobileCtx();
  const offline = useMobile((s) => s.offline);
  const queue = useMobile((s) => s.queue);
  const conflicts = useMobile((s) => s.conflicts);
  const lastSyncAt = useMobile((s) => s.lastSyncAt);
  const [tab, setTab] = useState<'queue' | 'conflicts' | 'done'>(conflicts.length ? 'conflicts' : 'queue');
  const [discard, setDiscard] = useState<string | null>(null);
  const open = queue.filter((q) => q.status === 'PENDING' || q.status === 'FAILED');
  const failed = queue.filter((q) => q.status === 'FAILED').length;
  const synced = queue.filter((q) => q.status === 'SYNCED').slice().reverse();

  return (
    <MScreen header={<MHeader title="Sync" subtitle={lastSyncAt ? `Last sync ${relativeTime(lastSyncAt)}` : 'Not synced yet'} back />}>
      <div className="space-y-3 px-4 py-4">
        <MCard className={cn('p-0', offline && 'border-slate-400')}>
          <MSwitchRow icon={offline ? WifiOff : Wifi} checked={offline} onChange={(v) => mobile.set({ offline: v })} label="Offline mode" description={offline ? 'No connection (simulated) — actions are queued on the device' : 'Connected (simulated)'} />
        </MCard>
        <div className="grid grid-cols-3 gap-2 text-center">
          <Stat label="Queued" value={open.length - failed} tone="amber" />
          <Stat label="Failed" value={failed} tone="red" />
          <Stat label="Conflicts" value={conflicts.length} tone="red" />
        </div>
        <MButton icon={CloudUpload} disabled={offline || open.length === 0} onClick={() => { const r = syncNow(); if (r.conflicts) setTab('conflicts'); }}>
          {offline ? 'Go online to sync' : open.length ? `Sync now (${open.length})` : 'Everything is synced'}
        </MButton>
        <button
          type="button"
          onClick={() => {
            const msg = createConflictScenario(me.id);
            toast.info('Demo conflict prepared', msg);
          }}
          className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-line-strong text-[13.5px] font-medium text-ink-2 active:bg-slate-50"
        >
          <Zap size={16} /> Create a sync-conflict scenario <SimTag>Demo</SimTag>
        </button>
      </div>

      <div className="border-y border-line bg-surface px-4 py-2.5">
        <ChipGroup
          value={tab}
          onChange={setTab}
          options={[
            { key: 'queue', label: 'Outbox', count: open.length },
            { key: 'conflicts', label: 'Conflicts', count: conflicts.length },
            { key: 'done', label: 'Synced', count: synced.length },
          ]}
        />
      </div>

      <div className="px-4 py-3 pb-6">
        {tab === 'queue' &&
          (open.length === 0 ? (
            <MEmpty icon={CheckCircle2} title="Outbox is empty" text={offline ? 'Anything you do now is saved here until you reconnect.' : 'Go offline and record a visit, punch or claim to see it queued.'} />
          ) : (
            <MList>
              {open.map((q, i) => (
                <MRow
                  key={q.id}
                  left={<span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-[12px] font-semibold text-ink-2">{i + 1}</span>}
                  title={q.label}
                  subtitle={`Saved ${fmtDateTime(q.createdAt)}${q.attempts ? ` · ${q.attempts} attempt(s)` : ''}`}
                  meta={
                    <div className="flex flex-col gap-1">
                      <Badge tone={STATUS_TONE[q.status]}>{q.status.toLowerCase()}</Badge>
                      {q.error && <span className="text-[12px] whitespace-normal text-red-700">{q.error}</span>}
                    </div>
                  }
                  right={
                    <div className="flex">
                      {q.status === 'FAILED' && (
                        <button type="button" aria-label="Retry" onClick={() => mobile.set((s) => ({ queue: s.queue.map((x) => (x.id === q.id ? { ...x, status: 'PENDING', error: undefined } : x)) }))} className="flex h-11 w-11 items-center justify-center rounded-full text-brand-700 active:bg-brand-50">
                          <RotateCw size={18} />
                        </button>
                      )}
                      <button type="button" aria-label="Discard" onClick={() => setDiscard(q.id)} className="flex h-11 w-11 items-center justify-center rounded-full text-ink-3 active:bg-slate-100">
                        <Trash2 size={18} />
                      </button>
                    </div>
                  }
                />
              ))}
            </MList>
          ))}

        {tab === 'conflicts' && (conflicts.length === 0 ? <MEmpty icon={GitMerge} title="No conflicts" text="Conflicts appear when a record you changed offline was also changed on the server." /> : <div className="space-y-3">{conflicts.map((c) => <ConflictCard key={c.id} c={c} offline={offline} />)}</div>)}

        {tab === 'done' &&
          (synced.length === 0 ? (
            <MEmpty icon={CloudOff} title="Nothing synced yet" />
          ) : (
            <MList>
              {synced.slice(0, 40).map((q) => (
                <MRow key={q.id} left={<CheckCircle2 size={18} className="shrink-0 text-emerald-600" />} title={q.label} subtitle={`Saved ${fmtDateTime(q.createdAt)} · synced ${q.syncedAt ? relativeTime(q.syncedAt) : ''}`} />
              ))}
            </MList>
          ))}
      </div>

      <Sheet
        open={!!discard}
        onClose={() => setDiscard(null)}
        title="Discard this change?"
        footer={
          <div className="grid grid-cols-2 gap-2">
            <MButton variant="secondary" onClick={() => setDiscard(null)}>
              Keep
            </MButton>
            <MButton
              variant="danger"
              onClick={() => {
                mobile.set((s) => ({ queue: s.queue.filter((x) => x.id !== discard), conflicts: s.conflicts.filter((c) => c.queueItemId !== discard) }));
                setDiscard(null);
                toast.info('Change discarded', 'It was never sent to the server.');
              }}
            >
              Discard
            </MButton>
          </div>
        }
      >
        <p className="text-[14px] text-ink-2">{queue.find((q) => q.id === discard)?.label} will be removed from this device and never uploaded.</p>
      </Sheet>
    </MScreen>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone: 'amber' | 'red' }) {
  return (
    <div className="rounded-xl border border-line bg-surface px-2 py-2.5 shadow-card">
      <div className={cn('text-[20px] font-semibold tabular', value > 0 ? (tone === 'red' ? 'text-red-700' : 'text-amber-700') : 'text-ink')}>{value}</div>
      <div className="text-[11.5px] text-ink-3">{label}</div>
    </div>
  );
}

function ConflictCard({ c, offline }: { c: SyncConflict; offline: boolean }) {
  const setField = (key: string, patch: { choice?: ConflictChoice; merged?: string }) => mobile.set((s) => ({ conflicts: s.conflicts.map((x) => (x.id === c.id ? { ...x, fields: x.fields.map((f) => (f.key === key ? { ...f, ...patch } : f)) } : x)) }));
  const reassigned = c.kind === 'REASSIGNED';
  return (
    <MCard className="border-red-200">
      <div className="flex items-start gap-2">
        <AlertOctagon size={18} className="mt-0.5 shrink-0 text-red-600" />
        <div className="min-w-0">
          <div className="text-[15px] font-semibold">
            {c.entityLabel}: {c.recordLabel}
          </div>
          <div className="text-[12.5px] text-ink-3">{c.note}</div>
        </div>
      </div>
      <div className="mt-3 space-y-3">
        {c.fields.map((f) => (
          <div key={f.key} className="rounded-xl border border-line p-3">
            <div className="mb-2 flex items-center justify-between text-[13px]">
              <span className="font-semibold">{f.label}</span>
              {!reassigned && <span className="text-ink-3">was “{f.base || '—'}”</span>}
            </div>
            <div className="space-y-1.5">
              <Choice active={f.choice === 'MINE'} onClick={() => setField(f.key, { choice: 'MINE' })} label={reassigned ? 'Re-claim it and apply my update' : 'Keep mine'} value={f.mine} />
              <Choice active={f.choice === 'SERVER'} onClick={() => setField(f.key, { choice: 'SERVER' })} label={reassigned ? 'Accept the reassignment (drop my update)' : 'Keep server'} value={f.server} />
              <Choice active={f.choice === 'MERGE'} onClick={() => setField(f.key, { choice: 'MERGE' })} label={reassigned ? 'Accept and add my update as a comment' : 'Merge / edit'} value={reassigned ? f.merged : undefined} />
              {f.choice === 'MERGE' && !reassigned && <MInput value={f.merged} onChange={(e) => setField(f.key, { merged: e.target.value })} aria-label={`Merged ${f.label}`} />}
            </div>
          </div>
        ))}
      </div>
      <MButton className="mt-3" icon={GitMerge} disabled={offline} onClick={() => resolveConflict(c.id)}>
        {offline ? 'Go online to resolve' : 'Apply resolution'}
      </MButton>
    </MCard>
  );
}

function Choice({ active, onClick, label, value }: { active: boolean; onClick: () => void; label: string; value?: string }) {
  return (
    <button type="button" aria-pressed={active} onClick={onClick} className={cn('flex min-h-11 w-full items-start gap-2.5 rounded-lg border px-3 py-2 text-left', active ? 'border-brand-600 bg-brand-50' : 'border-line-strong')}>
      <span className={cn('mt-0.5 h-4 w-4 shrink-0 rounded-full border-2', active ? 'border-brand-600 bg-brand-600 shadow-[inset_0_0_0_2px_white]' : 'border-slate-300')} />
      <span className="min-w-0">
        <span className="block text-[13.5px] font-medium">{label}</span>
        {value && <span className="block truncate text-[12.5px] text-ink-3">{value}</span>}
      </span>
    </button>
  );
}
