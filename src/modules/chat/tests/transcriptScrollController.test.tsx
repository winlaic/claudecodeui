import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { createTranscriptScrollController as CreateTranscriptScrollController } from '@/modules/chat/utils/transcriptScrollController';

let createTranscriptScrollController: typeof CreateTranscriptScrollController;

const resizeCallbacks: ResizeObserverCallback[] = [];
const observedElements: Element[][] = [];
beforeEach(async () => {
  vi.resetModules();
  ({ createTranscriptScrollController } = await import('@/modules/chat/utils/transcriptScrollController'));
  sessionStorage.clear();
  vi.stubGlobal('ResizeObserver', class {
    targets: Element[] = [];
    constructor(callback: ResizeObserverCallback) { resizeCallbacks.push(callback); observedElements.push(this.targets); }
    observe(element: Element) { this.targets.push(element); } unobserve() {} disconnect() {}
  });
});
afterEach(() => { resizeCallbacks.length = 0; observedElements.length = 0; vi.unstubAllGlobals(); });

function transcript() {
  const container = document.createElement('div');
  let top = 0; let height = 2500; let viewportHeight = 500;
  const writes: number[] = [];
  Object.defineProperties(container, {
    scrollTop: { get: () => top, set: (value: number) => { top = Math.max(0, Math.min(value, height - viewportHeight)); writes.push(top); } },
    scrollHeight: { get: () => height }, clientHeight: { get: () => viewportHeight },
  });
  container.getBoundingClientRect = () => ({ top: 0, bottom: viewportHeight, height: viewportHeight, left: 0, right: 300, width: 300 } as DOMRect);
  const addRow = (id: string, y: number, h = 200) => {
    const row = document.createElement('div'); row.dataset.messageIds = JSON.stringify([id]); row.dataset.scrollKey = id;
    let offset = y;
    row.getBoundingClientRect = () => ({ top: offset - top, bottom: offset - top + h, height: h } as DOMRect);
    container.appendChild(row);
    return { row, move: (delta: number) => { offset += delta; } };
  };
  const a = addRow('a', 0); const b = addRow('b', 200);
  const changed = vi.fn(); const controller = createTranscriptScrollController(changed);
  controller.connect(container, 'project:session-a', true, true); controller.afterCommit(null);
  const read = (nextTop = 220) => { container.scrollTop = nextTop; controller.userScroll(); writes.length = 0; };
  const resize = () => resizeCallbacks.at(-1)!([], {} as ResizeObserver);
  const resizeViewport = (nextHeight: number) => { viewportHeight = nextHeight; top = Math.min(top, Math.max(0, height - viewportHeight)); };
  return { container, controller, changed, a, b, read, resize, resizeViewport, writes, addRow, grow: (delta: number) => { height += delta; } };
}

it('reports a return to following once, excluding layout, reattachment and session restoration', () => {
  const { controller, container, read, resize } = transcript();
  const resumed = vi.fn();
  const unsubscribe = controller.onResumeFollowing(resumed);
  controller.followBottom();
  resize();
  expect(resumed).not.toHaveBeenCalled();
  read();
  expect(controller.isFollowing()).toBe(false);
  controller.followBottom();
  controller.followBottom();
  expect(resumed).toHaveBeenCalledExactlyOnceWith('project:session-a');
  read();
  controller.connect(container, 'project:session-b', true, true);
  controller.afterCommit(null);
  expect(controller.isFollowing()).toBe(true);
  controller.connect(container, 'project:session-a', true, true);
  controller.afterCommit(null);
  expect(resumed).toHaveBeenCalledTimes(1);
  read(2000);
  expect(resumed).toHaveBeenCalledTimes(2);
  unsubscribe();
  read();
  controller.followBottom();
  expect(resumed).toHaveBeenCalledTimes(2);
});

