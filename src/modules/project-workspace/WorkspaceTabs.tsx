import { Check, Puzzle, type LucideIcon } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';

import { ActionMenu } from '@/shared/ui';
import { LiquidGlassButton, LiquidGlassSegmentedControl as SegmentedControl } from '@/shared/ui/LiquidGlass';
import { WORKSPACE_VIEWS } from '@/shared/constants';
import { useWorkspaceViewPreferences } from '@/shared/hooks/useWorkspaceViewPreferences';
import '@/modules/project-workspace/workspaceTabs.css';
import type { AppTab } from '@/shared/types';
import { getLocalizedPluginText } from '@/shared/utils';
import { usePlugins, PluginIcon } from '@/modules/plugins';

type WorkspaceTabsProps = {
  activeTab: AppTab;
  setActiveTab: Dispatch<SetStateAction<AppTab>>;
  shouldShowTasksTab: boolean;
  shouldShowBrowserTab: boolean;
  mobile?: boolean;
};

type BuiltInTab = {
  kind: 'builtin';
  id: AppTab;
  labelKey: string;
  icon: LucideIcon;
};

type PluginTab = {
  kind: 'plugin';
  id: AppTab;
  label: string;
  pluginName: string;
  iconFile: string;
};

type TabDefinition = BuiltInTab | PluginTab;

/** WorkspaceHeader uses one view list for its mobile menu and desktop tabs, including enabled plugins. */
export default function WorkspaceTabs({
  activeTab,
  setActiveTab,
  shouldShowTasksTab,
  shouldShowBrowserTab,
  mobile = false,
}: WorkspaceTabsProps) {
  const { t, i18n } = useTranslation(['common', 'settings']);
  const { plugins } = usePlugins();
  const { hiddenViews } = useWorkspaceViewPreferences();
  const control = useRef<HTMLDivElement>(null);

  const builtInTabs: BuiltInTab[] = WORKSPACE_VIEWS
    .filter(tab => (tab.id !== 'browser' || shouldShowBrowserTab) && (tab.id !== 'tasks' || shouldShowTasksTab))
    .map(tab => ({ ...tab, kind: 'builtin' }));

  const pluginTabs: PluginTab[] = plugins
    .filter((p) => p.enabled)
    .map((p) => ({
      kind: 'plugin',
      id: `plugin:${p.name}` as AppTab,
      label: getLocalizedPluginText(p, i18n).name,
      pluginName: p.name,
      iconFile: p.icon,
    }));

  const tabs: TabDefinition[] = [...builtInTabs, ...pluginTabs].filter(tab => !hiddenViews.includes(tab.id));
  const labelOf = (tab: TabDefinition) => tab.kind === 'builtin' ? t(tab.labelKey) : tab.label;

  useEffect(() => {
    if (hiddenViews.includes(activeTab)) setActiveTab('chat');
  }, [activeTab, hiddenViews, setActiveTab]);

  const labels = tabs.map(labelOf).join('|');
  useLayoutEffect(() => {
    const element = control.current;
    if (!element) return;
    // Measure the allocated header space, not the content-sized scroll wrapper.
    const viewport = element.closest<HTMLElement>('[data-workspace-navigation]')!;
    const labels = [...element.querySelectorAll<HTMLElement>('[role="radio"] .workspace-view-title')];
    const fit = () => {
      const width = Math.ceil(Math.max(...labels.map(label => label.scrollWidth)) + 55);
      const compact = width * labels.length > viewport.clientWidth - 20;
      element.toggleAttribute('data-compact', compact);
      element.style.setProperty('--lg-tab-width', `${compact ? 48 : width}px`);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(viewport);
    labels.forEach(label => observer.observe(label));
    return () => observer.disconnect();
  }, [mobile, labels]);

  if (mobile) {
    const active = tabs.find(tab => tab.id === activeTab) ?? tabs[0];
    const ActiveIcon = active.kind === 'builtin' ? active.icon : Puzzle;
    const label = t('tabs.views', { defaultValue: 'Workspace views' });
    return <ActionMenu label={label} ariaLabel={`${label}: ${labelOf(active)}`}
      icon={active.kind === 'builtin' ? active.icon : Puzzle} iconOnly variant="ghost" portal
      renderTrigger={props => <LiquidGlassButton {...props} size="lg" icon={<ActiveIcon />}
        className="shrink-0" style={{ borderRadius: '50%' }} />}
      menuClassName="w-[260px] min-w-0 max-w-[calc(100vw-1rem)] max-h-[calc(100dvh-5rem)] overflow-y-auto rounded-2xl border-border/50 bg-[rgb(var(--glass-surface))] p-1.5 backdrop-blur-xl"
      items={tabs.map(tab => ({
        key: tab.id,
        label: labelOf(tab),
        icon: tab.id === activeTab ? Check : tab.kind === 'builtin' ? tab.icon : Puzzle,
        onSelect: () => setActiveTab(tab.id),
      }))} />;
  }

  return <SegmentedControl ref={control} size="lg"
    aria-label={t('tabs.views', { defaultValue: 'Workspace views' })}
    className="workspace-view-switch shrink-0"
    value={activeTab} onValueChange={value => setActiveTab(value as AppTab)}
    items={tabs.map(tab => ({ value: tab.id, label: <span className="workspace-view-label" title={labelOf(tab)}>
      {tab.kind === 'builtin' ? <tab.icon aria-hidden="true" /> : <PluginIcon
        pluginName={tab.pluginName} iconFile={tab.iconFile} className="workspace-view-icon" />}
      <span className="workspace-view-title">{labelOf(tab)}</span>
    </span> }))} />;
}
