import type { Trip, TripInput } from '@trasolve/shared';
import * as trips from '@/shared/api/trips';
import {
  TripRevisionConflictError,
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
  ): Promise<Trip> {
    const stored = await trips.createTrip(input, signal);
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
        if (trips.isTripRevisionConflict(cause)) {
          await this.throwConflictWithLatest(id, signal, cause);
        }
        throw cause;
      }
    });
  }

  public deleteTrip(id: string, signal?: AbortSignal): Promise<void> {
    return this.serialize(id, async () => {
      // A queued delete must use the revision returned by the preceding write.
      const revision = await this.resolveExpectedRevision(id, signal);
      try {
        await trips.deleteTrip(id, revision, signal);
        this.revisions.delete(id);
      } catch (cause) {
        if (trips.isTripRevisionConflict(cause)) {
          await this.throwConflictWithLatest(id, signal, cause);
        }
        throw cause;
      }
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
    const stored = await trips.getTrip(id, signal);
    this.cacheRevision(stored);
    return stored;
  }

  private resolveExpectedRevision(
    id: string,
    signal?: AbortSignal,
  ): Promise<string> {
    const revision = this.revisions.get(id)?.revision;
    return revision
      ? Promise.resolve(revision)
      : this.load(id, signal).then((stored) => stored.revision);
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
    } catch {
      throw conflict;
    }
    throw new TripRevisionConflictError(latest.trip);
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

function compareRevisions(left: string, right: string): number {
  if (left.length !== right.length) {
    return left.length - right.length;
  }
  return left === right ? 0 : left > right ? 1 : -1;
}
