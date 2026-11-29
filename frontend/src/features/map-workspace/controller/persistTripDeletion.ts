import type { DeletionOutcome } from '@/shared/types/deletionOutcome';
import type { TripCommand } from '../command/TripCommand';
import type { TripEditController } from './TripEditController';
import type { CanonicalBatchOutcome } from './persistedTripBatch';

export async function persistTripDeletion(
  controller: TripEditController,
  command: TripCommand,
  onCommitted?: () => void,
): Promise<DeletionOutcome> {
  if (!(await controller.save())) {
    return { status: 'not_committed' };
  }

  let recovered: CanonicalBatchOutcome | undefined;
  const outcome = await controller.executePersistedBatchDetailed(
    [command],
    {
      onRecovered: (status) => {
        recovered = status;
        if (status === 'committed') {
          onCommitted?.();
        }
      },
    },
  );
  if (outcome === 'unknown_commit') {
    const unresolved: DeletionOutcome = {
      status: outcome,
      verify: async () => {
        if (!recovered) {
          await controller.reconcileUnknownCommit();
        }
        return recovered ? { status: recovered } : unresolved;
      },
    };
    return unresolved;
  }
  if (outcome === 'committed') {
    onCommitted?.();
  }
  return {
    status:
      outcome === 'committed' || outcome === 'conflict'
        ? outcome
        : 'not_committed',
  };
}
