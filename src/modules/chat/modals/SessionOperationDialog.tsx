import { useId } from 'react';
import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { XIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Button, Dialog, DialogContent, DialogTitle } from '@/shared/ui';

type SessionOperationDialogProps = {
  title: string;
  description?: string;
  icon: LucideIcon;
  children: ReactNode;
  footer: ReactNode;
  busy?: boolean;
  onClose: () => void;
};

/** Chat's history, migration, queue-edit and fork-association modals share native dialog layout without sharing their operation state. */
export function SessionOperationDialog({ title, description, icon: Icon, children, footer, busy = false, onClose }: SessionOperationDialogProps) {
  const { t } = useTranslation('chat');
  const titleId = useId();
  const descriptionId = useId();
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent aria-labelledby={titleId} aria-describedby={description ? descriptionId : undefined}
        className="flex max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-lg flex-col overflow-hidden rounded-2xl border-border/80 bg-popover p-0 shadow-2xl">
        <div className="flex shrink-0 items-start gap-3 border-b border-border/70 px-5 py-4 sm:px-6 sm:py-5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-muted text-foreground">
            <Icon className="h-5 w-5" aria-hidden />
          </div>
          <div className="min-w-0 flex-1">
            <DialogTitle id={titleId} className="not-sr-only text-base font-semibold tracking-tight text-foreground sm:text-lg">{title}</DialogTitle>
            {description && <p id={descriptionId} className="mt-1 text-sm leading-5 text-muted-foreground">{description}</p>}
          </div>
          <Button type="button" variant="ghost" size="icon" disabled={busy} onClick={onClose} aria-label={t('misc.close')}
            className="h-8 w-8 shrink-0 rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground">
            <XIcon className="h-4 w-4" aria-hidden />
          </Button>
        </div>
        <div className="min-h-0 space-y-4 overflow-y-auto px-5 py-4 text-sm leading-6 sm:px-6 sm:py-5">{children}</div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border/70 bg-muted/20 px-5 py-3 sm:px-6 [&_button]:h-auto [&_button]:min-h-10 [&_button]:max-w-full [&_button]:whitespace-normal">{footer}</div>
      </DialogContent>
    </Dialog>
  );
}
