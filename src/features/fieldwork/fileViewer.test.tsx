/** A photo without the place it was taken says so (beatplan_back B6d, `positionRemoved`). */
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { t } from '@/i18n';
import { filesApi } from './api';
import { useFileViewer } from './FileViewer';

function Page() {
  const [open, viewer] = useFileViewer();
  return (
    <>
      <button onClick={() => void open('f1', 'Selfie')}>show</button>
      {viewer}
    </>
  );
}
afterEach(() => void vi.restoreAllMocks());

it.each([[true], [undefined]])('positionRemoved %s', async (positionRemoved) => {
  vi.spyOn(filesApi, 'download').mockResolvedValue({ url: 'data:image/png;base64,AAAA', expiresAt: '2026-12-31T06:00:00.000Z', positionRemoved: positionRemoved as true });
  render(<Page />);
  fireEvent.click(screen.getByText('show'));
  await screen.findByRole('img', { name: 'Selfie' });
  expect(screen.queryByTestId('p9-file-no-place')?.textContent).toBe(positionRemoved ? t('p11.file.noPlace') : undefined);
});