it('holds a clicked disclosure header through expansion, async layout and collapse at the tail', () => {
  const view = transcript();
  const header = view.addRow('tool', 2300, 32).row;
  view.controller.afterCommit(null);
  const originalTop = header.getBoundingClientRect().top;
  try {
    view.controller.preserveDisclosure(header, false);
    const snapshot = view.controller.beforeCommit();
    view.grow(600); view.controller.afterCommit(snapshot);
    expect(header.getBoundingClientRect().top).toBe(originalTop);
    view.controller.userScroll(); // A layout-generated event must not resume tail following.
    view.grow(200); view.resize();
    expect(header.getBoundingClientRect().top).toBe(originalTop);
    view.controller.preserveDisclosure(header, true);
    view.grow(-800); view.resize();
    expect(header.getBoundingClientRect().top).toBe(originalTop);
    expect(view.controller.beforeCommit()?.isAtBottom).toBe(true);
    expect(view.changed).toHaveBeenLastCalledWith(false);
    view.grow(100); view.resize();
    expect(view.container.scrollTop).toBe(2100);
  } finally { view.controller.disconnect(); }
});

it('lets manual scrolling take ownership after expanding a disclosure', () => {
  const view = transcript();
  const tool = view.addRow('tool', 2300, 32);
  const header = tool.row;
  view.container.insertBefore(view.addRow('reading', 1800, 400).row, header);
  view.controller.afterCommit(null);
  try {
    view.controller.preserveDisclosure(header, false);
    view.grow(500); view.resize();
    view.read(1900);
    tool.move(100); view.grow(100); view.resize();
    expect(view.container.scrollTop).toBe(1900); // The old header anchor no longer controls the viewport.
    view.read(2600);
    view.grow(100); view.resize();
    expect(view.container.scrollTop).toBe(2700);
  } finally { view.controller.disconnect(); }
});

it('does not resume following when closing a disclosure above the tail', () => {
  const view = transcript(); const header = view.addRow('tool', 400, 32).row;
  view.controller.afterCommit(null); view.read(300);
  try {
    view.controller.preserveDisclosure(header, false);
    view.grow(500); view.resize();
    view.controller.preserveDisclosure(header, true);
    view.grow(-500); view.resize();
    expect(view.controller.beforeCommit()?.isAtBottom).toBe(false);
    expect(view.changed).toHaveBeenLastCalledWith(true);
    view.grow(100); view.resize();
    expect(view.container.scrollTop).toBe(300);
  } finally { view.controller.disconnect(); }
});

it('does not reveal a restored placeholder before its message content is mounted', () => {
  const view = transcript(); view.read(220);
  view.controller.connect(view.container, 'project:unseen', true, true); view.controller.afterCommit(null);
  view.b.row.dataset.rowMounted = 'false';
  view.controller.connect(view.container, 'project:session-a', true, true); view.controller.afterCommit(null);
  try {
    expect(view.controller.isRestoring()).toBe(true);
    expect(view.container.hasAttribute('data-scroll-restoring')).toBe(true);
    view.b.row.dataset.rowMounted = 'true'; view.controller.afterCommit(null);
    expect(view.controller.isRestoring()).toBe(false);
    expect(view.container.hasAttribute('data-scroll-restoring')).toBe(false);
    expect(view.container.scrollTop).toBe(220);
  } finally { view.controller.disconnect(); }
});

it('stays following when an upward gesture cannot move a fully visible conversation', () => {
  const view = transcript(); view.resizeViewport(3000); view.resize();
  try {
    view.controller.userScroll(true);
    expect(view.changed).toHaveBeenLastCalledWith(false);
    expect(view.controller.beforeCommit()?.isAtBottom).toBe(true);
    view.grow(800); view.resize();
    expect(view.container.scrollTop).toBe(300);
  } finally { view.controller.disconnect(); }
});

it('reenters following when a bottom scroll event has no remaining distance after viewport clamping', () => {
  const view = transcript(); view.addRow('tail', 1800, 600); view.controller.afterCommit(null);
  try {
    view.read(1920); view.resizeViewport(600); view.resize();
    view.controller.userScroll();
    expect(view.changed).toHaveBeenLastCalledWith(false);
    expect(view.controller.beforeCommit()?.isAtBottom).toBe(true);
    view.grow(320); view.resize();
    expect(view.container.scrollTop).toBe(2220);
  } finally { view.controller.disconnect(); }
});

