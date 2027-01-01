import { useId, useLayoutEffect, useState, type ReactNode } from 'react';
import { ContextMenu } from 'glisse';
import type { MenuEntry } from 'glisse';
import { ArrowDownToLine, Import, SendHorizontal, Trash2, Wrench } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useQueuedMessageSource } from '@/modules/chat/hooks/useQueuedMessageMotion';
import { UserMessageBubble } from '@/modules/chat/transcript/UserMessageBubble';
import type { PendingChatInput } from '@/shared/types';
import '@/modules/chat/composer/composerPendingCard.css';

type QueuedMessageCardProps = {
  content: string;
  transitionId?: string;
  attachmentCount?: number;
  status?: PendingChatInput['status'];
  description?: string;
  failed?: boolean;
  onEdit?: () => void;
  onDelete?: () => void;
  onSend?: () => void;
  onImport?: () => void;
  children?: ReactNode;
};

// Register just the bubble. Recovery controls must never travel into the transcript.
function QueueBubble({ id, content, transitionId }: Pick<QueuedMessageCardProps, 'content' | 'transitionId'> & { id: string }) {
  const { t } = useTranslation('chat');
  const motionRef = useQueuedMessageSource(transitionId);
  // Measure rendered Markdown so automatic wrapping, explicit breaks and font changes all count.
  const [clipped, setClipped] = useState(false);
  // Expand only this preview, independently of queue folding and the recovery wrench.
  const [reading, setReading] = useState(false);
  useLayoutEffect(() => {
    const body = motionRef.current?.firstElementChild;
    const prose = body?.firstElementChild;
    if (!body || !prose || reading) return;
    const measure = () => setClipped(body.scrollHeight > body.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(prose);
    return () => observer.disconnect();
  }, [content, motionRef, reading]);

  useLayoutEffect(() => {
    const bubble = motionRef.current;
    const list = bubble?.closest('.submission-queue-list');
    if (!reading || !bubble || !list) return;
    const bounds = bubble.getBoundingClientRect();
    const delta = bounds.top - list.getBoundingClientRect().top;
    if (delta < 0 || delta + bounds.height > list.clientHeight) list.scrollTop += delta - 5;
  }, [reading, motionRef]);

  const expandable = clipped || reading;
  const label = t(reading ? 'submissionQueue.collapseMessage' : 'submissionQueue.expandMessage');
  return <UserMessageBubble id={id} ref={motionRef} data-queued={reading ? 'open' : clipped ? 'preview' : ''}
    {...(expandable && {
      role: 'button', tabIndex: 0, 'aria-expanded': reading, 'aria-label': label, 'aria-description': content, title: label,
      onClick: event => {
        if (event.defaultPrevented || (event.target as Element).closest('a,button,input,select,textarea')) return;
        if (reading && window.getSelection()?.isCollapsed === false) return;
        setReading(value => !value);
      },
      onKeyDown: event => {
        if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) setReading(value => !value);
      },
    })}>{content}</UserMessageBubble>;
}

/** Local drafts and native queue entries keep available actions in a long-press or right-click menu. */
export default function QueuedMessageCard({
  content, transitionId, attachmentCount = 0, status = 'queued', description, failed = false,
  onEdit, onDelete, onSend, onImport, children,
}: QueuedMessageCardProps) {
  const { t } = useTranslation('chat');
  const bubbleId = useId();
  // Only an explicit request to inspect this failure reveals its recovery controls.
  const [expanded, setExpanded] = useState(false);
  const label = description ?? t('input.queue.willSend');
  const attachments = attachmentCount ? t('input.steer.attachments', { count: attachmentCount }) : '';
  const menu: MenuEntry[] = [];
  if (onSend) menu.push({ label: t('input.send'), icon: <SendHorizontal />, onSelect: onSend });
  if (onImport) menu.push({ label: t('nativeQueue.importLegacy'), icon: <Import />, onSelect: onImport });
  if (onEdit) menu.push({ label: t('submissionQueue.withdraw'), icon: <ArrowDownToLine />, onSelect: onEdit });
  if (onDelete) menu.push({ label: t('submissionQueue.discard'), icon: <Trash2 />, destructive: true, onSelect: onDelete });

  const bubble = <QueueBubble id={bubbleId} transitionId={transitionId} content={content.trim() ? content : attachments} />;
  return (
    <div className="composer-pending-card chat-content-width mx-auto flex flex-col items-center px-2 sm:px-4"
      data-status={status} data-failed={failed}>
      <div className="submission-queue-body transcript-user-column w-fit" title={label}>
        {failed && (
          <button type="button" className="submission-queue-wrench"
            aria-label={t('submissionQueue.failureActions')} title={t('submissionQueue.failureActions')}
            aria-expanded={expanded} aria-controls={`${bubbleId}-recovery`} aria-describedby={bubbleId}
            onClick={() => setExpanded(open => !open)}>
            <Wrench size={17} strokeWidth={1.8} aria-hidden />
          </button>
        )}
        {menu.length ? (
          <ContextMenu items={menu} aria-label={t('input.queue.label')} aria-haspopup="menu" tabIndex={0}
            role="group" aria-labelledby={bubbleId} aria-describedby={`${bubbleId}-status`}>
            {bubble}
          </ContextMenu>
        ) : bubble}
      </div>
      <span id={`${bubbleId}-status`} className="sr-only">{label}</span>
      {attachments && content.trim() && <span className="submission-queue-note mt-1 text-xs text-muted-foreground">{attachments}</span>}
      {failed ? (
        <div id={`${bubbleId}-recovery`} className="submission-queue-recovery" inert={!expanded} aria-hidden={!expanded}>
          <div className="submission-queue-recovery-body">{children}</div>
        </div>
      ) : children}
    </div>
  );
}
