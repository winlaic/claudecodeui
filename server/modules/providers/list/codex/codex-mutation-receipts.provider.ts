import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import type { IProviderMutationReceipts, ProviderSubmissionOutcome, ProviderSubmissionReceipt } from '@/shared/index.js';

/** Application queue and history coordinators recover native request outcomes without replaying writes. */
export class CodexMutationReceiptsProvider implements IProviderMutationReceipts {
  outcome(receipt: ProviderSubmissionReceipt): ProviderSubmissionOutcome { return codexAppServer.requestOutcome(receipt); }
  release(receipt: ProviderSubmissionReceipt): void { codexAppServer.releaseReceipt(receipt); }
}
