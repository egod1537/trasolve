import { useEventCallback } from '@/shared/lib/useEventCallback';
import { TRIP_DAY_MAX_PLACES } from '@trasolve/shared';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from 'react';
import type { TripDay } from '@/entities/trip';
import {
  isPointerInsideLayerList,
  type LayerDragPoint,
} from './layerDragBounds';

const autoScrollEdge = 48;
const maximumAutoScrollSpeed = 12;

export type PlaceDragState = {
  sourceDayId: string;
  targetDayId: string;
  placeId: string;
  pointerId: number;
  startY: number;
  currentX: number;
  currentY: number;
  sourceIndex: number;
  targetIndex: number;
};

type PlaceDropTarget = {
  dayId: string;
  index: number;
};

type Options = {
  days: TripDay[];
  scrollRef: RefObject<HTMLDivElement | null>;
  onMovePlace: (
    placeId: string,
    targetDayId: string,
    targetIndex: number,
  ) => void;
};

function getPreviewOffset(element: HTMLElement): number {
  const transform = getComputedStyle(element).transform;
  return transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m42;
}

function getTarget(
  container: HTMLElement,
  drag: Pick<PlaceDragState, 'sourceDayId' | 'placeId'>,
  pointerY: number,
  days: TripDay[],
): PlaceDropTarget | null {
  const daySections = Array.from(
    container.querySelectorAll<HTMLElement>('.trip-day'),
  );
  if (!daySections.length) {
    return null;
  }
  const targetDay =
    daySections.find((section) => {
      const rect = section.getBoundingClientRect();
      const previewOffset = getPreviewOffset(section);
      return (
        pointerY >= rect.top - previewOffset &&
        pointerY <= rect.bottom - previewOffset
      );
    }) ??
    daySections.reduce((nearest, section) => {
      const rect = section.getBoundingClientRect();
      const nearestRect = nearest.getBoundingClientRect();
      const distance = Math.min(
        Math.abs(pointerY - rect.top),
        Math.abs(pointerY - rect.bottom),
      );
      const nearestDistance = Math.min(
        Math.abs(pointerY - nearestRect.top),
        Math.abs(pointerY - nearestRect.bottom),
      );
      return distance < nearestDistance ? section : nearest;
    });
  const dayId = targetDay.dataset.dayId;
  const day = days.find((entry) => entry.id === dayId);
  if (
    !day ||
    (day.id !== drag.sourceDayId && day.places.length >= TRIP_DAY_MAX_PLACES)
  ) {
    return null;
  }
  const rows = Array.from(
    targetDay.querySelectorAll<HTMLElement>('[data-place-id]'),
  ).filter((row) => row.dataset.placeId !== drag.placeId);
  const layerList =
    targetDay.querySelector<HTMLOListElement>('.trip-layer-list');
  if (layerList?.hidden) {
    return {
      dayId: day.id,
      index: day.places.filter((place) => place.id !== drag.placeId).length,
    };
  }
  const beforeIndex = rows.findIndex((row) => {
    const rect = row.getBoundingClientRect();
    return pointerY < rect.top + rect.height / 2;
  });
  return { dayId: day.id, index: beforeIndex < 0 ? rows.length : beforeIndex };
}

function autoScroll(container: HTMLElement, pointerY: number): void {
  const rect = container.getBoundingClientRect();
  const above = rect.top + autoScrollEdge - pointerY;
  const below = pointerY - (rect.bottom - autoScrollEdge);
  if (above > 0) {
    container.scrollTop -= Math.max(
      2,
      maximumAutoScrollSpeed * Math.min(1, above / autoScrollEdge),
    );
  } else if (below > 0) {
    container.scrollTop += Math.max(
      2,
      maximumAutoScrollSpeed * Math.min(1, below / autoScrollEdge),
    );
  }
}

