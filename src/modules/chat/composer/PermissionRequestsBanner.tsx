import type { PendingPermissionRequest } from '@/shared/types';
import { getPermissionPanel, registerPermissionPanel } from '@/modules/chat/tools/configs/permissionPanelRegistry';
import { AskUserQuestionPanel } from '@/modules/chat/tools/InteractiveRenderers/AskUserQuestionPanel';
import { McpElicitationPanel } from '@/modules/chat/tools/InteractiveRenderers/McpElicitationPanel';
import { MCP_ELICITATION_TOOL_NAME } from '@/shared/constants';
import { PermissionRequestCard } from '@/modules/chat/composer/PermissionRequestCard';

registerPermissionPanel('AskUserQuestion', AskUserQuestionPanel);
registerPermissionPanel(MCP_ELICITATION_TOOL_NAME, McpElicitationPanel);

type PermissionRequestsBannerProps = {
  pendingPermissionRequests: PendingPermissionRequest[];
  /** Name of the agent asking, shown in interactive panels such as the question panel. */
  providerLabel?: string;
  /** A shared viewport may display requests in priority order while preserving their original newest identity. */
  latestRequestId?: string;
  handlePermissionDecision: (
    requestIds: string | string[],
    decision: { allow?: boolean; message?: string; rememberEntry?: string | null; updatedInput?: unknown },
  ) => void;
  handleGrantToolPermission: (suggestion: { entry: string; toolName: string }) => { success: boolean };
};

/**
 * ChatComposer keeps registered input panels here; ComposerTranscriptOverlay hosts tool
 * permission requests and their allow/deny/remember actions.
 *
 * A request whose context lists `always` patterns comes from a provider that
 * remembers approvals itself (OpenCode): "Always allow" answers just that
 * request with the provider's own always, and the patterns it covers are shown
 * beside it. Claude's requests instead build an allow rule here and save it in
 * the Claude settings.
 */
export default function PermissionRequestsBanner({
  pendingPermissionRequests,
  providerLabel,
  latestRequestId,
  handlePermissionDecision,
  handleGrantToolPermission,
}: PermissionRequestsBannerProps) {
  // Filter out plan tool requests — they are handled inline by PlanDisplay
  const filteredRequests = pendingPermissionRequests.filter(
    (r) => r.toolName !== 'ExitPlanMode' && r.toolName !== 'exit_plan_mode'
  );

  if (!filteredRequests.length) {
    return null;
  }

  return (
    <div className="permission-requests space-y-2">
      {filteredRequests.map((request) => {
        const CustomPanel = getPermissionPanel(request.toolName);
        if (CustomPanel) {
          return (
            <CustomPanel
              key={request.requestId}
              request={request}
              agentLabel={providerLabel}
              onDecision={handlePermissionDecision}
            />
          );
        }

        return <PermissionRequestCard key={request.requestId} request={request} isLatest={request.requestId === (latestRequestId ?? filteredRequests.at(-1)?.requestId)}
          pendingPermissionRequests={pendingPermissionRequests} handlePermissionDecision={handlePermissionDecision}
          handleGrantToolPermission={handleGrantToolPermission} />;
      })}
    </div>
  );
}
