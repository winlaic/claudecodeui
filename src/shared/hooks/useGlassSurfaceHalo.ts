import { useEffect } from 'react';

const SURFACES = '.lg-glass,.lg-menu-content,.lg-menu-item,.lg-tab-text,.lg-combobox-list,.lg-combobox-option,.lg-toolbar-item,.lg-stepper button,.composer-input-layout,.composer-menu-surface,.composer-menu-surface button,.sidebar-project-surface,.sidebar-session-surface';

/** LiquidGlassAppearance follows nested CSS fills on interaction; it never reads backdrop pixels or runs a render loop. */
export function useGlassSurfaceHalo(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return;
    const root = document.documentElement;
    let frame = 0;
    const update = () => {
      frame = 0;
      const styles = new Map<Element, CSSStyleDeclaration>();
      const colors = new Map<Element, string>();
      const mixtures = new Map<string, string>();
      const styleOf = (node: Element) => {
        if (!styles.has(node)) styles.set(node, getComputedStyle(node));
        return styles.get(node)!;
      };
      const composite = (base: string, layer: string) => {
        if (!layer || layer === 'transparent' || layer === 'rgba(0, 0, 0, 0)') return base;
        const key = `${base}|${layer}`;
        const cached = mixtures.get(key);
        if (cached) return cached;
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = base; context.fillRect(0, 0, 1, 1);
        context.fillStyle = layer; context.fillRect(0, 0, 1, 1);
        const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
        const color = `rgb(${r} ${g} ${b})`;
        mixtures.set(key, color);
        return color;
      };
      const opaque = (color: string) => `rgb(from ${color} r g b / 1)`;
      const resolve = (node: Element | null): string => {
        if (!node) return opaque(styleOf(root).getPropertyValue('--glass-theme-tint'));
        const cached = colors.get(node);
        if (cached) return cached;
        const style = styleOf(node);
        let color = resolve(node.parentElement);
        if (node.matches('.lg-sidebar-panel')) color = opaque(style.getPropertyValue('--lg-sidebar-glass'));
        else if (node.matches('.lg-menu-content,.lg-combobox-list')) {
          // Native menu surfaces are siblings of their content, outside the trigger's material.
          const surface = node.parentElement?.querySelector(':scope > .lg-menu-surface,:scope > .lg-combobox-surface');
          color = composite(opaque(style.getPropertyValue('--glass-theme-tint')), surface ? styleOf(surface).backgroundColor : 'transparent');
        } else if (node.matches('.composer-input-layout')) {
          const surface = node.parentElement?.querySelector('.composer-glass-material');
          color = composite(opaque(style.getPropertyValue('--glass-theme-tint')), surface ? styleOf(surface).backgroundColor : 'transparent');
        } else if (node.matches('.lg-segmented,.lg-tab-bar')) {
          const surface = node.querySelector(':scope > .lg-tab-bar-glass');
          if (surface) color = composite(color, styleOf(surface).backgroundColor);
          if (node.matches('.lg-segmented') && surface && !surface.hasAttribute('data-within')) color = composite(color, style.getPropertyValue('--lg-segment-track'));
        }
        color = composite(color, style.backgroundColor);
        // A scrubbed menu or active combobox paints its highlight on a sibling plate.
        if (node.matches('.lg-combobox-option[data-active],.lg-menu-card[data-scrubbing] .lg-menu-item:hover:not(:disabled)')) color = composite(color, style.getPropertyValue('--lg-highlight'));
        if (node.matches('.lg-segmented .lg-tab[data-selected],.lg-segmented .lg-tab-copy[data-selected]')) {
          const control = node.closest('.lg-segmented')!;
          if (!control.hasAttribute('data-lifted')) color = composite(color, style.getPropertyValue('--lg-segment-thumb'));
        }
        colors.set(node, color);
        return color;
      };
      const updates: Array<[HTMLElement, string]> = [];
      for (const node of document.querySelectorAll<HTMLElement>(SURFACES)) {
        if (node.closest('[data-glass-halo="off"],.lg-button[data-tint],.lg-button[data-variant="filled"],.lg-button[data-destructive]')) continue;
        if (!node.getClientRects().length) continue;
        updates.push([node, resolve(node)]);
      }
      // Batch reads before writes to avoid forcing layout once per control.
      for (const [node, color] of updates) {
        if (node.style.getPropertyValue('--glass-text-halo-color') !== color) node.style.setProperty('--glass-text-halo-color', color);
        if (!node.hasAttribute('data-glass-halo-surface')) node.setAttribute('data-glass-halo-surface', '');
      }
    };
    const schedule = (event?: Event) => {
      if (event && event.target instanceof Element && !event.target.closest(SURFACES) && !event.target.querySelector(SURFACES)) return;
      if (!frame) frame = requestAnimationFrame(update);
    };
    // Ignore Glisse's spring transforms and our own halo declarations; only material changes need recalculation.
    const materialStyle = (value: string | null) => value?.split(';').filter(part => /(?:background|--(?:lg-(?:glass|tint|field|segment|selection|highlight|within|sidebar|surface|hover)|glass-theme-tint|sidebar-row)|color-scheme)\s*[-\w]*\s*:/.test(part)).join(';') ?? '';
    const observer = new MutationObserver(records => {
      if (records.some(record => {
        const target = record.target as Element;
        if (record.type === 'childList') return target.matches('[data-liquid-glass-settings]')
          || [...record.addedNodes, ...record.removedNodes].some(node => node instanceof Element && (node.matches(SURFACES) || node.querySelector(SURFACES)));
        if (record.attributeName === 'style') return materialStyle(record.oldValue) !== materialStyle(target.getAttribute('style'));
        return target === root || target.matches(SURFACES) || Boolean(target.querySelector(SURFACES));
      })) schedule();
    });
    observer.observe(root, { subtree: true, childList: true, attributes: true, attributeOldValue: true,
      attributeFilter: ['class', 'style', 'data-theme', 'data-selected', 'data-active', 'data-session-selected', 'data-session-checked', 'data-lifted', 'data-within', 'data-pressed', 'aria-selected', 'aria-checked', 'aria-pressed', 'disabled'] });
    const events = ['pointerover', 'pointerout', 'pointerdown', 'pointerup', 'focusin', 'focusout', 'transitionend', 'change'];
    for (const event of events) document.addEventListener(event, schedule, true);
    update();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      for (const event of events) document.removeEventListener(event, schedule, true);
      for (const node of document.querySelectorAll<HTMLElement>('[data-glass-halo-surface]')) {
        node.style.removeProperty('--glass-text-halo-color');
        node.removeAttribute('data-glass-halo-surface');
      }
    };
  }, [enabled]);
}
