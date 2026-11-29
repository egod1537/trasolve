import type { Trip, TripInput } from '@trasolve/shared';
import type { CreateTripOptions } from '@/shared/api/trips';

export class TripRevisionConflictError extends Error {
  public constructor(public readonly latestTrip: Trip) {
    super('TRIP_REVISION_CONFLICT');
    this.name = 'TripRevisionConflictError';
  }
}

export class TripUnavailableError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = 'TripUnavailableError';
  }
}

/** Frontend persistence contract; the backend owns the file/DB implementation. */
export interface TripRepository {
  listTrips(signal?: AbortSignal): Promise<Trip[]>;
  getTrip(id: string, signal?: AbortSignal): Promise<Trip>;
  createTrip(
    input: TripInput,
    signal?: AbortSignal,
    options?: CreateTripOptions,
  ): Promise<Trip>;
  saveTrip(
    base: Pick<Trip, 'id' | 'updatedAt'>,
    input: TripInput,
    signal?: AbortSignal,
  ): Promise<Trip>;
  deleteTrip(
    base: Pick<Trip, 'id' | 'updatedAt'>,
    signal?: AbortSignal,
  ): Promise<void>;
}
