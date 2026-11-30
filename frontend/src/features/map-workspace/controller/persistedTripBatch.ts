import { type Trip } from '@trasolve/shared';
import type { TripCommand } from '@/features/map-workspace/command/TripCommand';
import { TripCommandDispatcher } from '@/features/map-workspace/command/TripCommandDispatcher';

import {
  TripRevisionConflictError,
  TripUnavailableError,
  type TripRepository,
} from '@/entities/trip';
import type { TripStore } from '@/features/map-workspace/store/TripStore';
import { L } from '@/shared/i18n';
import { createTripInput, semanticTripKey } from './tripPersistenceMapping';
export type PersistedBatchOutcome =
  | 'committed'
  | 'rejected'
  | 'busy'
  | 'destroyed'
  | 'aborted'
  | 'conflict'
  | 'not_committed'
  | 'unavailable'
  | 'unknown_commit';
export type CanonicalBatchOutcome = 'committed' | 'not_committed' | 'conflict';
export type TripBatchRecoveryHandler = (outcome: CanonicalBatchOutcome) => void;
export type PersistedBatchOptions = {
  beforeSave?: (
    before: Trip,
    staged: Trip,
    signal: AbortSignal,
  ) => Promise<void>;
  onRecovered?: TripBatchRecoveryHandler;
};

export type UnconfirmedTripBatch = {
  trip: Trip;
  onRecovered?: TripBatchRecoveryHandler;
};

type PersistedBatchContext = {
  store: TripStore;
  repository: TripRepository;
  tripId: string;
  dispatcher: TripCommandDispatcher;
  isDestroyed: () => boolean;
  clearAutosaveTimer: () => void;
  publish: (trip: Trip) => void;
  markUnknown: (staged: Trip) => void;
  beforeSave: PersistedBatchOptions['beforeSave'];
  release: () => void;
};

type TripBatchReadback =
  | { trip: Trip; unavailable?: never }
  | { unavailable: TripUnavailableError; trip?: never };

export async function readTripBatchCanonical(
  repository: TripRepository,
  id: string,
  signal: AbortSignal,
): Promise<TripBatchReadback | null> {
  try {
    const trip = await repository.getTrip(id, signal);
    return !signal.aborted && trip.id === id ? { trip } : null;
  } catch (cause) {
    return !signal.aborted && cause instanceof TripUnavailableError
      ? { unavailable: cause }
      : null;
  }
}

export function publishTripBatchReadback(
  before: Trip,
  staged: Trip,
  canonical: TripBatchReadback,
  context: Pick<PersistedBatchContext, 'store' | 'dispatcher' | 'publish'>,
): CanonicalBatchOutcome | 'unavailable' {
  if (canonical.unavailable) {
    context.dispatcher.resetHistory();
    context.store.setState({
      trip: before,
      status: 'unavailable',
      error: canonical.unavailable.message,
    });
    return 'unavailable';
  }
  const outcome = resolvePersistedTripBatch(
    before,
    staged,
    canonical.trip,
    context.dispatcher,
  );
  context.publish(canonical.trip);
  return outcome;
}

function resolvePersistedTripBatch(
  before: Trip,
  staged: Trip,
  canonical: Trip,
  dispatcher: TripCommandDispatcher,
): CanonicalBatchOutcome {
  // Newly created entities can have different IDs after canonical readback.
  const canonicalKey = semanticTripKey(canonical, before);
  if (canonicalKey === semanticTripKey(staged, before)) {
    dispatcher.recordConfirmedChange(before);
    return 'committed';
  }
  if (canonicalKey === semanticTripKey(before, before)) {
    return 'not_committed';
  }
  dispatcher.resetHistory();
  return 'conflict';
}

export async function runPersistedTripBatch(
  commands: readonly TripCommand[],
  controller: AbortController,
  context: PersistedBatchContext,
): Promise<PersistedBatchOutcome> {
  const before = context.store.getState();
  let staged = before;
  const dispatcher = new TripCommandDispatcher({
    getState: () => staged,
    setState: (state) => {
      staged = state;
    },
    subscribe: () => () => {},
  });
  context.clearAutosaveTimer();
  context.store.setState({ ...before, status: 'saving', error: null });
  let saveAttempted = false;
  try {
    if (!(await dispatcher.executeBatch(commands))) {
      // Nothing was sent to the server; restore the untouched snapshot.
      if (!context.isDestroyed() && !controller.signal.aborted) {
        context.store.setState({ ...before, status: 'ready', error: null });
      }
      if (controller.signal.aborted) {
        return context.isDestroyed() ? 'destroyed' : 'aborted';
      }
      return 'rejected';
    }
    if (context.beforeSave && !controller.signal.aborted) {
      await context.beforeSave(before.trip, staged.trip, controller.signal);
    }
    if (controller.signal.aborted) {
      return context.isDestroyed() ? 'destroyed' : 'aborted';
    }
    saveAttempted = true;
    const saved = await context.repository.saveTrip(
      before.trip,
      createTripInput(staged.trip),
      controller.signal,
    );
    const canonical = await context.repository.getTrip(
      context.tripId,
      controller.signal,
    );
    if (context.isDestroyed() || controller.signal.aborted) {
      return context.isDestroyed() ? 'destroyed' : 'aborted';
    }
    if (saved.id !== context.tripId || canonical.id !== context.tripId) {
      throw new Error(
        L('map:tripEditController.error.savedTripDifferentFromCurrentSession'),
      );
    }
    if (
      JSON.stringify(createTripInput(saved)) !==
      JSON.stringify(createTripInput(canonical))
    ) {
      throw new TripRevisionConflictError(canonical);
    }
    context.dispatcher.recordConfirmedChange(before.trip);
    context.publish(canonical);
    return 'committed';
  } catch (cause) {
    if (context.isDestroyed() || controller.signal.aborted) {
      return context.isDestroyed() ? 'destroyed' : 'aborted';
    }
    if (!saveAttempted) {
      context.store.setState({ ...before, status: 'ready', error: null });
      return 'rejected';
    }
    // A failed response may follow a committed write. Decide only from the
    // canonical Trip: never assume success or failure without reading it.
    const canonical =
      cause instanceof TripRevisionConflictError
        ? { trip: cause.latestTrip }
        : cause instanceof TripUnavailableError
          ? { unavailable: cause }
          : await readTripBatchCanonical(
              context.repository,
              context.tripId,
              controller.signal,
            );
    if (context.isDestroyed() || controller.signal.aborted) {
      return context.isDestroyed() ? 'destroyed' : 'aborted';
    }
    if (!canonical) {
      context.markUnknown(staged.trip);
      context.store.setState({
        trip: before.trip,
        status: 'error',
        error: L('map:tripRecovery.message.unconfirmed'),
      });
      return 'unknown_commit';
    }
    return publishTripBatchReadback(
      before.trip,
      staged.trip,
      canonical,
      context,
    );
  } finally {
    context.release();
  }
}
