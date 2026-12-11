import type { EntityDef, EntityRecord, FieldDef, Workspace } from '@/types';
import { displayValue } from '@/lib/forms';
import { fmtDate } from '@/lib/time';
import type { SelectOption } from '@/components/ui';

/** Human label of a dynamic record (first text-like list field). */
export function recordLabel(ws: Workspace, rec: EntityRecord | undefined): string {
  if (!rec) return '—';
  const ent = ws.entities.find((e) => e.key === rec.entityKey);
  const f =
    ent?.fields.find((x) => (x.type === 'text' || x.type === 'qr') && x.showInList && rec.data[x.key]) ??
    ent?.fields.find((x) => x.type === 'text' && rec.data[x.key]);
  if (f) return String(rec.data[f.key]);
  const ref = ent?.fields.find((x) => x.type === 'reference' && rec.data[x.key]);
  if (ref) return `${ent?.displayName ?? 'Record'} · ${referenceText(ws, ref, rec.data[ref.key])}`;
  return `${ent?.displayName ?? 'Record'} ${rec.id.slice(-5)}`;
}

export function referenceText(ws: Workspace, field: FieldDef, value: unknown): string {
  if (value === undefined || value === null || value === '') return '—';
  const id = String(value);
  if (field.referenceEntity === 'customer') return ws.customers.find((c) => c.id === id)?.name ?? id;
  const rec = ws.records.find((r) => r.id === id);
  return rec ? recordLabel(ws, rec) : id;
}

/** Display text for any field value (resolves references). */
export function cellText(ws: Workspace, field: FieldDef, value: unknown): string {
  if (field.type === 'reference') return referenceText(ws, field, value);
  if (field.type === 'date' && typeof value === 'string' && value) return fmtDate(value);
  return displayValue(field, value);
}

/** Options for reference fields: customers (optionally limited by scope) and dynamic records. */
export function referenceOptionsFor(ws: Workspace, customerIds?: Set<string>) {
  return (entityKey: string): SelectOption[] => {
    if (entityKey === 'customer') {
      return ws.customers
        .filter((c) => c.status !== 'REJECTED' && (!customerIds || customerIds.has(c.id)))
        .slice(0, 400)
        .map((c) => ({ value: c.id, label: `${c.name} · ${c.code}` }));
    }
    return ws.records.filter((r) => r.entityKey === entityKey).map((r) => ({ value: r.id, label: recordLabel(ws, r) }));
  };
}

export function listFields(ent: EntityDef): FieldDef[] {
  const shown = ent.fields.filter((f) => f.showInList);
  if (shown.length) return shown.slice(0, 6);
  return ent.fields.filter((f) => !['photo', 'signature', 'textarea', 'geo'].includes(f.type)).slice(0, 5);
}

export function recordCount(ws: Workspace, ent: EntityDef): number {
  return ent.isSystem ? ws.customers.length : ws.records.filter((r) => r.entityKey === ent.key).length;
}
