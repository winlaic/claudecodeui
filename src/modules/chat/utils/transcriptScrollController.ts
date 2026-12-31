import { captureTranscriptTextAnchor, readTranscriptAnchorRect } from '@/modules/chat/utils/transcriptTextAnchor';
import type { TranscriptReadingPosition, TranscriptScrollController, TranscriptScrollSnapshot } from '@/shared/types';
import { getScrollReadingBounds } from '@/shared/utils';

// Content blocks delimit character anchors and provide a fallback when text cannot be resolved.
const BLOCK_SELECTOR = '[data-transcript-block],p,pre,li,table,blockquote,h1,h2,h3,h4,h5,h6,img';
// Reading positions belong to this page only; reloads and other devices always start at the tail.
const readingPositions = new Map<string, TranscriptReadingPosition>();

/** Session state owns this controller; TranscriptScrollBoundary supplies pre-commit snapshots and layout notifications. */
export function createTranscriptScrollController(onReadingChange: (reading: boolean) => void): TranscriptScrollController {
  let container: HTMLDivElement | null = null;
  let viewKey = '';
  let active = false;
  let ready = false;
  let initialized = false;
  let following = true;
  const resumeListeners = new Set<(key: string) => void>();
  let restoring: TranscriptReadingPosition | null = null;
  let position: TranscriptScrollSnapshot | null = null;
  // Manual disclosures own their header position until the reader scrolls or explicitly resumes following.
  let disclosureAnchor: { element: HTMLElement; offset: number; collapsing: boolean } | null = null;
  // The active touch selects actual reading content and prevents a new partial row from taking its place.
  let touchPoint: { x: number; y: number } | null = null;
  // Native panning can report scroll before its coalesced touchmove coordinates arrive.
  let touchPanning = false;
  // The first delivered move aligns the anchor if native panning started before that input.
  let touchMoved = false;
  let observedTop = 0;
  let observerRevision = 0;
  let observer: ResizeObserver | null = null;
  let rows: HTMLElement[] = [];
  const observed = new Set<Element>();
  const byId = new Map<string, HTMLElement>();
  const byKey = new Map<string, HTMLElement>();

  function save() {
    if (!viewKey || !position || restoring || !initialized) return;
    const { messageId, rowKey, blockIndex, textOffset, offset, isAtBottom } = position;
    readingPositions.set(viewKey, { messageId, rowKey, blockIndex, textOffset, offset, isAtBottom });
  }

  function liveTouchPoint() {
    if (!touchPoint || !container) return null;
    const rect = container.getBoundingClientRect();
    const { topInset, height } = getScrollReadingBounds(container);
    return touchPoint.x >= rect.left && touchPoint.x < rect.right
      && touchPoint.y >= rect.top + container.clientTop + topInset
      && touchPoint.y < rect.top + container.clientTop + topInset + height ? touchPoint : null;
  }

  function expectedOffset(offset: number, touch?: TranscriptScrollSnapshot['touch']) {
    const point = liveTouchPoint();
    if (!point || !touch || !container) return offset;
    return offset + touch.viewportTop - container.getBoundingClientRect().top - container.clientTop;
  }

  function capture(): TranscriptScrollSnapshot | null {
    if (!container) return null;
    const viewportTop = container.getBoundingClientRect().top + container.clientTop;
    const { topInset, height } = getScrollReadingBounds(container);
    const readingTop = viewportTop + topInset;
    const viewportBottom = readingTop + height;
    const point = liveTouchPoint();
    const readingY = point?.y ?? readingTop;
    // Rows are ordered in flow; avoid measuring every historical row on each streaming commit or scroll.
    let low = 0; let high = rows.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (rows[mid].getBoundingClientRect().bottom <= readingY) low = mid + 1;
      else high = mid;
    }
    let row = rows[low];
    // Prefer mounted message content: prepending can merge a tool row into a shorter group.
    // An active touch keeps its own row; without a visible content row, retain the first mounted fallback.
    let mountedRow: HTMLElement | undefined;
    for (let index = low; index < rows.length; index++) {
      const candidate = rows[index];
      if (candidate.getBoundingClientRect().top >= viewportBottom) break;
      if (candidate.dataset.rowMounted === 'false') continue;
      mountedRow ??= candidate;
      if (point || candidate.dataset.readingContent === 'true') { mountedRow = candidate; break; }
    }
    row = mountedRow ?? row;
    const blocks = row ? Array.from(row.querySelectorAll<HTMLElement>(BLOCK_SELECTOR)) : [];
    // Grouped headers can disappear even in a short message. Preserve its visible body rather than the row origin.
    const blockIndex = blocks.findIndex(block => {
      const rect = block.getBoundingClientRect();
      return rect.bottom > rect.top && rect.bottom > readingY && rect.top < viewportBottom;
    });
    const anchor = blockIndex >= 0 ? blocks[blockIndex] : row;
    let textAnchor = row && point ? captureTranscriptTextAnchor(row, point.x, point.y, BLOCK_SELECTOR) : null;
    if (row && anchor && !point && !following) {
      // Wheel input and long momentum runs select visible text too, after the previously grabbed character leaves the viewport.
      const rect = anchor.getBoundingClientRect();
      const viewport = container.getBoundingClientRect();
      const left = Math.max(rect.left, viewport.left + container.clientLeft);
      const right = Math.min(rect.right, viewport.right);
      const top = Math.max(rect.top, readingTop); const bottom = Math.min(rect.bottom, viewportBottom);
      if (right > left && bottom > top) {
        const style = getComputedStyle(anchor);
        const lineHeight = Number.parseFloat(style.lineHeight) || Number.parseFloat(style.fontSize) || bottom - top;
        textAnchor = captureTranscriptTextAnchor(row, (left + right) / 2, top + Math.min(lineHeight / 2, (bottom - top) / 2), BLOCK_SELECTOR);
        if (textAnchor && (textAnchor.rect.bottom <= readingTop || textAnchor.rect.top >= viewportBottom)) textAnchor = null;
      }
    }
    return {
      messageId: row ? (JSON.parse(row.dataset.messageIds ?? '[]') as string[])[0] ?? null : null,
      rowKey: row?.dataset.scrollKey ?? null,
      blockIndex: textAnchor ? textAnchor.blockIndex : blockIndex >= 0 ? blockIndex : null,
      ...(textAnchor ? { textOffset: textAnchor.textOffset } : {}),
      ...(point ? { touch: { ...point, viewportTop } } : {}),
      offset: textAnchor ? textAnchor.rect.top - viewportTop : anchor ? anchor.getBoundingClientRect().top - viewportTop : 0,
      isAtBottom: following,
      top: container.scrollTop,
      height: container.scrollHeight,
    };
  }

  function writeTop(top: number) {
    if (!container || Math.abs(container.scrollTop - top) < 0.5) return;
    container.scrollTop = top;
    observedTop = container.scrollTop;
  }

  function resolveRow(anchor: TranscriptReadingPosition) {
    return (anchor.messageId ? byId.get(anchor.messageId) : null) ?? (anchor.rowKey ? byKey.get(anchor.rowKey) : null);
  }

  function restore(anchor: TranscriptReadingPosition, touch?: TranscriptScrollSnapshot['touch']): number | null {
    if (!container) return null;
    const row = resolveRow(anchor);
    if (!row) return null;
    const currentOffset = readTranscriptAnchorRect(row, anchor, BLOCK_SELECTOR).top - container.getBoundingClientRect().top - container.clientTop;
    const offset = expectedOffset(anchor.offset, touch);
    const targetTop = container.scrollTop + currentOffset - offset;
    writeTop(targetTop);
    // At either scroll boundary, retain the achieved offset so later history cannot replay an unreachable position.
    return offset + targetTop - container.scrollTop;
  }

  function syncRows() {
    if (!container) return;
    rows = Array.from(container.querySelectorAll<HTMLElement>('[data-message-ids]'));
    byId.clear(); byKey.clear();
    for (const row of rows) {
      for (const id of JSON.parse(row.dataset.messageIds ?? '[]') as string[]) byId.set(id, row);
      if (row.dataset.scrollKey) byKey.set(row.dataset.scrollKey, row);
    }
    // The membership set describes actual observations; a hidden view has no observer yet.
    if (!observer) return;
    const targets = new Set<Element>([container, ...Array.from(container.children), ...rows]);
    for (const element of observed) if (!targets.has(element)) { observer?.unobserve(element); observed.delete(element); }
    for (const element of targets) if (!observed.has(element)) { observer?.observe(element); observed.add(element); }
  }

  function resumeFollowing() {
    const resumed = !following && active && ready && initialized && !restoring;
    following = true;
    if (resumed) resumeListeners.forEach(listener => listener(viewKey));
  }

  function reconcile(snapshot: TranscriptScrollSnapshot | null) {
    if (!container || !active || !ready || !rows.length) return;
    if (restoring) {
      // A placeholder has no paragraphs or characters yet; keep restoration pending until its content mounts.
      if (!restoring.isAtBottom && resolveRow(restoring)?.dataset.rowMounted === 'false') return;
      following = restoring.isAtBottom;
      const offset = following ? restoring.offset : restore(restoring);
      if (offset === null) return;
      snapshot = { ...restoring, offset, top: container.scrollTop, height: container.scrollHeight };
      restoring = null;
      container.removeAttribute('data-scroll-restoring');
      initialized = true;
      onReadingChange(!following);
    }
    if (!initialized) { following = true; initialized = true; onReadingChange(false); }
    let offset = snapshot ? expectedOffset(snapshot.offset, snapshot.touch) : 0;
    if (disclosureAnchor && container.contains(disclosureAnchor.element)) {
      writeTop(container.scrollTop + disclosureAnchor.element.getBoundingClientRect().top
        - container.getBoundingClientRect().top - disclosureAnchor.offset);
      if (disclosureAnchor.collapsing && container.scrollHeight - container.clientHeight - container.scrollTop <= 1) {
        disclosureAnchor = null; resumeFollowing(); onReadingChange(false);
      }
      position = capture(); observedTop = container.scrollTop;
      return;
    }
    disclosureAnchor = null;
    if (following) writeTop(Math.max(0, container.scrollHeight - container.clientHeight));
    else if (snapshot) {
      const restoredOffset = restore(snapshot, snapshot.touch);
      if (restoredOffset === null) {
        // A deleted/regrouped anchor has no stable node. Preserve geometry for this commit, then choose a new visible anchor.
        writeTop(snapshot.top + container.scrollHeight - snapshot.height);
        snapshot = null;
      } else offset = restoredOffset;
    }
    // Keep the same reader-selected anchor through later lazy mounts and image loads.
    // Recapturing here would select a newly prepended partial row above it and let that row grow beneath the anchor.
    const point = liveTouchPoint();
    position = !following && snapshot ? { ...snapshot, offset,
      touch: point ? { ...point, viewportTop: container.getBoundingClientRect().top + container.clientTop } : undefined,
      top: container.scrollTop, height: container.scrollHeight } : capture();
    observedTop = container.scrollTop;
  }

  function recordScroll(upwardGesture = false): boolean {
    if (!container || !active || !ready) return false;
    if (!initialized) {
      // Mounting/replacing rows emits native scrolls too; only explicit input may cancel pending restoration.
      if (!restoring || !upwardGesture) return false;
      initialized = true;
    }
    const maxTop = Math.max(0, container.scrollHeight - container.clientHeight);
    const atBottom = maxTop - container.scrollTop <= 1;
    const ownScroll = !upwardGesture && Math.abs(container.scrollTop - observedTop) < 0.5;
    // Layout/anchor compensation may reach the bottom before its scroll event.
    // That event must still resume following even when its position was already recorded.
    if (ownScroll && (disclosureAnchor || following || !atBottom)) return false;
    disclosureAnchor = null;
    restoring = null;
    container.removeAttribute('data-scroll-restoring');
    // Shorter content or a taller viewport can clamp an out-of-range top to the new bottom without user input.
    // A clamp is not an upward gesture; reaching the bottom resumes following.
    const clampedByLayout = position !== null && observedTop > maxTop && Math.abs(container.scrollTop - maxTop) < 0.5;
    const movingUp = container.scrollTop < observedTop - 0.5;
    if (upwardGesture && maxTop > 0) following = false;
    else if (atBottom) resumeFollowing();
    else if (!clampedByLayout && movingUp) following = false;
    const viewportTop = container.getBoundingClientRect().top + container.clientTop;
    const point = liveTouchPoint();
    const nextOffset = position ? position.offset + observedTop - container.scrollTop
      + (position.touch?.viewportTop ?? viewportTop) - viewportTop : 0;
    const row = position?.textOffset !== undefined ? resolveRow(position) : null;
    const glyphHeight = row && position && row.dataset.rowMounted !== 'false'
      ? readTranscriptAnchorRect(row, position, BLOCK_SELECTOR).height : 0;
    // Release ends touch ownership; native momentum carries the identity of still-visible reading text forward.
    const { topInset, height } = getScrollReadingBounds(container);
    const keepsVisibleCharacter = glyphHeight > 0 && nextOffset + glyphHeight > topInset && nextOffset < topInset + height;
    if (position && !clampedByLayout && ((point && touchPanning) || keepsVisibleCharacter)) {
      position = { ...position, isAtBottom: following, offset: nextOffset,
        touch: point ? { ...point, viewportTop } : undefined, top: container.scrollTop, height: container.scrollHeight };
    } else {
      position = capture();
    }
    if (touchPoint && Math.abs(container.scrollTop - observedTop) >= 0.5) touchPanning = true;
    observedTop = container.scrollTop;
    onReadingChange(!following); save();
    return true;
  }

  function disconnectObserver() { observerRevision++; observer?.disconnect(); observer = null; observed.clear(); }
  const controller: TranscriptScrollController = {
    connect(nextContainer, nextKey, nextActive, nextReady) {
      if (container !== nextContainer || viewKey !== nextKey) {
        save(); disconnectObserver();
        container = nextContainer; viewKey = nextKey; observedTop = container.scrollTop;
        initialized = false; following = true; position = null; touchPoint = null;
        disclosureAnchor = null;
        restoring = readingPositions.get(viewKey) ?? null;
        // Missing history must be positioned before it becomes visible, rather than flashing the previous viewport.
        container.toggleAttribute('data-scroll-restoring', Boolean(restoring && !restoring.isAtBottom));
        rows = []; byId.clear(); byKey.clear();
      }
      active = nextActive; ready = nextReady;
      if (!active) { save(); disconnectObserver(); return; }
      if (!observer && typeof ResizeObserver !== 'undefined') {
        const revision = ++observerRevision;
        observer = new ResizeObserver(() => {
          if (!active || revision !== observerRevision || !container || !ready) return;
          // A wheel/touch scroll may precede its native scroll event. Never restore an obsolete viewport over that input.
          if (initialized && Math.abs(container.scrollTop - observedTop) > 0.5) recordScroll();
          reconcile(position);
        });
      }
    },
    beforeCommit(leavingView = false) {
      if (!active || !ready || !initialized || restoring) return null;
      if (container && Math.abs(container.scrollTop - observedTop) > 0.5) recordScroll();
      const point = liveTouchPoint();
      // A lazy placeholder selected during scrolling may now be real text; remember what is actually visible when leaving.
      if (leavingView || (point && !touchPanning && (position?.touch?.x !== point.x || position?.touch?.y !== point.y))) position = capture();
      return position;
    },
    afterCommit(snapshot, key) {
      if (key !== undefined && key !== viewKey) return;
      syncRows();
      // Lazy-row commits can precede the native scroll event, just like ResizeObserver callbacks.
      if (key !== undefined && initialized && container && Math.abs(container.scrollTop - observedTop) > 0.5) recordScroll();
      reconcile(snapshot ?? position);
    },
    disconnect() { save(); disconnectObserver(); active = false; touchPoint = null; },
    userScroll: recordScroll,
    touchInput(input) {
      if (input.phase === 'end') { touchPoint = null; return; }
      if (input.phase === 'move' && !touchPoint) return;
      const previousPoint = touchPoint;
      touchPoint = { x: input.x, y: input.y };
      if (input.phase === 'start') {
        touchPanning = false; touchMoved = false;
        if (active && ready && initialized) position = capture();
      } else if (container && active && ready && initialized) {
        const firstMoveAfterPan = !touchMoved && touchPanning;
        touchMoved = true;
        const maxTop = Math.max(0, container.scrollHeight - container.clientHeight);
        const atBoundary = previousPoint && ((input.y > previousPoint.y && container.scrollTop <= 0)
          || (input.y < previousPoint.y && container.scrollTop >= maxTop));
        // At a native boundary the content stays put while the finger moves over it; choose the currently touched text.
        if (firstMoveAfterPan || atBoundary) position = capture();
      }
    },
    isFollowing() { return active && ready && initialized && !restoring && following; },
    onResumeFollowing(listener) {
      resumeListeners.add(listener);
      return () => { resumeListeners.delete(listener); };
    },
    followBottom() {
      disclosureAnchor = null;
      resumeFollowing(); restoring = null; onReadingChange(false);
      container?.removeAttribute('data-scroll-restoring');
      reconcile(null); save();
    },
    navigateTo(element) {
      disclosureAnchor = null;
      if (!container || !container.contains(element)) return;
      restoring = null; following = false; initialized = true;
      container.removeAttribute('data-scroll-restoring');
      // Instant positioning avoids a smooth-scroll animation competing with subsequent image/Markdown layout.
      const { topInset, height: readingHeight } = getScrollReadingBounds(container);
      writeTop(container.scrollTop + element.getBoundingClientRect().top - container.getBoundingClientRect().top
        - container.clientTop - topInset - (readingHeight - Math.min(element.getBoundingClientRect().height, readingHeight)) / 2);
      position = capture(); onReadingChange(true); save();
    },
    preserveReading() {
      disclosureAnchor = null;
      following = false;
      // History can start from a scroll event before its touchmove arrives; keep the gesture's known text anchor.
      position = touchPanning && position ? { ...position, isAtBottom: false } : capture();
      onReadingChange(true);
    },
    preserveDisclosure(header, collapsing) {
      if (!container || !container.contains(header) || !active || !ready) return;
      restoring = null; following = false;
      disclosureAnchor = { element: header, offset: header.getBoundingClientRect().top - container.getBoundingClientRect().top, collapsing };
      position = capture(); observedTop = container.scrollTop; onReadingChange(true);
    },
    isRestoring() { return restoring !== null; },
    restorationTarget(key = viewKey) { return key === viewKey ? restoring : readingPositions.get(key) ?? null; },
    finishUnavailableRestoration() { restoring = null; container?.removeAttribute('data-scroll-restoring'); initialized = false; reconcile(null); save(); },
  };
  return controller;
}
