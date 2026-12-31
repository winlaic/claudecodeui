import type { ComponentPropsWithRef } from 'react';

import { Markdown } from '@/modules/chat/transcript/Markdown';

/** Pending and delivered messages share text layout so a receipt doesn't rewrap the prompt. */
export function UserMessageBubble({ children, ...props }: ComponentPropsWithRef<'div'>) {
  return (
    <div className="transcript-user-bubble" {...props}>
      <div dir="auto" className="break-words text-start text-sm">
        <Markdown breaks className="prose prose-sm max-w-none dark:prose-invert">{children}</Markdown>
      </div>
    </div>
  );
}
