import type {
  MouseEvent as ReactMouseEvent,
  TouchEvent as ReactTouchEvent,
} from 'react';
import {
  ChevronLeft,
  ChevronRight,
  GripVertical,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { LiquidGlassAccent } from '@/shared/ui';
import type { QuickSettingsHandleStyle } from '@/shared/types';

type QuickSettingsHandleProps = {
  isOpen: boolean;
  /** Docked drawers enter with the layout, so their handle moves without a slide. */
  isPinned: boolean;
  isDragging: boolean;
  style: QuickSettingsHandleStyle;
  onClick: (event: ReactMouseEvent<HTMLButtonElement>) => void;
  onMouseDown: (event: ReactMouseEvent<HTMLButtonElement>) => void;
  onTouchStart: (event: ReactTouchEvent<HTMLButtonElement>) => void;
};

/** Rendered by QuickSettingsPanelView as the draggable edge handle that opens and closes the drawer. */
export default function QuickSettingsHandle({
  isOpen,
  isPinned,
  isDragging,
  style,
  onClick,
  onMouseDown,
  onTouchStart,
}: QuickSettingsHandleProps) {
  const { t } = useTranslation('settings');

  const borderClass = isDragging
    ? 'border-blue-500 dark:border-blue-400'
    : 'border-gray-200 dark:border-gray-700';
  const cursorClass = isDragging ? 'cursor-grabbing' : 'cursor-pointer';
  const ariaLabel = isDragging
    ? t('quickSettings.dragHandle.dragging')
    : isOpen
      ? t('quickSettings.dragHandle.closePanel')
      : t('quickSettings.dragHandle.openPanel');
  const title = isDragging
    ? t('quickSettings.dragHandle.draggingStatus')
    : t('quickSettings.dragHandle.toggleAndMove');

  // Dragging swaps icons. Keep touch targeted at the persistent button, matching the shared Button's icon convention.
  return (
    <button
      type="button"
      onClick={onClick}
      onMouseDown={onMouseDown}
      onTouchStart={onTouchStart}
      className={`liquid-control quick-settings-slide absolute right-0 z-[10000] flex h-10 w-10 items-center justify-center border ${borderClass} rounded-l-2xl shadow-lg hover:bg-accent ${cursorClass} touch-none [&_svg]:pointer-events-none`}
      style={{
        ...style,
        // Independent horizontal translation preserves the drag hook's vertical transform and containing block.
        translate: isOpen ? 'calc(-1 * var(--quick-settings-slide-distance)) 0' : '0 0',
        // Inline motion properties keep global hover/active/focus transitions from desynchronizing the drawer.
        transitionProperty: isDragging ? 'none' : isPinned
          ? 'color, background-color, border-color, box-shadow'
          : 'translate, color, background-color, border-color, box-shadow',
        transitionDuration: 'var(--quick-settings-slide-duration)',
        transitionTimingFunction: 'var(--quick-settings-slide-easing)',
        touchAction: 'none',
        WebkitTouchCallout: 'none',
        WebkitUserSelect: 'none',
      }}
      aria-label={ariaLabel}
      title={title}
    >
      {/* The native button clips the material to its left-only rounded silhouette. */}
      <LiquidGlassAccent width={40} height={40} radius={0} />
      {isDragging ? (
        <GripVertical className="h-5 w-5 text-blue-500 dark:text-blue-400" />
      ) : isOpen ? (
        <ChevronRight className="h-5 w-5 text-gray-600 dark:text-gray-400" />
      ) : (
        <ChevronLeft className="h-5 w-5 text-gray-600 dark:text-gray-400" />
      )}
    </button>
  );
}
