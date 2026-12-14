import { describe, expect, it } from 'vitest';
import { contrastRatio } from './utils';
import { brandContrast, brandVars, deepShade, DEFAULT_BRAND, normalizeBrand } from './theme';

describe('theme', () => {
  it('defaults to the deep-teal brand for missing or invalid colours', () => {
    expect(normalizeBrand(undefined)).toBe(DEFAULT_BRAND);
    expect(normalizeBrand('blue')).toBe(DEFAULT_BRAND);
    expect(normalizeBrand('#1d4ed8')).toBe('#1d4ed8');
  });

  it('default brand passes AA with white text', () => {
    expect(contrastRatio(DEFAULT_BRAND, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(brandContrast(DEFAULT_BRAND)).toBe('#ffffff');
  });

  it.each(['#0f5c57', '#1d4ed8', '#f59e0b', '#84cc16', '#ffffff', '#be123c', '#22d3ee'])('deep shade of %s keeps white text above 11:1', (c) => {
    expect(contrastRatio(deepShade(c), '#ffffff')).toBeGreaterThanOrEqual(11);
  });

  it.each(['#0f5c57', '#1d4ed8', '#f59e0b', '#334155', '#be123c', '#7c3aed'])('mint tints of %s keep secondary text (ink-4) above AA', (c) => {
    const v = brandVars(c);
    expect(contrastRatio('#5a6e6c', v['--brand-mint'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(v['--brand-deep'], v['--brand-mint-strong'])).toBeGreaterThanOrEqual(7);
  });

  it('exposes the runtime CSS variables', () => {
    expect(Object.keys(brandVars('#7c3aed')).sort()).toEqual(['--brand', '--brand-contrast', '--brand-deep', '--brand-mint', '--brand-mint-strong']);
    expect(brandVars(undefined)['--brand-deep']).toBe('#0a3c39');
    // must match the CSS defaults in src/index.css
    expect(brandVars(undefined)['--brand-mint']).toBe('#ebf7f6');
    expect(brandVars(undefined)['--brand-mint-strong']).toBe('#d8eeed');
  });
});
