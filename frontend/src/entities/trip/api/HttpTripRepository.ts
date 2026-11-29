import type { Trip, TripInput } from '@trasolve/shared';
import * as trips from '@/shared/api/trips';
import {
  TripRevisionConflictError,
  TripUnavailableError,
  type TripRepository,
} from '@/entities/trip/api/TripRepository';

export class HttpTripRepository implements TripRepository {
  public listTrips(signal?: AbortSignal): Promise<Trip[]> {
    return trips.listTrips(signal);
  }

  public getTrip(id: string, signal?: AbortSignal): Promise<Trip> {
    return this.serialize(
      id,
      async () => (await this.load(id, signal)).trip,
      true,
    );
  }

  public async createTrip(
    input: TripInput,
    signal?: AbortSignal,
    options?: trips.CreateTripOptions,
  ): Promise<Trip> {
    const stored = await trips.createTrip(input, signal, options);
    this.cacheRevision(stored);
    return stored.trip;
  }

  public saveTrip(
    { id, updatedAt }: Pick<Trip, 'id' | 'updatedAt'>,
    input: TripInput,
    signal?: AbortSignal,
  ): Promise<Trip> {
    return this.serialize(id, async () => {
      const base = this.revisions.get(id);
      // A detail read can advance the cache independently of the editor.
      if (!base || base.updatedAt !== updatedAt) {
        const latest = await this.load(id, signal);
        throw new TripRevisionConflictError(latest.trip);
      }
      try {
        const stored = await trips.saveTrip(id, base.revision, input, signal);
        this.cacheRevision(stored);
        return stored.trip;
      } catch (cause) {
        this.throwIfUnavailable(id, cause);
        if (trips.isTripRevisionConflict(cause)) {
          await this.throwConflictWithLatest(id, signal, cause);
        }
        throw cause;
      }
    });
  }

  public deleteTrip(
    base: Pick<Trip, 'id' | 'updatedAt'>,
    signal?: AbortSignal,
  ): Promise<void> {
    const { id } = base;
    return this.serialize(id, async () => {
      try {
        const revision = await this.resolveDeleteRevision(base, signal);
        await trips.deleteTrip(id, revision, signal);
      } catch (cause) {
        if (trips.isTripRevisionConflict(cause)) {
          try {
            await this.throwConflictWithLatest(id, signal, cause);
          } catch (latest) {
            if (signal?.aborted || !(latest instanceof TripUnavailableError)) {
              throw latest;
            }
          }
        } else if (
          cause instanceof TripRevisionConflictError ||
          !(await this.confirmDeletion(id, cause, signal))
        ) {
          throw cause;
        }
      }
      this.revisions.delete(id);
    });
  }

  private readonly revisions = new Map<
    string,
    { revision: string; updatedAt: string }
  >();
  private readonly writes = new Map<string, Promise<unknown>>();

  private async load(
    id: string,
    signal?: AbortSignal,
  ): Promise<trips.StoredTripHandle> {
    try {
      const stored = await trips.getTrip(id, signal);
      this.cacheRevision(stored);
      return stored;
    } catch (cause) {
      this.throwIfUnavailable(id, cause);
      throw cause;
    }
  }

  private throwIfUnavailable(id: string, cause: unknown): void {
    if (
      cause instanceof trips.TripApiError &&
      cause.status === 404 &&
      cause.code === 'TRIP_NOT_FOUND'
    ) {
      this.revisions.delete(id);
      throw new TripUnavailableError(cause.message);
    }
  }

  private async resolveDeleteRevision(
    { id, updatedAt }: Pick<Trip, 'id' | 'updatedAt'>,
    signal?: AbortSignal,
  ): Promise<string> {
    const cached = this.revisions.get(id);
    if (cached?.updatedAt === updatedAt) {
      return cached.revision;
    }
    const latest = await this.load(id, signal);
    if (latest.trip.updatedAt !== updatedAt) {
      throw new TripRevisionConflictError(latest.trip);
    }
    return latest.revision;
  }

  private cacheRevision({ trip, revision }: trips.StoredTripHandle): void {
    const current = this.revisions.get(trip.id)?.revision;
    if (!current || compareRevisions(revision, current) >= 0) {
      this.revisions.set(trip.id, { revision, updatedAt: trip.updatedAt });
    }
  }

  private async throwConflictWithLatest(
    id: string,
    signal: AbortSignal | undefined,
    conflict: unknown,
  ): Promise<never> {
    let latest: trips.StoredTripHandle;
    try {
      latest = await this.load(id, signal);
    } catch (cause) {
      throw cause instanceof TripUnavailableError ? cause : conflict;
    }
    throw new TripRevisionConflictError(latest.trip);
  }

  private async confirmDeletion(
    id: string,
    cause: unknown,
    signal: AbortSignal | undefined,
  ): Promise<boolean> {
    if (signal?.aborted) {
      return false;
    }
    if (cause instanceof TripUnavailableError) {
      return true;
    }
    if (cause instanceof trips.TripApiError && cause.status < 500) {
      return cause.status === 404;
    }
    try {
      await this.load(id, signal);
      return false;
    } catch (readError) {
      return (
        readError instanceof TripUnavailableError ||
        (readError instanceof trips.TripApiError && readError.status === 404)
      );
    }
  }

  private async serialize<Result>(
    id: string,
    operation: () => Promise<Result>,
    recoverPreviousFailure = false,
  ): Promise<Result> {
    const previous = this.writes.get(id) ?? Promise.resolve();
    // A queued write must not proceed after an uncertain or conflicting write.
    // Reads can still recover the canonical state after that failure.
    const current = (
      recoverPreviousFailure ? previous.catch(() => undefined) : previous
    ).then(operation);
    this.writes.set(id, current);
    try {
      return await current;
    } finally {
      if (this.writes.get(id) === current) {
        this.writes.delete(id);
      }
    }
  }
}

export function isTripCreationRejected(cause: unknown): boolean {
  return (
    cause instanceof trips.TripApiError &&
    Boolean(cause.code) &&
    cause.status >= 400 &&
    cause.status < 500
  );
}

function compareRevisions(left: string, right: string): number {
  if (left.length !== right.length) {
    return left.length - right.length;
  }
  return left === right ? 0 : left > right ? 1 : -1;
}
