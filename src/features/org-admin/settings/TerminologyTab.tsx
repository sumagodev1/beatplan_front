import { useMemo, useState } from 'react';
import { BookA, MonitorSmartphone, PanelLeft } from 'lucide-react';
import type { Tenant, TermKey, Terminology, Workspace } from '@/types';
import { mutateWs } from '@/store/workspaces';
import { confirm, toast } from '@/store/toast';
import { usePlatform } from '@/store/platform';
import { getBlueprint } from '@/data/blueprints';
import { buildTerminology, DEFAULT_TERMINOLOGY, injectTerms, TERM_LABELS } from '@/lib/terminology';
import { EMP_NAV, MGR_NAV, navLabel, ORG_NAV, type NavItem } from '@/app/nav';
import { Badge, Button, Card, CardHeader, Input, Panel, Segmented } from '@/components/ui';
import { cn } from '@/lib/utils';
import { ReadOnlyNote, SaveBar, same } from './common';

const KEYS = Object.keys(TERM_LABELS) as TermKey[];

const SAMPLES = [
  'You have 6 {{term.visits}} planned today across 2 {{term.beats}}.',
  'New {{term.customer}} onboarded — pending verification by your {{term.manager}}.',
  '{{term.beatPlan}} for next week submitted for approval.',
  '3 {{term.tasks}} overdue · 2 {{term.claims}} awaiting approval.',
  '{{term.territory}} “Pune West” reassigned to a new {{term.employee}}.',
];

function termItems(groups: { items: NavItem[] }[]) {
  return groups.flatMap((g) => g.items).filter((i) => typeof i.label === 'function');
}