it('a scroll event at the recorded bottom resumes following after anchor compensation', () => {
  const view = transcript(); const tail = view.addRow('tail', 1800, 600);
  view.controller.afterCommit(null); view.read(1850);
  try {
    tail.move(100); view.grow(-100); view.resize();
    expect(view.container.scrollTop).toBe(1900);
    expect(view.controller.beforeCommit()?.isAtBottom).toBe(false);
    // The browser delivers this event after writeTop has recorded the achieved position.
    view.controller.userScroll();
    expect(view.changed).toHaveBeenLastCalledWith(false);
    expect(view.controller.beforeCommit()?.isAtBottom).toBe(true);
    view.grow(200); view.resize();
    expect(view.container.scrollTop).toBe(2100);
  } finally { view.controller.disconnect(); }
});

it('preserves a negative anchor offset through prepend before painting, and through later async growth', () => {
  const view = transcript(); view.read();
  const snapshot = view.controller.beforeCommit();
  expect(snapshot?.messageId).toBe('b'); expect(snapshot?.offset).toBe(-20);
  view.a.move(1000); view.b.move(1000); view.grow(1000);
  view.controller.afterCommit(snapshot);
  expect(view.container.scrollTop).toBe(1220);
  view.a.move(320); view.b.move(320); view.grow(320); view.resize();
  expect(view.container.scrollTop).toBe(1540);
  const writes = view.writes.length; view.resize();
  expect(view.writes).toHaveLength(writes); // No resize → scroll feedback loop.
  view.controller.disconnect();
});

it('captures scrolling performed during a slow request, instead of restoring request-start geometry', () => {
  const view = transcript(); view.read(20); view.controller.preserveReading();
  view.read(240); const snapshot = view.controller.beforeCommit();
  view.a.move(500); view.b.move(500); view.grow(500); view.controller.afterCommit(snapshot);
  expect(view.container.scrollTop).toBe(740);
  view.controller.disconnect();
});

it('reveals navigation targets above a bottom overlay without changing tail-following distance', () => {
  const view = transcript();
  view.container.style.scrollPaddingBottom = '250px';
  // CSS geometry is read from a mounted viewport; jsdom caches computed styles of detached nodes.
  document.body.append(view.container);
  const target = view.addRow('navigation-target', 1000, 100);
  try {
    view.controller.afterCommit(null);
    expect(view.container.scrollTop).toBe(2000);
    view.controller.navigateTo(target.row);
    expect(target.row.getBoundingClientRect().bottom).toBeLessThanOrEqual(250);
    expect(target.row.getBoundingClientRect().top).toBe(75);
    view.controller.followBottom();
    expect(view.container.scrollTop).toBe(2000);
  } finally { view.controller.disconnect(); view.container.remove(); }
});

it('excludes header-obscured rows from anchors and reveals targets between both overlays', () => {
  const view = transcript();
  view.container.style.scrollPaddingTop = '100px';
  view.container.style.scrollPaddingBottom = '250px';
  document.body.append(view.container);
  try {
    view.read(120);
    const snapshot = view.controller.beforeCommit();
    // Row a ends at 80px, entirely behind the header; row b remains visible below it.
    expect(snapshot?.messageId).toBe('b');
    expect(snapshot?.offset).toBe(80);
    view.a.move(300); view.b.move(300); view.grow(300);
    view.controller.afterCommit(snapshot);
    expect(view.container.scrollTop).toBe(420);
    const target = view.addRow('navigation-target', 1000, 100);
    view.controller.afterCommit(null);
    view.controller.navigateTo(target.row);
    expect(target.row.getBoundingClientRect().top).toBe(125);
    expect(target.row.getBoundingClientRect().bottom).toBe(225);
    view.controller.followBottom();
    expect(view.container.scrollTop).toBe(2300);
  } finally { view.controller.disconnect(); view.container.remove(); }
});

