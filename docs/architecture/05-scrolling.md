# Scrolling

The transcript has one scrolling element and one owner of its position:
`transcriptScrollController`. It preserves the content being read across history prepends,
streaming, dynamic layout and conversation changes. It follows the bottom only while the
reader has chosen to stay there. Paging and caching are described in
[the message store and lazy loading](./04-message-store-and-lazy-loading.md).

## Ownership

| Module | Responsibility |
| --- | --- |
| `utils/transcriptScrollController.ts` | Owns transcript scroll writes, reading anchors, bottom following, restoration and size compensation. |
| `transcript/TranscriptScrollBoundary.tsx` | Captures before React mutates the DOM and restores during the layout lifecycle, before paint. |
| `hooks/useChatSessionState.ts` | Loads history, handles pagination locks and forwards user intent or explicit navigation to the controller. |
| `hooks/useTranscriptScrollGestures.ts` | Reports actual touch coordinates/lifecycle and explicit upward wheel/touch input. It does not simulate momentum. |
| `utils/transcriptTextAnchor.ts` | Resolves characters against current Markdown text nodes and falls back when text is unavailable. |
| `transcript/LazyMessageRow.tsx` | Keeps stable row wrappers and measured placeholder heights while expensive content unmounts. |
| `transcript/HistoryLoadingStatus.tsx` | Displays paging feedback outside the scrolling content, without changing its height or intercepting gestures. |

`ChatInterface` connects these modules. `.chat-messages-pane` is the scroll container;
its stable positioned parent also contains the loading status. Nested tool scrollers and
composer menus keep their own local positions and do not own transcript scrolling.

The workspace shell uses `touch-action: none` for non-scrolling controls. Actual scroll
containers opt into vertical panning; the transcript also contains vertical overscroll.
This keeps gestures on sidebar footer controls from panning a reduced visual viewport
when the keyboard is open, while preserving native scrolling inside lists. The mobile
sidebar is positioned within the keyboard-adjusted workspace rather than the layout viewport.

## Reading anchors and touch release

A reading position is scoped by the conversation key and contains stable message/row identity,
content-block index, optional character offset and viewport offset. A character can remain a valid anchor
after the finger leaves the screen. Touch ownership and reading identity are separate.

- While a finger is held, capture the text under it and respect native scroll/touchmove ordering.
- After release, carry the same still-visible character through native momentum, adjusting its
  viewport offset by the actual scroll distance. Do not downgrade it to a paragraph origin.
- Once that character leaves the viewport, select current visible text. Wheel reading uses the
  same model. Non-text content retains the block/row fallback.
- Prefer readable message content over tool rows that can merge during history prepends.

For native user movement, the saved content moves by `previousScrollTop - currentScrollTop`.
For a DOM/layout change, compensation uses the same anchor's changed viewport position:

```text
delta = currentAnchorOffset - savedAnchorOffset
scrollTop += delta
```

These are different operations: user movement changes where the reader is looking; layout
compensation keeps the chosen content stable. A programmatic write is not new user intent.
The controller records its achieved scrollTop to distinguish its own scroll events from input.
If the previous position exceeds the new scroll range and the browser clamps it to the
new bottom, the controller retains the reading policy. Both shrinking content and an
expanding viewport can cause that clamp; explicit upward input still leaves bottom following.

## DOM commits and dynamic layout

`TranscriptScrollBoundary.getSnapshotBeforeUpdate` captures the current reading state after
any intervening input, rather than freezing it when the network request starts. After React
commits, the boundary connects the active view, refreshes row identity mappings and restores
the snapshot in the layout lifecycle. A snapshot from another conversation is discarded.

The controller's `ResizeObserver` handles later image, Markdown, expansion, placeholder and
viewport-size changes. It retains the reader-selected anchor through successive size updates;
recapturing a newly prepended partial row would make later growth move the original content.
Stable wrapper IDs and fractional measured heights preserve identity and geometry.

Only this container disables native `overflow-anchor`, because application compensation owns
its layout changes. Writes are instantaneous and skip subpixel no-ops; there is no paging
smooth-scroll animation or delayed automatic-bottom correction.

## Policy by event

| Event | Policy |
| --- | --- |
| First session page | Restore a saved reading position, or initialize at the bottom. |
| History prepend | Preserve current readable content. |
| Background refresh | Preserve the anchor when reading history; retain bottom following when already following. |
| Streaming / asynchronous size changes | Follow only if already following; otherwise preserve the reading anchor. |
| User scrolls upward | Leave bottom following, even inside its near-bottom threshold. |
| User returns to the bottom | Resume following. |
| Explicit send / bottom button / search reveal | Forward the chosen navigation intent to the controller. |
| Conversation switch | Save and restore positions independently; stale requests cannot move the replacement view. |
| Hidden Chat tab | Save position and suspend size observation; reconnect on activation. |
| F5 / page hide | Persist message/block/character identity and viewport offset in session storage. |

Old positions outside the loaded tail are reached through existing sequential history pages.
Missing targets, deleted messages and an insufficient scroll range are handled explicitly:
use the available fallback or achieved boundary position rather than repeatedly restoring an
unreachable offset. No random-access history API is assumed.

## Pagination and overlays

The top threshold requests an older page after user input; an initial or layout-driven scroll
is not an automatic request. The request lock stays held through the DOM commit and position
restoration. A separate top latch prevents layout-driven repeated requests while allowing a
new explicit upward gesture to request another page.

The loading notice is an absolute sibling of the scroll container. The existing sticky
transcript toolbar provides load-all/export actions without adding transient loading-row
height. The notice and toolbar animation do not own scroll writes.

The remaining search retry and notification timers serve target discovery/highlighting or
UI visibility. They do not compensate pagination or schedule unconditional bottom scrolling.

## Verification

Regression coverage includes first-page positioning, consecutive pages, input during slow
requests, streaming, dynamic content, held touch, native momentum, F5 and conversation
switches. Native-momentum tests must exercise a history commit after touch release and
before scrollend; waiting for motion to stop misses the handoff defect. Measure the same
visible character, not just the row origin or final scrollTop.

See [the final inertia investigation and cleanup review](../plans/transcript-inertia-reading-2026-12.md)
for failure evidence, actual conversation replay and user acceptance. Earlier architecture
versions and discarded implementations remain in Git history.
