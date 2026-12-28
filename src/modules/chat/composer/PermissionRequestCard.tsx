import { useId, useState } from 'react';
import type { ComponentProps } from 'react';
import { ShieldAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { LiquidGlass, LiquidGlassButton } from '@/shared/ui';
import type PermissionRequestsBanner from '@/modules/chat/composer/PermissionRequestsBanner';
import { PendingInteractionCardHeader } from '@/modules/chat/composer/PendingInteractionCardHeader';
import type { PendingCardExpansionMode, PendingPermissionRequest } from '@/shared/types';
import { buildClaudeToolPermissionEntry, formatToolInputForDisplay } from '@/modules/chat/utils/chatPermissions';
import { getClaudeSettings } from '@/modules/chat/utils/chatStorage';
import '@/modules/chat/composer/asyncQuestionCards.css';
import '@/modules/chat/composer/permissionRequestCard.css';

function readPatterns(context: unknown, key: 'always' | 'patterns'): string[] | null {
  const value = context && typeof context === 'object' ? (context as Record<string, unknown>)[key] : undefined;
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : null;
}
function PatternList({ patterns }: { patterns: string[] }) {
  return <span className="ml-1 inline-flex flex-wrap gap-1 align-middle">{patterns.map(pattern => (
    <code key={pattern} className="break-all rounded bg-muted/40 px-1 py-0.5 text-xs">{pattern}</code>
  ))}</span>;
}
function readInput(input: unknown): Record<string, unknown> | null {
  if (typeof input === 'string') {
    try { input = JSON.parse(input); } catch { return null; }
  }
  return input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : null;
}

/** PermissionRequestsBanner routes ordinary approvals here, retaining provider-specific allow/deny semantics. */
export function PermissionRequestCard({ request, isLatest, pendingPermissionRequests, handlePermissionDecision, handleGrantToolPermission }: {
  request: PendingPermissionRequest;
  isLatest: boolean;
} & Pick<ComponentProps<typeof PermissionRequestsBanner>, 'pendingPermissionRequests' | 'handlePermissionDecision' | 'handleGrantToolPermission'>) {
  const { t } = useTranslation('chat');
  const titleId = useId();
  const bodyId = useId();
  // The newest blocking request opens automatically; explicit disclosure persists independently of later arrivals.
  const [expansionMode, setExpansionMode] = useState<PendingCardExpansionMode>('auto');
  const expanded = expansionMode === 'expanded' || (expansionMode === 'auto' && isLatest);
  const rawInput = formatToolInputForDisplay(request.input);
  const input = readInput(request.input);
  const reason = typeof input?.reason === 'string' ? input.reason : null;
  const command = typeof input?.command === 'string' ? input.command : null;
  const cwd = typeof input?.cwd === 'string' ? input.cwd : null;
  const alwaysPatterns = readPatterns(request.context, 'always');
  const rememberable = !(request.context && typeof request.context === 'object'
    && (request.context as Record<string, unknown>).rememberable === false);
  const requestedPatterns = readPatterns(request.context, 'patterns') ?? [];
  const permissionEntry = alwaysPatterns || !rememberable ? null : buildClaudeToolPermissionEntry(request.toolName, rawInput);
  const alreadyAllowed = permissionEntry ? getClaudeSettings().allowedTools.includes(permissionEntry) : false;
  const matchingRequestIds = permissionEntry ? pendingPermissionRequests.filter(item =>
    buildClaudeToolPermissionEntry(item.toolName, formatToolInputForDisplay(item.input)) === permissionEntry).map(item => item.requestId) : [request.requestId];
  return <LiquidGlass variant="regular" role="alert" className="pending-interaction-card permission-request-card" data-permission-id={request.requestId}
    data-expansion-mode={expansionMode} aria-labelledby={titleId}>
    <PendingInteractionCardHeader expanded={expanded} bodyId={bodyId} onToggle={() => setExpansionMode(expanded ? 'collapsed' : 'expanded')}
      icon={<ShieldAlert className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-300" aria-hidden />}>
      <div className="min-w-0 flex-1">
        <p id={titleId} className="flex flex-wrap items-center gap-2 text-xs font-medium text-foreground">
          <span>{t('agentPrompts.permissionRequired', { defaultValue: 'Permission required' })}</span>
          <code className="permission-request-tool">{request.toolName}</code>
        </p>
        {!expanded && <p className="truncate text-xs text-muted-foreground">{reason || command || request.toolName}</p>}
      </div>
    </PendingInteractionCardHeader>
    <div id={bodyId} hidden={!expanded} className="async-question-card-body permission-request-body">
      <div className="permission-request-content">
        {reason && <p className="text-sm leading-relaxed text-foreground">{reason}</p>}
        {command && <pre className="permission-request-command">{command}</pre>}
        {cwd && <p className="break-all text-xs text-muted-foreground">{t('agentPrompts.directory', { defaultValue: 'Directory' })}: {cwd}</p>}
        {alwaysPatterns && requestedPatterns.length > 0 && <div className="text-xs text-muted-foreground"><PatternList patterns={requestedPatterns} /></div>}
        {alwaysPatterns && alwaysPatterns.length > 0 && <div className="text-xs text-muted-foreground">
          {t('agentPrompts.alwaysAllowCovers', { defaultValue: 'Always allow covers' })}: <PatternList patterns={alwaysPatterns} />
        </div>}
        {permissionEntry && <div className="text-xs text-muted-foreground">
          {t('agentPrompts.allowRule', { defaultValue: 'Allow rule' })}: <code className="rounded bg-muted/40 px-1 py-0.5 text-xs">{permissionEntry}</code>
        </div>}
        {rawInput && <details className="permission-request-details">
          <summary>{t('agentPrompts.viewToolInput', { defaultValue: 'View tool input' })}</summary>
          <pre>{rawInput}</pre>
        </details>}
      </div>
      <div className="permission-request-actions">
        <LiquidGlassButton type="button" variant="glass" size="md" destructive className="permission-request-deny" onClick={() => handlePermissionDecision(request.requestId,
          { allow: false, message: t('misc.userDeniedTool') })}>{t('agentPrompts.deny', { defaultValue: 'Deny' })}</LiquidGlassButton>
        {alwaysPatterns ? <LiquidGlassButton type="button" variant="glass" size="md"
          onClick={() => handlePermissionDecision(request.requestId, { allow: true, rememberEntry: 'always' })}>
          {t('agentPrompts.alwaysAllow', { defaultValue: 'Always allow' })}
        </LiquidGlassButton> : rememberable ? <LiquidGlassButton type="button" variant="glass" size="md" disabled={!permissionEntry} onClick={() => {
          if (permissionEntry && !alreadyAllowed) handleGrantToolPermission({ entry: permissionEntry, toolName: request.toolName });
          handlePermissionDecision(matchingRequestIds, { allow: true, rememberEntry: permissionEntry });
        }}>{t(alreadyAllowed ? 'agentPrompts.allowSaved' : 'agentPrompts.allowRemember', { defaultValue: alreadyAllowed ? 'Allow (saved)' : 'Allow & remember' })}</LiquidGlassButton> : null}
        <LiquidGlassButton type="button" variant="filled" size="md" onClick={() => handlePermissionDecision(request.requestId, { allow: true })}>
          {t('agentPrompts.allowOnce', { defaultValue: 'Allow once' })}
        </LiquidGlassButton>
      </div>
    </div>
  </LiquidGlass>;
}