export function usePlaceReorder({ days, scrollRef, onMovePlace }: Options) {
  const [dragState, setDragState] = useState<PlaceDragState | null>(null);
  const dragStateRef = useRef<PlaceDragState | null>(null);
  const pointer = useRef<LayerDragPoint>({ clientX: 0, clientY: 0 });
  const capturedHandleRef = useRef<HTMLButtonElement | null>(null);
  const draggedElementRef = useRef<HTMLElement | null>(null);
  const frameRef = useRef(0);

  const updateDragState = useCallback((next: PlaceDragState | null) => {
    dragStateRef.current = next;
    setDragState(next);
  }, []);
  const cancelDrag = useCallback((dayId?: string) => {
    const current = dragStateRef.current;
    if (
      !current ||
      (dayId && current.sourceDayId !== dayId && current.targetDayId !== dayId)
    ) {
      return;
    }
    cancelAnimationFrame(frameRef.current);
    frameRef.current = 0;
    dragStateRef.current = null;
    setDragState(null);
    draggedElementRef.current?.style.removeProperty('--layer-preview-offset');
    draggedElementRef.current = null;
    const handle = capturedHandleRef.current;
    capturedHandleRef.current = null;
    if (handle?.hasPointerCapture(current.pointerId)) {
      handle.releasePointerCapture(current.pointerId);
    }
  }, []);
  const onPointerDown = useCallback(
    (
      dayId: string,
      placeId: string,
      sourceIndex: number,
      event: PointerEvent<HTMLButtonElement>,
    ) => {
      if (!event.isPrimary || event.button !== 0) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.setPointerCapture(event.pointerId);
      capturedHandleRef.current = event.currentTarget;
      draggedElementRef.current =
        event.currentTarget.closest<HTMLElement>('.trip-layer-item');
      pointer.current = { clientX: event.clientX, clientY: event.clientY };
      updateDragState({
        sourceDayId: dayId,
        targetDayId: dayId,
        placeId,
        pointerId: event.pointerId,
        startY: event.clientY,
        currentX: event.clientX,
        currentY: event.clientY,
        sourceIndex,
        targetIndex: sourceIndex,
      });
    },
    [updateDragState],
  );
  const onPointerMove = useCallback(
    (event: PointerEvent<HTMLButtonElement>) => {
      if (dragStateRef.current?.pointerId !== event.pointerId) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      pointer.current = { clientX: event.clientX, clientY: event.clientY };
    },
    [],
  );
  const finishPointerDrag = useEventCallback(
    (event: PointerEvent<HTMLButtonElement>, commit: boolean) => {
      const current = dragStateRef.current;
      if (!current || current.pointerId !== event.pointerId) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const list = scrollRef.current;
      const target =
        commit && isPointerInsideLayerList(list, event)
          ? getTarget(list, current, event.clientY, days)
          : null;
      cancelDrag();
      if (
        target &&
        (target.dayId !== current.sourceDayId ||
          target.index !== current.sourceIndex)
      ) {
        onMovePlace(current.placeId, target.dayId, target.index);
      }
    },
  );
  const onPointerUp = useCallback(
    (event: PointerEvent<HTMLButtonElement>) => finishPointerDrag(event, true),
    [finishPointerDrag],
  );
  const onPointerCancel = useCallback(
    (event: PointerEvent<HTMLButtonElement>) => finishPointerDrag(event, false),
    [finishPointerDrag],
  );
  const onLostPointerCapture = useCallback(
    (event: PointerEvent<HTMLButtonElement>) => {
      if (dragStateRef.current?.pointerId === event.pointerId) {
        cancelDrag();
      }
    },
    [cancelDrag],
  );
  const onKeyDown = useEventCallback(
    (
      dayId: string,
      placeId: string,
      sourceIndex: number,
      event: KeyboardEvent<HTMLButtonElement>,
    ) => {
      if (!event.altKey) {
        return;
      }
      const direction =
        event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
      if (!direction) {
        return;
      }
      const day = days.find((candidate) => candidate.id === dayId);
      const targetIndex = sourceIndex + direction;
      if (!day || targetIndex < 0 || targetIndex >= day.places.length) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      onMovePlace(placeId, dayId, targetIndex);
    },
  );

  useEffect(() => {
    if (!dragState?.placeId) {
      return;
    }
    const updatePreview = () => {
      frameRef.current = 0;
      const current = dragStateRef.current;
      if (!current) {
        return;
      }
      const list = scrollRef.current;
      const position = pointer.current;
      const inside = isPointerInsideLayerList(list, position);
      if (inside) {
        autoScroll(list, position.clientY);
      }
      const target = inside
        ? getTarget(list, current, position.clientY, days)
        : null;
      const next = {
        ...current,
        currentX: position.clientX,
        currentY: position.clientY,
        targetDayId: target?.dayId ?? current.sourceDayId,
        targetIndex: target?.index ?? current.sourceIndex,
      };
      dragStateRef.current = next;
      draggedElementRef.current?.style.setProperty(
        '--layer-preview-offset',
        `${next.currentY - next.startY}px`,
      );
      if (
        next.targetDayId !== current.targetDayId ||
        next.targetIndex !== current.targetIndex
      ) {
        setDragState(next);
      }
      frameRef.current = requestAnimationFrame(updatePreview);
    };
    frameRef.current = requestAnimationFrame(updatePreview);
    return () => cancelAnimationFrame(frameRef.current);
  }, [days, dragState?.placeId, scrollRef]);

  useEffect(() => {
    const current = dragStateRef.current;
    if (
      current &&
      !days.some(
        (day) =>
          day.id === current.sourceDayId &&
          day.places.some((place) => place.id === current.placeId),
      )
    ) {
      cancelDrag();
    }
  }, [cancelDrag, days]);

  useEffect(
    () => () => {
      cancelAnimationFrame(frameRef.current);
      const current = dragStateRef.current;
      const handle = capturedHandleRef.current;
      dragStateRef.current = null;
      capturedHandleRef.current = null;
      draggedElementRef.current?.style.removeProperty('--layer-preview-offset');
      draggedElementRef.current = null;
      if (current && handle?.hasPointerCapture(current.pointerId)) {
        handle.releasePointerCapture(current.pointerId);
      }
    },
    [],
  );

  return useMemo(
    () => ({
      dragState,
      cancelDrag,
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
      onLostPointerCapture,
      onKeyDown,
    }),
    [
      cancelDrag,
      dragState,
      onKeyDown,
      onLostPointerCapture,
      onPointerCancel,
      onPointerDown,
      onPointerMove,
      onPointerUp,
    ],
  );
}
