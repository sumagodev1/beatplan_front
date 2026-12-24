import { RESERVED_KEYS } from '@/generated/form-engine';

/** Lower-snake key from an English label ("Asset tag" → "asset_tag"); never a reserved name (engine 1.1.0 INVALID_KEY). */
export function keyFromLabel(label: string, max = 40): string {
  const k = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, max);
  const out = /^[a-z]/.test(k) ? k : k ? `x_${k}`.slice(0, max) : '';
  return RESERVED_KEYS.has(out) ? `${out}_field`.slice(0, max) : out;
}
