import type { ReactNode } from 'react';
import { Lock, RotateCcw, Save } from 'lucide-react';
import { Badge, Button, Callout } from '@/components/ui';

/** Why the current user cannot save on a settings tab (missing permission or read-only tenant), or null. */
export function saveBlock(perm: string, has: boolean, writeBlock: string | null): string | null {
  if (writeBlock) return writeBlock;
  if (!has) return `Requires the ${perm} permission`;
  return null;
}

export function ReadOnlyNote({ reason }: { reason: string | null }) {
  if (!reason) return null;
  return (
    <Callout tone="neutral" icon={Lock} className="mb-4">
      View only — {reason}.
    </Callout>
  );
}

/** Sticky footer for draft-and-save tabs. */
export function SaveBar({ dirty, onSave, onReset, block, extra, saveLabel = 'Save changes' }: { dirty: boolean; onSave: () => void; onReset: () => void; block: string | null; extra?: ReactNode; saveLabel?: string }) {
  return (
    <div className="sticky bottom-0 z-10 -mx-1 mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-white/95 px-1 py-3 backdrop-blur">
      {dirty && (
        <Badge tone="amber" dot className="mr-auto">
          Unsaved changes
        </Badge>
      )}
      {extra}
      <Button icon={RotateCcw} disabled={!dirty} onClick={onReset}>
        Discard
      </Button>
      <Button variant="primary" icon={Save} disabled={!dirty || !!block} title={block ?? undefined} onClick={onSave}>
        {saveLabel}
      </Button>
    </div>
  );
}

export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Keys of a flat object whose values differ. */
export function changedKeys<T extends object>(a: T, b: T): string[] {
  return (Object.keys({ ...a, ...b }) as (keyof T)[]).filter((k) => !same(a[k], b[k])).map(String);
}
