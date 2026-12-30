import { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import type { Customer, Workspace } from '@/types';
import { territorySubtreeIds } from '@/lib/hierarchy';
import { relativeTime } from '@/lib/time';
import { cn } from '@/lib/utils';
import { useTerm } from '@/hooks';
import { Badge, Button, Checkbox, Dialog, EmptyState, SearchInput, Segmented, Switch } from '@/components/ui';
import { CLASS_TONE, daysSince, isDueForVisit, normIntervalDays } from './helpers';

/** Customers an employee may be planned to: their territories' subtree plus customers they own. */
export function plannableCustomers(ws: Workspace, employeeId: string): Customer[] {
  const emp = ws.employees.find((e) => e.id === employeeId);
  const terr = territorySubtreeIds(ws, emp?.territoryNodeIds ?? []);
  const list = ws.customers.filter((c) => c.status === 'ACTIVE' && (c.ownerUserId === employeeId || terr.has(c.territoryNodeId)));
  return list.length ? list : ws.customers.filter((c) => c.status === 'ACTIVE');
}

export function CustomerPicker({
  ws,
  open,
  onClose,
  employeeId,
  exclude = [],
  title,
  onConfirm,
  single,
}: {
  ws: Workspace;
  open: boolean;
  onClose: () => void;
  employeeId: string;
  exclude?: string[];
  title?: string;
  onConfirm: (ids: string[]) => void;
  single?: boolean;
}) {
  const term = useTerm();
  const [q, setQ] = useState('');
  const [cls, setCls] = useState<'ALL' | 'A' | 'B' | 'C'>('ALL');
  const [dueOnly, setDueOnly] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const universe = useMemo(() => plannableCustomers(ws, employeeId), [ws, employeeId]);
  const rows = useMemo(() => {
    const qq = q.trim().toLowerCase();
    return universe
      .filter((c) => (cls === 'ALL' || c.category === cls) && (!dueOnly || isDueForVisit(ws, c)) && (!qq || c.name.toLowerCase().includes(qq) || c.code.toLowerCase().includes(qq) || c.address.toLowerCase().includes(qq)))
      .sort((a, b) => (isDueForVisit(ws, b) ? 1 : 0) - (isDueForVisit(ws, a) ? 1 : 0) || a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
  }, [universe, q, cls, dueOnly, ws]);

  const close = () => {
    setPicked([]);
    setQ('');
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      size="lg"
      title={title ?? `Add ${term.customers.toLowerCase()}`}
      description={`${universe.length} active ${term.customers.toLowerCase()} in this employee's ${term.territories.toLowerCase()}. “Due” = last ${term.visit.toLowerCase()} older than the class norm (${ws.visitNorms.A}/${ws.visitNorms.B}/${ws.visitNorms.C} per month for A/B/C).`}
      footer={
        <>
          <span className="mr-auto text-xs text-ink-3">{picked.length} selected</span>
          <Button onClick={close}>Cancel</Button>
          <Button
            variant="primary"
            icon={Plus}
            disabled={!picked.length}
            onClick={() => {
              onConfirm(picked);
              close();
            }}
          >
            {single ? 'Select' : `Add ${picked.length || ''}`}
          </Button>
        </>
      }
    >
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <SearchInput value={q} onChange={setQ} placeholder={`Search ${term.customers.toLowerCase()}…`} className="min-w-[200px] flex-1" autoFocus />
        <Segmented ariaLabel="Class" size="sm" value={cls} onChange={setCls} options={[{ key: 'ALL', label: 'All' }, { key: 'A', label: 'A' }, { key: 'B', label: 'B' }, { key: 'C', label: 'C' }]} />
        <Switch size="sm" checked={dueOnly} onChange={setDueOnly} />
        <span className="text-xs text-ink-2">Due only</span>
      </div>
      {rows.length === 0 ? (
        <EmptyState compact title={`No ${term.customers.toLowerCase()} match`} />
      ) : (
        <ul className="max-h-[48vh] divide-y divide-line overflow-y-auto rounded-lg border border-line">
          {rows.map((c) => {
            const excluded = exclude.includes(c.id);
            const sel = picked.includes(c.id);
            const due = isDueForVisit(ws, c);
            const ds = daysSince(c.lastVisitAt);
            return (
              <li key={c.id} className={cn('flex items-center gap-3 px-3 py-2', excluded && 'opacity-50', sel && 'bg-brand-50/60')}>
                <Checkbox
                  checked={sel || excluded}
                  disabled={excluded}
                  onChange={(v) => setPicked((p) => (single ? (v ? [c.id] : []) : v ? [...p, c.id] : p.filter((x) => x !== c.id)))}
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-medium">{c.name}</div>
                  <div className="truncate text-xs text-ink-3">
                    {c.code} · {c.type} · {c.address}
                  </div>
                </div>
                <Badge tone={CLASS_TONE[c.category]}>Class {c.category}</Badge>
                <span className="hidden w-28 text-right text-xs text-ink-3 sm:block">{ds === null ? 'Never visited' : relativeTime(c.lastVisitAt)}</span>
                {due ? <Badge tone="amber">Due</Badge> : <span className="w-[38px] text-right text-[11px] text-ink-4" title={`Norm: every ${normIntervalDays(ws, c)} days`}>ok</span>}
                {excluded && <span className="text-[11px] text-ink-3">added</span>}
              </li>
            );
          })}
        </ul>
      )}
    </Dialog>
  );
}
