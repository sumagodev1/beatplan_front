import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { AlertTriangle, Bell, Languages, Lock, PenLine, RotateCcw, Save, Send, Smartphone } from 'lucide-react';
import {
  Badge,
  Button,
  Callout,
  DataTable,
  Drawer,
  Field,
  FilterBar,
  Input,
  Panel,
  SearchInput,
  Select,
  SimulatedBadge,
  Tabs,
  Textarea,
  type Column,
} from '@/components/ui';
import { usePerms, useTenant, useTerm, useWorkspace } from '@/hooks';
import { mutateWs } from '@/store/workspaces';
import { confirm, toast } from '@/store/toast';
import { cn, uniq } from '@/lib/utils';
import type { ChannelKey, NotificationEvent } from '@/types';
import {
  CHANNEL_KEYS,
  CHANNEL_META,
  MANDATORY_LOCKED,
  defaultEvent,
  eventVars,
  localeLabel,
  renderSegments,
  renderText,
  sampleVars,
  smsSegments,
  templateVars,
  type Segment,
} from './meta';
import { SendTestDialog } from './NotificationCenter';

type Templates = NotificationEvent['templates'];

function isOverridden(ev: Pick<NotificationEvent, 'key' | 'channels' | 'templates'>): boolean {
  const def = defaultEvent(ev.key);
  if (!def) return true;
  return JSON.stringify(def.channels) !== JSON.stringify(ev.channels) || JSON.stringify(def.templates) !== JSON.stringify(ev.templates);
}

/** Toggle chips for the five delivery channels of one event. */
function ChannelChips({ ev, value, onToggle, disabledReason }: { ev: NotificationEvent; value: Record<ChannelKey, boolean>; onToggle: (k: ChannelKey, v: boolean) => void; disabledReason?: string }) {
  const ws = useWorkspace();
  return (
    <div className="flex flex-wrap gap-1">
      {CHANNEL_KEYS.map((k) => {
        const meta = CHANNEL_META[k];
        const Icon = meta.icon;
        const locked = ev.mandatory && MANDATORY_LOCKED.includes(k);
        const cfg = k === 'inApp' ? null : ws.channels.find((c) => c.key === k);
        const channelOff = cfg && (!cfg.enabled || cfg.status !== 'CONNECTED');
        const on = value[k] || locked;
        const title = locked
          ? `${meta.label}: always on — mandatory event`
          : disabledReason
            ? `${meta.label}: ${on ? 'on' : 'off'} · requires notify.template.manage`
            : `${meta.label}: ${on ? 'on' : 'off'}${channelOff ? ' · channel is not active, nothing will be sent' : ''}`;
        return (
          <button
            key={k}
            type="button"
            aria-pressed={on}
            title={title}
            disabled={locked || !!disabledReason}
            onClick={(e) => {
              e.stopPropagation();
              onToggle(k, !value[k]);
            }}
            className={cn(
              'inline-flex h-6 items-center gap-1 rounded-md border px-1.5 text-[11px] font-medium transition-colors',
              on ? 'border-brand-200 bg-brand-50 text-brand-700' : 'border-line bg-surface text-ink-4',
              !locked && !disabledReason && 'hover:border-brand-300',
              (locked || disabledReason) && 'cursor-not-allowed',
              on && channelOff && 'border-amber-300 bg-amber-50 text-amber-800',
            )}
          >
            {locked ? <Lock size={11} aria-hidden /> : <Icon size={11} aria-hidden />}
            {meta.short}
          </button>
        );
      })}
    </div>
  );
}