it('follows streaming dimensions only at the bottom and respects input before the native scroll event', () => {
  const view = transcript();
  view.grow(150); view.resize(); expect(view.container.scrollTop).toBe(2150);
  view.container.scrollTop = 220; // Touch/wheel has moved the viewport; scroll event is not dispatched yet.
  view.grow(150); view.resize(); expect(view.container.scrollTop).toBe(220);
  view.controller.followBottom(); expect(view.container.scrollTop).toBe(2300);
  view.controller.disconnect();
});

it('resolves a stable ID after a background refresh recreates its DOM node', () => {
  const view = transcript(); view.read(); const snapshot = view.controller.beforeCommit();
  view.b.row.remove(); view.addRow('b', 700); view.grow(500);
  view.controller.afterCommit(snapshot); expect(view.container.scrollTop).toBe(720);
  view.controller.disconnect();
});

it('isolates conversations and queued resize callbacks while restoring an in-memory reading anchor', async () => {
  const view = transcript(); view.read();
  const callbackA = resizeCallbacks.at(-1)!;
  view.controller.connect(view.container, 'project:session-b', true, true); view.controller.afterCommit(null);
  expect(view.container.scrollTop).toBe(2000);
  view.writes.length = 0; callbackA([], {} as ResizeObserver); expect(view.writes).toHaveLength(0);
  view.controller.connect(view.container, 'project:session-a', true, true); view.controller.afterCommit(null);
  expect(view.container.scrollTop).toBe(220);
  view.controller.disconnect();
  const restored = createTranscriptScrollController(() => {});
  restored.connect(view.container, 'project:session-a', true, true); restored.afterCommit(null);
  expect(view.container.scrollTop).toBe(220); restored.disconnect();
  expect(sessionStorage.length).toBe(0);
  vi.resetModules(); // A page reload creates a fresh JS module, with no remembered position.
  const { createTranscriptScrollController: createAfterReload } = await import('@/modules/chat/utils/transcriptScrollController');
  const fresh = createAfterReload(() => {});
  fresh.connect(view.container, 'project:session-a', true, true); fresh.afterCommit(null);
  expect(view.container.scrollTop).toBe(2000);
  expect(fresh.beforeCommit()?.isAtBottom).toBe(true); fresh.disconnect();
});

function leaveReadingTargetUnloaded() {
  const view = transcript(); view.a.row.remove();
  const older = view.addRow('older', 100, 100);
  view.container.prepend(older.row); view.controller.afterCommit(null); view.read(115);
  view.controller.connect(view.container, 'project:session-b', true, true); view.controller.afterCommit(null);
  older.row.remove();
  view.controller.connect(view.container, 'project:session-a', true, true); view.controller.afterCommit(null);
  return view;
}

it('keeps an unloaded restoration target pending until history reaches its message', () => {
  const view = leaveReadingTargetUnloaded(); expect(view.controller.isRestoring()).toBe(true);
  view.addRow('older', 100); view.controller.afterCommit(null);
  expect(view.controller.isRestoring()).toBe(false); expect(view.container.scrollTop).toBe(115);
  view.controller.disconnect();
});

it('ignores layout effects from rows belonging to a previous conversation', () => {
  const view = transcript(); view.read(220);
  try {
    view.controller.connect(view.container, 'project:session-b', true, true); view.controller.afterCommit(null);
    expect(view.controller.restorationTarget('project:session-a')?.messageId).toBe('b');
    view.writes.length = 0;
    view.grow(100); view.controller.afterCommit(null, 'project:session-a');
    expect(view.writes).toEqual([]);
    view.controller.afterCommit(null, 'project:session-b');
    expect(view.container.scrollTop).toBe(2100);
  } finally { view.controller.disconnect(); }
});

