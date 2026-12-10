import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { SessionSettingsModal } from '@/modules/chat/modals/SessionSettingsModal';
import { api } from '@/shared/api';
import type { SessionMetadataSnapshot } from '@/shared/types';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(() => vi.restoreAllMocks());
const response = (data: unknown) => new Response(JSON.stringify({ success: true, data }));

it('native settings submit only changed fields and keep unknown placeholders out of the update', async () => {
  vi.spyOn(api.sessionMetadata, 'permissionProfiles').mockResolvedValue(response([]));
  const update = vi.spyOn(api.sessionMetadata, 'updateSettings').mockResolvedValue(response({ status: 'applied' }));
  const onSaved = vi.fn().mockResolvedValue(undefined); const onClose = vi.fn();
  const snapshot = { native: { settings: {}, settingsKnown: false } } as SessionMetadataSnapshot;
  render(<SessionSettingsModal sessionId="native-settings" snapshot={snapshot} models={[]} onClose={onClose} onSaved={onSaved} />);
  const mode = screen.getByLabelText('sessionTools.mode') as HTMLSelectElement;
  const approval = screen.getByLabelText('sessionTools.approval') as HTMLSelectElement;
  expect(mode.options[0].disabled).toBe(true); expect(approval.options[0].disabled).toBe(true);
  fireEvent.change(mode, { target: { value: 'plan' } });
  fireEvent.click(screen.getByRole('button', { name: 'sessionTools.save' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
  expect(update).toHaveBeenCalledWith('native-settings', { mode: 'plan' });
  expect(onClose).toHaveBeenCalledOnce();
});