export function TerminologyTab({ ws, tenant, block }: { ws: Workspace; tenant: Tenant; block: string | null }) {
  const blueprints = usePlatform((s) => s.blueprints);
  const [draft, setDraft] = useState<Terminology>(ws.terminology);
  const [portal, setPortal] = useState<'ORG' | 'MGR' | 'EMP'>('ORG');
  const bp = getBlueprint(tenant.blueprintCode, blueprints);
  const bpTerms = useMemo(() => buildTerminology(bp.terminology), [bp]);
  const dirty = !same(draft, ws.terminology);
  const empty = KEYS.filter((k) => !draft[k]?.trim());
  const changed = KEYS.filter((k) => draft[k] !== ws.terminology[k]);
  const navItems = termItems(portal === 'ORG' ? ORG_NAV : portal === 'MGR' ? MGR_NAV : EMP_NAV);

  const applyPreset = async (preset: Terminology, name: string) => {
    if (!(await confirm({ title: `Reset terminology to ${name}?`, message: 'This only changes the draft below — nothing is saved until you click Save.', confirmLabel: 'Reset draft' }))) return;
    setDraft(preset);
  };

  const save = () => {
    if (empty.length) return toast.error('Every term needs a value', empty.map((k) => TERM_LABELS[k]).join(', '));
    const clean = Object.fromEntries(KEYS.map((k) => [k, draft[k].trim()])) as Terminology;
    const ok = mutateWs(
      (d) => {
        d.terminology = clean;
      },
      {
        audit: { module: 'Settings', action: 'org.terminology.updated', target: 'Terminology', before: Object.fromEntries(changed.map((k) => [k, ws.terminology[k]])), after: Object.fromEntries(changed.map((k) => [k, clean[k]])) },
        config: { area: 'TERMINOLOGY', summary: `Terminology: ${changed.map((k) => `${ws.terminology[k]} → ${clean[k]}`).join(', ')}` },
      },
    );
    if (ok) toast.success('Terminology saved', 'Menus, screens, reports and notification templates now use the new words.');
  };

  return (
    <>
      <ReadOnlyNote reason={block} />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
        <Panel
          className="xl:col-span-3"
          title="Business vocabulary"
          description="Rename core objects to match how your teams talk. Field labels, menus, reports and templates pick these up — no code change."
          actions={
            <>
              <Button size="sm" disabled={!!block || !tenant.blueprintCode} title={tenant.blueprintCode ? undefined : 'This tenant started from a blank configuration'} onClick={() => applyPreset(bpTerms, `the ${bp.name} blueprint`)}>
                Reset to blueprint
              </Button>
              <Button size="sm" disabled={!!block} onClick={() => applyPreset(DEFAULT_TERMINOLOGY, 'platform defaults')}>
                Reset to defaults
              </Button>
            </>
          }
          bodyClassName="p-0"
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-[13px]">
              <thead>
                <tr className="border-b border-line bg-slate-50/80 text-xs text-ink-3">
                  <th className="px-4 py-2 font-medium">Concept</th>
                  <th className="px-4 py-2 font-medium">Your term</th>
                  <th className="px-4 py-2 font-medium">Blueprint</th>
                  <th className="px-4 py-2 font-medium">Default</th>
                </tr>
              </thead>
              <tbody>
                {KEYS.map((k) => (
                  <tr key={k} className={cn('border-b border-line last:border-0', draft[k] !== ws.terminology[k] && 'bg-amber-50/50')}>
                    <td className="px-4 py-1.5 text-ink-2">{TERM_LABELS[k]}</td>
                    <td className="px-4 py-1.5">
                      <Input inputSize="sm" value={draft[k]} onChange={(e) => setDraft((d) => ({ ...d, [k]: e.target.value }))} disabled={!!block} invalid={!draft[k]?.trim()} className="w-44" maxLength={32} />
                    </td>
                    <td className="px-4 py-1.5 text-ink-3">{tenant.blueprintCode ? bpTerms[k] : '—'}</td>
                    <td className="px-4 py-1.5 text-ink-3">{DEFAULT_TERMINOLOGY[k]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
        <div className="space-y-4 xl:col-span-2">
          <Card>
            <CardHeader
              title="Live menu preview"
              icon={PanelLeft}
              description="How navigation reads with the draft terms"
              actions={
                <Segmented ariaLabel="Menu of"
                  size="sm"
                  options={[
                    { key: 'ORG', label: 'Admin' },
                    { key: 'MGR', label: 'Manager' },
                    { key: 'EMP', label: 'Employee' },
                  ]}
                  value={portal}
                  onChange={setPortal}
                />
              }
            />
            <ul className="space-y-0.5 rounded-lg border border-line bg-slate-50 p-2">
              {navItems.map((it) => {
                const Icon = it.icon;
                const now = navLabel(it, draft);
                const was = navLabel(it, ws.terminology);
                return (
                  <li key={it.key} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] text-ink-2">
                    <Icon size={15} className="shrink-0 text-ink-3" />
                    <span className="truncate">{now}</span>
                    {now !== was && (
                      <Badge tone="amber" className="ml-auto">
                        was {was}
                      </Badge>
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>
          <Card>
            <CardHeader title="Messages & templates" icon={MonitorSmartphone} description="Templates use {{term.*}} placeholders" />
            <ul className="space-y-2">
              {SAMPLES.map((s) => (
                <li key={s} className="rounded-lg border border-line px-3 py-2 text-[13px]">
                  {injectTerms(s, draft)}
                </li>
              ))}
            </ul>
          </Card>
          {changed.length > 0 && (
            <Card>
              <CardHeader title={`${changed.length} term${changed.length === 1 ? '' : 's'} changed`} icon={BookA} />
              <div className="flex flex-wrap gap-1.5">
                {changed.map((k) => (
                  <Badge key={k} tone="amber">
                    {ws.terminology[k]} → {draft[k] || '∅'}
                  </Badge>
                ))}
              </div>
            </Card>
          )}
        </div>
      </div>
      <SaveBar dirty={dirty} block={block} onReset={() => setDraft(ws.terminology)} onSave={save} />
    </>
  );
}
