import { Bell, Trash2 } from 'lucide-react';
import { ScrollArea, Spinner } from 'glisse';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { LiquidGlass, LiquidGlassButton } from '@/shared/ui/LiquidGlass';
import type { WorkspaceNotificationAction } from '@/shared/types';
import { listenForOutsideMenuPress } from '@/shared/utils';
import { SessionNotificationCard } from '@/modules/session-notifications/SessionNotificationCard';
import { useOptionalSessionNotificationActions } from '@/modules/session-notifications/context/SessionNotificationActionsContext';
import { useNotificationHistory } from '@/modules/session-notifications/hooks/useNotificationHistory';
import '@/modules/session-notifications/notificationTray.css';

const EMPTY_SUBSCRIPTION = () => () => {};

/** WorkspaceHeader places the durable notification stack beside its responsive view picker. */
export function NotificationTray({ children }: { children: (action: WorkspaceNotificationAction) => ReactNode }) {
  const { t } = useTranslation('settings');
  const actions = useOptionalSessionNotificationActions();
  const history = useNotificationHistory(actions?.subscribe ?? EMPTY_SUBSCRIPTION);
  const loadMore = history.loadMore;
  // Only an explicit press reveals history; loading and live updates keep the badge current while closed.
  const [open, setOpen] = useState(false);
  // Keep the stack mounted during its exit, and suppress duplicate destructive requests.
  const [present, setPresent] = useState(false);
  // A clear-all request remains disabled until the server confirms or rejects it.
  const [clearing, setClearing] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const loadSentinel = useRef<HTMLDivElement>(null);
  const id = useId();
  const dismiss = () => setOpen(false);
  useEffect(() => {
    if (!open) return;
    const stop = listenForOutsideMenuPress(() => [panel.current, ...root.current!.querySelectorAll('[data-notification-trigger]')], dismiss);
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault(); event.stopPropagation(); dismiss();
      root.current?.querySelectorAll<HTMLButtonElement>('[data-notification-trigger]').forEach(button => {
        if (button.checkVisibility?.() ?? true) button.focus({ preventScroll: true });
      });
    };
    window.addEventListener('keydown', escape, true);
    return () => { stop(); window.removeEventListener('keydown', escape, true); };
  }, [open]);
  useEffect(() => {
    if (open) return;
    const timer = window.setTimeout(() => setPresent(false), 180);
    return () => window.clearTimeout(timer);
  }, [open]);
  useLayoutEffect(() => {
    root.current?.querySelectorAll<HTMLButtonElement>('[data-notification-trigger]').forEach(button => {
      button.setAttribute('aria-expanded', String(open)); button.setAttribute('aria-controls', id);
    });
  });
  useLayoutEffect(() => {
    if (!open || !panel.current) return;
    const element = panel.current;
    if (typeof element.showPopover === 'function' && !element.matches(':popover-open')) element.showPopover();
    const fit = () => {
      const viewport = window.visualViewport;
      const top = viewport?.offsetTop ?? 0;
      const bottom = top + (viewport?.height ?? window.innerHeight);
      const bounds = root.current!.getBoundingClientRect();
      const header = root.current!.closest<HTMLElement>('.workspace-header');
      const controls = header?.querySelector<HTMLElement>('[data-workspace-top-controls]');
      const topEdge = header?.classList.contains('workspace-header-mobile')
        ? controls?.getBoundingClientRect().bottom ?? bounds.bottom
        : header?.getBoundingClientRect().bottom ?? bounds.bottom;
      const toolbar = root.current!.closest('.liquid-main')?.querySelector<HTMLElement>('.composer-top-toolbar');
      const toolbarTop = toolbar?.getBoundingClientRect().top;
      const showTop = Math.min(bottom - 128, Math.max(top, topEdge + 12));
      const showBottom = toolbarTop !== undefined && toolbarTop > showTop ? Math.min(bottom, toolbarTop - 12) : bottom - 12;
      element.style.maxHeight = `${Math.max(0, bottom - top)}px`;
      element.style.top = `${top}px`;
      element.style.left = `${Math.max((viewport?.offsetLeft ?? 0) + 12, bounds.right - Math.min(360, (viewport?.width ?? innerWidth) - 24))}px`;
      const view = element.querySelector<HTMLElement>('.lg-scroll-view');
      if (view) {
        view.style.paddingTop = `${Math.max(0, showTop - top)}px`;
        view.style.paddingBottom = `${Math.max(0, bottom - showBottom)}px`;
      }
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(root.current!);
    const composer = root.current!.closest('.liquid-main')?.querySelector('.composer-input-frame');
    if (composer) observer.observe(composer);
    window.addEventListener('resize', fit);
    window.visualViewport?.addEventListener('resize', fit);
    window.visualViewport?.addEventListener('scroll', fit);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', fit);
      window.visualViewport?.removeEventListener('resize', fit);
      window.visualViewport?.removeEventListener('scroll', fit);
    };
  }, [open, children]);
  useLayoutEffect(() => {
    if (!open || !panel.current) return;
    const view = panel.current.querySelector<HTMLElement>('.lg-scroll-view');
    const list = panel.current.querySelector<HTMLElement>('.notification-tray-list');
    if (!view || !list) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const bounds = view.getBoundingClientRect();
      const style = getComputedStyle(view);
      const showTop = bounds.top + (Number.parseFloat(style.paddingTop) || 0);
      const showBottom = bounds.bottom - (Number.parseFloat(style.paddingBottom) || 0);
      const topQuickEnd = Math.min(showTop, bounds.top + 12);
      const bottomQuickEnd = Math.min(bounds.bottom, showBottom + 8);
      const alphaAt = (y: number) => y < showTop
        ? y < topQuickEnd
          ? Math.max(0, Math.min(.15, (y - bounds.top) / (topQuickEnd - bounds.top || 1) * .15))
          : .15 + Math.max(0, Math.min(.85, (y - topQuickEnd) / (showTop - topQuickEnd || 1) * .85))
        : y > showBottom
          ? y < bottomQuickEnd
            ? 1 - Math.max(0, Math.min(.85, (y - showBottom) / (bottomQuickEnd - showBottom || 1) * .85))
            : .15 * Math.max(0, Math.min(1, (bounds.bottom - y) / (bounds.bottom - bottomQuickEnd || 1)))
          : 1;
      const changes = [...list.querySelectorAll<HTMLElement>('.session-notification-card')].map(card => {
        const box = card.getBoundingClientRect();
        if (box.bottom <= bounds.top || box.top >= bounds.bottom) return [card, '', 'none'] as const;
        const center = (box.top + box.bottom) / 2;
        if (center >= showTop && center <= showBottom) return [card, '', 'auto'] as const;
        const stops = [[box.top, alphaAt(box.top)], [bounds.top, 0], [topQuickEnd, .15], [showTop, 1], [showBottom, 1], [bottomQuickEnd, .15], [bounds.bottom, 0], [box.bottom, alphaAt(box.bottom)]]
          .filter(([y]) => y >= box.top && y <= box.bottom)
          .sort(([a], [b]) => a - b)
          .map(([y, alpha]) => `rgb(0 0 0 / ${alpha}) ${(y - box.top) / box.height * 100}%`);
        return [card, `linear-gradient(to bottom, ${stops.join(', ')})`, 'none'] as const;
      });
      for (const [card, mask, pointerEvents] of changes) {
        if (card.style.maskImage === mask && card.style.pointerEvents === pointerEvents) continue;
        card.style.maskImage = mask;
        card.style.webkitMaskImage = mask;
        card.style.pointerEvents = pointerEvents;
        card.toggleAttribute('data-tray-fade', Boolean(mask));
      }
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    view.addEventListener('scroll', schedule, { passive: true });
    const resize = new ResizeObserver(schedule);
    resize.observe(view); resize.observe(list);
    schedule();
    return () => { view.removeEventListener('scroll', schedule); resize.disconnect(); cancelAnimationFrame(frame); };
  }, [open, history.items.length]);
  useEffect(() => {
    if (!open || !history.hasMore || history.loading || history.error || !loadSentinel.current) return;
    const scroller = panel.current?.querySelector('.lg-scroll-view');
    if (!scroller) return;
    let observer: IntersectionObserver;
    const watch = () => {
      observer?.disconnect();
      observer = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) void loadMore();
      }, { root: scroller, rootMargin: `0px 0px ${scroller.clientHeight * 2}px 0px` });
      observer.observe(loadSentinel.current!);
    };
    watch();
    const resize = new ResizeObserver(watch);
    resize.observe(scroller);
    return () => { resize.disconnect(); observer.disconnect(); };
  }, [open, history.hasMore, history.loading, history.error, loadMore]);
  const clearAll = async () => {
    setClearing(true);
    try { const through = await history.clearAll(); if (through !== null) actions?.clearPopups(through); }
    finally { setClearing(false); }
  };
  return <div ref={root} className="workspace-notifications" data-notifications-open={open || undefined}>
    {children({ count: history.total, label: t('notifications.center.title'), open, onToggle: () => { setPresent(true); setOpen(value => !value); } })}
    {(open || present) && <div ref={panel} id={id} popover="manual" role="region" aria-label={t('notifications.center.title')}
      inert={!open} className="notification-tray" data-closing={!open || undefined}>
      <ScrollArea className="notification-tray-scroll">
        {history.error && <LiquidGlass className="notification-tray-feedback" role="alert">
          {t(`notifications.center.${history.error}`)}
          <LiquidGlassButton size="sm" onClick={() => { void history.refresh(undefined, true); }}>{t('notifications.center.retry')}</LiquidGlassButton>
        </LiquidGlass>}
        <div role="list" aria-label={t('notifications.center.title')} className="notification-tray-list">
          {history.items.map(notice =>
            <SessionNotificationCard notice={notice} onOpen={value => { actions?.openNotice(value); dismiss(); }}
              key={notice.id} onDismiss={async () => { const removed = await history.remove(notice); if (removed) actions?.dismissPopup(notice.id); return removed; }} />)}
        </div>
        {!history.items.length && !history.loading && !history.error && <LiquidGlass className="notification-tray-empty">
          <Bell aria-hidden="true" /><span>{t('notifications.center.empty')}</span>
        </LiquidGlass>}
        <div ref={loadSentinel} className="notification-tray-sentinel">
          {history.loading && <div role="status" className="notification-tray-loading"><Spinner size="sm" />{t('notifications.center.loading')}</div>}
        </div>
        {!!history.items.length && <div className="notification-tray-footer"><LiquidGlassButton size="md" icon={<Trash2 />} loading={clearing}
          onClick={() => { void clearAll(); }}>{t('notifications.center.clearAll')}</LiquidGlassButton></div>}
      </ScrollArea>
    </div>}
  </div>;
}
