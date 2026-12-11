import type { TranscriptReadingPosition, TranscriptScrollController, TranscriptScrollSnapshot } from '@/shared/types';

// Block anchors keep long Markdown messages stable when content above the visible paragraph changes.
const BLOCK_SELECTOR = '[data-transcript-block],p,pre,li,table,blockquote,h1,h2,h3,h4,h5,h6,img';
const STORAGE_PREFIX = 'cloudcli:transcript-reading:';

function readPosition(key: string): TranscriptReadingPosition | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(STORAGE_PREFIX + key) ?? 'null');
    return value && typeof value.isAtBottom === 'boolean' && Number.isFinite(value.offset)
      && (typeof value.messageId === 'string' || typeof value.rowKey === 'string') ? value : null;
  } catch { return null; }
}

/** Session state owns this controller; TranscriptScrollBoundary supplies pre-commit snapshots and layout notifications. */
export function createTranscriptScrollController(onReadingChange: (reading: boolean) => void): TranscriptScrollController {
  let container: HTMLDivElement | null = null;
  let viewKey = '';
  let active = false;
  let ready = false;
  let initialized = false;
  let following = true;
  let restoring: TranscriptReadingPosition | null = null;
  let position: TranscriptScrollSnapshot | null = null;
  let observedTop = 0;
  let observerRevision = 0;
  let observer: ResizeObserver | null = null;
  let rows: HTMLElement[] = [];
  const observed = new Set<Element>();
  const byId = new Map<string, HTMLElement>();
  const byKey = new Map<string, HTMLElement>();

  function save() {
    if (!viewKey || !position || restoring || !initialized) return;
    const { messageId, rowKey, blockIndex, offset, isAtBottom } = position;
    try { sessionStorage.setItem(STORAGE_PREFIX + viewKey, JSON.stringify({ messageId, rowKey, blockIndex, offset, isAtBottom })); } catch { /* Storage can be unavailable or full. */ }
  }

  function capture(): TranscriptScrollSnapshot | null {
    if (!container) return null;
    const viewportTop = container.getBoundingClientRect().top + container.clientTop;
    // Rows are ordered in flow; avoid measuring every historical row on each streaming commit or scroll.
    let low = 0; let high = rows.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (rows[mid].getBoundingClientRect().bottom <= viewportTop) low = mid + 1;
      else high = mid;
    }
    let row = rows[low];
    // A partially visible unmeasured placeholder is not content the user is reading.
    // Prefer an already mounted row in the viewport, so its neighbour's lazy mount cannot move that reading anchor.
    for (let index = low; index < rows.length; index++) {
      const candidate = rows[index];
      if (candidate.getBoundingClientRect().top >= viewportTop + container.clientHeight) break;
      if (candidate.dataset.rowMounted !== 'false') { row = candidate; break; }
    }
    const blocks = row ? Array.from(row.querySelectorAll<HTMLElement>(BLOCK_SELECTOR)) : [];
    const blockIndex = row && row.getBoundingClientRect().height > container.clientHeight
      ? blocks.findIndex(block => block.getBoundingClientRect().bottom > viewportTop) : -1;
    const anchor = blockIndex >= 0 ? blocks[blockIndex] : row;
    return {
      messageId: row ? (JSON.parse(row.dataset.messageIds ?? '[]') as string[])[0] ?? null : null,
      rowKey: row?.dataset.scrollKey ?? null,
      blockIndex: blockIndex >= 0 ? blockIndex : null,
      offset: anchor ? anchor.getBoundingClientRect().top - viewportTop : 0,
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

  function restore(anchor: TranscriptReadingPosition): boolean {
    if (!container) return false;
    const row = (anchor.messageId ? byId.get(anchor.messageId) : null) ?? (anchor.rowKey ? byKey.get(anchor.rowKey) : null);
    if (!row) return false;
    const block = anchor.blockIndex === null ? row : row.querySelectorAll<HTMLElement>(BLOCK_SELECTOR)[anchor.blockIndex] ?? row;
    const currentOffset = block.getBoundingClientRect().top - container.getBoundingClientRect().top - container.clientTop;
    writeTop(container.scrollTop + currentOffset - anchor.offset);
    return true;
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

  function reconcile(snapshot: TranscriptScrollSnapshot | null) {
    if (!container || !active || !ready || !rows.length) return;
    if (restoring) {
      following = restoring.isAtBottom;
      if (!following && !restore(restoring)) return;
      snapshot = { ...restoring, top: container.scrollTop, height: container.scrollHeight };
      restoring = null;
      initialized = true;
      onReadingChange(!following);
    }
    if (!initialized) { following = true; initialized = true; onReadingChange(false); }
    if (following) writeTop(Math.max(0, container.scrollHeight - container.clientHeight));
    else if (snapshot && !restore(snapshot)) {
      // A deleted/regrouped anchor has no stable node. Preserve geometry for this commit, then choose a new visible anchor.
      writeTop(snapshot.top + container.scrollHeight - snapshot.height);
      snapshot = null;
    }
    // Keep the same reader-selected anchor through later lazy mounts and image loads.
    // Recapturing here would select a newly prepended partial row above it and let that row grow beneath the anchor.
    position = !following && snapshot ? { ...snapshot, top: container.scrollTop, height: container.scrollHeight } : capture();
    observedTop = container.scrollTop;
  }

  function recordScroll(upwardGesture = false): boolean {
    if (!container || !active || !ready) return false;
    if (!initialized) {
      // Restoring deep history is interruptible: actual user movement takes ownership of the currently loaded page.
      if (!restoring || (!upwardGesture && Math.abs(container.scrollTop - observedTop) < 0.5)) return false;
      initialized = true;
    }
    const ownScroll = !upwardGesture && Math.abs(container.scrollTop - observedTop) < 0.5;
    if (ownScroll) return false;
    restoring = null;
    const maxTop = Math.max(0, container.scrollHeight - container.clientHeight);
    // Shrinking content can clamp an out-of-range top to the new bottom without any user input.
    // Preserve the prior policy for that layout change, including readers who had already stopped following.
    const clampedByLayout = position !== null && container.scrollHeight < position.height
      && observedTop > maxTop && Math.abs(container.scrollTop - maxTop) < 0.5;
    const movingUp = container.scrollTop < observedTop - 0.5;
    if (upwardGesture || (!clampedByLayout && movingUp)) following = false;
    else if (!clampedByLayout) following = maxTop - container.scrollTop < 50;
    position = capture(); observedTop = container.scrollTop;
    onReadingChange(!following); save();
    return true;
  }

  function disconnectObserver() { observerRevision++; observer?.disconnect(); observer = null; observed.clear(); }
  const onPageHide = () => save();
  let listening = false;
  const controller: TranscriptScrollController = {
    connect(nextContainer, nextKey, nextActive, nextReady) {
      if (container !== nextContainer || viewKey !== nextKey) {
        save(); disconnectObserver();
        container = nextContainer; viewKey = nextKey; observedTop = container.scrollTop;
        initialized = false; following = true; position = null;
        restoring = readPosition(viewKey);
        rows = []; byId.clear(); byKey.clear();
      }
      if (!listening) { window.addEventListener('pagehide', onPageHide); listening = true; }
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
    beforeCommit() {
      if (!active || !ready || !initialized || restoring) return null;
      if (container && Math.abs(container.scrollTop - observedTop) > 0.5) recordScroll();
      return position;
    },
    afterCommit(snapshot) { syncRows(); reconcile(snapshot ?? position); },
    disconnect() { save(); disconnectObserver(); active = false; window.removeEventListener('pagehide', onPageHide); listening = false; },
    userScroll: recordScroll,
    followBottom() {
      restoring = null; following = true; onReadingChange(false);
      reconcile(null); save();
    },
    navigateTo(element) {
      if (!container || !container.contains(element)) return;
      restoring = null; following = false; initialized = true;
      // Instant positioning avoids a smooth-scroll animation competing with subsequent image/Markdown layout.
      writeTop(container.scrollTop + element.getBoundingClientRect().top - container.getBoundingClientRect().top
        - (container.clientHeight - Math.min(element.getBoundingClientRect().height, container.clientHeight)) / 2);
      position = capture(); onReadingChange(true); save();
    },
    preserveReading() { following = false; position = capture(); onReadingChange(true); },
    isRestoring() { return restoring !== null; },
    restorationTarget() { return restoring; },
    finishUnavailableRestoration() { restoring = null; initialized = false; reconcile(null); save(); },
  };
  return controller;
}
