import { useState } from 'react';
import type { ComponentProps } from 'react';
import { Check, ChevronRight, CircleAlert, CircleMinus, UsersRound } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useIsExportingTranscript } from '@/modules/chat/context/TranscriptRenderContext';
import { useTranscriptSessionId } from '@/modules/chat/context/TranscriptSessionContext';
import { useNativeSubagentHistory } from '@/modules/chat/hooks/useNativeSubagentHistory';
import { SubagentTimeline } from '@/modules/chat/tools/SubagentTimeline';
import { readBackgroundTaskStatus } from '@/modules/chat/utils/backgroundTasks';
import type { ChatMessage } from '@/shared/types';
import '@/modules/chat/tools/agentGroup.css';

type TimelineProps = Pick<ComponentProps<typeof SubagentTimeline>, 'onFileOpen' | 'createDiff' | 'selectedProject'>;

function AgentRow({ message, index, ...timeline }: TimelineProps & { message: ChatMessage; index: number }) {
  const { t } = useTranslation('chat');
  const exporting = useIsExportingTranscript();
  // Each agent can be inspected independently while its siblings continue running.
  const [open, setOpen] = useState(false);
  const agent = message.subagent!;
  const history = useNativeSubagentHistory(useTranscriptSessionId(), agent.nativeHistory, open, message.subagentActivity);
  const status = readBackgroundTaskStatus(message) ?? agent.status;
  const name = agent.name || t('agentGroup.number', { number: index + 1 });
  const statusLabel = t(`agentGroup.${status}`);
  const Icon = status === 'completed' ? Check : status === 'failed' ? CircleAlert : CircleMinus;
  return <div className="agent-row" id={`tool-result-${message.toolId}`} data-state={status}>
    <button type="button" className="agent-line" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span className="agent-mark" aria-hidden="true">{status === 'running' ? <span /> : <Icon size={13} strokeWidth={2.4} />}</span>
      <span className="agent-name" title={name}>{name}</span>
      <span className="agent-task" title={agent.description}>{agent.description}</span>
      <span className="agent-state">{statusLabel}</span>
      <ChevronRight aria-hidden="true" className="agent-chevron" size={14} />
    </button>
    {(open || exporting) && <div className="agent-detail">
      {agent.description && <p>{agent.description}</p>}
      {agent.model && <span className="agent-model">{agent.model}</span>}
      {history.error && <p role="alert" className="text-destructive">{history.error}</p>}
      {!history.error && !history.activity.length && <p>{t('agentGroup.empty')}</p>}
      {history.hasMore && <button type="button" className="text-xs underline" disabled={history.busy} onClick={() => void history.loadMore()}>{t('nativeSearch.more')}</button>}
      <SubagentTimeline {...timeline} activity={history.activity} />
    </div>}
  </div>;
}

/** MessageComponent presents one collapsible team with independent child timelines per native turn. */
export function AgentGroup({ agents, ...timeline }: TimelineProps & { agents: ChatMessage[] }) {
  const { t } = useTranslation('chat');
  const exporting = useIsExportingTranscript();
  // Leave the roster visible initially so parallel work is discoverable without opening a menu.
  const [expanded, setExpanded] = useState(true);
  const completed = agents.filter(message => readBackgroundTaskStatus(message) === 'completed').length;
  const running = agents.filter(message => readBackgroundTaskStatus(message) === 'running').length;
  const summary = t('agentGroup.progress', { completed, total: agents.length });
  return <section className="agent-group">
    <button type="button" className="agent-heading" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      <UsersRound size={17} aria-hidden="true" />
      <span>{t('agentGroup.title', { count: agents.length })}</span>
      <span className="agent-count" aria-live="polite">{summary}</span>
      <span className="agent-meter" aria-hidden="true" data-active={running > 0}>
        <span style={{ width: `${100 * completed / agents.length}%` }} />
      </span>
      <ChevronRight aria-hidden="true" className="agent-chevron" size={15} />
    </button>
    {(expanded || exporting) && <div className="agent-roster">
      {agents.map((message, index) => <AgentRow key={message.subagent!.id} message={message} index={index} {...timeline} />)}
    </div>}
  </section>;
}