it('a lazy-row commit does not override user scrolling before the native event arrives', () => {
  const view = transcript();
  try {
    view.container.scrollTop = 0;
    view.controller.afterCommit(null, 'project:session-a');
    expect(view.container.scrollTop).toBe(0);
    expect(view.controller.beforeCommit()?.isAtBottom).toBe(false);
  } finally { view.controller.disconnect(); }
});

it('remembers currently visible content instead of the placeholder picked during an earlier scroll', () => {
  const view = transcript();
  view.a.row.dataset.rowMounted = 'false'; view.b.row.dataset.readingContent = 'true';
  view.read(100);
  expect(view.controller.beforeCommit()?.messageId).toBe('b');
  view.a.row.dataset.rowMounted = 'true'; view.a.row.dataset.readingContent = 'true';
  try {
    expect(view.controller.beforeCommit(true)?.messageId).toBe('a');
    view.controller.connect(view.container, 'project:session-b', true, true); view.controller.afterCommit(null);
    expect(view.controller.restorationTarget('project:session-a')?.messageId).toBe('a');
  } finally { view.controller.disconnect(); }
});

it('keeps the original reader-selected row when a newly prepended partial row becomes visible above it', () => {
  const view = transcript(); view.a.row.remove(); view.controller.afterCommit(null); view.read(148);
  const snapshot = view.controller.beforeCommit(); expect(snapshot?.messageId).toBe('b');
  const older = view.addRow('older', 1000, 200); view.container.prepend(older.row);
  view.b.move(1000); view.grow(1000); view.controller.afterCommit(snapshot);
  expect(view.container.scrollTop).toBe(1148);
  view.controller.userScroll(); view.controller.userScroll(); // Repeated layout scroll events are not new user input.
  // The older row's top stays fixed as its contents expand; the original row moves downward.
  view.b.move(320); view.grow(320); view.resize(); expect(view.container.scrollTop).toBe(1468);
  expect(view.controller.beforeCommit()?.messageId).toBe('b'); view.controller.disconnect();
});

it('anchors a visible paragraph inside a message taller than the viewport', () => {
  const view = transcript(); view.a.row.remove(); view.b.row.remove();
  const long = view.addRow('long', 200, 1200);
  const paragraphs = Array.from({ length: 5 }, (_, index) => {
    const p = document.createElement('p'); let y = 200 + index * 200;
    p.getBoundingClientRect = () => ({ top: y - view.container.scrollTop, bottom: y - view.container.scrollTop + 200 } as DOMRect);
    long.row.appendChild(p); return { move: (delta: number) => { y += delta; } };
  });
  view.controller.afterCommit(null); view.read(650);
  const snapshot = view.controller.beforeCommit(); expect(snapshot?.blockIndex).toBe(2); expect(snapshot?.offset).toBe(-50);
  for (const paragraph of paragraphs.slice(1)) paragraph.move(100);
  view.grow(100); view.resize(); expect(view.container.scrollTop).toBe(750); view.controller.disconnect();
});

it('keeps readable text in place when the preceding tool row merges into a shorter group', () => {
  const view = transcript(); view.a.row.remove(); view.b.row.remove();
  const tool = view.addRow('tool', 0, 92.5);
  const reply = view.addRow('reply', 108.5, 151); reply.row.dataset.readingContent = 'true';
  const paragraph = document.createElement('p'); let paragraphTop = 112.5;
  paragraph.getBoundingClientRect = () => ({ top: paragraphTop - view.container.scrollTop,
    bottom: paragraphTop - view.container.scrollTop + 100, height: 100 } as DOMRect);
  reply.row.appendChild(paragraph);
  view.controller.afterCommit(null); view.read(0);
  const snapshot = view.controller.beforeCommit();
  tool.row.remove();
  const group = view.addRow('group', 1000, 32); group.row.dataset.messageIds = JSON.stringify(['older-tool', 'tool']);
  view.container.prepend(group.row);
  reply.move(939.5); paragraphTop += 939.5; view.grow(939.5);
  view.controller.afterCommit(snapshot);
  expect(paragraph.getBoundingClientRect().top).toBe(112.5);
  expect(view.container.scrollTop).toBe(939.5);
  view.controller.disconnect();
});

