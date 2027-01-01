/** P11-C82: a file says whose it is: the person signed in when it was picked, not the one signed in when it is sent. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api';

const post = vi.fn<(path: string, body: Record<string, unknown>) => Promise<{ data: unknown }>>();
let now: string | undefined;
vi.mock('@/auth', () => ({ tenantAuth: { client: { post, put: vi.fn(async () => ({ data: {} })) } }, signedInUserId: () => now }));
const { uploadBlob } = await import('./uploads');

const ticket = { fileId: 'f1', method: 'PUT', url: 'mock://files/blob/f1', headers: {}, maxBytes: 1000, status: 'READY', expiresAt: '2027-01-01T00:00:00.000Z' };
const file = new Blob(['x'], { type: 'text/plain' });
const upload = (forUserId?: string) => uploadBlob(file, { purpose: 'FORM_FILE', fileName: 'a.txt', forUserId });
const sent = () => post.mock.calls.filter(([path]) => path === '/files/presign-upload').map(([, body]) => body.forUserId);

beforeEach(() => {
  post.mockReset();
  post.mockImplementation(async (path) => ({ data: path.endsWith('/complete') ? { id: 'f1', status: 'READY' } : ticket }));
  now = 'ann';
});

describe('uploads name their person', () => {
  it('who picked the file, also when somebody else signs in while it is prepared', async () => {
    const running = upload();
    now = 'bob';
    await running;
    await upload('ann');
    expect(sent()).toEqual(['ann', 'ann']);
  });

  it('nobody known: the field is left out', async () => {
    now = undefined;
    await upload();
    expect(post.mock.calls[0][1]).not.toHaveProperty('forUserId');
  });

  it('refused as the work of somebody else: an error, no second try', async () => {
    post.mockRejectedValue(new ApiError({ code: 'PERSON_MISMATCH', message: 'x', status: 409 }));
    await expect(upload()).rejects.toMatchObject({ code: 'PERSON_MISMATCH' });
    expect(post).toHaveBeenCalledTimes(1);
  });
});
