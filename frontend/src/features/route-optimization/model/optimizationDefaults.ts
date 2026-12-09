import type { TripDay } from '@trasolve/shared';
import { isTenMinuteClock } from './optimizationClock';
import {
  getRouteOptimizationTravelMode,
  type RouteOptimizationRequestOptions,
} from './routeOptimization';

export function createDayOptimizationSettings(
  day: TripDay,
): RouteOptimizationRequestOptions {
  const orderedPlaces = [...day.places].sort(
    (left, right) => left.order - right.order,
  );
  const firstPlace = orderedPlaces[0];
  const startTime =
    firstPlace?.time && isTenMinuteClock(firstPlace.time)
      ? firstPlace.time
      : null;
  return {
    selectedStartPlaceId: firstPlace?.id ?? '',
    selectedEndPlaceId: orderedPlaces.at(-1)?.id ?? '',
    startPolicy: startTime ? 'fixed' : 'earliest',
    startTime,
    travelMode: getRouteOptimizationTravelMode(day),
    visitPolicy: 'all-required',
    placePreferences: {},
  };
}
