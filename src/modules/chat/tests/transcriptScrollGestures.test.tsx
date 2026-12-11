import { fireEvent, render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { useTranscriptScrollGestures } from '@/modules/chat/hooks/useTranscriptScrollGestures';

function Transcript({ onScrollUp }: { onScrollUp: () => void }) {
  const gestures = useTranscriptScrollGestures(onScrollUp);
  return <div data-testid="viewport" {...gestures} />;
}

it('wheel input requests older history only when directed upward, including a non-scrollable viewport', () => {
  const onScrollUp = vi.fn();
  const { getByTestId } = render(<Transcript onScrollUp={onScrollUp} />);
  const viewport = getByTestId('viewport');
  fireEvent.wheel(viewport, { deltaY: 80 });
  fireEvent.wheel(viewport, { deltaY: 0, deltaX: 80 });
  expect(onScrollUp).not.toHaveBeenCalled();
  fireEvent.wheel(viewport, { deltaY: -80 });
  fireEvent.wheel(viewport, { deltaY: -80 });
  expect(onScrollUp).toHaveBeenCalledTimes(2);
});

it('touch movement toward older content requests history and reversing direction does not', () => {
  const onScrollUp = vi.fn();
  const { getByTestId } = render(<Transcript onScrollUp={onScrollUp} />);
  const viewport = getByTestId('viewport');
  fireEvent.touchStart(viewport, { touches: [{ clientY: 100 }] });
  fireEvent.touchMove(viewport, { touches: [{ clientY: 150 }] });
  fireEvent.touchMove(viewport, { touches: [{ clientY: 120 }] });
  expect(onScrollUp).toHaveBeenCalledOnce();
  fireEvent.touchMove(viewport, { touches: [{ clientY: 180 }] });
  expect(onScrollUp).toHaveBeenCalledTimes(2);
});

it('ended and cancelled touches clear direction tracking, and a pinch cannot request pagination', () => {
  const onScrollUp = vi.fn();
  const { getByTestId } = render(<Transcript onScrollUp={onScrollUp} />);
  const viewport = getByTestId('viewport');
  fireEvent.touchStart(viewport, { touches: [{ clientY: 100 }] });
  fireEvent.touchEnd(viewport);
  fireEvent.touchMove(viewport, { touches: [{ clientY: 180 }] });
  fireEvent.touchCancel(viewport);
  fireEvent.touchMove(viewport, { touches: [{ clientY: 220 }] });
  fireEvent.touchStart(viewport, { touches: [{ clientY: 100 }, { clientY: 200 }] });
  fireEvent.touchMove(viewport, { touches: [{ clientY: 150 }, { clientY: 250 }] });
  expect(onScrollUp).not.toHaveBeenCalled();
});