it('preserves the visible paragraph when a short message loses its grouped header', () => {
  const view = transcript(); view.a.row.remove(); view.b.row.remove();
  const reply = view.addRow('reply', 200, 200); reply.row.dataset.readingContent = 'true';
  const paragraph = document.createElement('p'); let paragraphTop = 240;
  paragraph.getBoundingClientRect = () => ({ top: paragraphTop - view.container.scrollTop,
    bottom: paragraphTop - view.container.scrollTop + 100, height: 100 } as DOMRect);
  reply.row.appendChild(paragraph);
  view.controller.afterCommit(null); view.read(250);
  const snapshot = view.controller.beforeCommit();
  paragraphTop -= 40; view.grow(-40); view.controller.afterCommit(snapshot);
  expect(paragraph.getBoundingClientRect().top).toBe(-10);
  expect(view.container.scrollTop).toBe(210);
  view.controller.disconnect();
});

it('lets user movement cancel pending deep-history restoration', () => {
  const view = leaveReadingTargetUnloaded(); expect(view.controller.isRestoring()).toBe(true);
  view.container.scrollTop = 220; view.controller.userScroll(true);
  expect(view.controller.isRestoring()).toBe(false);
  const snapshot = view.controller.beforeCommit(); view.b.move(500); view.grow(500); view.controller.afterCommit(snapshot);
  expect(view.container.scrollTop).toBe(720); view.controller.disconnect();
});

it('observes dynamic sizes again after the Chat tab is hidden and reactivated', () => {
  const view = transcript(); view.read();
  view.controller.connect(view.container, 'project:session-a', false, true); view.controller.afterCommit(null);
  view.controller.connect(view.container, 'project:session-a', true, true); view.controller.afterCommit(null);
  expect(observedElements.at(-1)).toContain(view.container);
  view.b.move(100); view.grow(100); view.resize(); expect(view.container.scrollTop).toBe(320);
  view.controller.disconnect();
});

it('keeps manual reading ownership until the scroll reaches the actual bottom', () => {
  const view = transcript();
  view.addRow('tail', 1800, 700); view.controller.afterCommit(null);
  view.container.scrollTop = 1990; view.controller.userScroll();
  view.grow(100); view.resize(); expect(view.container.scrollTop).toBe(1990);
  view.container.scrollTop = 2070; view.controller.userScroll(); view.grow(100); view.resize();
  expect(view.container.scrollTop).toBe(2070);
  expect(view.controller.beforeCommit()?.isAtBottom).toBe(false);
  view.container.scrollTop = 2200; view.controller.userScroll();
  expect(view.controller.beforeCommit()?.isAtBottom).toBe(true);
  view.grow(100); view.resize(); expect(view.container.scrollTop).toBe(2300);
  view.controller.disconnect();
});

it('keeps following when collapsed content clamps the viewport to its new bottom', () => {
  const view = transcript(); const tail = view.addRow('tail', 1800, 600); view.controller.afterCommit(null);
  tail.move(-1000); view.grow(-1000); view.container.scrollTop = 1000; // Browser clamps an out-of-range offset after layout shrinks.
  view.resize(); view.grow(100); view.resize();
  expect(view.container.scrollTop).toBe(1100); view.controller.disconnect();
});

it('keeps following when a taller viewport clamps scrollTop without changing content height', () => {
  const view = transcript(); view.addRow('tail', 1800, 600); view.controller.afterCommit(null);
  view.resizeViewport(600); view.resize();
  expect(view.container.scrollTop).toBe(1900);
  view.grow(320); view.resize();
  expect(view.container.scrollTop).toBe(2220);
  view.controller.disconnect();
});

