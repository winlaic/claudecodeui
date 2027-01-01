import type { ComponentPropsWithRef } from 'react';

import { Markdown } from '@/modules/chat/transcript/Markdown';

/** The composer and transcript share Markdown rendering and text direction at both bubble sizes. */
export function UserMessageBubble({ children, ...props }: ComponentPropsWithRef<'div'>) {
  return (
    <div className="transcript-user-bubble" {...props}>
      <div dir="auto" inert={props['aria-expanded'] === false} className="break-words text-start text-sm">
        <Markdown breaks className="prose prose-sm max-w-none dark:prose-invert">{children}</Markdown>
      </div>
    </div>
  );
}
