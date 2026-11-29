import { useCallback, useMemo } from 'react';
import type {
  PlaceDetails,
  PlaceStyle,
  TripPolylineMode,
} from '@trasolve/shared';
import type { GeoPoint, MapClickEvent } from '@/shared/types/mapTypes';
import type { TripEditController } from '@/features/map-workspace/controller/TripEditController';
import { createTripPlaceFromGooglePlace } from '@/entities/place';
import type {
  LayerSelectionModifiers,
  useMapWorkspace,
} from '@/features/map-workspace/model/useMapWorkspace';
import type { useSelectedGooglePlace } from '@/features/place-editor';
import {
  createRemoveDayCommand,
  createRemovePlaceCommand,
  createRemovePlacesCommand,
} from '../command/tripCommands';
import { persistTripDeletion } from '../controller/persistTripDeletion';

type MapUi = ReturnType<typeof useMapWorkspace>;
type GooglePlaceSelection = ReturnType<typeof useSelectedGooglePlace>;

export function useMapWorkspaceActions(
  controller: TripEditController,
  ui: MapUi,
  googlePlace: GooglePlaceSelection,
  dayCount: number,
) {
  const {
    close: closeGooglePlace,
    select: selectGooglePlace,
    show: showGooglePlace,
    retry: retryGooglePlace,
  } = googlePlace;
  const {
    selectPlace,
    selectPlaceWithModifiers,
    selectPlaceForDetails,
    selectPolyline,
    selectPolylineWithModifiers,
    selectPolylineForDetails,
    selectDay,
    toggleDayVisibility,
    clearMapSelection,
    clearPlaceSelection,
  } = ui;
  const selectTripPlace = useCallback(
    (placeId: string) => {
      closeGooglePlace();
      selectPlace(placeId);
    },
    [closeGooglePlace, selectPlace],
  );
  const selectLayerPlace = useCallback(
    (placeId: string, modifiers: LayerSelectionModifiers) => {
      closeGooglePlace();
      selectPlaceWithModifiers(placeId, modifiers);
    },
    [closeGooglePlace, selectPlaceWithModifiers],
  );
  const selectLayerPlaceForDetails = useCallback(
    (placeId: string) => {
      closeGooglePlace();
      selectPlaceForDetails(placeId);
    },
    [closeGooglePlace, selectPlaceForDetails],
  );
  const selectLayerPlaceForDrag = useCallback(
    (placeId: string) => {
      closeGooglePlace();
      selectPlace(placeId);
    },
    [closeGooglePlace, selectPlace],
  );
  const selectTripPolyline = useCallback(
    (polylineId: string, anchor?: GeoPoint) => {
      closeGooglePlace();
      selectPolyline(polylineId, anchor);
    },
    [closeGooglePlace, selectPolyline],
  );
  const selectLayerPolyline = useCallback(
    (polylineId: string, modifiers: LayerSelectionModifiers) => {
      closeGooglePlace();
      selectPolylineWithModifiers(polylineId, modifiers);
    },
    [closeGooglePlace, selectPolylineWithModifiers],
  );
  const selectLayerPolylineForDetails = useCallback(
    (polylineId: string) => {
      closeGooglePlace();
      selectPolylineForDetails(polylineId);
    },
    [closeGooglePlace, selectPolylineForDetails],
  );
  const handleMapClick = useCallback(
    ({ placeId, lat, lng }: MapClickEvent) => {
      if (placeId) {
        clearMapSelection();
        selectGooglePlace(placeId, { lat, lng });
        return;
      }
      closeGooglePlace();
      clearMapSelection();
    },
    [clearMapSelection, closeGooglePlace, selectGooglePlace],
  );
  const selectSearchedGooglePlace = useCallback(
    (place: PlaceDetails) => {
      clearMapSelection();
      showGooglePlace(place);
    },
    [clearMapSelection, showGooglePlace],
  );
  const addGooglePlace = useCallback(
    async (dayId: string, place: PlaceDetails) => {
      const saved = await controller.addPlace(
        dayId,
        createTripPlaceFromGooglePlace(place),
      );
      if (saved) {
        closeGooglePlace();
      }
      return saved;
    },
    [closeGooglePlace, controller],
  );
  const removeTripPlace = useCallback(
    (placeId: string) =>
      persistTripDeletion(
        controller,
        createRemovePlaceCommand(placeId),
        clearPlaceSelection,
      ),
    [clearPlaceSelection, controller],
  );
  const addLayer = useCallback(
    () => void controller.addDay(`Day ${dayCount + 1}`),
    [controller, dayCount],
  );
  const moveDay = useCallback(
    (dayId: string, targetIndex: number) =>
      void controller.moveDay(dayId, targetIndex),
    [controller],
  );
  const removeDay = useCallback(
    (dayId: string) =>
      persistTripDeletion(controller, createRemoveDayCommand(dayId)),
    [controller],
  );
  const renameTrip = useCallback(
    (title: string) => void controller.renameTrip(title),
    [controller],
  );
  const renameDay = useCallback(
    (dayId: string, title: string) => void controller.renameDay(dayId, title),
    [controller],
  );
  const updateDayColor = useCallback(
    (dayId: string, color: string) =>
      void controller.updateDayColor(dayId, color),
    [controller],
  );
  const movePlace = useCallback(
    (placeId: string, targetDayId: string, targetIndex: number) =>
      void controller.movePlace(placeId, targetDayId, targetIndex),
    [controller],
  );
  const shuffleDayPlaces = useCallback(
    (dayId: string) => void controller.shuffleDayPlaces(dayId),
    [controller],
  );
  const renamePlace = useCallback(
    (placeId: string, name: string) =>
      controller.updatePlace(placeId, { name }),
    [controller],
  );
  const updatePlaceOrderLock = useCallback(
    (placeId: string, orderLocked: boolean) =>
      void controller.updatePlace(placeId, { orderLocked }),
    [controller],
  );
  const updatePlaceStyle = useCallback(
    (placeId: string, style: PlaceStyle) =>
      void controller.updatePlaceStyle(placeId, style),
    [controller],
  );
  const updateTripPlaceVisitTimeRange = useCallback(
    (placeId: string, time: string, visitDurationMinutes: number) =>
      controller.updateVisitTimeRange(placeId, time, visitDurationMinutes),
    [controller],
  );
  const updateTripPlacePreferredDuration = useCallback(
    (placeId: string, preferredDurationMinutes: number) =>
      controller.updatePreferredDuration(placeId, preferredDurationMinutes),
    [controller],
  );
  const updateTripPlaceMemo = useCallback(
    (placeId: string, memo: string) => controller.updateMemo(placeId, memo),
    [controller],
  );
  const updateTripPolylineMode = useCallback(
    (polylineId: string, mode: TripPolylineMode) =>
      controller.updatePolylineMode(polylineId, mode),
    [controller],
  );
  const updateSelectedPolylineModes = useCallback(
    (polylineIds: readonly string[], mode: TripPolylineMode) =>
      controller.updatePolylineModes(polylineIds, mode),
    [controller],
  );
  const removeSelectedPlaces = useCallback(
    (placeIds: readonly string[]) =>
      persistTripDeletion(controller, createRemovePlacesCommand(placeIds)),
    [controller],
  );

  return useMemo(
    () => ({
      layerPanel: {
        onAddLayer: addLayer,
        onSelectPlace: selectLayerPlace,
        onSelectPlaceForDetails: selectLayerPlaceForDetails,
        onSelectPlaceForDrag: selectLayerPlaceForDrag,
        onSelectPolyline: selectLayerPolyline,
        onSelectPolylineForDetails: selectLayerPolylineForDetails,
        onSelectDay: selectDay,
        onToggleDayVisibility: toggleDayVisibility,
        onRenameTrip: renameTrip,
        onMoveDay: moveDay,
        onRemoveDay: removeDay,
        onRenameDay: renameDay,
        onUpdateDayColor: updateDayColor,
        onMovePlace: movePlace,
        onShuffleDayPlaces: shuffleDayPlaces,
        onRenamePlace: renamePlace,
        onUpdatePlaceStyle: updatePlaceStyle,
        onUpdatePlaceOrderLock: updatePlaceOrderLock,
        onUpdatePlaceVisitTimeRange: updateTripPlaceVisitTimeRange,
        onUpdatePlacePreferredDuration: updateTripPlacePreferredDuration,
        onUpdatePlaceMemo: updateTripPlaceMemo,
        onRemovePlace: removeTripPlace,
        onUpdatePolylineMode: updateTripPolylineMode,
      },
      mapViewport: {
        onSelectPlace: selectTripPlace,
        onSelectPolyline: selectTripPolyline,
        onMapClick: handleMapClick,
        onSelectSearchedGooglePlace: selectSearchedGooglePlace,
        onCloseGooglePlace: closeGooglePlace,
        onRetryGooglePlace: retryGooglePlace,
        onAddGooglePlace: addGooglePlace,
        onCloseTripPlace: clearPlaceSelection,
        onUpdateTripPlaceVisitTimeRange: updateTripPlaceVisitTimeRange,
        onUpdateTripPlacePreferredDuration: updateTripPlacePreferredDuration,
        onUpdateTripPlaceMemo: updateTripPlaceMemo,
        onRenameTripPlace: renamePlace,
        onUpdateTripPlaceStyle: updatePlaceStyle,
        onRemoveTripPlace: removeTripPlace,
        onCloseTripPolyline: clearMapSelection,
        onUpdateTripPolylineMode: updateTripPolylineMode,
        onUpdateSelectedPolylineModes: updateSelectedPolylineModes,
        onRemoveSelectedPlaces: removeSelectedPlaces,
        onClearSelection: clearMapSelection,
      },
    }),
    [
      addLayer,
      addGooglePlace,
      clearMapSelection,
      clearPlaceSelection,
      closeGooglePlace,
      retryGooglePlace,
      handleMapClick,
      moveDay,
      removeDay,
      movePlace,
      shuffleDayPlaces,
      removeTripPlace,
      removeSelectedPlaces,
      renameTrip,
      renameDay,
      updateDayColor,
      renamePlace,
      selectTripPlace,
      selectLayerPlace,
      selectLayerPlaceForDetails,
      selectLayerPlaceForDrag,
      selectLayerPolyline,
      selectLayerPolylineForDetails,
      selectTripPolyline,
      selectSearchedGooglePlace,
      selectDay,
      toggleDayVisibility,
      updatePlaceStyle,
      updatePlaceOrderLock,
      updateTripPlacePreferredDuration,
      updateTripPlaceVisitTimeRange,
      updateTripPlaceMemo,
      updateTripPolylineMode,
      updateSelectedPolylineModes,
    ],
  );
}
