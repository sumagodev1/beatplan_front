import { cn } from '@/lib/utils';

function flatten(v: unknown, prefix = '', out: Record<string, string> = {}): Record<string, string> {
  if (v === undefined) return out;
  if (v === null || typeof v !== 'object') {
    out[prefix || '(value)'] = v === null ? 'null' : typeof v === 'string' ? v : JSON.stringify(v);
    return out;
  }
  if (Array.isArray(v)) {
    if (v.every((x) => x === null || typeof x !== 'object')) {
      out[prefix || '(value)'] = JSON.stringify(v);
      return out;
    }
    v.forEach((x, i) => flatten(x, `${prefix}[${i}]`, out));
    return out;
  }
  const entries = Object.entries(v as Record<string, unknown>);
  if (entries.length === 0) out[prefix || '(value)'] = '{}';
  for (const [k, x] of entries) flatten(x, prefix ? `${prefix}.${k}` : k, out);
  return out;
}

export function diffRows(before: unknown, after: unknown) {
  const a = flatten(before);
  const b = flatten(after);
  const keys = Array.from(new Set([...Object.keys(a), ...Object.keys(b)])).sort();
  return keys.map((k) => ({ key: k, before: a[k], after: b[k], kind: a[k] === undefined ? 'added' : b[k] === undefined ? 'removed' : a[k] === b[k] ? 'same' : 'changed' }) as const);
}

/** Side-by-side before/after view with changed keys highlighted. */
export function JsonDiff({ before, after }: { before: unknown; after: unknown }) {
  const rows = diffRows(before, after);
  if (rows.length === 0) return <p className="text-[13px] text-ink-3">This entry carries no before/after payload.</p>;
  return (
    <div className="overflow-x-auto rounded-lg border border-line">
      <table className="w-full text-left text-xs">
        <thead>
          <tr className="border-b border-line bg-slate-50 text-ink-3">
            <th className="px-2.5 py-1.5 font-medium">Field</th>
            <th className="px-2.5 py-1.5 font-medium">Before</th>
            <th className="px-2.5 py-1.5 font-medium">After</th>
          </tr>
        </thead>
        <tbody className="font-mono">
          {rows.map((r) => (
            <tr key={r.key} className={cn('border-b border-line last:border-0', r.kind === 'changed' && 'bg-amber-50', r.kind === 'added' && 'bg-emerald-50', r.kind === 'removed' && 'bg-red-50')}>
              <td className="px-2.5 py-1.5 align-top text-ink-2">{r.key}</td>
              <td className={cn('px-2.5 py-1.5 align-top break-all', r.kind !== 'same' && 'text-red-700')}>{r.before ?? <span className="text-ink-4">—</span>}</td>
              <td className={cn('px-2.5 py-1.5 align-top break-all', r.kind !== 'same' && 'text-emerald-700')}>{r.after ?? <span className="text-ink-4">—</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