export function EventsTemplatesTab() {
  const ws = useWorkspace();
  const term = useTerm();
  const perms = usePerms();
  const canEdit = perms.has('notify.template.manage');
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState('');
  const [module, setModule] = useState('');
  const [only, setOnly] = useState('');
  const languages = uniq(['en', ...(ws.localization.languagesEnabled ?? [])]);

  const modules = useMemo(() => uniq(ws.notificationEvents.map((e) => e.module)), [ws.notificationEvents]);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return ws.notificationEvents.filter(
      (e) =>
        (!module || e.module === module) &&
        (only !== 'mandatory' || e.mandatory) &&
        (only !== 'overridden' || e.overridden) &&
        (only !== 'missing' || languages.some((l) => !e.templates[l])) &&
        (!s || `${term.t(e.name)} ${e.key} ${e.description}`.toLowerCase().includes(s)),
    );
  }, [ws.notificationEvents, q, module, only, languages, term]);

  const openId = params.get('id');
  const openEv = openId ? ws.notificationEvents.find((e) => e.key === openId) : undefined;
  const setOpen = (key: string | null) => {
    const n = new URLSearchParams(params);
    if (key) n.set('id', key);
    else n.delete('id');
    setParams(n, { replace: true });
  };

  const toggle = (ev: NotificationEvent, k: ChannelKey, v: boolean) => {
    mutateWs(
      (d) => {
        const e = d.notificationEvents.find((x) => x.key === ev.key);
        if (!e) throw new Error('Event not found.');
        if (e.mandatory && MANDATORY_LOCKED.includes(k) && !v) throw new Error('Mandatory events always go to in-app and push.');
        e.channels[k] = v;
        e.overridden = isOverridden(e);
      },
      { audit: { module: 'Notifications', action: 'notification.channel_toggled', target: term.t(ev.name), before: { [k]: ev.channels[k] }, after: { [k]: v } } },
    );
  };

  const cols: Column<NotificationEvent>[] = [
    {
      key: 'name',
      header: 'Event',
      sortValue: (e) => term.t(e.name),
      cell: (e) => (
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-ink">{term.t(e.name)}</span>
            {e.mandatory && (
              <Badge tone="amber" icon={<Lock size={10} />}>
                Mandatory
              </Badge>
            )}
            {e.overridden ? <Badge tone="violet">Tenant override</Badge> : null}
          </div>
          <div className="mt-0.5 line-clamp-1 text-xs text-ink-3">{term.t(e.description)}</div>
          <div className="font-mono text-[11px] text-ink-4">{e.key}</div>
        </div>
      ),
    },
    { key: 'module', header: 'Module', hideBelow: 'md', cell: (e) => <Badge>{e.module}</Badge> },
    { key: 'recipients', header: 'Recipients', hideBelow: 'xl', cell: (e) => <span className="text-xs text-ink-2">{e.recipients}</span> },
    {
      key: 'channels',
      header: 'Channels',
      sortable: false,
      cell: (e) => <ChannelChips ev={e} value={e.channels} onToggle={(k, v) => toggle(e, k, v)} disabledReason={canEdit ? undefined : 'notify.template.manage'} />,
    },
    {
      key: 'langs',
      header: 'Languages',
      hideBelow: 'lg',
      sortable: false,
      cell: (e) => (
        <div className="flex flex-wrap gap-1">
          {uniq([...languages, ...Object.keys(e.templates)]).map((l) => (
            <span key={l} title={e.templates[l] ? `${localeLabel(l)} template present` : `${localeLabel(l)} missing — falls back to English`} className={cn('rounded px-1 font-mono text-[10px] uppercase', e.templates[l] ? 'bg-slate-100 text-ink-2' : 'bg-amber-50 text-amber-700 ring-1 ring-amber-200')}>
              {l}
            </span>
          ))}
        </div>
      ),
    },
    {
      key: 'act',
      header: '',
      align: 'right',
      sortable: false,
      cell: (e) => (
        <Button size="xs" variant="ghost" icon={PenLine} onClick={() => setOpen(e.key)}>
          Templates
        </Button>
      ),
    },
  ];

  const missing = ws.notificationEvents.filter((e) => languages.some((l) => !e.templates[l])).length;

  return (
    <div className="space-y-4">
      {!canEdit && (
        <Callout tone="info" title="Read-only">
          Changing event channels and templates requires the <span className="font-mono">notify.template.manage</span> permission.
        </Callout>
      )}
      <FilterBar>
        <SearchInput value={q} onChange={setQ} placeholder="Search events…" className="w-full sm:w-60" />
        <Select selectSize="sm" value={module} onChange={setModule} options={[{ value: '', label: 'All modules' }, ...modules.map((m) => ({ value: m, label: m }))]} className="w-40" />
        <Select
          selectSize="sm"
          value={only}
          onChange={setOnly}
          options={[
            { value: '', label: 'All events' },
            { value: 'mandatory', label: 'Mandatory only' },
            { value: 'overridden', label: 'Tenant overrides' },
            { value: 'missing', label: `Missing translations (${missing})` },
          ]}
          className="w-52"
        />
      </FilterBar>
      <Panel
        title="Domain events"
        description={`${ws.notificationEvents.length} events · platform defaults can be overridden per tenant · languages enabled: ${languages.map(localeLabel).join(', ')}`}
        bodyClassName="p-0"
      >
        <DataTable rows={rows} columns={cols} rowKey={(e) => e.key} onRowClick={(e) => setOpen(e.key)} emptyTitle="No events match" pageSize={25} />
      </Panel>
      <div className="flex flex-wrap items-center gap-3 text-xs text-ink-3">
        <span className="inline-flex items-center gap-1">
          <Lock size={12} /> Mandatory security and approval alerts always reach in-app and push, and bypass quiet hours.
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-sm border border-amber-300 bg-amber-50" /> Channel on, but the channel itself is not active.
        </span>
      </div>
      {openEv && <TemplateEditor key={openEv.key} ev={openEv} onClose={() => setOpen(null)} canEdit={canEdit} />}
    </div>
  );
}

