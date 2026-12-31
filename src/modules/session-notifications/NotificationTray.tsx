import { ScrollArea, Spinner } from 'glisse';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

import { LiquidGlass, LiquidGlassButton } from '@/shared/ui/LiquidGlass';
import type { SessionNotificationNotice, WorkspaceNotificationAction } from '@/shared/types';
import { SessionNotificationCard } from '@/modules/session-notifications/SessionNotificationCard';
import { useOptionalSessionNotificationActions } from '@/modules/session-notifications/context/SessionNotificationActionsContext';
import { useNotificationHistory } from '@/modules/session-notifications/hooks/useNotificationHistory';
import { useNotificationStackMotion } from '@/modules/session-notifications/hooks/useNotificationStackMotion';
import '@/modules/session-notifications/notificationTray.css';

const EMPTY_SUBSCRIPTION = () => () => {};

/** WorkspaceHeader places the durable notification stack beside its responsive view picker. */
export function NotificationTray({ children }: { children: (action: WorkspaceNotificationAction) => ReactNode }) {
  const { t } = useTranslation('settings');
  const actions = useOptionalSessionNotificationActions();
  const subscribe = actions?.subscribe ?? EMPTY_SUBSCRIPTION;
  const history = useNotificationHistory(subscribe);
  const { loadMore, confirmRemoval } = history;
  const subscribeRemoval = actions?.subscribeRemoval;
  useEffect(() => subscribeRemoval?.(confirmRemoval), [subscribeRemoval, confirmRemoval]);
  // Manual changes last only for this page load; initial visibility follows the saved preference.
  const [manualOpen, setManualOpen] = useState<boolean | null>(null);
  const expanded = manualOpen ?? actions?.autoExpand ?? true;
  // The bell controls future arrivals too; an empty history hides only the panel, not the selected state.
  const enabled = (actions?.preferencesReady ?? true) && expanded;
  const open = enabled && history.items.length > 0;
  // Retain the cards only long enough for the closing animation.
  const [present, setPresent] = useState(false);
  // Only fresh live occurrences enter from the right; opening existing history does not replay arrivals.
  const incoming = useRef(new Set<string>());
  // A repeated canonical frame must not replay a card's arrival after reconnecting.
  const seen = useRef(new Set<string>());
  const root = useRef<HTMLDivElement>(null);
  // Escape the header's backdrop filter while staying in its normal stacking layer below the drawer.
  const [host, setHost] = useState<HTMLElement | null>(null);
  const attachRoot = useCallback((node: HTMLDivElement | null) => {
    root.current = node;
    if (node) setHost(node.closest<HTMLElement>('[data-scroll-overlay-header]'));
  }, []);
  const panel = useRef<HTMLDivElement>(null);
  const loadSentinel = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => subscribe(event => {
    const notice = event.notice as SessionNotificationNotice | undefined;
    if (event.kind === 'session_notification' && notice?.id && !seen.current.has(notice.id)) {
      seen.current.add(notice.id);
      incoming.current.add(notice.id);
      if (incoming.current.size > 256) incoming.current.delete(incoming.current.values().next().value!);
    }
  }), [subscribe]);
  useLayoutEffect(() => {
    history.items.forEach(notice => seen.current.add(notice.id));
    if (!open || !panel.current) return;
    for (const card of panel.current.querySelectorAll<HTMLElement>('[data-notification-id]')) {
      if (incoming.current.delete(card.dataset.notificationId!)) card.classList.add('is-transient');
    }
  }, [open, history.items]);
  const dismiss = () => setManualOpen(false);
  useEffect(() => {
    if (!open) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      // A focused modal owns Escape even if notifications are expanded behind it.
      if (document.querySelector('dialog[open]') ||
          (event.target instanceof Element && event.target.closest('[role="dialog"][aria-modal="true"]'))) return;
      event.preventDefault(); event.stopPropagation(); dismiss();
      root.current?.querySelectorAll<HTMLButtonElement>('[data-notification-trigger]').forEach(button => {
        if (button.checkVisibility?.() ?? true) button.focus({ preventScroll: true });
      });
    };
    window.addEventListener('keydown', escape, true);
    return () => { window.removeEventListener('keydown', escape, true); };
  }, [open]);
  useEffect(() => {
    if (open) { setPresent(true); return; }
    const timer = window.setTimeout(() => setPresent(false), 180);
    return () => window.clearTimeout(timer);
  }, [open]);
  useLayoutEffect(() => {
    root.current?.querySelectorAll<HTMLButtonElement>('[data-notification-trigger]').forEach(button => {
      button.setAttribute('aria-expanded', String(enabled)); button.setAttribute('aria-controls', id);
    });
  });
  useLayoutEffect(() => {
    if (!open || !panel.current) return;
    const element = panel.current;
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
  const listRef = useNotificationStackMotion(open, history.items);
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
      // Follow moving cards through the existing fade bounds, then stop sampling once motion settles.
      if (list.getAnimations?.({ subtree: true }).some(animation => animation.playState === 'running')) schedule();
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    view.addEventListener('scroll', schedule, { passive: true });
    const resize = new ResizeObserver(schedule);
    resize.observe(view); resize.observe(list);
    schedule();
    return () => { view.removeEventListener('scroll', schedule); resize.disconnect(); cancelAnimationFrame(frame); };
  }, [open, history.items]);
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
  const tray = (open || present) && <div ref={panel} id={id} role="region" aria-label={t('notifications.center.title')}
      inert={!open} className="notification-tray" data-closing={!open || undefined}>
      <ScrollArea className="notification-tray-scroll">
        {history.error && <LiquidGlass className="notification-tray-feedback" role="alert">
          {t(`notifications.center.${history.error}`)}
          <LiquidGlassButton size="sm" onClick={() => { void history.refresh(undefined, true); }}>{t('notifications.center.retry')}</LiquidGlassButton>
        </LiquidGlass>}
        <div ref={listRef} role="list" aria-live="polite" aria-relevant="additions" aria-label={t('notifications.center.title')} className="notification-tray-list">
          {history.items.map(notice =>
            <div key={notice.id} className="notification-tray-item" data-notification-slot={notice.id} role="presentation">
              <SessionNotificationCard notice={notice} onOpen={value => actions?.openNotice(value)} onDismiss={() => history.remove(notice)} />
            </div>)}
        </div>
        <div ref={loadSentinel} className="notification-tray-sentinel">
          {history.loading && <div role="status" className="notification-tray-loading"><Spinner size="sm" />{t('notifications.center.loading')}</div>}
        </div>
      </ScrollArea>
    </div>;
  return <div ref={attachRoot} className="workspace-notifications" data-notifications-open={open || undefined}>
    {children({ count: history.total, label: t('notifications.center.title'), open: enabled, onToggle: () => setManualOpen(!expanded) })}
    {host ? createPortal(tray, host) : tray}
  </div>;
}