it('viewport clamping resumes bottom following and still respects explicit upward input', () => {
  const view = transcript(); view.addRow('tail', 1800, 600); view.controller.afterCommit(null);
  view.read(1920); view.resizeViewport(600); view.resize();
  expect(view.controller.beforeCommit()?.isAtBottom).toBe(true);
  view.grow(320); view.resize();
  expect(view.container.scrollTop).toBe(2220);
  view.controller.followBottom(); view.resizeViewport(700); view.controller.userScroll(true); view.resize();
  expect(view.controller.beforeCommit()?.isAtBottom).toBe(false);
  view.grow(100); view.resize();
  expect(view.container.scrollTop).toBe(2120);
  view.controller.disconnect();
});

it('keeps grabbed text when scroll precedes touchmove and an older-page request starts before the input catches up', () => {
  const originalCaret = Object.getOwnPropertyDescriptor(document, 'caretRangeFromPoint');
  const originalPosition = Object.getOwnPropertyDescriptor(document, 'caretPositionFromPoint');
  const originalRangeRect = Object.getOwnPropertyDescriptor(Range.prototype, 'getBoundingClientRect');
  const view = transcript(); view.read(220);
  const block = document.createElement('div'); block.dataset.transcriptBlock = 'paragraph';
  const text = document.createTextNode('A very long user prompt with stable text.'); block.appendChild(text); view.b.row.appendChild(block);
  let canReadPointer = true; let glyphTop = 120;
  Object.defineProperty(document, 'caretPositionFromPoint', { configurable: true, value: undefined });
  Object.defineProperty(document, 'caretRangeFromPoint', { configurable: true, value: () => {
    if (!canReadPointer) return null;
    const range = document.createRange(); range.setStart(text, 5); range.collapse(true); return range;
  } });
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', { configurable: true, value: () => ({
    top: glyphTop - view.container.scrollTop + 220, height: 20, bottom: glyphTop - view.container.scrollTop + 240,
  } as DOMRect) });
  try {
    view.controller.touchInput({ phase: 'start', x: 20, y: 140 });
    view.controller.touchInput({ phase: 'move', x: 20, y: 160 }); view.controller.userScroll(true);
    view.container.scrollTop = 200; view.controller.userScroll();
    canReadPointer = false; // The compositor has advanced; the last delivered pointer falls on a non-text gap.
    view.container.scrollTop = 180; view.controller.userScroll();
    expect(view.controller.beforeCommit()?.textOffset).toBe(5);
    view.controller.preserveReading();
    expect(view.controller.beforeCommit()?.textOffset).toBe(5);
    glyphTop += 30; view.grow(30); view.resize();
    expect(view.container.scrollTop).toBe(210);
  } finally {
    view.controller.disconnect();
    for (const [target, key, descriptor] of [[document, 'caretRangeFromPoint', originalCaret], [document, 'caretPositionFromPoint', originalPosition], [Range.prototype, 'getBoundingClientRect', originalRangeRect]] as const) {
      if (descriptor) Object.defineProperty(target, key, descriptor); else Reflect.deleteProperty(target, key);
    }
  }
});

it('remembers the current bottom-follow policy while retaining a held touch anchor', () => {
  const view = transcript(); view.read(220);
  try {
    view.controller.touchInput({ phase: 'start', x: 20, y: 140 });
    view.container.scrollTop = 240; view.controller.userScroll();
    view.container.scrollTop = 1970; view.controller.userScroll();
    expect(view.controller.beforeCommit()?.isAtBottom).toBe(false);
    view.container.scrollTop += 100; view.controller.userScroll(); // The browser clamps overshooting input to the actual bottom.
    expect(view.controller.beforeCommit()?.isAtBottom).toBe(true);
    view.controller.connect(view.container, 'project:session-b', true, true); view.controller.afterCommit(null);
    view.controller.connect(view.container, 'project:session-a', true, true); view.controller.afterCommit(null);
    expect(view.controller.beforeCommit()?.isAtBottom).toBe(true);
  } finally { view.controller.disconnect(); }
});

