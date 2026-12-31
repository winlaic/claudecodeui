import { Bell, Puzzle, type LucideIcon } from 'lucide-react';
import { Toolbar } from 'glisse';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';

import { LiquidGlassButton, LiquidGlassMenu, LiquidGlassSegmentedControl as SegmentedControl } from '@/shared/ui/LiquidGlass';
import { WORKSPACE_VIEWS } from '@/shared/constants';
import { useWorkspaceViewPreferences } from '@/shared/hooks/useWorkspaceViewPreferences';
import { useLiquidGlassDeviceGroup } from '@/shared/hooks/useLiquidGlassDeviceGroup';
import '@/modules/project-workspace/workspaceTabs.css';
import type { AppTab, WorkspaceNotificationAction } from '@/shared/types';
import { getLocalizedPluginText, listenForOutsideMenuPress } from '@/shared/utils';
import { usePlugins, PluginIcon } from '@/modules/plugins';

type WorkspaceTabsProps = {
  activeTab: AppTab;
  setActiveTab: Dispatch<SetStateAction<AppTab>>;
  shouldShowTasksTab: boolean;
  shouldShowBrowserTab: boolean;
  notification?: WorkspaceNotificationAction;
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
  notification,
}: WorkspaceTabsProps) {
  const { t, i18n } = useTranslation(['common', 'settings']);
  const compactDevice = useLiquidGlassDeviceGroup() === 'mobile';
  const hasNotification = Boolean(notification);
  const { plugins } = usePlugins();
  const { hiddenViews } = useWorkspaceViewPreferences();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const triggerMotion = useRef<HTMLDivElement>(null);
  const overflowMenu = useRef<HTMLDivElement>(null);
  const control = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const animations = useRef<Animation[]>([]);
  // Hidden travelling buttons have zero opacity in both settled states; track the completed handoff explicitly.
  const settledOpen = useRef(false);
  const restoreTriggerFocus = useRef(false);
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
  const activeIndex = Math.max(0, tabs.findIndex(tab => tab.id === activeTab));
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
    let previousAvailableWidth: number | undefined;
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
      const expandedAvailable = phoneControls ? phoneControls.clientWidth - (sidebarButton?.offsetWidth ?? 40) - 24 - (hasNotification ? 48 : 0)
        : right - (container.closest('.liquid-main')?.getBoundingClientRect().left ?? 0) - 24;
      const navigation = container.closest<HTMLElement>('[data-workspace-navigation]');
      const available = phoneControls ? expandedAvailable : (navigation?.clientWidth ?? expandedAvailable) - 16 - (hasNotification ? 48 : 0);
      // Touch segments include a 2px rim around the 40px thumb; the container already reserves adjacent-button clearance.
      const iconWidth = compactDevice ? 44 : 32;
      const nextLayout = available >= width * tabs.length + 16 ? 'full'
        : available >= iconWidth * tabs.length + (compactDevice ? 0 : 16) ? 'icons' : compactDevice ? 'collapsed' : 'icons';
      setLayout(nextLayout);
      const compact = nextLayout === 'icons' || nextLayout === 'collapsed' && width * tabs.length + 16 > expandedAvailable;
      const overflow = compactDevice && nextLayout === 'collapsed';
      setUseMenu(overflow);
      // Dismissing the keyboard changes viewport height while the picker is opening.
      if (available !== previousAvailableWidth || overflow) {
        clearTimeout(closeTimer.current);
        setOpen(false);
      }
      previousAvailableWidth = available;
      element.toggleAttribute('data-compact', compact);
      const tabWidth = compact ? compactDevice ? iconWidth
        : Math.max(iconWidth, Math.min(40, Math.floor((available - 16) / tabs.length))) : width;
      element.style.setProperty('--lg-tab-width', `${tabWidth}px`);
      element.style.setProperty('--workspace-picker-width', `${tabWidth * tabs.length}px`);
      container.style.setProperty('--workspace-picker-width', `${tabWidth * tabs.length}px`);
      element.style.width = `${tabWidth * tabs.length}px`;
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
  }, [compactDevice, labels, tabs.length, hasNotification]);

  const close = () => {
    clearTimeout(closeTimer.current);
    restoreTriggerFocus.current = true;
    if (root.current?.contains(document.activeElement)) {
      const button = root.current.querySelector<HTMLButtonElement>('.workspace-navigation-capsule button:last-child') ?? trigger.current;
      button?.focus({ preventScroll: true });
    }
    setOpen(false);
  };
  useEffect(() => {
    if (!compactDevice || !open || useMenu) return;
    return listenForOutsideMenuPress(() => [root.current], close);
  }, [compactDevice, open, useMenu]);
  useEffect(() => () => { clearTimeout(closeTimer.current); animations.current.forEach(animation => animation.cancel()); }, []);
  useLayoutEffect(() => {
    const element = control.current;
    if (!element) return;
    if (!compactDevice || useMenu) {
      settledOpen.current = false;
      animations.current.forEach(animation => animation.cancel());
      root.current?.removeAttribute('data-picker-transition');
      element.querySelectorAll<HTMLElement>('.lg-tab-bar-glass,.lg-segmented-thumb,.lg-tab-face,.lg-tab-copy').forEach(node => {
        for (const property of ['width', 'right', 'opacity', 'translate']) node.style.removeProperty(property);
      });
      if (useMenu) return;
    }
    const expanded = !compactDevice || open;
    element.inert = !expanded;
    // Focus after the trigger's native click and the reveal's visibility update have completed.
    const focusFrame = requestAnimationFrame(() => {
      if (compactDevice && open) element.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus({ preventScroll: true });
    });
    const motion = triggerMotion.current;
    const container = root.current;
    if (!compactDevice || !motion || !container) return () => cancelAnimationFrame(focusFrame);
    // A native selection change must keep Glisse's own thumb and lens animation untouched.
    if (open && settledOpen.current && !container.hasAttribute('data-picker-transition')) return () => cancelAnimationFrame(focusFrame);
    const tabWidth = Number.parseFloat(element.style.getPropertyValue('--lg-tab-width')) || 44;
    const width = tabWidth * tabs.length;
    const destination = -(width - (activeIndex + 1) * tabWidth) - 2;
    const plate = element.querySelector<HTMLElement>('.lg-tab-bar-glass')!;
    const thumb = element.querySelector<HTMLElement>('.lg-segmented-thumb')!;
    const buttonIcon = trigger.current?.querySelector<SVGElement>('svg');
    const selectedIcon = element.querySelector<SVGElement>('.lg-tab[data-selected] svg');
    const iconBounds = selectedIcon?.getBoundingClientRect();
    const labelBounds = selectedIcon?.closest('.workspace-view-label')?.getBoundingClientRect();
    const faces = [...element.querySelectorAll<HTMLElement>('.lg-tab-labels .lg-tab-face, .lg-tab-copy')];
    const grouped = hasNotification;
    const targets: Array<{ node: HTMLElement | SVGElement; styles: Record<string, string>; handoff?: boolean }> = [
      { node: motion, styles: { width: `${open ? tabWidth - 4 : 40}px`, translate: `${open ? destination : 0}px 0px`, opacity: open || grouped ? '0' : '1' }, handoff: true },
      ...(buttonIcon && selectedIcon && iconBounds && labelBounds ? [{ node: buttonIcon, styles: {
        scale: open ? `${Number.parseFloat(getComputedStyle(selectedIcon).width) / Number.parseFloat(getComputedStyle(buttonIcon).width)}` : '1',
        translate: `${open ? (iconBounds.width - labelBounds.width) / 2 : 0}px 0px`,
      } }] : []),
      { node: plate, styles: { width: `${open ? width : 44}px`, right: open ? '0px' : '-2px', opacity: open ? '1' : '0' } },
      { node: thumb, styles: { translate: `${open ? 0 : -destination}px 0px`, opacity: open ? '1' : '0' }, handoff: true },
      ...faces.map(node => ({ node, styles: {
        translate: `${!open && node.closest('[data-selected]') ? -destination : 0}px 0px`, opacity: open ? '1' : '0',
      }, handoff: true })),
    ];
    const starts = targets.map(({ node, styles }) => Object.fromEntries(Object.keys(styles).map(key => [key, getComputedStyle(node).getPropertyValue(key)])));
    animations.current.forEach(animation => animation.cancel());
    animations.current = [];
    const animate = container.hasAttribute('data-picker-ready') && !window.matchMedia('(prefers-reduced-motion: reduce)').matches && typeof element.animate === 'function';
    container.toggleAttribute('data-picker-transition', animate);
    targets.forEach(({ node, styles, handoff }, index) => {
      Object.assign(node.style, styles);
      if (!animate) return;
      // Both native controls share the same path; only their material crossfades at the handoff.
      const { opacity: fromOpacity, ...fromGeometry } = starts[index];
      const { opacity, ...geometry } = styles;
      if (grouped && node === motion) {
        // The travelling circle gives way to the capsule before it reaches its resting position.
        animations.current.push(node.animate([
          { opacity: fromOpacity }, { opacity: 1, offset: .12 },
          { opacity: 1, offset: .42 }, { opacity: 0, offset: .7 }, { opacity: 0 },
        ], { duration: 380, easing: 'cubic-bezier(.2,.8,.2,1)' }));
        animations.current.push(node.animate([
          fromGeometry, { ...fromGeometry, offset: .12 }, { ...geometry, offset: .78 }, geometry,
        ], { duration: 380, easing: 'cubic-bezier(.2,.8,.2,1)' }));
        return;
      }
      animations.current.push(node.animate([
        { ...fromGeometry, opacity: fromOpacity },
        { ...fromGeometry, opacity: handoff ? fromOpacity : opacity, offset: 0.12 },
        { ...geometry, opacity: handoff && open ? fromOpacity : opacity, offset: 0.78 },
        styles,
      ], { duration: 380, easing: 'cubic-bezier(.2,.8,.2,1)' }));
    });
    container.setAttribute('data-picker-ready', '');
    const restoreNative = () => {
      settledOpen.current = open;
      if (open) targets.filter(({ node }) => node !== motion && node !== buttonIcon).forEach(({ node, styles }) => {
        for (const property of Object.keys(styles)) node.style.removeProperty(property);
      });
      container.removeAttribute('data-picker-transition');
      if (!open && restoreTriggerFocus.current) {
        restoreTriggerFocus.current = false;
        // Let inherited visibility settle, and never steal focus from a picker reopened in the meantime.
        requestAnimationFrame(() => requestAnimationFrame(() => {
          if (!container.isConnected || container.hasAttribute('data-open') || container.hasAttribute('data-picker-transition')) return;
          const button = container.querySelector<HTMLButtonElement>('.workspace-navigation-capsule button:last-child') ?? trigger.current;
          button?.focus({ preventScroll: true });
        }));
      }
    };
    if (animate) {
      const current = animations.current;
      void Promise.all(current.map(animation => animation.finished)).then(() => {
        if (animations.current !== current) return;
        restoreNative();
      }).catch(() => {});
    } else restoreNative();
    return () => cancelAnimationFrame(focusFrame);
  }, [compactDevice, open, useMenu, layout, activeIndex, labels, tabs.length, hasNotification]);

  const active = tabs.find(tab => tab.id === activeTab) ?? tabs[0];
  const activeIcon = active.kind === 'builtin' ? <active.icon /> : active.iconFile
    ? <PluginIcon pluginName={active.pluginName} iconFile={active.iconFile} className="workspace-view-icon" /> : <Puzzle />;
  const label = t('tabs.views', { defaultValue: 'Workspace views' });
  useLayoutEffect(() => {
    const buttons = root.current?.querySelectorAll<HTMLButtonElement>('.workspace-navigation-capsule button');
    if (!buttons?.length) return;
    buttons[0].setAttribute('data-notification-trigger', '');
    buttons[0].setAttribute('aria-expanded', String(notification?.open ?? false));
    buttons[1].setAttribute('aria-expanded', String(open));
    buttons[1].setAttribute('aria-controls', groupId);
  });
  const settle = () => {
    if (!compactDevice) return;
    clearTimeout(closeTimer.current);
    // Let Glisse's native selection lens finish before folding back into the current-view icon.
    closeTimer.current = setTimeout(close, 320);
  };

  const expanded = !compactDevice || open && !useMenu;
  const visibleLayout = compactDevice && !open ? 'collapsed' : useMenu ? 'collapsed' : layout;
  const badge = notification && notification.count > 0 ? <span aria-hidden="true" data-glass-halo="off" className="workspace-notifications-badge">{notification.count > 99 ? '99+' : notification.count}</span> : null;
  const notificationLabel = notification ? `${notification.label}${notification.count ? ` (${notification.count})` : ''}` : '';
  const notificationIcon = <span className="workspace-notification-glyph" data-expanded={notification?.open || undefined} aria-hidden="true">
    <Bell className="workspace-notification-outline" /><Bell className="workspace-notification-solid" fill="currentColor" />
  </span>;
  const grouped = compactDevice && notification;
  return <div className="workspace-navigation-actions" data-grouped={grouped || undefined}>
    {notification && <div className="workspace-notifications-action" aria-hidden={grouped && !open ? true : undefined} inert={Boolean(grouped && !open)}><LiquidGlassButton size="lg" icon={notificationIcon} data-notification-trigger
      aria-label={notificationLabel} aria-expanded={notification.open} aria-pressed={notification.open} onClick={notification.onToggle} />{badge}</div>}
    <div ref={root} className="workspace-view-disclosure" data-layout={visibleLayout} data-open={expanded || undefined}
    onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); } }}
    onBlur={event => { if (open && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) close(); }}>
    {grouped && <Toolbar className="workspace-navigation-capsule" aria-label={label} aria-hidden={open || undefined} inert={open}
      items={[[
        { label: notificationLabel, icon: <span className="workspace-notification-icon">{notificationIcon}{badge}</span>, pressed: notification.open, onSelect: notification.onToggle },
        { label: `${label}: ${labelOf(active)}`, icon: activeIcon, onSelect: () => {
          if (useMenu) overflowMenu.current?.querySelector('button')?.click();
          else { clearTimeout(closeTimer.current); setOpen(true); }
        } },
      ]]} />}
    {compactDevice && (useMenu ? <LiquidGlassMenu ref={overflowMenu} aria-label={`${label}: ${labelOf(active)}`} icon={activeIcon}
      onOpenChange={value => {
        const button = root.current?.querySelector<HTMLButtonElement>('.workspace-navigation-capsule button:last-child');
        button?.setAttribute('aria-expanded', String(value));
        if (!value) button?.focus({ preventScroll: true });
      }}
      className="workspace-view-menu shrink-0"
      items={tabs.map(tab => ({
        label: <span className="workspace-view-option" data-selected={tab.id === activeTab || undefined}>{labelOf(tab)}</span>,
        icon: tab.kind === 'builtin' ? <tab.icon /> : tab.iconFile
          ? <PluginIcon pluginName={tab.pluginName} iconFile={tab.iconFile} className="workspace-view-icon" /> : <Puzzle />,
        onSelect: () => setActiveTab(tab.id),
      }))} /> : <div ref={triggerMotion} className="workspace-view-trigger-motion"><LiquidGlassButton ref={trigger} size="lg" icon={activeIcon}
      aria-label={`${label}: ${labelOf(active)}`} aria-expanded={open} aria-controls={open ? groupId : undefined}
      aria-hidden={grouped ? true : open || undefined} tabIndex={grouped || open ? -1 : 0}
      className="workspace-view-trigger" onClick={() => { clearTimeout(closeTimer.current); setOpen(current => !current); }} /></div>)}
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
  </div></div>;
}
