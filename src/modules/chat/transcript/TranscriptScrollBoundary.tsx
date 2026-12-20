import { Component } from 'react';
import type { ReactNode, RefObject } from 'react';

import type { TranscriptScrollController, TranscriptScrollSnapshot } from '@/shared/types';

type Props = {
  controller: TranscriptScrollController;
  containerRef: RefObject<HTMLDivElement | null>;
  viewKey: string;
  active: boolean;
  ready: boolean;
  children: ReactNode;
};

/** ChatMessagesPane uses React's pre-mutation snapshot lifecycle to anchor its DOM commits before the browser paints. */
export class TranscriptScrollBoundary extends Component<Props, Record<string, never>, TranscriptScrollSnapshot | null> {
  getSnapshotBeforeUpdate(previous: Props) { return this.props.controller.beforeCommit(previous.viewKey !== this.props.viewKey); }
  componentDidMount() { this.commit(null); }
  componentDidUpdate(previous: Props, _state: Record<string, never>, snapshot: TranscriptScrollSnapshot | null) { this.commit(previous.viewKey === this.props.viewKey ? snapshot : null); }
  componentWillUnmount() { this.props.controller.disconnect(); }
  private commit(snapshot: TranscriptScrollSnapshot | null) {
    const { containerRef, controller, viewKey, active, ready } = this.props;
    if (!containerRef.current) return;
    controller.connect(containerRef.current, viewKey, active, ready);
    // A snapshot from another conversation must never be applied to its replacement.
    controller.afterCommit(snapshot);
  }
  render() { return this.props.children; }
}
