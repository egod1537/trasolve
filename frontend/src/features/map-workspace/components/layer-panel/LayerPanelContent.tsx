import { ScrollArea } from '@/shared/ui/ScrollArea';
import { useEventCallback } from '@/shared/lib/useEventCallback';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import {
  ANALYTICS_SCREENS,
  ANALYTICS_TARGETS,
  type PlaceStyle,
} from '@trasolve/shared';
import { useDayReorder } from '@/features/map-workspace/hooks/useDayReorder';
import { usePlaceReorder } from '@/features/map-workspace/hooks/usePlaceReorder';
import type { LayerValidationByItemKey, TripDay } from '@/entities/trip';
import {
  DayLayerSection,
  type SelectionProps,
} from '@/features/map-workspace/components/layer-panel/DayLayerSection';
import { useL } from '@/shared/i18n';
import {
  ImportDialog,
  type TripFileImportTarget,
} from '../../files/TripFileDialogs';
import { trackEvent } from '@/shared/analytics';
import {
  PLACE_DRAG_EXPAND_DELAY_MS,
  getCollapsedDayHeaderHover,
  getDayDropIndicator,
} from '@/features/map-workspace/components/layer-panel/layerPanelDrag';

type Props = Omit<
  SelectionProps,
  'onSelectPlaceForDetails' | 'onSelectPolylineForDetails'
> & {
  days: TripDay[];
  onMoveDay: (dayId: string, targetIndex: number) => void;
  onRenameDay: (dayId: string, title: string) => void;
  onUpdateDayColor: (dayId: string, color: string) => void;
  onMovePlace: (
    placeId: string,
    targetDayId: string,
    targetIndex: number,
  ) => void;
  onRequestDeleteDay: (day: { id: string; title: string }) => void;
  onShuffleDayPlaces: (dayId: string) => void;
  onRenamePlace: (placeId: string, name: string) => void;
  onUpdatePlaceStyle: (placeId: string, style: PlaceStyle) => void;
  onUpdatePlaceOrderLock: (placeId: string, locked: boolean) => void;
  detailPlaceId: string | null;
  detailPolylineId: string | null;
  onOpenPlaceDetails: (placeId: string) => void;
  onOpenPolylineDetails: (polylineId: string) => void;
  onCollapseDay: (dayId: string) => void;
  validationByItemKey?: LayerValidationByItemKey;
  selectionRevision: number;
};

