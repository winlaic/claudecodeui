import { fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import ChatMessageFiles from '@/modules/chat/transcript/ChatMessageFiles';
import { api } from '@/shared/api';

afterEach(() => vi.restoreAllMocks());

test('attachment cards pass the original name to a native download without reading the file', async () => {
  const prepare = vi.spyOn(api.assets, 'prepareDownload').mockResolvedValue(Response.json({ downloadId: 'grant' }));
  const original = vi.spyOn(api.assets, 'file');
  const start = vi.spyOn(api, 'startDownload').mockImplementation(() => {});
  const view = render(<ChatMessageFiles files={[{ name: '安装包.apk', path: '/assets/123-abc.apk' }]} />);
  fireEvent.click(view.getByRole('button', { name: 'Download 安装包.apk' }));
  await waitFor(() => expect(start).toHaveBeenCalledWith('grant', '安装包.apk'));
  expect(prepare).toHaveBeenCalledWith('123-abc.apk', '安装包.apk');
  expect(original).not.toHaveBeenCalled();
});
