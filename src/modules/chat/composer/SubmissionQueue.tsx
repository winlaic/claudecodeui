import { Component, createRef, useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { ComposerQueueRow } from '@/shared/types';
import '@/modules/chat/composer/composerPendingCard.css';

const PREVIEW_LIMIT = 3;
type ListProps = { id: string; rows: ComposerQueueRow[]; expanded: boolean };
type Positions = Map<Element, number>;

// Capture positions before React removes a row. The composer is bottom anchored,
// so a surviving bubble often needs no motion at all when the head leaves.
class QueueList extends Component<ListProps, Record<string, never>, Positions | null> {
  private list = createRef<HTMLDivElement>();

  getSnapshotBeforeUpdate(previous: ListProps) {
    const list = this.list.current;
    if (!list || !list.animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return null;
    if (previous.rows.length === this.props.rows.length && previous.rows.every((row, i) => row.id === this.props.rows[i].id)) return null;
    return new Map(Array.from(list.children, element => [element, element.getBoundingClientRect().top] as const));
  }

  componentDidUpdate(previous: ListProps, _state: Record<string, never>, positions: Positions | null) {
    const list = this.list.current!;
    if (previous.expanded !== this.props.expanded) list.scrollTop = 0;
    if (!positions) return;
    const rows = Array.from(list.children);
    for (const row of rows) row.getAnimations().forEach(animation => animation.cancel());
    const offsets = rows.map(row => (positions.get(row) ?? 0) - row.getBoundingClientRect().top);
    rows.forEach((row, i) => {
      const enter = !positions.has(row);
      if (!enter && Math.abs(offsets[i]) < 0.5) return;
      const from = enter ? { opacity: 0, transform: 'translateY(4px)' } : { transform: `translateY(${offsets[i]}px)` };
      row.animate([from, { opacity: 1, transform: 'translateY(0)' }], {
        duration: enter ? 160 : 260, easing: 'cubic-bezier(.22, 1, .36, 1)',
      });
    });
  }

  render() {
    return <div ref={this.list} id={this.props.id} className="submission-queue-list">
      {this.props.rows.map(row => <div className="submission-queue-row" key={row.id}>{row.card}</div>)}
    </div>;
  }
}

/** ChatComposer and NativeQueueInputs share one ordered stack for the visible conversation. */
export function SubmissionQueue({ rows }: { rows: ComposerQueueRow[] }) {
  const { t } = useTranslation('chat');
  const listId = useId();
  // Expansion belongs to this backlog only. A later burst starts collapsed again.
  const [expanded, setExpanded] = useState(false);
  const hidden = Math.max(0, Math.min(rows.length - PREVIEW_LIMIT, rows.filter(row => !row.keepVisible).length));
  if (expanded && !hidden) setExpanded(false);
  if (!rows.length) return null;
  // Fold the oldest ordinary rows, never the ones awaiting a decision.
  let skipped = 0;
  const visible = expanded || !hidden ? rows : rows.filter(row => {
    if (row.keepVisible || skipped >= hidden) return true;
    skipped++;
    return false;
  });
  const label = expanded ? t('submissionQueue.collapseQueue') : t('submissionQueue.expandQueue', { count: hidden });
  return (
    <div className="submission-queue">
      {hidden > 0 && (
        <button type="button" className="submission-queue-toggle" aria-label={label}
          aria-expanded={expanded} aria-controls={listId} onClick={() => setExpanded(value => !value)}>
          <span>{label}<ChevronDown size={13} aria-hidden /></span>
        </button>
      )}
      <QueueList id={listId} rows={visible} expanded={expanded} />
    </div>
  );
}