export const LayerPanelContent = memo(function LayerPanelContent({
  days,
  onMoveDay,
  onRenameDay,
  onUpdateDayColor,
  onMovePlace,
  onShuffleDayPlaces,
  onRequestDeleteDay,
  onRenamePlace,
  onUpdatePlaceStyle,
  onUpdatePlaceOrderLock,
  detailPlaceId,
  detailPolylineId,
  onOpenPlaceDetails,
  onOpenPolylineDetails,
  onCollapseDay,
  validationByItemKey,
  selectionRevision,
  ...selection
}: Props) {
  const L = useL();
  const {
    selectedDayId,
    selectedPlaceId,
    selectedPlaceIds,
    selectedPolylineId,
    selectedPolylineIds,
    visibleDayIds,
    onSelectPlace,
    onFocusPlace,
    onSelectPlaceForDrag,
    onSelectPolyline,
    onSelectDay,
    onToggleDayVisibility,
  } = selection;
  const toggleDayVisibility = useEventCallback(onToggleDayVisibility);
  const [expandedDayIds, setExpandedDayIds] = useState<Set<string>>(
    () => new Set(selectedDayId ? [selectedDayId] : []),
  );
  const [placeDragHoverDayId, setPlaceDragHoverDayId] = useState<string | null>(
    null,
  );
  const [editingPlaceId, setEditingPlaceId] = useState<string | null>(null);
  const [importTarget, setImportTarget] = useState<TripFileImportTarget | null>(
    null,
  );
  const scrollRef = useRef<HTMLDivElement>(null);
  const movePlaceWithAnalytics = useCallback(
    (placeId: string, targetDayId: string, targetIndex: number): void => {
      trackEvent({
        eventType: 'button_click',
        screen: ANALYTICS_SCREENS.mapWorkspace,
        target: ANALYTICS_TARGETS.reorder,
      });
      onMovePlace(placeId, targetDayId, targetIndex);
    },
    [onMovePlace],
  );
  const renamePlaceWithAnalytics = useCallback(
    (placeId: string, name: string): void => {
      trackEvent({
        eventType: 'button_click',
        screen: ANALYTICS_SCREENS.mapWorkspace,
        target: ANALYTICS_TARGETS.placeEdit,
      });
      onRenamePlace(placeId, name);
    },
    [onRenamePlace],
  );
  const reorder = usePlaceReorder({
    days,
    scrollRef,
    onMovePlace: movePlaceWithAnalytics,
  });
  const cancelLayerItemDrag = reorder.cancelDrag;
  const dayReorder = useDayReorder({
    days,
    scrollRef,
    onMoveDay,
    onDragStart: cancelLayerItemDrag,
  });
  const cancelDayDrag = dayReorder.cancelDrag;
  const dayDropIndicator = getDayDropIndicator(days, dayReorder.dragState);
  const daysRef = useRef(days);
  const expandedDayIdsRef = useRef(expandedDayIds);
  const previousActiveDayIdRef = useRef(selectedDayId);

  useEffect(() => {
    daysRef.current = days;
  }, [days]);

  const expandDay = useCallback((dayId: string) => {
    const current = expandedDayIdsRef.current;
    if (current.has(dayId)) {
      return;
    }
    const next = new Set(current);
    next.add(dayId);
    expandedDayIdsRef.current = next;
    setExpandedDayIds(next);
  }, []);

  useEffect(() => {
    const nextHoverDayId = getCollapsedDayHeaderHover(
      scrollRef.current,
      reorder.dragState,
      expandedDayIds,
    );
    setPlaceDragHoverDayId((current) =>
      current === nextHoverDayId ? current : nextHoverDayId,
    );
  }, [expandedDayIds, reorder.dragState]);

  useEffect(() => {
    if (!placeDragHoverDayId) {
      return;
    }
    const expandTimer = window.setTimeout(() => {
      expandDay(placeDragHoverDayId);
      setPlaceDragHoverDayId((current) =>
        current === placeDragHoverDayId ? null : current,
      );
    }, PLACE_DRAG_EXPAND_DELAY_MS);
    return () => window.clearTimeout(expandTimer);
  }, [expandDay, placeDragHoverDayId]);
  const collapseDay = useCallback(
    (dayId: string) => {
      const current = expandedDayIdsRef.current;
      if (!current.has(dayId)) {
        return false;
      }
      const next = new Set(current);
      next.delete(dayId);
      expandedDayIdsRef.current = next;
      setExpandedDayIds(next);
      setEditingPlaceId((current) =>
        daysRef.current
          .find((day) => day.id === dayId)
          ?.places.some((place) => place.id === current)
          ? null
          : current,
      );
      onCollapseDay(dayId);
      return true;
    },
    [onCollapseDay],
  );
  const transitionActiveDay = useCallback(
    (nextActiveDayId: string | null) => {
      const previousActiveDayId = previousActiveDayIdRef.current;
      if (previousActiveDayId === nextActiveDayId) {
        return;
      }

      previousActiveDayIdRef.current = nextActiveDayId;
      if (previousActiveDayId) {
        collapseDay(previousActiveDayId);
      }
      if (nextActiveDayId) {
        expandDay(nextActiveDayId);
      }
    },
    [collapseDay, expandDay],
  );

  const beforeLayerItemDrag = useEventCallback((placeId: string) => {
    cancelDayDrag();
    onSelectPlaceForDrag(placeId);
  });
  const startPlaceNameEditing = useCallback(
    (placeId: string) => {
      cancelLayerItemDrag();
      cancelDayDrag();
      setEditingPlaceId(placeId);
    },
    [cancelDayDrag, cancelLayerItemDrag],
  );
  const finishPlaceNameEditing = useCallback((placeId: string) => {
    setEditingPlaceId((current) => (current === placeId ? null : current));
  }, []);
  const activateDay = useEventCallback((dayId: string) => {
    if (!visibleDayIds.has(dayId)) {
      return;
    }
    cancelLayerItemDrag();
    cancelDayDrag();
    if (previousActiveDayIdRef.current === dayId) {
      expandDay(dayId);
    } else {
      transitionActiveDay(dayId);
    }
    onSelectDay(dayId);
  });
  const toggleDayExpanded = useCallback(
    (dayId: string) => {
      cancelLayerItemDrag();
      cancelDayDrag();
      if (!collapseDay(dayId)) {
        expandDay(dayId);
      }
    },
    [cancelDayDrag, cancelLayerItemDrag, collapseDay, expandDay],
  );

  useEffect(() => {
    transitionActiveDay(selectedDayId);
  }, [selectedDayId, transitionActiveDay]);

  useEffect(() => {
    const selectedItemDayId = daysRef.current.find((day) =>
      selectedPlaceId
        ? day.places.some((place) => place.id === selectedPlaceId)
        : selectedPolylineId
          ? day.polylines.some((polyline) => polyline.id === selectedPolylineId)
          : false,
    )?.id;
    if (!selectedItemDayId) {
      return;
    }
    expandDay(selectedItemDayId);
  }, [expandDay, selectedPlaceId, selectedPolylineId]);

  useEffect(() => {
    const validDayIds = new Set(days.map((day) => day.id));
    const current = expandedDayIdsRef.current;
    if ([...current].every((dayId) => validDayIds.has(dayId))) {
      return;
    }

    const next = new Set(
      [...current].filter((dayId) => validDayIds.has(dayId)),
    );
    expandedDayIdsRef.current = next;
    setExpandedDayIds(next);
  }, [days]);

  useEffect(() => {
    if (!selectedPlaceId && !selectedPolylineId) {
      return;
    }
    const panel = scrollRef.current;
    const item = Array.from(
      panel?.querySelectorAll<HTMLElement>(
        '[data-place-id], [data-polyline-id]',
      ) ?? [],
    ).find(
      (element) =>
        element.dataset.placeId === selectedPlaceId ||
        element.dataset.polylineId === selectedPolylineId,
    );
    if (!panel || !item) {
      return;
    }
    const outer = panel.getBoundingClientRect(),
      inner = item.getBoundingClientRect();
    if (inner.top < outer.top) {
      panel.scrollTop += inner.top - outer.top;
    } else if (inner.bottom > outer.bottom) {
      panel.scrollTop += inner.bottom - outer.bottom;
    }
  }, [
    expandedDayIds,
    selectedDayId,
    selectedPlaceId,
    selectedPolylineId,
    selectionRevision,
  ]);

  return (
    <ScrollArea
      className="layer-panel-scroll trip-sidebar-scroll"
      viewportRef={scrollRef}
      contentClassName="trip-sidebar-scroll-content"
    >
      {days.map((day, index) => (
        <DayLayerSection
          key={day.id}
          day={day}
          dayIndex={index}
          expanded={expandedDayIds.has(day.id)}
          placeDropTargetPending={placeDragHoverDayId === day.id}
          active={selectedDayId === day.id}
          visible={visibleDayIds.has(day.id)}
          selectedPlaceIds={selectedPlaceIds}
          selectedPolylineIds={selectedPolylineIds}
          reorder={reorder}
          dayReorder={dayReorder}
          dayDropIndicator={
            dayDropIndicator?.dayId === day.id
              ? dayDropIndicator.position
              : null
          }
          onBeforeLayerItemDrag={beforeLayerItemDrag}
          editingPlaceId={
            day.places.some((place) => place.id === editingPlaceId)
              ? editingPlaceId
              : null
          }
          detailPlaceId={
            day.places.some((place) => place.id === detailPlaceId)
              ? detailPlaceId
              : null
          }
          detailPolylineId={
            day.polylines.some((polyline) => polyline.id === detailPolylineId)
              ? detailPolylineId
              : null
          }
          onRenameDay={onRenameDay}
          onImportDayFile={setImportTarget}
          onUpdateDayColor={onUpdateDayColor}
          onShuffleDayPlaces={onShuffleDayPlaces}
          onRequestDeleteDay={onRequestDeleteDay}
          onRenamePlace={renamePlaceWithAnalytics}
          onUpdatePlaceStyle={onUpdatePlaceStyle}
          onUpdatePlaceOrderLock={onUpdatePlaceOrderLock}
          onStartPlaceNameEditing={startPlaceNameEditing}
          onFinishPlaceNameEditing={finishPlaceNameEditing}
          onOpenPlaceDetails={onOpenPlaceDetails}
          onOpenPolylineDetails={onOpenPolylineDetails}
          validationByItemKey={validationByItemKey}
          onSelectPlace={onSelectPlace}
          onFocusPlace={onFocusPlace}
          onSelectPolyline={onSelectPolyline}
          onActivateDay={activateDay}
          onToggleExpanded={toggleDayExpanded}
          onToggleDayVisibility={toggleDayVisibility}
        />
      ))}
      {!days.length && (
        <p className="trip-empty-day">
          {L('map:layerPanelContent.description.thereNoTravelPlansYet')}
        </p>
      )}
      {importTarget && (
        <ImportDialog
          target={importTarget}
          onClose={() => setImportTarget(null)}
        />
      )}
    </ScrollArea>
  );
});
