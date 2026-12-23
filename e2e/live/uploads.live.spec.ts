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
import { expect, test, type Page } from '@playwright/test';

const ADMIN_ID = process.env.E2E_ORG_IDENTIFIER ?? '';
const PASSWORD = process.env.E2E_ORG_PASSWORD ?? '';
const ORG_CODE = process.env.E2E_ORG_CODE ?? 'DEMO';

test.skip(process.env.E2E_LIVE !== '1' || !ADMIN_ID || !PASSWORD, 'Live upload step: set E2E_LIVE=1, E2E_ORG_IDENTIFIER and E2E_ORG_PASSWORD');

async function signIn(page: Page) {
  await page.goto(`/login/${ORG_CODE}`);
  await page.getByLabel('Mobile number, employee code or e-mail').fill(ADMIN_ID);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/org/, { timeout: 20_000 });
  await page.waitForFunction(() => '__bp' in window);
}
type Bp = { tenantApi(m: string, p: string, b?: unknown): Promise<unknown> };
const api = (page: Page, method: string, path: string, body?: unknown) => page.evaluate(([m, p, b]) => (window as unknown as { __bp: Bp }).__bp.tenantApi(m as string, p as string, b), [method, path, body] as const);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

test('form file upload pipeline: presign → PUT → complete → download link', async ({ page }) => {
  await signIn(page);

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

/**
 * Phase 10 UI review H1 / H2 on the real server: a custom form with a photo and a signature (`e2e_live_photo`,
 * created and published once in the organization, reused after). Submit waits for a running upload and for a drawn
 * signature to be saved; the stored photo and signature then show in the submission with the viewer.
 */
test('form with a photo: Submit waits for the upload; the submission shows the photo and the signature', async ({ page }) => {
  await signIn(page);
  const KEY = 'e2e_live_photo';
  const REASON = 'Phase 10 live upload check (e2e)';
  const forms = (await api(page, 'GET', '/admin/studio/forms')) as { key: string; status: string; publishedVersion: number | null; version: number }[];
  let f = forms.find((x) => x.key === KEY);
  if (!f) {
    const schema = {
      schemaVersion: 1,
      fields: [
        { key: 'note', type: 'text', labels: { en: 'Note' } },
        { key: 'photo', type: 'photo', labels: { en: 'Shelf photo' }, required: true, maxFiles: 2 },
        { key: 'sign', type: 'signature', labels: { en: 'Signature' } },
      ],
    };
    f = (await api(page, 'POST', '/admin/studio/forms', { key: KEY, labels: { en: 'E2E live photo form' }, purpose: 'custom', schema, reason: REASON })) as typeof f;
  }
  if (!f!.publishedVersion) f = { ...f!, ...((await api(page, 'POST', `/admin/studio/forms/${KEY}/publish`, { version: f!.version, reason: REASON })) as object) } as typeof f;
  const now = (await api(page, 'GET', `/admin/studio/forms/${KEY}`)) as { status: string; version: number };
  if (now.status === 'INACTIVE') await api(page, 'POST', `/admin/studio/forms/${KEY}/activate`, { version: now.version, reason: REASON });

  // Hold the PUT to the signed storage link so Submit is pressed while the photo is still uploading.
  let release: () => void = () => undefined;
  const held = new Promise<void>((r) => (release = r));
  await page.route('**/*', async (route) => {
    const req = route.request();
    // the byte upload is the only PUT with an image body (the signed link may be on the API host in development)
    if (req.method() === 'PUT' && (req.headers()['content-type'] ?? '').startsWith('image/')) await held;
    await route.continue();
  });

  await page.goto(`/org/studio/submissions?form=${KEY}&tab=fill`);
  const fill = page.getByTestId('sub-fill');
  await expect(fill).toBeVisible({ timeout: 20_000 });
  await fill.getByTestId('field-note').fill('live H1 / H2 check');
  await fill.getByTestId('field-photo-input').setInputFiles({ name: 'shelf.png', mimeType: 'image/png', buffer: PNG });
  await expect(fill.getByTestId('field-photo-pending')).toBeVisible();
  await page.getByTestId('sub-submit').click();
  await expect(page.getByTestId('upload-blocked')).toContainText('Shelf photo: a file is still uploading');
  release();
  await expect(fill.getByTestId('field-photo-stored')).toContainText('shelf.jpg', { timeout: 20_000 });

  // a drawn signature that is not saved blocks Submit too
  const pad = fill.getByTestId('field-sign-pad');
  const box = (await pad.boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + 40);
  await page.mouse.down();
  await page.mouse.move(box.x + 160, box.y + 90);
  await page.mouse.up();
  await page.getByTestId('sub-submit').click();
  await expect(page.getByTestId('upload-blocked')).toContainText('Signature: the signature is drawn but not saved');
  await fill.getByTestId('field-sign-save').click();
  await expect(fill.getByTestId('field-sign-stored')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('sub-submit').click();
  await expect(page.getByTestId('upload-blocked')).toHaveCount(0);

  // the submission list → newest submission → photo thumbnail, viewer and signature image
  await page.goto(`/org/studio/submissions?form=${KEY}`);
  await page.getByRole('row').nth(1).click();
  const detail = page.getByTestId('sub-detail');
  await expect(detail.getByTestId('sub-value-photo-thumb')).toBeVisible({ timeout: 20_000 });
  await expect(detail.getByTestId('sub-value-sign-thumb')).toBeVisible();
  const loaded = await detail.getByTestId('sub-value-photo-thumb').evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0);
  expect(loaded, 'the photo thumbnail loads from the signed link').toBe(true);
  await detail.getByTestId('sub-value-photo-view').click();
  await expect(page.getByTestId('p9-file-viewer').locator('img')).toBeVisible();
});

/** Phase 10 UI review H4 on the real server: the shift reads HH:mm – HH:mm and the correction form starts from it. */
test('attendance day drawer: the shift is shown as times and the correction form starts from it', async ({ page }) => {
  await signIn(page);
  await page.goto('/org/attendance?tab=register');
  const cell = page.getByTestId('p9-att-cell').first();
  await expect(cell).toBeVisible({ timeout: 20_000 });
  await cell.click();
  const drawer = page.getByTestId('p9-att-day');
  await expect(drawer).toBeVisible();
  await expect(drawer).not.toContainText(/\d{4}-\d{2}-\d{2}T\d{2}:/);
  const correct = page.getByTestId('p9-att-correct-day');
  test.skip((await correct.count()) === 0, 'this person has no correction action here');
  await correct.click();
  const out = page.getByLabel(/^Check-out/);
  const v = await out.inputValue();
  expect(v === '' || /^\d\d:\d\d$/.test(v), `check-out prefill "${v}"`).toBe(true);
  // an empty time never counts as filled (the request is not sent)
  await out.fill('');
  await expect(page.getByTestId('p9-corr-send')).toBeDisabled();
});
