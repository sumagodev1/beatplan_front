import { describe, expect, it } from 'vitest';
import { readsSampleBanners } from './Banners';
import { showDemoTools } from './PortalShell';

describe('live Super Admin console never touches the browser sample store (P3-B11)', () => {
  it('sample banners: mock everywhere, live only in org portals', () => {
    expect(readsSampleBanners(true, false)).toBe(false);
    expect(readsSampleBanners(true, true)).toBe(true);
    expect(readsSampleBanners(false, false)).toBe(false);
  });
  it('demo tools (load / clear sample data, prototype) are hidden in the live Super Admin console', () => {
    expect(showDemoTools(true, false)).toBe(false);
    expect(showDemoTools(true, true)).toBe(true);
    expect(showDemoTools(false, false)).toBe(false);
  });
});
