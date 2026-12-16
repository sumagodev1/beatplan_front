/** Lower-snake key from an English label ("Asset tag" → "asset_tag"). */
export function keyFromLabel(label: string, max = 40): string {
  const k = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, max);
  return /^[a-z]/.test(k) ? k : k ? `x_${k}`.slice(0, max) : '';
}
