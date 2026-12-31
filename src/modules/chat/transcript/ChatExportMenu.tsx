import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Modal, Switch } from 'glisse';
import { Braces, FileCode2, FileText } from 'lucide-react';

import type { Project, SessionExportTarget } from '@/shared/types';
import { normalizedToChatMessages } from '@/modules/chat/hooks/useChatMessages';
import { sideQuestionStore } from '@/modules/chat/hooks/useSideQuestions';
import { mergeSideQuestions } from '@/modules/chat/utils/sideQuestions';
import { readCompleteTranscript } from '@/modules/chat/utils/completeTranscriptReader';
import { createCachedDiffCalculator } from '@/modules/chat/utils/messageTransforms';
import { downloadTranscriptExport } from '@/modules/chat/utils/chatExport';
import type { TranscriptExportFormat } from '@/modules/chat/utils/chatExport';

const FORMATS = [
  { id: 'html', icon: FileCode2 },
  { id: 'markdown', icon: FileText },
  { id: 'json', icon: Braces },
] as const;

/** Sidebar opens this compact Glisse panel for the chosen row without switching conversations. */
export default function ChatExportMenu({ target, selectedProject, onClose }: {
  target: SessionExportTarget;
  selectedProject?: Project;
  onClose: () => void;
}) {
  const { t } = useTranslation('chat');
  const { sessionId, sessionName, provider } = target;
  const sessionTitle = sessionName.trim() || t('export.untitled');
  // Only one format may be in flight. Keep the cancel action available while reading history.
  const [busyFormat, setBusyFormat] = useState<TranscriptExportFormat | null>(null);
  // Count the messages across all pages of this export.
  const [loadedMessages, setLoadedMessages] = useState(0);
  // Keep the panel open on failure so the user can retry.
  const [error, setError] = useState<string | null>(null);
  // Side questions stay private unless explicitly included for this export.
  const [includeSideQuestions, setIncludeSideQuestions] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const runExport = async (format: TranscriptExportFormat) => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    setBusyFormat(format);
    setLoadedMessages(0);
    setError(null);
    try {
      const history = await readCompleteTranscript(sessionId, { signal, onProgress: setLoadedMessages });
      signal.throwIfAborted();
      const messages = normalizedToChatMessages(history.messages);
      // Read the server snapshot without changing the open chat's side-question store.
      const fullMessages = includeSideQuestions
        ? mergeSideQuestions(messages, history.interactions.sideQuestions ?? sideQuestionStore.forSession(sessionId),
          { hasOlder: false, failedText: t('sideQuestion.failed') })
        : messages;
      if (!fullMessages.length) throw new Error(t('export.emptyHistory'));
      await downloadTranscriptExport(format, {
        messages: fullMessages, sessionTitle, provider, selectedProject,
        createDiff: createCachedDiffCalculator(), includeSideQuestions,
      }, signal);
      if (!signal.aborted) onClose();
    } catch (cause) {
      if (!signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      request.current = null;
      setBusyFormat(null);
    }
  };

  return (
    <Modal open title={t('export.trigger')} size="lg" className="[--lg-modal-width:360px]"
      onOpenChange={open => { if (!open) { request.current?.abort(); onClose(); } }}>
      <Modal.Body>
        <div className="grid min-w-0 gap-4">
          <p className="truncate text-sm text-muted-foreground" title={sessionTitle}>{sessionTitle}</p>
          <div className="grid gap-2" role="group" aria-label={t('export.heading')}>
            {FORMATS.map(({ id, icon: Icon }) => (
              <Button key={id} className="w-full justify-start" icon={<Icon />} title={t(`export.${id}.description`)}
                loading={busyFormat === id} disabled={busyFormat !== null && busyFormat !== id}
                onClick={() => void runExport(id)}>
                {t(`export.${id}.label`)}
              </Button>
            ))}
          </div>
          <div className="flex items-center justify-between gap-3 border-t border-border/50 px-1 pt-3 text-sm">
            <span>{t('export.includeSideQuestions')}</span>
            <Switch aria-label={t('export.includeSideQuestions')} checked={includeSideQuestions}
              onCheckedChange={setIncludeSideQuestions} disabled={busyFormat !== null} />
          </div>
          {error && <p role="alert" className="break-words text-sm text-destructive">{error}</p>}
          {busyFormat && <div className="flex flex-wrap items-center justify-between gap-2">
            <span role="status" className="text-xs tabular-nums">{t('export.progress', { count: loadedMessages })}</span>
            <Button onClick={() => request.current?.abort()}>{t('export.cancel')}</Button>
          </div>}
        </div>
      </Modal.Body>
    </Modal>
  );
}
