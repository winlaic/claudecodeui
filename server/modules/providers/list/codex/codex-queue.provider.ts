import { CodexInputReceiptsReader } from '@/modules/providers/list/codex/codex-input-receipts.reader.js';
import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { CodexProtocolClient } from '@/modules/providers/list/codex/codex-protocol.client.js';
import { CodexInputCodec } from '@/modules/providers/list/codex/codex-input.codec.js';
import { identifyCodexWriterConflict } from '@/modules/providers/list/codex/codex-writer-conflict.js';
import type { IProviderSessionQueue, ProviderHistoryReference, ProviderQueuedInput, SessionRestoredInput, ProviderSubmissionReceipt } from '@/shared/index.js';

import type { ThreadQueueListResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadQueueListResponse.js';

/** Application queue coordination and history operations consume the authoritative native pending inputs. */
export class CodexQueueProvider implements IProviderSessionQueue {
  private readonly inputs = new CodexInputCodec();

  hasInput(reference: ProviderHistoryReference, clientId: string): Promise<boolean> {
    return codexAppServer.withConnection((connection) => new CodexInputReceiptsReader(new CodexProtocolClient(connection)).hasInput(reference.nativeSessionId, clientId));
  }

  list(reference: ProviderHistoryReference): Promise<ProviderQueuedInput[]> {
    return codexAppServer.withConnection(async (connection) => {
      const rpc = new CodexProtocolClient(connection);
      const entries: ProviderQueuedInput[] = [];
      let cursor: string | null = null;
      do {
        const page: ThreadQueueListResponse = await rpc.call('thread/queue/list', { threadId: reference.nativeSessionId, cursor, limit: 100 });
        entries.push(...page.data.map((entry) => ({ id: entry.id, clientId: entry.clientUserMessageId, input: this.inputs.decode(entry.input, reference) })));
        cursor = page.nextCursor;
      } while (cursor);
      return entries;
    }).catch(error => { throw identifyCodexWriterConflict(error, reference.nativeSessionId); });
  }

  add(reference: ProviderHistoryReference, input: SessionRestoredInput, clientId: string, onSubmitted?: (receipt: ProviderSubmissionReceipt) => void): Promise<ProviderQueuedInput> {
    return codexAppServer.withConnection(async (connection) => {
      const rpc = new CodexProtocolClient(connection);
      const { queuedSubmission: entry } = await rpc.call('thread/queue/add', { threadId: reference.nativeSessionId,
        clientUserMessageId: clientId, input: this.inputs.encode(input.content, input, reference.projectPath) }, onSubmitted);
      return { id: entry.id, clientId: entry.clientUserMessageId, input: this.inputs.decode(entry.input, reference) };
    }).catch(error => { throw identifyCodexWriterConflict(error, reference.nativeSessionId); });
  }
  update(reference: ProviderHistoryReference, queuedInputId: string, input: SessionRestoredInput, onSubmitted?: (receipt: ProviderSubmissionReceipt) => void): Promise<ProviderQueuedInput> {
    return codexAppServer.withConnection(async (connection) => {
      const { queuedSubmission: entry } = await new CodexProtocolClient(connection).call('thread/queue/update', {
        threadId: reference.nativeSessionId, queuedSubmissionId: queuedInputId, input: this.inputs.encode(input.content, input, reference.projectPath),
      }, onSubmitted);
      return { id: entry.id, clientId: entry.clientUserMessageId, input: this.inputs.decode(entry.input, reference) };
    });
  }
  async remove(reference: ProviderHistoryReference, queuedInputId: string, onSubmitted?: (receipt: ProviderSubmissionReceipt) => void): Promise<void> {
    await codexAppServer.withConnection((connection) => new CodexProtocolClient(connection).call('thread/queue/delete', { threadId: reference.nativeSessionId, queuedSubmissionId: queuedInputId }, onSubmitted));
  }
  async reorder(reference: ProviderHistoryReference, queuedInputIds: string[], onSubmitted?: (receipt: ProviderSubmissionReceipt) => void): Promise<void> {
    await codexAppServer.withConnection((connection) => new CodexProtocolClient(connection).call('thread/queue/reorder', { threadId: reference.nativeSessionId, queuedSubmissionIds: queuedInputIds }, onSubmitted));
  }
}
