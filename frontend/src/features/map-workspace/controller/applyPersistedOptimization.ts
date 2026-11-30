import type { TripScheduleUpdate } from '@trasolve/shared';
import { L } from '@/shared/i18n';
import { defineTripCommand } from '../command/TripCommand';
import { createApplyOptimizedScheduleCommand } from '../command/tripScheduleCommands';
import type {
  TripEditController,
  PersistedBatchOutcome,
} from './TripEditController';
import type { TripBatchRecoveryHandler } from './persistedTripBatch';

export async function applyPersistedOptimization(
  controller: TripEditController,
  dayId: string,
  schedule: TripScheduleUpdate,
  expectedDay: string,
  onRecovered?: TripBatchRecoveryHandler,
): Promise<PersistedBatchOutcome> {
  if (!(await controller.save())) {
    return 'busy';
  }
  let stale = false;
  const guard = defineTripCommand((trip) => {
    const day = trip.days.find((entry) => entry.id === dayId);
    if (!day || JSON.stringify(day) !== expectedDay) {
      stale = true;
      throw new Error(
        L(
          'map:tripCommandPlanExecutor.executePreparedTripCommandPlan.message.tripHasChangedSinceItWas',
        ),
      );
    }
    return trip;
  });
  const outcome = await controller.executePersistedBatchDetailed(
    [guard, createApplyOptimizedScheduleCommand(dayId, schedule)],
    { onRecovered },
  );
  return stale ? 'conflict' : outcome;
}
