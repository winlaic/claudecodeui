import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { ImageLightbox } from '@/shared/ui/ImageLightbox';

const createUrl = vi.fn();
const revokeUrl = vi.fn();
beforeEach(() => {
  let index = 0;
  createUrl.mockImplementation(() => `blob:viewer-${++index}`);
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: revokeUrl }));
});
afterEach(() => { vi.clearAllMocks(); vi.unstubAllGlobals(); });
const response = () => new Response(new Blob(['image']), { headers: { 'X-Image-Variant': 'compressed' } });

test('a late compressed response cannot replace an original or reset its loaded status', async () => {
  let finishCompressed!: (value: Response) => void;
  const compressed = new Promise<Response>(resolve => { finishCompressed = resolve; });
  const loadVariant = vi.fn((variant: string) => variant === 'compressed' ? compressed : Promise.resolve(response()));
  const { getByRole, getByText } = render(<ImageLightbox src="blob:thumbnail" alt="photo" onClose={() => {}} loadVariant={loadVariant} />);
  fireEvent.click(getByRole('button', { name: 'chat:misc.loadOriginalImage' }));
  await waitFor(() => expect(getByRole('img').getAttribute('src')).toBe('blob:viewer-1'));
  await act(async () => { finishCompressed(response()); });
  expect(getByRole('img').getAttribute('src')).toBe('blob:viewer-1');
  expect(getByText('chat:misc.originalImageLoaded')).toBeTruthy();
  expect(createUrl).toHaveBeenCalledTimes(1);
});

test('closing aborts image transfers and revokes every retained URL', async () => {
  const signals: AbortSignal[] = [];
  const loadVariant = vi.fn(async (_variant: string, signal: AbortSignal) => { signals.push(signal); return response(); });
  const { getByRole, unmount } = render(<ImageLightbox src="blob:thumbnail" alt="photo" onClose={() => {}} loadVariant={loadVariant} />);
  await waitFor(() => expect(getByRole('img').getAttribute('src')).toBe('blob:viewer-1'));
  fireEvent.click(getByRole('button', { name: 'chat:misc.loadOriginalImage' }));
  await waitFor(() => expect(getByRole('img').getAttribute('src')).toBe('blob:viewer-2'));
  unmount();
  expect(signals[0].aborted).toBe(true);
  expect(revokeUrl).toHaveBeenCalledWith('blob:viewer-1');
  expect(revokeUrl).toHaveBeenCalledWith('blob:viewer-2');
});

test('a failed original transfer keeps the preview and remains retryable', async () => {
  let failed = false;
  const loadVariant = vi.fn(async (variant: string) => {
    if (variant === 'original' && !failed) { failed = true; throw new Error('offline'); }
    return response();
  });
  const { getByRole } = render(<ImageLightbox src="blob:thumbnail" alt="photo" onClose={() => {}} loadVariant={loadVariant} />);
  await waitFor(() => expect(getByRole('img').getAttribute('src')).toBe('blob:viewer-1'));
  fireEvent.click(getByRole('button', { name: 'chat:misc.loadOriginalImage' }));
  await waitFor(() => expect(getByRole('button', { name: 'chat:misc.originalImageLoadFailed' })).toBeTruthy());
  expect(getByRole('img').getAttribute('src')).toBe('blob:viewer-1');
  fireEvent.click(getByRole('button', { name: 'chat:misc.originalImageLoadFailed' }));
  await waitFor(() => expect(getByRole('img').getAttribute('src')).toBe('blob:viewer-2'));
});
