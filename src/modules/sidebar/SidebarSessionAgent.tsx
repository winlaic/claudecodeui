import { Terminal } from 'lucide-react';
import type { TFunction } from 'i18next';

import { LLMProviderLogo } from '@/shared/ui';
import type { LLMProvider } from '@/shared/types';
import { PROVIDER_LABELS } from '@/modules/sidebar/utils/sidebarProjectFormatting';

/** Project, recent and pinned session rows share provider identity and quiet background activity. */
export function SidebarSessionAgent({ provider, background, t }: { provider: LLMProvider; background: boolean; t: TFunction }) {
  return <>
    <span aria-hidden><LLMProviderLogo provider={provider} className="h-3 w-3 opacity-75" /></span>
    <span className="shrink-0">{PROVIDER_LABELS[provider]}</span>
    {background && <span className="sidebar-session-background ml-1 inline-flex shrink-0 items-center gap-1 text-muted-foreground/80"
      title={t('tooltips.backgroundWorkIndicator')}>
      <Terminal aria-hidden className="h-3 w-3" strokeWidth={1.6} />
      <span>{t('sessions.backgroundTasks')}</span>
    </span>}
  </>;
}
