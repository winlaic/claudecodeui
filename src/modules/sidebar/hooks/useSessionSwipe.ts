import { useEffect, type RefObject } from 'react';

const ACTION_WIDTH = 44;

/** SidebarContent owns one open row across the project, pinned and recent lists.
 * Move only the touched surface, without rendering the session tree on every frame.
 */
export function useSessionSwipe(viewport: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const list = viewport.current;
    if (!list) return;
    const touch = window.matchMedia('(hover: none), (pointer: coarse)');
    let open: HTMLElement | null = null;
    let drag: {
      row: HTMLElement; id: number; x: number; y: number; start: number;
      left: number; right: number; offset: number; moving: boolean;
    } | null = null;
    let consumed: HTMLElement | null = null;

    const position = (row: HTMLElement, offset: number) => {
      if (offset) {
        row.dataset.swipe = offset > 0 ? 'pin' : 'actions';
        row.style.setProperty('--session-offset', `${offset}px`);
        row.style.setProperty('--session-progress', String(Math.min(1, Math.abs(offset) / ACTION_WIDTH)));
      } else {
        delete row.dataset.swipe;
        row.style.removeProperty('--session-offset');
        row.style.removeProperty('--session-progress');
      }
    };
    const close = () => {
      if (drag) {
        delete drag.row.dataset.swiping;
        position(drag.row, 0);
        drag = null;
      }
      if (open) position(open, 0);
      open = null;
    };
    const outside = (event: PointerEvent) => {
      consumed = null;
      if ((open && !open.contains(event.target as Node)) || drag) close();
    };
    const start = (event: PointerEvent) => {
      if (!touch.matches || event.pointerType === 'mouse' || !event.isPrimary || event.button !== 0) return;
      const link = (event.target as Element).closest('.sidebar-session-navigation');
      const row = link?.closest<HTMLElement>('.sidebar-session-row');
      if (!row || row.matches('[data-session-selecting=true], [data-session-editing=true], :has([aria-expanded=true])')) return;
      const initial = parseFloat(row.style.getPropertyValue('--session-offset')) || 0;
      drag = {
        row, id: event.pointerId, x: event.clientX, y: event.clientY, start: initial, offset: initial, moving: false,
        left: row.querySelector('.sidebar-swipe-delete') ? 2 * ACTION_WIDTH : ACTION_WIDTH,
        right: row.querySelector('.sidebar-session-options .lg-sidebar-menu-action') ? ACTION_WIDTH : 0,
      };
    };
    const move = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.id) return;
      const dx = event.clientX - drag.x;
      if (!drag.moving) {
        const dy = Math.abs(event.clientY - drag.y);
        if (Math.hypot(dx, dy) <= 8) return;
        if (Math.abs(dx) < dy * 1.25 || drag.row.dataset.sessionSelecting === 'true') {
          close();
          return;
        }
        drag.moving = true;
        if (document.activeElement instanceof HTMLElement && drag.row.contains(document.activeElement)) {
          document.activeElement.blur();
        }
        drag.row.dataset.swiping = '';
        consumed = drag.row;
      }
      const distance = drag.start + dx;
      const limit = distance > 0 ? drag.right : drag.left;
      // Resist overscroll. A full swipe never performs a destructive action.
      const travel = Math.abs(distance);
      drag.offset = limit ? Math.sign(distance) * (Math.min(travel, limit) + Math.min(9, Math.max(0, travel - limit) * .12)) : 0;
      position(drag.row, drag.offset);
    };
    const end = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.id) return;
      const { row, moving, left, right, offset } = drag;
      drag = null;
      delete row.dataset.swiping;
      if (!moving) return;
      const target = offset > 0 ? right : -left;
      open = Math.abs(offset) >= Math.min(32, Math.abs(target) / 2) ? row : null;
      position(row, open ? target : 0);
    };
    const click = (event: MouseEvent) => {
      const target = event.target as Element;
      if ((event.detail && consumed?.contains(target)) || (open?.contains(target) && target.closest('.sidebar-session-navigation'))) {
        event.preventDefault();
        event.stopPropagation();
        if (!consumed) close();
        consumed = null;
      } else if (open?.contains(target) && target.closest('.lg-sidebar-menu-action, .sidebar-swipe-delete, [role=menuitem]')) {
        close();
      }
    };
    const escape = (event: KeyboardEvent) => {
      consumed = null;
      if ((event.key === 'Escape' || event.key === 'Tab') && !open?.querySelector('[aria-expanded=true]')) close();
    };
    const events = new AbortController();
    const { signal } = events;
    document.addEventListener('pointerdown', outside, { capture: true, signal });
    document.addEventListener('keydown', escape, { signal });
    list.addEventListener('pointerdown', start, { signal });
    list.addEventListener('pointermove', move, { signal });
    list.addEventListener('pointerup', end, { signal });
    list.addEventListener('pointercancel', close, { signal });
    list.addEventListener('click', click, { capture: true, signal });
    list.addEventListener('scroll', close, { signal });
    touch.addEventListener('change', close, { signal });
    return () => { events.abort(); close(); };
  }, [viewport]);
}
