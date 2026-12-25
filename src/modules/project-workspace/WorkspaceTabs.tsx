import { Puzzle, type LucideIcon } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';

import { LiquidGlassButton, LiquidGlassMenu, LiquidGlassSegmentedControl as SegmentedControl } from '@/shared/ui/LiquidGlass';
import { WORKSPACE_VIEWS } from '@/shared/constants';
import { useWorkspaceViewPreferences } from '@/shared/hooks/useWorkspaceViewPreferences';
import { useLiquidGlassDeviceGroup } from '@/shared/hooks/useLiquidGlassDeviceGroup';
import '@/modules/project-workspace/workspaceTabs.css';
import type { AppTab } from '@/shared/types';
import { getLocalizedPluginText, listenForOutsideMenuPress } from '@/shared/utils';
import { usePlugins, PluginIcon } from '@/modules/plugins';

type WorkspaceTabsProps = {
  activeTab: AppTab;
  setActiveTab: Dispatch<SetStateAction<AppTab>>;
  shouldShowTasksTab: boolean;
  shouldShowBrowserTab: boolean;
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
}: WorkspaceTabsProps) {
  const { t, i18n } = useTranslation(['common', 'settings']);
  const compactDevice = useLiquidGlassDeviceGroup() === 'mobile';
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
  // Use the space allocated by the header, independently of how far a collapsed picker can temporarily extend.
  const [layout, setLayout] = useState<'full' | 'icons' | 'collapsed'>('collapsed');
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
      const width = Math.ceil(Math.max(...labels.map(label => {
        const range = document.createRange();
        range.selectNodeContents(label);
        return range.getBoundingClientRect().width;
      })) + 55);
      const right = container.getBoundingClientRect().right;
      const phoneControls = container.closest<HTMLElement>('[data-workspace-top-controls]');
      const sidebarButton = phoneControls?.querySelector('button');
      // Layout widths ignore the sidebar button's independent press/travel animation during resize.
      const expandedAvailable = phoneControls ? phoneControls.clientWidth - (sidebarButton?.offsetWidth ?? 40) - 24
        : right - (container.closest('.liquid-main')?.getBoundingClientRect().left ?? 0) - 24;
      const navigation = container.closest<HTMLElement>('[data-workspace-navigation]');
      const available = phoneControls ? expandedAvailable : (navigation?.clientWidth ?? expandedAvailable) - 16;
      // 48px icon segments retain comfortable spacing; 16px spare room keeps the lifted lens clear of adjacent content.
      const nextLayout = available >= width * tabs.length + 16 ? 'full'
        : available >= 32 * tabs.length + 16 ? 'icons' : compactDevice ? 'collapsed' : 'icons';
      setLayout(nextLayout);
      if (nextLayout !== 'collapsed') { clearTimeout(closeTimer.current); setOpen(false); }
      const compact = nextLayout === 'icons' || nextLayout === 'collapsed' && width * tabs.length + 16 > expandedAvailable;
      const overflow = compactDevice && nextLayout === 'collapsed';
      setUseMenu(overflow);
      if (overflow) setOpen(false);
      element.toggleAttribute('data-compact', compact);
      const tabWidth = compact ? nextLayout === 'icons' ? Math.max(32, Math.min(40, Math.floor((available - 16) / tabs.length)))
        : Math.max(32, Math.min(40, Math.floor((expandedAvailable - 16) / tabs.length))) : width;
      element.style.setProperty('--lg-tab-width', `${tabWidth}px`);
      element.style.setProperty('--workspace-picker-width', `${tabWidth * tabs.length}px`);
      container.style.setProperty('--workspace-picker-width', `${tabWidth * tabs.length}px`);
      if (nextLayout !== 'collapsed' || container.hasAttribute('data-open')) element.style.width = `${tabWidth * tabs.length}px`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(document.documentElement);
    const viewport = container.closest('[data-workspace-top-controls], [data-workspace-navigation]');
    if (viewport) observer.observe(viewport);
    labels.forEach(label => observer.observe(label));
    window.addEventListener('resize', fit);
    let disposed = false;
    void document.fonts?.ready.then(() => { if (!disposed) fit(); });
    return () => { disposed = true; observer.disconnect(); window.removeEventListener('resize', fit); };
  }, [compactDevice, labels, tabs.length]);

  const close = () => {
    clearTimeout(closeTimer.current);
    if (root.current?.contains(document.activeElement)) trigger.current?.focus({ preventScroll: true });
    setOpen(false);
  };
  useEffect(() => {
    if (!compactDevice || !open || useMenu) return;
    return listenForOutsideMenuPress(() => [root.current], close);
  }, [compactDevice, open, useMenu]);
  useEffect(() => () => { clearTimeout(closeTimer.current); animation.current?.cancel(); }, []);
  useLayoutEffect(() => {
    const element = control.current;
    if (!element || useMenu) return;
    const from = element.getBoundingClientRect().width;
    animation.current?.cancel();
    const expanded = !compactDevice || open;
    const width = expanded ? Number.parseFloat(element.style.getPropertyValue('--workspace-picker-width')) || 40 : 40;
    element.style.width = `${width}px`;
    element.inert = !expanded;
    // Focus after the trigger's native click and the reveal's visibility update have completed.
    const focusFrame = requestAnimationFrame(() => {
      if (compactDevice && open) element.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus({ preventScroll: true });
    });
    if (!compactDevice || Math.abs(from - width) < 0.5 || window.matchMedia('(prefers-reduced-motion: reduce)').matches || typeof element.animate !== 'function') return () => cancelAnimationFrame(focusFrame);
    // Animate the actual glass width; no clipping mask cuts off Glisse's lifted selection lens.
    animation.current = element.animate([
      { width: `${from}px` }, { width: `${open ? width + 8 : Math.max(36, width - 3)}px`, offset: 0.75 }, { width: `${width}px` },
    ], { duration: 320, easing: 'cubic-bezier(.2,.8,.2,1)' });
    return () => cancelAnimationFrame(focusFrame);
  }, [compactDevice, open, useMenu, layout]);

  const active = tabs.find(tab => tab.id === activeTab) ?? tabs[0];
  const activeIcon = active.kind === 'builtin' ? <active.icon /> : active.iconFile
    ? <PluginIcon pluginName={active.pluginName} iconFile={active.iconFile} className="workspace-view-icon" /> : <Puzzle />;
  const label = t('tabs.views', { defaultValue: 'Workspace views' });
  const settle = () => {
    if (!compactDevice) return;
    clearTimeout(closeTimer.current);
    // Let Glisse's native selection lens finish before folding back into the current-view icon.
    closeTimer.current = setTimeout(close, 320);
  };

  const expanded = !compactDevice || open && !useMenu;
  const visibleLayout = compactDevice && !open ? 'collapsed' : useMenu ? 'collapsed' : layout;
  return <div ref={root} className="workspace-view-disclosure" data-layout={visibleLayout} data-open={expanded || undefined}
    onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); } }}
    onBlur={event => { if (open && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) close(); }}>
    {compactDevice && (useMenu ? <LiquidGlassMenu aria-label={`${label}: ${labelOf(active)}`} icon={activeIcon}
      className="workspace-view-menu shrink-0"
      items={tabs.map(tab => ({
        label: <span className="workspace-view-option" data-selected={tab.id === activeTab || undefined}>{labelOf(tab)}</span>,
        icon: tab.kind === 'builtin' ? <tab.icon /> : tab.iconFile
          ? <PluginIcon pluginName={tab.pluginName} iconFile={tab.iconFile} className="workspace-view-icon" /> : <Puzzle />,
        onSelect: () => setActiveTab(tab.id),
      }))} /> : <LiquidGlassButton ref={trigger} size="lg" icon={activeIcon}
      aria-label={`${label}: ${labelOf(active)}`} aria-expanded={open} aria-controls={open ? groupId : undefined}
      className="workspace-view-trigger" onClick={() => setOpen(current => !current)} />)}
    <SegmentedControl ref={control} id={groupId} size="lg"
    aria-label={label} aria-hidden={!expanded} inert={!expanded}
    className="workspace-view-switch workspace-view-reveal"
    onClick={event => { if ((event.target as Element).closest('[role="radio"]')) settle(); }}
    value={activeTab} onValueChange={value => { setActiveTab(value as AppTab); settle(); }}
    items={tabs.map(tab => ({ value: tab.id, label: <span className="workspace-view-label" title={labelOf(tab)}>
      {tab.kind === 'builtin' ? <tab.icon aria-hidden="true" /> : tab.iconFile ? <PluginIcon
        pluginName={tab.pluginName} iconFile={tab.iconFile} className="workspace-view-icon" /> : <Puzzle aria-hidden="true" />}
      <span className="workspace-view-title">{labelOf(tab)}</span>
    </span> }))} />
  </div>;
}
