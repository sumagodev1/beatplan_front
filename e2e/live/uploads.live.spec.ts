/**
 * Opt-in Phase 10 §8.1 step against the REAL backend (Playwright project `live`): the upload pipeline the web form
 * renderer uses, run from a signed-in browser page (so the PUT also proves CORS from the web origin):
 * GET /files/purposes → POST /files/presign-upload (FORM_FILE, PNG) → PUT the bytes to the signed link →
 * POST /files/:id/complete → READY → POST /files/:id/presign-download.
 *
 *   E2E_LIVE=1 E2E_ORG_IDENTIFIER=… E2E_ORG_PASSWORD=… npx playwright test --project=live e2e/live/uploads.live.spec.ts
 *
 * Writes one small file owned by the signed-in person (not attached to any record; the files service's pending /
 * retention rules apply). Credentials come from the environment only — never commit them.
 */
import { expect, test } from '@playwright/test';

const ADMIN_ID = process.env.E2E_ORG_IDENTIFIER ?? '';
const PASSWORD = process.env.E2E_ORG_PASSWORD ?? '';
const ORG_CODE = process.env.E2E_ORG_CODE ?? 'DEMO';

test.skip(process.env.E2E_LIVE !== '1' || !ADMIN_ID || !PASSWORD, 'Live upload step: set E2E_LIVE=1, E2E_ORG_IDENTIFIER and E2E_ORG_PASSWORD');

test('form file upload pipeline: presign → PUT → complete → download link', async ({ page }) => {
  await page.goto(`/login/${ORG_CODE}`);
  await page.getByLabel('Mobile number, employee code or e-mail').fill(ADMIN_ID);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/org/, { timeout: 20_000 });
  await page.waitForFunction(() => '__bp' in window);

  const result = await page.evaluate(async () => {
    type Bp = { tenantApi(m: string, p: string, b?: unknown): Promise<unknown> }; // already unwrapped from the { data } envelope
    const bp = (window as unknown as { __bp: Bp }).__bp;
    const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
    const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', png)), (b) => b.toString(16).padStart(2, '0')).join('');
    const purposes = (await bp.tenantApi('GET', '/files/purposes')) as { key: string; allowedMime: string[] }[];
    const ticket = (await bp.tenantApi('POST', '/files/presign-upload', { purpose: 'FORM_FILE', mime: 'image/png', sizeBytes: png.byteLength, sha256, fileName: 'e2e-live.png' })) as {
      fileId: string;
      url: string;
      headers: Record<string, string>;
    };
    const put = await fetch(ticket.url, { method: 'PUT', headers: ticket.headers, body: png });
    const meta = (await bp.tenantApi('POST', `/files/${ticket.fileId}/complete`, { sha256 })) as { status: string; mime: string };
    const dl = (await bp.tenantApi('POST', `/files/${ticket.fileId}/presign-download`, {})) as { url: string };
    // The viewers show photos with <img src=link>: a too strict Cross-Origin-Resource-Policy would leave them blank.
    const shown = await new Promise<boolean>((done) => {
      const img = new Image();
      img.onload = () => done(true);
      img.onerror = () => done(false);
      img.src = dl.url;
    });
    return { shown, formFile: purposes.find((p) => p.key === 'FORM_FILE')?.allowedMime ?? [], putStatus: put.status, status: meta.status, mime: meta.mime, url: dl.url };
  });
  expect(result.formFile).toContain('image/png');
  expect(result.putStatus).toBeLessThan(300);
  expect(result.status).toBe('READY');
  expect(result.mime).toBe('image/png');
  expect(result.url).toMatch(/^https?:\/\//);
  expect(result.shown, 'the uploaded image displays from the web origin').toBe(true);
});
