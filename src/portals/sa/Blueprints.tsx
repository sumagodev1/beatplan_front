import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Copy, FilePlus2, Layers, MoreHorizontal, Pencil, Send, Trash2, Undo2 } from 'lucide-react';
import type { Blueprint } from '@/types';
import { cn } from '@/lib/utils';
import { nowISO, relativeTime } from '@/lib/time';
import { DynIcon } from '@/lib/icons';
import { BLANK_BLUEPRINT } from '@/data/blueprints';
import { mutatePlatform, usePlatform } from '@/store/platform';
import { confirm, toast } from '@/store/toast';
import { Badge, Button, Callout, Card, EmptyState, IconButton, Menu, PageHeader, SearchInput, Segmented, StatCard } from '@/components/ui';

type StatusFilter = 'ALL' | 'PUBLISHED' | 'DRAFT';

function uniqueCode(base: string, taken: Set<string>) {
  let code = base;
  let i = 2;
  while (taken.has(code)) code = `${base}_${i++}`;
  return code;
}

export default function BlueprintsPage() {
  const navigate = useNavigate();
  const blueprints = usePlatform((s) => s.blueprints);
  const tenants = usePlatform((s) => s.tenants);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<StatusFilter>('ALL');

  const usage = useMemo(() => {
    const m = new Map<string | null, number>();
    tenants.filter((t) => t.status !== 'ARCHIVED').forEach((t) => m.set(t.blueprintCode, (m.get(t.blueprintCode) ?? 0) + 1));
    return m;
  }, [tenants]);

  const list = blueprints.filter((b) => (status === 'ALL' || b.status === status) && (!q || `${b.name} ${b.industry} ${b.code} ${b.description}`.toLowerCase().includes(q.toLowerCase())));
  const taken = new Set(blueprints.map((b) => b.code));

  const clone = (b: Blueprint) => {
    const code = uniqueCode(`${b.code}_COPY`, taken);
    const copy: Blueprint = { ...structuredClone(b), code, name: `${b.name} (copy)`, version: '1.0.0', status: 'DRAFT', updatedAt: nowISO() };
    if (mutatePlatform((d) => void d.blueprints.push(copy), { module: 'Blueprints', action: 'blueprint.cloned', target: copy.name, after: { code, clonedFrom: b.code } })) {
      toast.success(`Cloned as ${code} (draft)`);
      navigate(`/sa/blueprints/${code}`);
    }
  };

  const createBlank = () => {
    const code = uniqueCode(`CUSTOM_${blueprints.length + 1}`, taken);
    const bp: Blueprint = { ...structuredClone(BLANK_BLUEPRINT), code, name: 'Untitled blueprint', industry: 'Custom', description: 'New industry blueprint — define terminology, entities, forms, workflows, roles and KPIs.', icon: 'Layers', version: '0.1.0', status: 'DRAFT', updatedAt: nowISO() };
    if (mutatePlatform((d) => void d.blueprints.push(bp), { module: 'Blueprints', action: 'blueprint.created', target: bp.name, after: { code } })) {
      toast.success(`Draft blueprint ${code} created`);
      navigate(`/sa/blueprints/${code}`);
    }
  };

  const togglePublish = async (b: Blueprint) => {
    const publishing = b.status === 'DRAFT';
    const ok = await confirm(
      publishing
        ? { title: `Publish ${b.name}?`, message: 'It becomes selectable in the tenant onboarding wizard. Existing tenants are not changed.', confirmLabel: 'Publish' }
        : { title: `Move ${b.name} back to draft?`, message: `It will no longer be offered during onboarding. ${usage.get(b.code) ?? 0} tenant(s) already onboarded keep their configuration.`, confirmLabel: 'Unpublish', tone: 'danger' },
    );
    if (!ok) return;
    mutatePlatform(
      (d) => {
        const x = d.blueprints.find((y) => y.code === b.code)!;
        x.status = publishing ? 'PUBLISHED' : 'DRAFT';
        x.updatedAt = nowISO();
      },
      { module: 'Blueprints', action: publishing ? 'blueprint.published' : 'blueprint.unpublished', target: b.name, before: { status: b.status }, after: { status: publishing ? 'PUBLISHED' : 'DRAFT' } },
    ) && toast.success(publishing ? `${b.name} published` : `${b.name} moved to draft`);
  };

  const remove = async (b: Blueprint) => {
    const ok = await confirm({ title: `Delete draft ${b.name}?`, message: 'The draft blueprint is removed from the studio. No tenant uses it.', confirmLabel: 'Delete', tone: 'danger' });
    if (!ok) return;
    mutatePlatform((d) => void (d.blueprints = d.blueprints.filter((x) => x.code !== b.code)), { module: 'Blueprints', action: 'blueprint.deleted', target: b.name, before: { code: b.code, version: b.version } }) && toast.success('Draft deleted');
  };

  const published = blueprints.filter((b) => b.status === 'PUBLISHED').length;

  return (
    <>
      <PageHeader
        title="Industry Blueprint Studio"
        icon={Layers}
        description="Reusable industry packs — terminology, entities, forms, workflows, role templates, KPIs and reports — applied when a tenant is onboarded."
        actions={
          <Button variant="primary" icon={FilePlus2} onClick={createBlank}>
            New blueprint
          </Button>
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Blueprints" value={blueprints.length} />
        <StatCard label="Published" value={published} hint="Offered in onboarding" />
        <StatCard label="Drafts" value={blueprints.length - published} />
        <StatCard label="Tenants on blank canvas" value={usage.get(null) ?? 0} />
      </div>
      <Callout tone="info" className="mb-4" title="How blueprints apply">
        A blueprint is copied into a tenant's own configuration once, at onboarding. After that the Org Admin customizes it freely within plan limits; editing or re-versioning a blueprint here does not change tenants that already use it.
      </Callout>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <SearchInput value={q} onChange={setQ} placeholder="Search blueprints" className="w-full sm:w-72" />
        <Segmented<StatusFilter>
          value={status}
          onChange={setStatus}
          options={[
            { key: 'ALL', label: 'All' },
            { key: 'PUBLISHED', label: 'Published' },
            { key: 'DRAFT', label: 'Drafts' },
          ]}
        />
      </div>
      {list.length === 0 ? (
        <Card>
          <EmptyState icon={Layers} title="No blueprints match" description="Clear the search or create a new blueprint." />
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {list.map((b) => {
            const used = usage.get(b.code) ?? 0;
            return (
              <Card key={b.code} className="flex flex-col">
                <div className="mb-2 flex items-start gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
                    <DynIcon name={b.icon} size={18} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <Link to={`/sa/blueprints/${b.code}`} className="block truncate text-[15px] font-semibold hover:text-brand-600">
                      {b.name}
                    </Link>
                    <div className="truncate text-xs text-ink-3">
                      {b.industry} · <span className="font-mono">{b.code}</span>
                    </div>
                  </div>
                  <Menu
                    trigger={(p) => <IconButton icon={MoreHorizontal} label="Blueprint actions" size="sm" {...p} />}
                    items={[
                      { label: 'Open editor', icon: Pencil, onClick: () => navigate(`/sa/blueprints/${b.code}`) },
                      { label: 'Clone', icon: Copy, onClick: () => clone(b) },
                      b.status === 'DRAFT' ? { label: 'Publish', icon: Send, onClick: () => togglePublish(b) } : { label: 'Unpublish', icon: Undo2, onClick: () => togglePublish(b) },
                      { label: 'Delete draft', icon: Trash2, danger: true, divider: true, disabled: b.status !== 'DRAFT' || used > 0, hint: used > 0 ? 'In use' : b.status !== 'DRAFT' ? 'Published' : undefined, onClick: () => remove(b) },
                    ]}
                  />
                </div>
                <div className="mb-2 flex flex-wrap gap-1.5">
                  <Badge tone={b.status === 'PUBLISHED' ? 'green' : 'amber'} dot>
                    {b.status === 'PUBLISHED' ? 'Published' : 'Draft'}
                  </Badge>
                  <Badge tone="neutral">v{b.version}</Badge>
                  <Badge tone={b.fit === 'Strong Fit' ? 'blue' : 'sky'}>{b.fit}</Badge>
                </div>
                <p className="mb-3 line-clamp-2 text-[13px] text-ink-2">{b.description}</p>
                <dl className="mb-3 grid grid-cols-3 gap-1.5 text-center">
                  {(
                    [
                      ['Entities', b.entities.length],
                      ['Forms', b.forms.length],
                      ['Workflows', b.workflows.length],
                      ['Roles', b.roleTemplates.length],
                      ['KPIs', b.kpis.length],
                      ['Reports', b.industryReports.length],
                    ] as const
                  ).map(([l, v]) => (
                    <div key={l} className="flex flex-col-reverse rounded-md bg-slate-50 px-1 py-1">
                      <dt className="text-[11px] text-ink-3">{l}</dt>
                      <dd className="text-[15px] font-semibold tabular-nums">{v}</dd>
                    </div>
                  ))}
                </dl>
                <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-xs text-ink-3">
                  <span className={cn(used > 0 && 'font-medium text-ink-2')}>
                    {used} tenant{used === 1 ? '' : 's'} onboarded · updated {relativeTime(b.updatedAt)}
                  </span>
                  <div className="flex gap-1.5">
                    <Button size="xs" variant="ghost" icon={Copy} onClick={() => clone(b)}>
                      Clone
                    </Button>
                    <Button size="xs" variant="secondary" icon={Pencil} onClick={() => navigate(`/sa/blueprints/${b.code}`)}>
                      Edit
                    </Button>
                  </div>
                </div>
              </Card>
            );
          })}
          <Card className="flex flex-col border-dashed">
            <div className="mb-2 flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-ink-3">
                <DynIcon name={BLANK_BLUEPRINT.icon} size={18} />
              </span>
              <div className="min-w-0">
                <div className="text-[15px] font-semibold">{BLANK_BLUEPRINT.name}</div>
                <div className="text-xs text-ink-3">Built-in · always available at onboarding</div>
              </div>
            </div>
            <p className="mb-3 text-[13px] text-ink-2">{BLANK_BLUEPRINT.description}</p>
            <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-xs text-ink-3">
              <span>{usage.get(null) ?? 0} tenant(s) started blank</span>
              <Button size="xs" variant="secondary" icon={FilePlus2} onClick={createBlank}>
                Start from blank
              </Button>
            </div>
          </Card>
        </div>
      )}
    </>
  );
}
