import { Check, CircleAlert, MessageCircleQuestion, Square, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useRef, useState } from 'react';
import type { PointerEvent } from 'react';

import type { SessionNotificationNotice } from '@/shared/types';
import '@/modules/session-notifications/sessionNotifications.css';

/** NotificationTray renders compact frosted cards with occurrence-specific navigation and swipe dismissal. */
export function SessionNotificationCard({ notice, onOpen, onDismiss }: {
  notice: SessionNotificationNotice; onOpen: (notice: SessionNotificationNotice) => void; onDismiss: () => void | Promise<boolean>;
}) {
  const { t, i18n } = useTranslation('settings');
  const card = useRef<HTMLDivElement>(null);
  const gesture = useRef({ pointer: -1, x: 0, y: 0, dx: 0, swiping: false, blockedClick: false });
  const stack = useRef<Animation[]>([]);
  // A failed server deletion restores the card instead of losing visible history.
  const [dismissing, setDismissing] = useState(false);
  const stackRows = () => {
    const wrapper = card.current?.parentElement;
    const gap = Number.parseFloat(getComputedStyle(wrapper?.parentElement ?? document.documentElement).rowGap) || 0;
    return { wrapper, rows: wrapper ? [...wrapper.parentElement!.children].slice([...wrapper.parentElement!.children].indexOf(wrapper) + 1) as HTMLElement[] : [], distance: (wrapper?.getBoundingClientRect().height ?? 0) + gap };
  };
  const moveStack = (progress: number, duration = 0) => {
    const { rows, distance } = stackRows();
    stack.current.forEach(animation => animation.cancel());
    stack.current = duration ? rows.map(row => row.animate([
      { translate: getComputedStyle(row).translate }, { translate: `0 ${-distance * progress}px` },
    ], { duration, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'forwards' })) : [];
    if (!duration) rows.forEach(row => { row.style.translate = progress ? `0 ${-distance * progress}px` : ''; });
    return stack.current;
  };
  const finishStack = (animations: Animation[], committed: boolean) => {
    animations.forEach(animation => {
      const row = animation.effect instanceof KeyframeEffect ? animation.effect.target as HTMLElement : null;
      if (committed) animation.commitStyles();
      animation.cancel();
      if (!committed && row) row.style.removeProperty('translate');
    });
    stack.current = [];
  };
  const swipeProgress = (dx: number, width: number) => Math.min(1, Math.abs(dx) / Math.min(88, width * .25));
  const dismiss = async (direction = 1) => {
    if (dismissing) return;
    setDismissing(true);
    const element = card.current;
    const rows = stackRows().rows;
    const animate = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const moves = animate ? moveStack(1, 280) : [];
    if (animate && element?.animate) {
      const style = getComputedStyle(element);
      try {
        await Promise.all([...moves.map(animation => animation.finished), element.animate([
          { translate: style.translate, opacity: style.opacity, scale: style.scale, filter: getComputedStyle(element).filter },
          { translate: `${direction * (element.offsetWidth + 24)}px 0`, opacity: 0, scale: '.96', filter: 'blur(5px)' },
        ], { duration: 280, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' }).finished]);
      } catch { finishStack(moves, false); return; }
    }
    try {
      finishStack(moves, true);
      const removed = await onDismiss();
      if (removed !== false) rows.forEach(row => { row.style.removeProperty('translate'); });
      if (removed === false && element?.isConnected) {
        element.getAnimations().forEach(animation => animation.cancel());
        element.style.removeProperty('translate'); element.style.removeProperty('opacity');
        element.style.removeProperty('scale'); element.style.removeProperty('filter');
        rows.forEach(row => { row.style.translate = ''; });
        setDismissing(false);
      }
    } catch {
      element?.getAnimations().forEach(animation => animation.cancel());
      element?.style.removeProperty('translate'); element?.style.removeProperty('opacity');
      element?.style.removeProperty('scale'); element?.style.removeProperty('filter');
      rows.forEach(row => { row.style.translate = ''; });
      setDismissing(false);
    }
  };
  const finishGesture = (event: PointerEvent<HTMLDivElement>, cancelled = false) => {
    const current = gesture.current;
    if (current.pointer !== event.pointerId) return;
    current.pointer = -1;
    if (!current.swiping) return;
    if (!cancelled && Math.abs(current.dx) >= Math.min(88, event.currentTarget.offsetWidth * .25)) void dismiss(Math.sign(current.dx));
    else {
      const element = event.currentTarget;
      const stackMoves = moveStack(0, 260);
      if (element.animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) element.animate([
        { translate: getComputedStyle(element).translate, opacity: getComputedStyle(element).opacity, filter: getComputedStyle(element).filter },
        { translate: '0px 0px', opacity: 1, filter: 'none' },
      ], { duration: 320, easing: 'cubic-bezier(.22,1,.36,1)' });
      else { element.style.translate = ''; element.style.opacity = ''; element.style.filter = ''; }
      void Promise.all(stackMoves.map(animation => animation.finished)).then(() => finishStack(stackMoves, false)).catch(() => {});
    }
  };
  const label = t(`notifications.sessionCards.${notice.event}`);
  const date = notice.createdAt ? new Date(notice.createdAt) : null;
  const hasTime = date !== null && Number.isFinite(date.getTime());
  const locale = i18n?.resolvedLanguage ?? i18n?.language;
  const Icon = notice.event === 'question' ? MessageCircleQuestion : notice.event === 'failed' ? CircleAlert : notice.event === 'stopped' ? Square : Check;
  return <div ref={card} role="listitem" data-notification-id={notice.id} aria-busy={dismissing || undefined} className="session-notification-card"
    onAnimationEnd={event => { if (event.target === event.currentTarget) event.currentTarget.classList.remove('is-transient'); }}
    onPointerDown={event => {
      if (!event.isPrimary || event.button !== 0 || dismissing || (event.target as Element).closest('.session-notification-close')) return;
      gesture.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, dx: 0, swiping: false, blockedClick: false };
    }}
    onPointerMove={event => {
      const current = gesture.current;
      if (current.pointer !== event.pointerId) return;
      const dx = event.clientX - current.x, dy = event.clientY - current.y;
      if (!current.swiping && Math.abs(dy) > Math.max(8, Math.abs(dx))) { current.pointer = -1; return; }
      if (!current.swiping && Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        current.swiping = true; current.blockedClick = true;
        event.currentTarget.setPointerCapture(event.pointerId);
        card.current?.getAnimations().forEach(animation => animation.cancel());
      }
      if (!current.swiping) return;
      current.dx = dx;
      event.currentTarget.style.translate = `${dx}px 0`;
      const progress = swipeProgress(dx, event.currentTarget.offsetWidth);
      event.currentTarget.style.opacity = String(1 - progress * .65);
      event.currentTarget.style.filter = `blur(${progress * 5}px)`;
      moveStack(progress);
    }}
    onPointerUp={event => finishGesture(event)} onPointerCancel={event => finishGesture(event, true)}
    onClickCapture={event => { if (gesture.current.blockedClick || dismissing) { event.preventDefault(); event.stopPropagation(); gesture.current.blockedClick = false; } }}>
    <button type="button" className="session-notification-open" onClick={() => onOpen(notice)} aria-label={`${notice.projectName} · ${notice.sessionName} · ${label}`}>
      <span className={`session-notification-icon ${notice.event}`}><Icon size={18} strokeWidth={2} /></span>
      <span className="session-notification-text">
        <span className="session-notification-project" title={notice.projectName}>{notice.projectName}</span>
        <span className="session-notification-session" title={notice.sessionName}>{notice.sessionName}</span>
        <span className="session-notification-meta">
          <span className={`session-notification-event ${notice.event}`}>{label}</span>
          {hasTime && <time className="session-notification-time" dateTime={notice.createdAt} title={date.toLocaleString(locale)}>
            {date.toLocaleString(locale, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })}
          </time>}
        </span>
      </span>
    </button>
    <button type="button" className="session-notification-close" disabled={dismissing} aria-label={t('notifications.sessionCards.close')} onClick={() => { void dismiss(); }}><X size={14} /></button>
  </div>;
}
