/**
 * The shared axe helper scans what people see, not a frame of a fade (review: a contrast failure measured mid
 * fade-in under load). The fade is slowed on purpose and starts just after the scan is asked for — the moment the
 * old helper checked "no animation running" and then measured the half-transparent text.
 */
import { expect, test, type Page } from '@playwright/test';
import { actAs, axeScan, expectScreenReady } from './helpers';

/** Slow every fade-in to 3 s and add body text that starts fading in 20 ms from now (inside the scan's window). */
async function lateSlowFade(page: Page) {
  await page.evaluate(() => {
    const style = document.createElement('style');
    style.textContent = '.animate-fade-in { animation-duration: 3s !important; }';
    document.head.appendChild(style);
    setTimeout(() => {
      const p = document.createElement('p');
      p.className = 'animate-fade-in text-ink-1';
      p.dataset.testid = 'late-fade';
      p.textContent = 'Text that fades in slowly while the scan runs.';
      document.querySelector('main')?.prepend(p);
    }, 20);
  });
}

test.describe('axe helper waits for what people see', () => {
  test('a slow fade that starts as the scan begins is measured at its end state', async ({ page }) => {
    await actAs(page, 'ORG');
    await page.goto('/org/users');
    await expectScreenReady(page);
    await lateSlowFade(page);
    expect(await axeScan(page)).toEqual([]);
    await expect(page.getByTestId('late-fade')).toBeVisible();
  });

  test('a slow fade already running is waited for, not measured half way', async ({ page }) => {
    await actAs(page, 'ORG');
    await page.goto('/org/users');
    await expectScreenReady(page);
    await lateSlowFade(page);
    await expect(page.getByTestId('late-fade')).toBeAttached();
    expect(await axeScan(page)).toEqual([]);
  });

  test('a scan waits for content that is still loading, so it measures that content (skeleton / busy)', async ({ page }) => {
    await actAs(page, 'ORG');
    await page.goto('/org/users');
    await expectScreenReady(page);
    // A region still loading, then content with a real contrast defect: the scan must see the defect.
    await page.evaluate(() => {
      const s = document.createElement('div');
      s.setAttribute('aria-busy', 'true');
      s.dataset.screenSkeleton = '';
      document.querySelector('main')?.prepend(s);
      setTimeout(() => {
        s.removeAttribute('aria-busy');
        delete s.dataset.screenSkeleton;
        s.innerHTML = '<p style="color:#eeeeee">Loaded text with too little contrast</p>';
      }, 800);
    });
    const ids = (await axeScan(page)).map((v) => v.id);
    expect(ids).toContain('color-contrast');
  });
});
