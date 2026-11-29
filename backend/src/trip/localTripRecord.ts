import type { Trip } from '@trasolve/shared';

export const deletionMarker = 'trasolve-deleted-trip-v1';
export type TripFileRecord = Trip | typeof deletionMarker;

export function isLocalTripDeletionMarker(
  value: unknown,
): value is typeof deletionMarker {
  return value === deletionMarker;
}
