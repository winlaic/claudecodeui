import { Puzzle, type LucideIcon } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';

import { LiquidGlassButton, LiquidGlassMenu, LiquidGlassSegmentedControl as SegmentedControl } from '@/shared/ui/LiquidGlass';
import { WORKSPACE_VIEWS } from '@/shared/constants';
import { useWorkspaceViewPreferences } from '@/shared/hooks/useWorkspaceViewPreferences';
import '@/modules/project-workspace/workspaceTabs.css';
import type { AppTab } from '@/shared/types';
import { getLocalizedPluginText, listenForOutsideMenuPress } from '@/shared/utils';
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

/** WorkspaceHeader shares a collapsible native segmented picker across device sizes and enabled plugins. */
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
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const control = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const animation = useRef<Animation | undefined>(undefined);
  const groupId = useId();
  // The picker stays expanded only for the current selection gesture, never as an account preference.
  const [open, setOpen] = useState(false);
  // An oversized plugin list retains the native menu instead of shrinking below usable touch targets.
  const [useMenu, setUseMenu] = useState(false);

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
    const container = root.current;
    if (!element || !container) return;
    const labels = [...element.querySelectorAll<HTMLElement>('[role="radio"] .workspace-view-title')];
    const fit = () => {
      // The resize event can precede React replacing the phone/desktop header.
      if (mobile !== (window.innerWidth < 768)) return;
      const width = Math.ceil(Math.max(...labels.map(label => label.scrollWidth)) + 55);
      const right = container.getBoundingClientRect().right;
      const phoneControls = container.closest<HTMLElement>('[data-workspace-top-controls]');
      const sidebarButton = phoneControls?.querySelector('button');
      // Layout widths ignore the sidebar button's independent press/travel animation during resize.
      const available = phoneControls ? phoneControls.clientWidth - (sidebarButton?.offsetWidth ?? 40) - 24
        : right - (container.closest('.liquid-main')?.getBoundingClientRect().left ?? 0) - 24;
      const compact = width * tabs.length > available;
      const overflow = tabs.length * 40 > available;
      setUseMenu(overflow);
      if (overflow) setOpen(false);
      element.toggleAttribute('data-compact', compact);
      const tabWidth = compact ? Math.max(40, Math.min(48, Math.floor(available / tabs.length))) : width;
      element.style.setProperty('--lg-tab-width', `${tabWidth}px`);
      element.style.setProperty('--workspace-picker-width', `${tabWidth * tabs.length}px`);
      if (container.hasAttribute('data-open')) element.style.width = `${tabWidth * tabs.length}px`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(document.documentElement);
    const viewport = container.closest('[data-workspace-top-controls], [data-workspace-navigation]');
    if (viewport) observer.observe(viewport);
    labels.forEach(label => observer.observe(label));
    window.addEventListener('resize', fit);
    return () => { observer.disconnect(); window.removeEventListener('resize', fit); };
  }, [mobile, labels, tabs.length]);

  const close = () => {
    clearTimeout(closeTimer.current);
    if (root.current?.contains(document.activeElement)) trigger.current?.focus({ preventScroll: true });
    setOpen(false);
  };
  useEffect(() => {
    if (!open || useMenu) return;
    return listenForOutsideMenuPress(() => [root.current], close);
  }, [open, useMenu]);
  useEffect(() => () => { clearTimeout(closeTimer.current); animation.current?.cancel(); }, []);
  useLayoutEffect(() => {
    const element = control.current;
    if (!element || useMenu) return;
    const from = element.getBoundingClientRect().width;
    animation.current?.cancel();
    const width = open ? Number.parseFloat(element.style.getPropertyValue('--workspace-picker-width')) || 40 : 40;
    element.style.width = `${width}px`;
    element.inert = !open;
    // Focus after the trigger's native click and the reveal's visibility update have completed.
    const focusFrame = requestAnimationFrame(() => {
      if (open) element.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus({ preventScroll: true });
    });
    if (Math.abs(from - width) < 0.5 || window.matchMedia('(prefers-reduced-motion: reduce)').matches || typeof element.animate !== 'function') return () => cancelAnimationFrame(focusFrame);
    // Animate the actual glass width; no clipping mask cuts off Glisse's lifted selection lens.
    animation.current = element.animate([
      { width: `${from}px` }, { width: `${open ? width + 8 : Math.max(36, width - 3)}px`, offset: 0.75 }, { width: `${width}px` },
    ], { duration: 320, easing: 'cubic-bezier(.2,.8,.2,1)' });
    return () => cancelAnimationFrame(focusFrame);
  }, [open, useMenu]);

  const active = tabs.find(tab => tab.id === activeTab) ?? tabs[0];
  const activeIcon = active.kind === 'builtin' ? <active.icon /> : active.iconFile
    ? <PluginIcon pluginName={active.pluginName} iconFile={active.iconFile} className="workspace-view-icon" /> : <Puzzle />;
  const label = t('tabs.views', { defaultValue: 'Workspace views' });
  const settle = () => {
    clearTimeout(closeTimer.current);
    // Let the native selection lens arrive before folding back into the current-view icon.
    closeTimer.current = setTimeout(close, 180);
  };

  return <div ref={root} className="workspace-view-disclosure" data-open={open && !useMenu || undefined}
    onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); } }}
    onBlur={event => { if (open && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) close(); }}>
    {useMenu ? <LiquidGlassMenu aria-label={`${label}: ${labelOf(active)}`} icon={activeIcon}
      className="workspace-view-menu shrink-0"
      items={tabs.map(tab => ({
        label: <span className="workspace-view-option" data-selected={tab.id === activeTab || undefined}>{labelOf(tab)}</span>,
        icon: tab.kind === 'builtin' ? <tab.icon /> : tab.iconFile
          ? <PluginIcon pluginName={tab.pluginName} iconFile={tab.iconFile} className="workspace-view-icon" /> : <Puzzle />,
        onSelect: () => setActiveTab(tab.id),
      }))} /> : <LiquidGlassButton ref={trigger} size="lg" icon={activeIcon}
      aria-label={`${label}: ${labelOf(active)}`} aria-expanded={open} aria-controls={open ? groupId : undefined}
      className="workspace-view-trigger" onClick={() => setOpen(current => !current)} />}
    <SegmentedControl ref={control} id={groupId} size="lg"
    aria-label={label} aria-hidden={!open || useMenu} inert={!open || useMenu}
    className="workspace-view-switch workspace-view-reveal"
    onClick={event => { if ((event.target as Element).closest('[role="radio"]')) settle(); }}
    value={activeTab} onValueChange={value => { setActiveTab(value as AppTab); settle(); }}
    items={tabs.map(tab => ({ value: tab.id, label: <span className="workspace-view-label" title={labelOf(tab)}>
      {tab.kind === 'builtin' ? <tab.icon aria-hidden="true" /> : <PluginIcon
        pluginName={tab.pluginName} iconFile={tab.iconFile} className="workspace-view-icon" />}
      <span className="workspace-view-title">{labelOf(tab)}</span>
    </span> }))} />
  </div>;
}
