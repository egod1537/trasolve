import type { Trip } from '@trasolve/shared';
import { L } from '@/shared/i18n';
import { defineTripCommand, type TripCommand } from '../command/TripCommand';
import type { TripEditController } from '../controller/TripEditController';
import {
  collectCanonicalIdChanges,
  mapTripEntityIds,
  type TripEntityIdChanges,
} from '../model/tripEntityIds';
import { commandFingerprint } from './commandFingerprint';
import {
  UnconfirmedCommandError,
  type CommandExecutionContext,
  type CommandOutput,
} from './commandRuntime';

export async function applyWorkspaceEdit(
  controller: TripEditController,
  snapshot: Trip,
  command: TripCommand,
  signal: AbortSignal,
  execution: CommandExecutionContext | undefined,
  data?: Record<string, unknown>,
): Promise<CommandOutput> {
  signal.throwIfAborted();
  const result = (saved: boolean) => ({
    data: { ...data, applied: true, saved },
  });
  if (!execution?.confirmEdit) {
    if (!(await controller.executeBatch([command]))) {
      throw new Error('CHANGE_REJECTED');
    }
    return result(false);
  }
  const saveError = L('map:tripEditController.runSave.error.failedSaveTrip');
  if (!(await controller.save())) {
    throw new Error(saveError);
  }
  signal.throwIfAborted();
  const staleError = L(
    'map:tripCommandPlanExecutor.executePreparedTripCommandPlan.message.tripHasChangedSinceItWas',
  );
  let stale = false;
  const guarded = defineTripCommand((trip) => {
    signal.throwIfAborted();
    const changed = applyToMatchingTrip(snapshot, trip, command);
    if (!changed) {
      stale = true;
      throw new Error(staleError);
    }
    return changed;
  });
  const outcome = await controller.executePersistedBatchDetailed([guarded], {
    onRecovered: (status) =>
      execution.reportRecovery(
        status === 'committed'
          ? { status: 'success', output: result(true) }
          : {
              status: 'error',
              error: status === 'conflict' ? staleError : saveError,
            },
      ),
  });
  signal.throwIfAborted();
  if (outcome === 'committed') {
    return result(true);
  }
  if (outcome === 'unknown_commit') {
    throw unconfirmedWorkspaceEdit(controller);
  }
  throw new Error(
    stale || outcome === 'conflict'
      ? staleError
      : outcome === 'rejected'
        ? L(
            'map:tripCommandDispatcher.applyCommands.error.travelChangeValueIncorrect',
          )
        : saveError,
  );
}

export function unconfirmedWorkspaceEdit(controller: TripEditController) {
  return new UnconfirmedCommandError(
    L('map:tripRecovery.message.unconfirmed'),
    async () => {
      await controller.reconcileUnknownCommit();
    },
  );
}

function applyToMatchingTrip(
  snapshot: Trip,
  trip: Trip,
  command: TripCommand,
): Trip | null {
  const fingerprint = commandFingerprint(trip);
  if (commandFingerprint(snapshot) === fingerprint) {
    return command.apply(trip);
  }
  const changedIds = collectCanonicalIdChanges(snapshot, trip);
  const originalIds: TripEntityIdChanges = {
    day: new Map(),
    place: new Map(),
    polyline: new Map(),
  };
  // Autosave can replace pending IDs without changing the addressed items.
  const confirmed = mapTripEntityIds(snapshot, (kind, id) => {
    const assigned = id.startsWith('pending-')
      ? changedIds[kind].get(id)
      : undefined;
    if (assigned) {
      originalIds[kind].set(assigned, id);
    }
    return assigned ?? id;
  });
  if (commandFingerprint(confirmed) !== fingerprint) {
    return null;
  }
  const referenced = mapTripEntityIds(
    trip,
    (kind, id) => originalIds[kind].get(id) ?? id,
  );
  return mapTripEntityIds(
    command.apply(referenced),
    (kind, id) => changedIds[kind].get(id) ?? id,
  );
}
