import { useLayoutEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Check, Info, LoaderCircle, X } from 'lucide-react';

import type { ToastMessage } from '@/shared/types';
import '@/shared/ui/toast.css';

// All publishers share one layout, so persistent and transient notices never overlap.
let channel: HTMLDivElement | null = null;
let publishers = 0;
let releasePosition: (() => void) | null = null;

/** Sidebar, files, session notifications, history and workspace connection share the top notification channel. */
export function Toast({ toast, icon }: { toast: ToastMessage | ToastMessage[] | null; icon?: ReactNode }) {
  const messages = toast === null ? [] : Array.isArray(toast) ? toast : [toast];
  const active = messages.length > 0;
  // Keep the external portal target mounted before feedback arrives, so live announcements are reliable.
  const [target, setTarget] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (!channel) {
      channel = document.createElement('div');
      channel.className = 'toast-channel';
      channel.setAttribute('aria-live', 'polite');
      channel.setAttribute('aria-relevant', 'additions text');
      document.body.append(channel);
      const host = channel;
      const observed = new WeakSet<Element>();
      const position = () => {
        const header = document.querySelector('.workspace-header');
        const controls = document.querySelector('[data-workspace-top-controls]');
        for (const element of [header, controls]) if (element && !observed.has(element)) { observer?.observe(element); observed.add(element); }
        const phone = window.matchMedia('(max-width: 767px)').matches;
        let top = (phone
          ? header?.getBoundingClientRect().top ?? document.getElementById('root')?.getBoundingClientRect().top ?? 0
          : header?.getBoundingClientRect().bottom ?? 56) + 8;
        // Phone notices retain arrival order, anchored by the first capsule's real height.
        const first = host.firstElementChild as HTMLElement | null;
        if (phone && controls && first) {
          const bounds = controls.getBoundingClientRect();
          top = Math.max(header?.getBoundingClientRect().top ?? 0, bounds.top + (bounds.height - first.offsetHeight) / 2);
        }
        host.style.top = `${Math.max(top, window.visualViewport?.offsetTop ?? 0)}px`;
      };
      const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(position);
      observer?.observe(document.documentElement);
      observer?.observe(host);
      const notices = new MutationObserver(position);
      notices.observe(host, { childList: true, subtree: true, characterData: true });
      position();
      window.addEventListener('resize', position);
      window.visualViewport?.addEventListener('resize', position);
      window.visualViewport?.addEventListener('scroll', position);
      releasePosition = () => {
        observer?.disconnect();
        notices.disconnect();
        window.removeEventListener('resize', position);
        window.visualViewport?.removeEventListener('resize', position);
        window.visualViewport?.removeEventListener('scroll', position);
      };
    }
    publishers++;
    setTarget(channel);
    return () => {
      if (--publishers === 0) { releasePosition?.(); releasePosition = null; channel?.remove(); channel = null; }
    };
  }, []);
  if (!active || !target) return null;
  return createPortal(messages.map(message => {
    const Icon = { success: Check, warning: AlertTriangle, error: X, info: Info, loading: LoaderCircle }[message.type];
    return <div key={`${message.type}:${message.message}`} role={message.type === 'error' ? 'alert' : 'status'}
      aria-atomic="true" data-toast-type={message.type}
      className="toast-notice">
      {icon ?? <Icon aria-hidden="true" className={message.type === 'loading' ? 'animate-spin motion-reduce:animate-none' : undefined} />}
      <span>{message.message}</span>
    </div>;
  }), target);
}
