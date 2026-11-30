import type { Trip } from '@trasolve/shared';

type TripEntityKind = 'day' | 'place' | 'polyline';
type ResolveId = (kind: TripEntityKind, id: string) => string;
export type TripEntityIdChanges = Record<TripEntityKind, Map<string, string>>;

export function getTripEntityIds(
  trip: Trip,
): Record<TripEntityKind, Set<string>> {
  return {
    day: new Set(trip.days.map((day) => day.id)),
    place: new Set(
      trip.days.flatMap((day) => day.places.map((place) => place.id)),
    ),
    polyline: new Set(
      trip.days.flatMap((day) => day.polylines.map((polyline) => polyline.id)),
    ),
  };
}

export function mapTripEntityIds(trip: Trip, resolve: ResolveId): Trip {
  return {
    ...trip,
    days: trip.days.map((day) => ({
      ...day,
      id: resolve('day', day.id),
      places: day.places.map((place) => ({
        ...place,
        id: resolve('place', place.id),
      })),
      polylines: day.polylines.map((polyline) => ({
        ...polyline,
        id: resolve('polyline', polyline.id),
        fromPlaceId: resolve('place', polyline.fromPlaceId),
        toPlaceId: resolve('place', polyline.toPlaceId),
      })),
      layerItems: day.layerItems.map((item) => ({
        ...item,
        id: resolve(item.type, item.id),
      })),
    })),
  };
}

export function collectCanonicalIdChanges(
  submitted: Trip,
  canonical: Trip,
): TripEntityIdChanges {
  const changes: TripEntityIdChanges = {
    day: new Map(),
    place: new Map(),
    polyline: new Map(),
  };
  const canonicalIds = getTripEntityIds(canonical);
  const retain = (
    kind: TripEntityKind,
    id: string,
    savedId: string | undefined,
  ) => {
    if (savedId && !canonicalIds[kind].has(id)) {
      changes[kind].set(id, savedId);
    }
  };
  submitted.days.forEach((day, index) => {
    const savedDay = canonical.days[index];
    if (!savedDay) {
      return;
    }
    retain('day', day.id, savedDay.id);
    day.places.forEach((place, placeIndex) =>
      retain('place', place.id, savedDay.places[placeIndex]?.id),
    );
    day.polylines.forEach((polyline, polylineIndex) =>
      retain('polyline', polyline.id, savedDay.polylines[polylineIndex]?.id),
    );
  });
  return changes;
}
