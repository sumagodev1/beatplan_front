import { useState } from 'react';
import { ArrowDown, ArrowUp, CornerDownRight, Plus, Trash2, X } from 'lucide-react';
import { Button, IconButton, Input } from '@/components/ui';

/** Editable list of short strings rendered as removable chips. */
export function ChipListEditor({ items, onChange, placeholder = 'Add item', min = 0 }: { items: string[]; onChange: (v: string[]) => void; placeholder?: string; min?: number }) {
  const [text, setText] = useState('');
  const add = () => {
    const v = text.trim();
    if (!v || items.some((i) => i.toLowerCase() === v.toLowerCase())) return;
    onChange([...items, v]);
    setText('');
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {items.length === 0 && <span className="text-[13px] text-ink-3">None</span>}
        {items.map((i) => (
          <span key={i} className="inline-flex items-center gap-1 rounded-md bg-slate-100 py-0.5 pr-0.5 pl-2 text-[13px] text-ink-2">
            {i}
            <button type="button" disabled={items.length <= min} onClick={() => onChange(items.filter((x) => x !== i))} className="rounded p-0.5 text-ink-3 hover:bg-slate-200 hover:text-ink disabled:opacity-30" aria-label={`Remove ${i}`}>
              <X size={12} />
            </button>
          </span>
        ))}
      </div>
      <form
        className="flex max-w-md gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <Input inputSize="sm" value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} />
        <Button size="sm" type="submit" icon={Plus} disabled={!text.trim()}>
          Add
        </Button>
      </form>
    </div>
  );
}

/** Ordered hierarchy-level editor: rename, insert below, reorder, remove. Top level first. */
export function LevelListEditor({ levels, onChange, max }: { levels: string[]; onChange: (v: string[]) => void; max?: number }) {
  const set = (i: number, v: string) => onChange(levels.map((l, j) => (j === i ? v : l)));
  const insert = (i: number) => {
    const next = [...levels];
    next.splice(i + 1, 0, `New level ${levels.length + 1}`);
    onChange(next);
  };
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= levels.length) return;
    const next = [...levels];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };
  const full = max !== undefined && levels.length >= max;
  return (
    <ol className="space-y-1.5">
      {levels.map((l, i) => (
        <li key={i} className="flex items-center gap-2" style={{ paddingLeft: Math.min(i, 6) * 14 }}>
          {i > 0 ? <CornerDownRight size={14} className="shrink-0 text-ink-4" /> : <span className="w-3.5" />}
          <span className="w-6 shrink-0 text-right text-xs text-ink-3 tabular-nums">L{i + 1}</span>
          <Input inputSize="sm" value={l} onChange={(e) => set(i, e.target.value)} className="min-w-0 flex-1" aria-label={`Level ${i + 1} name`} />
          <div className="flex shrink-0 items-center">
            <IconButton icon={ArrowUp} label="Move up" size="xs" disabled={i === 0} onClick={() => move(i, -1)} />
            <IconButton icon={ArrowDown} label="Move down" size="xs" disabled={i === levels.length - 1} onClick={() => move(i, 1)} />
            <IconButton icon={Plus} label="Insert level below" size="xs" disabled={full} onClick={() => insert(i)} />
            <IconButton icon={Trash2} label="Remove level" size="xs" variant="danger" disabled={levels.length <= 1} onClick={() => onChange(levels.filter((_, j) => j !== i))} />
          </div>
        </li>
      ))}
    </ol>
  );
}