it('keeps a still-visible grabbed character through release, native momentum, and intra-block growth', () => {
  const view = transcript(); view.read(220);
  const block = document.createElement('p'); const text = document.createTextNode('A long prompt being read.');
  block.appendChild(text); view.b.row.appendChild(block);
  let glyphY = 340;
  const caret = document.createRange(); caret.setStart(text, 5); caret.collapse(true);
  const originalRange = Object.getOwnPropertyDescriptor(document, 'caretRangeFromPoint');
  const originalPosition = Object.getOwnPropertyDescriptor(document, 'caretPositionFromPoint');
  const originalRect = Object.getOwnPropertyDescriptor(Range.prototype, 'getBoundingClientRect');
  Object.defineProperty(document, 'caretRangeFromPoint', { configurable: true, value: () => caret });
  Object.defineProperty(document, 'caretPositionFromPoint', { configurable: true, value: undefined });
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', { configurable: true, value: () => ({
    top: glyphY - view.container.scrollTop, bottom: glyphY - view.container.scrollTop + 20, height: 20,
  } as DOMRect) });
  try {
    view.controller.touchInput({ phase: 'start', x: 20, y: 140 });
    view.controller.touchInput({ phase: 'move', x: 20, y: 160 });
    view.container.scrollTop = 200; view.controller.userScroll();
    view.controller.touchInput({ phase: 'end' });
    view.container.scrollTop = 180; view.controller.userScroll(); // Native momentum after the finger leaves.
    const before = view.controller.beforeCommit();
    expect(before?.textOffset).toBe(5);
    glyphY += 60; view.grow(60); view.resize();
    expect(view.container.scrollTop).toBe(240);
    view.container.scrollTop = 410; view.controller.userScroll();
    expect(view.controller.beforeCommit()?.textOffset).toBe(5); // A partially visible line remains a valid reader anchor.
    view.container.scrollTop = 900; view.controller.userScroll();
    expect(view.controller.beforeCommit()?.textOffset).toBeUndefined(); // Retire it once the reader moves past it.
  } finally {
    view.controller.disconnect();
    for (const [target, key, descriptor] of [[document, 'caretRangeFromPoint', originalRange], [document, 'caretPositionFromPoint', originalPosition], [Range.prototype, 'getBoundingClientRect', originalRect]] as const) {
      if (descriptor) Object.defineProperty(target, key, descriptor); else Reflect.deleteProperty(target, key);
    }
  }
});

it('keeps the achieved reading offset after top-boundary clamping when history later extends the scroll range', () => {
  const view = transcript(); view.a.row.remove(); view.controller.afterCommit(null); view.read(15);
  try {
    const before = view.controller.beforeCommit();
    expect(before?.messageId).toBe('b'); expect(before?.offset).toBe(185);
    // A temporary header above the reader disappears after native panning has stopped near the top.
    view.b.move(-40); view.grow(-40); view.resize();
    expect(view.container.scrollTop).toBe(0);
    expect(view.controller.beforeCommit()?.offset).toBe(160);
    view.b.move(1000); view.grow(1000); view.resize();
    expect(view.container.scrollTop).toBe(1000);
    expect(view.controller.beforeCommit()?.offset).toBe(160);
  } finally { view.controller.disconnect(); }
});

it('keeps the achieved offset when restoring a reading anchor is clamped at the bottom', () => {
  const view = transcript(); const tail = view.addRow('tail', 1800, 600);
  view.controller.afterCommit(null); view.read(1850);
  try {
    expect(view.controller.beforeCommit()?.offset).toBe(-50);
    // Layout moves the anchor down while contracting content below it, leaving insufficient room to compensate.
    tail.move(100); view.grow(-100); view.resize();
    expect(view.container.scrollTop).toBe(1900);
    expect(view.controller.beforeCommit()?.offset).toBe(0);
    view.grow(200); view.resize();
    expect(view.container.scrollTop).toBe(1900);
    expect(view.controller.beforeCommit()?.offset).toBe(0);
  } finally { view.controller.disconnect(); }
});
