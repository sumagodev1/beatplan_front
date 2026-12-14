import { contrastRatio } from './utils';

/**
 * Default visual theme ("Deep teal"). Shared with the mobile app so both clients look the same:
 *   brand   #0F5C57  primary actions, active states, links (7.8:1 on white)
 *   deep    #0A3C39  hero / feature cards and the navigation rail (12:1 with white text)
 *   mint    #E6F2F0  icon chips, stat tiles, secondary surfaces
 *   canvas  #F2F6F6  page background
 *   ink     #0F1F1E  primary text
 * Tenants override only the brand colour (white-label); every other shade is derived from it.
 */
export const DEFAULT_BRAND = '#0f5c57';
export const DEFAULT_BRAND_SECONDARY = '#5fb3a6';

const HEX = /^#[0-9a-f]{6}$/i;

export function normalizeBrand(color: string | undefined | null): string {
  return color && HEX.test(color) ? color : DEFAULT_BRAND;
}

function mixWithBlack(hex: string, keep: number): string {
  const h = hex.replace('#', '');
  return (
    '#' +
    [0, 2, 4]
      .map((i) => Math.round(parseInt(h.slice(i, i + 2), 16) * keep))
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
  );
}

/**
 * A deep shade of the brand for hero cards and the dark navigation rail: dark enough that white text
 * (and white at 60 % opacity for secondary labels) stays above WCAG AA, whatever brand a tenant picks.
 */
export function deepShade(brand: string): string {
  const c = normalizeBrand(brand);
  for (let keep = 0.65; keep > 0.05; keep -= 0.05) {
    const d = mixWithBlack(c, keep);
    if (contrastRatio(d, '#ffffff') >= 11) return d;
  }
  return mixWithBlack(c, 0.1);
}

function toHsl(hex: string): [number, number, number] {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

function hslHex(h: number, s: number, l: number): string {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return '#' + [0, 8, 4].map((n) => Math.round(f(n) * 255).toString(16).padStart(2, '0')).join('');
}

/**
 * Mint tints of the brand hue (icon chips, stat tiles, active navigation). Lightness is fixed so
 * body text (ink-2..ink-4) keeps >= 4.5:1 on them; saturation is capped so any brand stays calm.
 */
export function mintTints(brand: string): { mint: string; strong: string } {
  const [h, s] = toHsl(normalizeBrand(brand));
  const sat = Math.min(s, 0.4);
  return { mint: hslHex(h, sat, 0.945), strong: hslHex(h, sat, 0.89) };
}

/** Text colour that reads on the brand colour. */
export function brandContrast(brand: string): string {
  return contrastRatio(normalizeBrand(brand), '#ffffff') >= 3 ? '#ffffff' : '#0f1f1e';
}

/** CSS custom properties that re-tint every brand-* / hero utility. */
export type BrandVar = '--brand' | '--brand-contrast' | '--brand-deep' | '--brand-mint' | '--brand-mint-strong';

export function brandVars(color: string | undefined | null): Record<BrandVar, string> {
  const c = normalizeBrand(color);
  const { mint, strong } = mintTints(c);
  return { '--brand': c, '--brand-contrast': brandContrast(c), '--brand-deep': deepShade(c), '--brand-mint': mint, '--brand-mint-strong': strong };
}
