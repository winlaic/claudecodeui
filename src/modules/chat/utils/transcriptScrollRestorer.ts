type ViewportPosition = {
  height: number;
  top: number;
  anchor: HTMLElement | null;
  anchorOffset: number | null;
};

type ScrollRestoration = {
  container: HTMLDivElement;
  isCurrent: () => boolean;
  position: ViewportPosition;
};

function capturePosition(container: HTMLDivElement): ViewportPosition {
  const containerTop = container.getBoundingClientRect().top;
  // LazyMessageRow keeps these wrappers mounted even when its message content is unloaded.
  const anchor = Array.from(container.querySelectorAll<HTMLElement>('[data-message-ids]'))
    .find((row) => row.getBoundingClientRect().bottom > containerTop) ?? null;
  return {
    height: container.scrollHeight,
    top: container.scrollTop,
    anchor,
    anchorOffset: anchor ? anchor.getBoundingClientRect().top - containerTop : null,
  };
}

/** useChatSessionState preserves the latest viewport across older-page and load-all requests, within their originating view. */
export function createTranscriptScrollRestorer() {
  // Track the viewport while a request is in flight; request-start geometry must not override later scrolling.
  let active: ScrollRestoration | null = null;
  // Hold the final viewport until React has committed the enlarged message list.
  let pending: ScrollRestoration | null = null;

  return {
    begin(container: HTMLDivElement, isCurrent: () => boolean) {
      const request: ScrollRestoration = { container, isCurrent, position: capturePosition(container) };
      active = request;
      return {
        commit() { if (active === request && isCurrent()) pending = request; },
        finish() { if (active === request) active = null; },
      };
    },
    recordViewport(container: HTMLDivElement) {
      const request = active ?? pending;
      if (request?.container === container && request.isCurrent()) request.position = capturePosition(container);
    },
    hasPending() { return pending !== null; },
    restore(container: HTMLDivElement) {
      const request = pending;
      pending = null;
      if (!request || request.container !== container || !request.isCurrent()) return false;
      const { height, top, anchor, anchorOffset } = request.position;
      if (anchor?.isConnected && anchorOffset !== null) {
        const nextOffset = anchor.getBoundingClientRect().top - container.getBoundingClientRect().top;
        container.scrollTop += nextOffset - anchorOffset;
      } else {
        container.scrollTop = top + Math.max(container.scrollHeight - height, 0);
      }
      return true;
    },
    reset() { active = null; pending = null; },
  };
}
