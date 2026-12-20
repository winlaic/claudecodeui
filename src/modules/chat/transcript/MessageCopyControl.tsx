import { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { copyTextToClipboard } from '@/shared/utils';

const COPY_SUCCESS_TIMEOUT_MS = 2000;
type CopyFormat = 'text' | 'markdown';

// Converts markdown into readable plain text for "Copy as text".
const convertMarkdownToPlainText = (markdown: string): string => {
  let plainText = markdown.replace(/\r\n/g, '\n');
  const codeBlocks: string[] = [];
  plainText = plainText.replace(/```[\w-]*\n([\s\S]*?)```/g, (_match, code: string) => {
    const placeholder = `@@CODEBLOCK${codeBlocks.length}@@`;
    codeBlocks.push(code.replace(/\n$/, ''));
    return placeholder;
  });
  plainText = plainText.replace(/`([^`]+)`/g, '$1');
  plainText = plainText.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '$1');
  plainText = plainText.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1');
  plainText = plainText.replace(/^>\s?/gm, '');
  plainText = plainText.replace(/^#{1,6}\s+/gm, '');
  plainText = plainText.replace(/^[-*+]\s+/gm, '');
  plainText = plainText.replace(/^\d+\.\s+/gm, '');
  plainText = plainText.replace(/(\*\*|__)(.*?)\1/g, '$2');
  plainText = plainText.replace(/(\*|_)(.*?)\1/g, '$2');
  plainText = plainText.replace(/~~(.*?)~~/g, '$1');
  plainText = plainText.replace(/<\/?[^>]+(>|$)/g, '');
  plainText = plainText.replace(/\n{3,}/g, '\n\n');
  plainText = plainText.replace(/@@CODEBLOCK(\d+)@@/g, (_match, index: string) => codeBlocks[Number(index)] ?? '');
  return plainText.trim();
};

/** MessageComponent uses these compact capsule actions for direct clipboard formats. */
const MessageCopyControl = ({ content, messageType }: { content: string; messageType: 'user' | 'assistant' }) => {
  const { t } = useTranslation('chat');
  // Only the copied format briefly shows confirmation; the other action stays available.
  const [copiedFormat, setCopiedFormat] = useState<CopyFormat | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current); }, []);
  const copy = async (format: CopyFormat) => {
    const payload = format === 'markdown' ? content : convertMarkdownToPlainText(content);
    if (!payload.trim() || !await copyTextToClipboard(payload)) return;
    setCopiedFormat(format);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setCopiedFormat(null), COPY_SUCCESS_TIMEOUT_MS);
  };
  const tone = messageType === 'user' ? 'text-muted-foreground hover:text-foreground' : 'text-gray-400 hover:text-gray-600 dark:text-gray-500 dark:hover:text-gray-300';
  const capsule = `inline-flex items-center gap-1 rounded-full bg-muted/60 px-2 py-1 text-[10px] font-semibold uppercase tracking-wide transition-colors hover:bg-muted ${tone}`;
  const formats: CopyFormat[] = messageType === 'assistant' ? ['markdown', 'text'] : ['text'];
  return (
    <div className="flex items-center gap-1.5">
      {formats.map(format => {
        const label = messageType === 'user' ? t('copyMessage.copy')
          : format === 'markdown' ? t('copyMessage.copyAsMarkdown') : t('copyMessage.copyAsText');
        const tag = format === 'markdown' ? t('copyMessage.markdownShort', { defaultValue: 'MD' })
            : t('copyMessage.textShort', { defaultValue: 'TXT' });
        const Icon = copiedFormat === format ? Check : Copy;
        return (
          <button key={format} type="button" onClick={() => void copy(format)} className={capsule}
            aria-label={label} title={copiedFormat === format ? t('copyMessage.copied') : label}>
            <Icon aria-hidden className="h-3 w-3" />
            {messageType === 'assistant' && <span>{tag}</span>}
          </button>
        );
      })}
    </div>
  );
};

export default MessageCopyControl;