function SegText({ segs }: { segs: Segment[] }) {
  return (
    <>
      {segs.map((s, i) =>
        s.kind === 'text' ? (
          <span key={i}>{s.text}</span>
        ) : s.kind === 'var' ? (
          <mark key={i} className="rounded bg-brand-50 px-0.5 text-brand-800">
            {s.text}
          </mark>
        ) : (
          <mark key={i} className="rounded bg-red-50 px-0.5 font-mono text-red-700" title="Unknown variable">
            {s.text}
          </mark>
        ),
      )}
    </>
  );
}

function TemplateEditor({ ev, onClose, canEdit }: { ev: NotificationEvent; onClose: () => void; canEdit: boolean }) {
  const ws = useWorkspace();
  const tenant = useTenant();
  const appName = tenant.branding.appName || 'Beatplan';
  const term = useTerm();
  const languages = uniq(['en', ...(ws.localization.languagesEnabled ?? []), ...Object.keys(ev.templates)]);
  const [templates, setTemplates] = useState<Templates>(() => structuredClone(ev.templates));
  const [channels, setChannels] = useState(() => ({ ...ev.channels }));
  const [locale, setLocale] = useState('en');
  const [previewChannel, setPreviewChannel] = useState<ChannelKey>('push');
  const [testOpen, setTestOpen] = useState(false);
  const vars = useMemo(() => sampleVars(ws), [ws]);
  const known = useMemo(() => eventVars(ev), [ev]);
  const subjectRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const lastFocus = useRef<'subject' | 'body'>('body');
  const def = defaultEvent(ev.key);

  useEffect(() => setLocale('en'), [ev.key]);

  const cur = templates[locale];
  const dirty = JSON.stringify(templates) !== JSON.stringify(ev.templates) || JSON.stringify(channels) !== JSON.stringify(ev.channels);

  const unknownVars = useMemo(() => {
    const all = Object.values(templates).flatMap((t) => templateVars(t.subject, t.body));
    return uniq(all.filter((v) => !known.includes(v)));
  }, [templates, known]);
  const errors: string[] = [];
  if (!templates.en?.subject.trim() || !templates.en?.body.trim()) errors.push('The English template needs a subject and a body (it is the fallback for every language).');
  for (const [l, t] of Object.entries(templates)) if (l !== 'en' && (!t.subject.trim() || !t.body.trim())) errors.push(`${localeLabel(l)}: subject and body are both required (or remove the translation).`);
  const missingVars = cur ? templateVars(templates.en?.subject ?? '', templates.en?.body ?? '').filter((v) => !templateVars(cur.subject, cur.body).includes(v)) : [];

  const update = (field: 'subject' | 'body', value: string) => setTemplates((t) => ({ ...t, [locale]: { ...(t[locale] ?? { subject: '', body: '' }), [field]: value } }));

  const insertVar = (v: string) => {
    if (!cur || !canEdit) return;
    const token = `{{${v}}}`;
    const field = lastFocus.current;
    const el = field === 'subject' ? subjectRef.current : bodyRef.current;
    const text = cur[field];
    const start = el?.selectionStart ?? text.length;
    const end = el?.selectionEnd ?? text.length;
    update(field, text.slice(0, start) + token + text.slice(end));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const save = () => {
    if (errors.length) {
      toast.error('Fix the template errors first', errors[0]);
      return;
    }
    const ok = mutateWs(
      (d) => {
        const e = d.notificationEvents.find((x) => x.key === ev.key);
        if (!e) throw new Error('Event not found.');
        e.templates = structuredClone(templates);
        e.channels = { ...channels, ...(e.mandatory ? { inApp: true, push: true } : {}) };
        e.overridden = isOverridden(e);
      },
      { audit: { module: 'Notifications', action: 'notification.template_updated', target: term.t(ev.name), before: { channels: ev.channels, templates: ev.templates }, after: { channels, templates } } },
    );
    if (ok) toast.success('Template saved', `${term.t(ev.name)} · ${Object.keys(templates).length} language(s)`);
  };

  const reset = async () => {
    if (!def) return;
    const yes = await confirm({ title: 'Reset to platform default?', message: 'Channels and every language template for this event go back to the Sumago platform default. Your override is discarded.', confirmLabel: 'Reset', tone: 'danger' });
    if (!yes) return;
    const ok = mutateWs(
      (d) => {
        const e = d.notificationEvents.find((x) => x.key === ev.key);
        if (!e) throw new Error('Event not found.');
        e.templates = structuredClone(def.templates);
        e.channels = { ...def.channels };
        e.overridden = false;
      },
      { audit: { module: 'Notifications', action: 'notification.template_reset', target: term.t(ev.name), before: { channels: ev.channels, templates: ev.templates }, after: 'platform default' } },
    );
    if (ok) {
      setTemplates(structuredClone(def.templates));
      setChannels({ ...def.channels });
      toast.success('Reset to platform default');
    }
  };

  const addTranslation = () => setTemplates((t) => ({ ...t, [locale]: { ...(t.en ?? { subject: '', body: '' }) } }));
  const removeTranslation = () =>
    setTemplates((t) => {
      const n = { ...t };
      delete n[locale];
      return n;
    });

  const shownTpl = cur ?? templates.en;
  const subjSegs = shownTpl ? renderSegments(shownTpl.subject, vars, ws.terminology) : [];
  const bodySegs = shownTpl ? renderSegments(shownTpl.body, vars, ws.terminology) : [];
  const smsText = shownTpl ? `${renderText(shownTpl.subject, vars, ws.terminology)}: ${renderText(shownTpl.body, vars, ws.terminology)}` : '';
  const sms = smsSegments(smsText);

  return (
    <Drawer
      open
      onClose={onClose}
      width="xl"
      title={term.t(ev.name)}
      description={
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-xs">{ev.key}</span>
          <Badge>{ev.module}</Badge>
          {ev.mandatory && (
            <Badge tone="amber" icon={<Lock size={10} />}>
              Mandatory
            </Badge>
          )}
          {isOverridden({ key: ev.key, channels, templates }) ? <Badge tone="violet">Tenant override</Badge> : <Badge tone="green">Platform default</Badge>}
        </span>
      }
      footer={
        <div className="flex w-full flex-wrap items-center gap-2">
          <Button size="sm" variant="ghost" icon={RotateCcw} onClick={reset} disabled={!canEdit || !ev.overridden} title={!canEdit ? 'Requires notify.template.manage' : !ev.overridden ? 'Already the platform default' : undefined}>
            Reset to default
          </Button>
          <Button size="sm" variant="ghost" icon={Send} onClick={() => setTestOpen(true)}>
            Send test to me
          </Button>
          <div className="ml-auto flex gap-2">
            <Button onClick={onClose}>Close</Button>
            <Button variant="primary" icon={Save} onClick={save} disabled={!canEdit || !dirty} title={!canEdit ? 'Requires notify.template.manage' : undefined}>
              Save
            </Button>
          </div>
        </div>
      }
    >
      <div className="max-w-[calc(100vw-2.5rem)] space-y-5">
        <div className="text-sm text-ink-2">
          {term.t(ev.description)} <span className="text-ink-4">· Recipients: {ev.recipients}</span>
        </div>

        <section>
          <div className="mb-2 text-xs font-semibold tracking-wide text-ink-3 uppercase">Delivery channels</div>
          <ChannelChips ev={ev} value={channels} onToggle={(k, v) => setChannels((c) => ({ ...c, [k]: v }))} disabledReason={canEdit ? undefined : 'notify.template.manage'} />
          {ev.mandatory && <p className="mt-1.5 text-xs text-ink-3">Mandatory alert: in-app and push cannot be turned off and quiet hours do not apply.</p>}
        </section>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <section className="min-w-0">
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold tracking-wide text-ink-3 uppercase">
              <Languages size={14} /> Template · per language
            </div>
            <Tabs
              size="sm"
              value={locale}
              onChange={setLocale}
              items={languages.map((l) => ({ key: l, label: <span className={cn(!templates[l] && 'text-amber-700')}>{localeLabel(l)}</span> }))}
              className="mb-3"
            />
            {cur ? (
              <div className="space-y-3">
                <Field label="Subject / title" required>
                  <Input ref={subjectRef} value={cur.subject} onChange={(e) => update('subject', e.target.value)} onFocus={() => (lastFocus.current = 'subject')} disabled={!canEdit} lang={locale} />
                </Field>
                <Field label="Body" required hint={`${[...cur.body].length} characters`}>
                  <Textarea ref={bodyRef} rows={4} value={cur.body} onChange={(e) => update('body', e.target.value)} onFocus={() => (lastFocus.current = 'body')} disabled={!canEdit} lang={locale} />
                </Field>
                <div>
                  <div className="mb-1 text-xs font-medium text-ink-2">Insert variable</div>
                  <div className="flex flex-wrap gap-1">
                    {known.map((v) => (
                      <button key={v} type="button" disabled={!canEdit} onClick={() => insertVar(v)} className="rounded-md border border-line bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] text-ink-2 hover:border-brand-300 hover:text-brand-700 disabled:cursor-not-allowed disabled:opacity-60">
                        {`{{${v}}}`}
                      </button>
                    ))}
                    {(['beatPlan', 'customer', 'visit'] as const).map((k) => (
                      <button key={k} type="button" disabled={!canEdit} onClick={() => insertVar(`term.${k}`)} title={`Renders as “${term[k]}”`} className="rounded-md border border-violet-200 bg-violet-50 px-1.5 py-0.5 font-mono text-[11px] text-violet-700 hover:border-violet-300 disabled:cursor-not-allowed disabled:opacity-60">
                        {`{{term.${k}}}`}
                      </button>
                    ))}
                  </div>
                </div>
                {missingVars.length > 0 && locale !== 'en' && (
                  <Callout tone="warning" icon={AlertTriangle}>
                    This translation does not use {missingVars.map((v) => `{{${v}}}`).join(', ')} which the English template includes.
                  </Callout>
                )}
                {unknownVars.length > 0 && (
                  <Callout tone="warning" icon={AlertTriangle} title="Unknown variables">
                    {unknownVars.map((v) => `{{${v}}}`).join(', ')} {unknownVars.length === 1 ? 'is' : 'are'} not provided by this event and will be sent as-is.
                  </Callout>
                )}
                {locale !== 'en' && canEdit && (
                  <Button size="xs" variant="ghost" onClick={removeTranslation}>
                    Remove {localeLabel(locale)} translation
                  </Button>
                )}
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-amber-300 bg-amber-50/50 p-4 text-sm">
                <div className="font-medium text-amber-800">No {localeLabel(locale)} template</div>
                <p className="mt-1 text-amber-800/80">Users with this language receive the English text until a translation is added.</p>
                <Button className="mt-3" size="sm" onClick={addTranslation} disabled={!canEdit} title={!canEdit ? 'Requires notify.template.manage' : undefined}>
                  Start from English
                </Button>
              </div>
            )}
            {errors.length > 0 && (
              <ul className="mt-3 list-disc pl-5 text-xs text-red-700">
                {errors.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            )}
          </section>

          <section className="min-w-0 space-y-4">
            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold tracking-wide text-ink-3 uppercase">Channel preview · {localeLabel(cur ? locale : 'en')}</span>
                <SimulatedBadge label="Preview" title="Rendered locally with sample data" />
              </div>
              <div className="mb-3 flex flex-wrap gap-1">
                {CHANNEL_KEYS.map((k) => (
                  <button key={k} type="button" onClick={() => setPreviewChannel(k)} className={cn('rounded-md px-2 py-1 text-xs font-medium', previewChannel === k ? 'bg-brand-600 text-white' : 'bg-slate-100 text-ink-2 hover:bg-slate-200')}>
                    {CHANNEL_META[k].short}
                    {!channels[k] && !(ev.mandatory && MANDATORY_LOCKED.includes(k)) && <span className="ml-1 opacity-70">(off)</span>}
                  </button>
                ))}
              </div>
              {previewChannel === 'push' && (
                <div className="mx-auto max-w-sm rounded-2xl bg-slate-800 p-3">
                  <div className="rounded-xl bg-white/95 p-3 shadow">
                    <div className="mb-1 flex items-center gap-1.5 text-[11px] text-ink-3">
                      <span className="flex h-4 w-4 items-center justify-center rounded bg-brand-600 text-white">
                        <Smartphone size={10} />
                      </span>
                      {appName} · now
                    </div>
                    <div className="text-[13px] font-semibold text-ink">
                      <SegText segs={subjSegs} />
                    </div>
                    <div className="line-clamp-3 text-[13px] text-ink-2">
                      <SegText segs={bodySegs} />
                    </div>
                  </div>
                </div>
              )}
              {previewChannel === 'inApp' && (
                <div className="flex gap-2.5 rounded-lg border border-line p-3">
                  <Bell size={16} className="mt-0.5 shrink-0 text-brand-600" />
                  <div className="min-w-0">
                    <div className="text-sm font-medium">
                      <SegText segs={subjSegs} />
                    </div>
                    <div className="text-[13px] text-ink-3">
                      <SegText segs={bodySegs} />
                    </div>
                    <div className="mt-1 text-[11px] text-ink-4">{ev.module} · just now</div>
                  </div>
                </div>
              )}
              {previewChannel === 'email' && (
                <div className="overflow-hidden rounded-lg border border-line">
                  <div className="border-b border-line bg-slate-50 px-3 py-2 text-xs text-ink-3">
                    <div>From: {ws.channels.find((c) => c.key === 'email')?.sender ?? 'no-reply'}</div>
                    <div className="truncate font-medium text-ink">
                      Subject: <SegText segs={subjSegs} />
                    </div>
                  </div>
                  <div className="p-4 text-sm text-ink-2">
                    <p>Hello,</p>
                    <p className="mt-2">
                      <SegText segs={bodySegs} />
                    </p>
                    <p className="mt-4 text-xs text-ink-4">You receive this because of your notification settings in {appName}.</p>
                  </div>
                </div>
              )}
              {previewChannel === 'sms' && (
                <div>
                  <div className="max-w-xs rounded-2xl rounded-bl-sm bg-slate-100 px-3 py-2 text-[13px] text-ink">{smsText}</div>
                  <div className="mt-1.5 text-xs text-ink-3">
                    {sms.chars} chars · {sms.unicode ? 'Unicode (70/segment)' : 'GSM-7 (160/segment)'} · {sms.segments} segment{sms.segments === 1 ? '' : 's'} · must match a DLT-registered template
                  </div>
                </div>
              )}
              {previewChannel === 'whatsapp' && (
                <div className="rounded-lg bg-[#e7f1ea] p-3">
                  <div className="max-w-xs rounded-lg rounded-tl-sm bg-white px-3 py-2 text-[13px] shadow-sm">
                    <div className="font-semibold">
                      <SegText segs={subjSegs} />
                    </div>
                    <div className="text-ink-2">
                      <SegText segs={bodySegs} />
                    </div>
                  </div>
                  <div className="mt-1.5 text-xs text-ink-3">WhatsApp Business requires this as a pre-approved template.</div>
                </div>
              )}
            </div>

            <div>
              <div className="mb-2 text-xs font-semibold tracking-wide text-ink-3 uppercase">Multi-language preview</div>
              <div className="space-y-2">
                {languages.map((l) => {
                  const t = templates[l];
                  const used = t ?? templates.en;
                  return (
                    <button key={l} type="button" onClick={() => setLocale(l)} className={cn('block w-full rounded-lg border p-2.5 text-left', l === locale ? 'border-brand-300 bg-brand-50/40' : 'border-line hover:bg-slate-50')}>
                      <div className="mb-0.5 flex items-center gap-1.5 text-[11px] text-ink-3">
                        <span className="font-mono uppercase">{l}</span> {localeLabel(l)}
                        {!t && <Badge tone="amber">Fallback: English</Badge>}
                      </div>
                      {used && (
                        <div lang={t ? l : 'en'}>
                          <div className="text-[13px] font-medium">
                            <SegText segs={renderSegments(used.subject, vars, ws.terminology)} />
                          </div>
                          <div className="text-[13px] text-ink-2">
                            <SegText segs={renderSegments(used.body, vars, ws.terminology)} />
                          </div>
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
              <p className="mt-2 text-[11px] text-ink-4">Sample values are illustrative; highlighted text is substituted from the event payload at send time.</p>
            </div>
          </section>
        </div>
      </div>
      <SendTestDialog open={testOpen} onClose={() => setTestOpen(false)} eventKey={ev.key} />
    </Drawer>
  );
}
