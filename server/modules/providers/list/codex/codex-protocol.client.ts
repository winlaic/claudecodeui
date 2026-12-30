import type { CodexAppServerConnection, ProviderSubmissionReceipt } from '@/shared/index.js';

import type { ClientRequest } from '../../../../../vendor/codex-app-server-protocol/ClientRequest.js';
import type { InitializeResponse } from '../../../../../vendor/codex-app-server-protocol/InitializeResponse.js';
import type { ModelListResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ModelListResponse.js';
import type { ThreadStartResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadStartResponse.js';
import type { ThreadResumeResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadResumeResponse.js';
import type { ThreadReadResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadReadResponse.js';
import type { ThreadForkResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadForkResponse.js';
import type { ThreadRevertResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadRevertResponse.js';
import type { ThreadTurnsListResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadTurnsListResponse.js';
import type { ThreadItemsListResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadItemsListResponse.js';
import type { ThreadItemsReadResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadItemsReadResponse.js';
import type { ThreadQueueAddResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadQueueAddResponse.js';
import type { ThreadQueueListResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadQueueListResponse.js';
import type { ThreadQueueUpdateResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadQueueUpdateResponse.js';
import type { ThreadQueueDeleteResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadQueueDeleteResponse.js';
import type { ThreadQueueReorderResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadQueueReorderResponse.js';
import type { ThreadQueueStartResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadQueueStartResponse.js';
import type { ThreadSetNameResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadSetNameResponse.js';
import type { ThreadArchiveResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadArchiveResponse.js';
import type { ThreadUnarchiveResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadUnarchiveResponse.js';
import type { ThreadDeleteResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadDeleteResponse.js';
import type { ThreadSettingsUpdateResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadSettingsUpdateResponse.js';
import type { ThreadCompactStartResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadCompactStartResponse.js';
import type { ThreadListResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadListResponse.js';
import type { ThreadLoadedListResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadLoadedListResponse.js';
import type { PermissionProfileListResponse } from '../../../../../vendor/codex-app-server-protocol/v2/PermissionProfileListResponse.js';
import type { ThreadSearchOccurrencesResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadSearchOccurrencesResponse.js';
import type { ThreadBackgroundTerminalsListResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadBackgroundTerminalsListResponse.js';
import type { ThreadBackgroundTerminalsTerminateResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadBackgroundTerminalsTerminateResponse.js';
import type { TurnStartResponse } from '../../../../../vendor/codex-app-server-protocol/v2/TurnStartResponse.js';
import type { TurnSteerResponse } from '../../../../../vendor/codex-app-server-protocol/v2/TurnSteerResponse.js';
import type { TurnInterruptResponse } from '../../../../../vendor/codex-app-server-protocol/v2/TurnInterruptResponse.js';
import type { ReviewStartResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ReviewStartResponse.js';
import type { ConfigReadResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ConfigReadResponse.js';
import type { ThreadUnsubscribeResponse } from '../../../../../vendor/codex-app-server-protocol/v2/ThreadUnsubscribeResponse.js';
import type { GetAccountRateLimitsResponse } from '../../../../../vendor/codex-app-server-protocol/v2/GetAccountRateLimitsResponse.js';

type ProtocolResponses = {
  'account/rateLimits/read': GetAccountRateLimitsResponse;
  'model/list': ModelListResponse;
  'permissionProfile/list': PermissionProfileListResponse;
  'config/read': ConfigReadResponse;
  'thread/unsubscribe': ThreadUnsubscribeResponse;
  'initialize': InitializeResponse;
  'thread/start': ThreadStartResponse;
  'thread/resume': ThreadResumeResponse;
  'thread/read': ThreadReadResponse;
  'thread/fork': ThreadForkResponse;
  'thread/revert': ThreadRevertResponse;
  'thread/turns/list': ThreadTurnsListResponse;
  'thread/items/list': ThreadItemsListResponse;
  'thread/items/read': ThreadItemsReadResponse;
  'thread/queue/add': ThreadQueueAddResponse;
  'thread/queue/list': ThreadQueueListResponse;
  'thread/queue/update': ThreadQueueUpdateResponse;
  'thread/queue/delete': ThreadQueueDeleteResponse;
  'thread/queue/reorder': ThreadQueueReorderResponse;
  'thread/queue/start': ThreadQueueStartResponse;
  'thread/name/set': ThreadSetNameResponse;
  'thread/archive': ThreadArchiveResponse;
  'thread/unarchive': ThreadUnarchiveResponse;
  'thread/delete': ThreadDeleteResponse;
  'thread/settings/update': ThreadSettingsUpdateResponse;
  'thread/compact/start': ThreadCompactStartResponse;
  'thread/list': ThreadListResponse;
  'thread/loaded/list': ThreadLoadedListResponse;
  'thread/searchOccurrences': ThreadSearchOccurrencesResponse;
  'thread/backgroundTerminals/list': ThreadBackgroundTerminalsListResponse;
  'thread/backgroundTerminals/terminate': ThreadBackgroundTerminalsTerminateResponse;
  'turn/start': TurnStartResponse;
  'turn/steer': TurnSteerResponse;
  'turn/interrupt': TurnInterruptResponse;
  'review/start': ReviewStartResponse;
};

/** Used by Codex history and operations adapters; native parameter schemas remain generated upstream types. */
export class CodexProtocolClient {
  constructor(private readonly connection: CodexAppServerConnection) {}

  call<M extends keyof ProtocolResponses>(method: M, params: Extract<ClientRequest, { method: M }>['params'], onSubmitted?: (receipt: ProviderSubmissionReceipt) => void): Promise<ProtocolResponses[M]> {
    return this.connection.call(method, params, onSubmitted) as Promise<ProtocolResponses[M]>;
  }
}
