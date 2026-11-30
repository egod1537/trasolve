import type { Trip } from '@trasolve/shared';
import {
  TripRevisionConflictError,
  TripUnavailableError,
  type TripRepository,
} from '@/entities/trip';
import type { TripStore } from '../store/TripStore';
import { L } from '@/shared/i18n';
import {
  collectCanonicalIdChanges,
  mapTripEntityIds,
  type TripEntityIdChanges,
} from '../model/tripEntityIds';
import {
  createTripInput,
  prepareTripForSave,
  semanticTripKey,
} from './tripPersistenceMapping';

export type PendingSave = {
  controller: AbortController;
  revision: number;
  trip: Trip;
  base: Trip;
};
type SaveContext = {
  repository: TripRepository;
  store: TripStore;
  isCurrent: () => boolean;
  getRevision: () => number;
  markSaved: (trip: Trip, idChanges: TripEntityIdChanges) => void;
  onConflict: () => void;
  release: () => void;
};
export async function runTripSave(
  pending: PendingSave,
  context: SaveContext,
): Promise<boolean> {
  try {
    const saved = await persistTripSave(pending, context.repository);
    if (!context.isCurrent()) {
      return false;
    }
    if (saved.id !== pending.base.id) {
      throw new Error(
        L('map:tripEditController.error.savedTripDifferentFromCurrentSession'),
      );
    }
    const idChanges = collectCanonicalIdChanges(pending.trip, saved);
    context.markSaved(saved, idChanges);
    const current = context.store.getState();
    if (context.getRevision() === pending.revision) {
      context.store.setState({ trip: saved, status: 'ready', error: null });
    } else {
      const trip = mapTripEntityIds(
        current.trip,
        (kind, id) => idChanges[kind].get(id) ?? id,
      );
      context.store.setState({
        trip: { ...trip, updatedAt: saved.updatedAt },
        status: 'dirty',
        error: null,
      });
    }
    return true;
  } catch (cause) {
    if (!context.isCurrent()) {
      return false;
    }
    const current = context.store.getState();
    if (
      cause instanceof TripRevisionConflictError ||
      cause instanceof TripUnavailableError
    ) {
      context.onConflict();
      context.store.setState({
        ...current,
        status: 'conflict',
        error: cause instanceof TripUnavailableError ? cause.message : null,
      });
      return false;
    }
    context.store.setState({
      ...current,
      status: 'error',
      error:
        cause instanceof Error
          ? cause.message
          : L('map:tripEditController.runSave.error.failedSaveTrip'),
    });
    return false;
  } finally {
    context.release();
  }
}

async function persistTripSave(
  { trip, base, controller }: PendingSave,
  repository: TripRepository,
): Promise<Trip> {
  try {
    return await repository.saveTrip(
      base,
      createTripInput(prepareTripForSave(trip, base)),
      controller.signal,
    );
  } catch (cause) {
    if (
      cause instanceof TripRevisionConflictError &&
      semanticTripKey(trip, base) === semanticTripKey(cause.latestTrip, base)
    ) {
      return cause.latestTrip;
    }
    throw cause;
  }
}
