import type { Trip, TripInput } from '@trasolve/shared';
import {
  getTripEntityIds,
  mapTripEntityIds,
  type TripEntityIdChanges,
} from '../model/tripEntityIds';

/** History can restore entities whose IDs are absent from the server revision. */
export function prepareTripForSave(trip: Trip, base: Trip): Trip {
  const knownIds = getTripEntityIds(base);
  const aliases: TripEntityIdChanges = {
    day: new Map(),
    place: new Map(),
    polyline: new Map(),
  };
  return mapTripEntityIds(trip, (kind, id) => {
    if (knownIds[kind].has(id) || id.startsWith('pending-')) {
      return id;
    }
    const alias = aliases[kind].get(id) ?? `pending-${crypto.randomUUID()}`;
    aliases[kind].set(id, alias);
    return alias;
  });
}

/** Compare canonical trips while normalizing IDs assigned to newly created items. */
export function semanticTripKey(trip: Trip, base: Trip): string {
  const knownIds = getTripEntityIds(base);
  const labels: TripEntityIdChanges = {
    day: new Map(),
    place: new Map(),
    polyline: new Map(),
  };
  trip.days.forEach((day, dayIndex) => {
    if (!knownIds.day.has(day.id)) {
      labels.day.set(day.id, `new:day:${dayIndex}`);
    }
    day.places.forEach((place, index) => {
      if (!knownIds.place.has(place.id)) {
        labels.place.set(place.id, `new:place:${dayIndex}:${index}`);
      }
    });
    day.polylines.forEach((polyline, index) => {
      if (!knownIds.polyline.has(polyline.id)) {
        labels.polyline.set(polyline.id, `new:polyline:${dayIndex}:${index}`);
      }
    });
  });
  return JSON.stringify(
    createTripInput(
      mapTripEntityIds(trip, (kind, id) => labels[kind].get(id) ?? id),
    ),
  );
}
export function createTripInput(trip: Trip): TripInput {
  return {
    title: trip.title,
    startDate: trip.startDate,
    endDate: trip.endDate,
    days: trip.days.map((day) => ({
      ...day,
      places: day.places.map((place) => ({ ...place })),
      polylines: day.polylines.map((polyline) => ({ ...polyline })),
      layerItems: day.layerItems.map((layerItem) => ({ ...layerItem })),
    })),
  };
}
