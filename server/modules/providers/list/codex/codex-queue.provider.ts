import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { CodexProtocolClient } from '@/modules/providers/list/codex/codex-protocol.client.js';
import type { IProviderSessionQueue } from '@/shared/interfaces.js';
import type { ProviderHistoryReference } from '@/shared/types.js';

/** Application queue and history services use native queue commands through this adapter. */
export class CodexQueueProvider implements IProviderSessionQueue {
  async remove(reference: ProviderHistoryReference, queuedInputId: string): Promise<void> {
    await codexAppServer.withConnection(async (connection) => {
      await new CodexProtocolClient(connection).call('thread/queue/delete', { threadId: reference.nativeSessionId, queuedSubmissionId: queuedInputId });
    });
  }
}
