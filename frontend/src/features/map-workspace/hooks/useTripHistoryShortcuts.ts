import { useEffect } from 'react';
import type { TripEditController } from '@/features/map-workspace/controller/TripEditController';
import { hasOpenDialog } from '@/shared/ui/Dialog';

function isNativeUndoTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }
  if (target.closest('input, textarea')) {
    return true;
  }
  const editable = target.closest<HTMLElement>('[contenteditable]');
  return editable !== null && editable.contentEditable !== 'false';
}

export function useTripHistoryShortcuts(
  controller: TripEditController,
  enabled: boolean,
  undoMeasurement?: () => void,
): void {
  useEffect(() => {
    if (!enabled) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        hasOpenDialog() ||
        event.altKey ||
        (!event.ctrlKey && !event.metaKey) ||
        isNativeUndoTarget(event.target)
      ) {
        return;
      }

      const key = event.key.toLowerCase();
      const undoRequested = key === 'z' && !event.shiftKey;
      const redoRequested =
        (key === 'z' && event.shiftKey) || (key === 'y' && !event.shiftKey);
      if (undoMeasurement && (undoRequested || redoRequested)) {
        event.preventDefault();
        if (undoRequested) {
          undoMeasurement();
        }
        return;
      }
      const { canUndo, canRedo } = controller.getHistorySnapshot();
      if (undoRequested && canUndo) {
        event.preventDefault();
        void controller.undo();
      } else if (redoRequested && canRedo) {
        event.preventDefault();
        void controller.redo();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [controller, enabled, undoMeasurement]);
}
