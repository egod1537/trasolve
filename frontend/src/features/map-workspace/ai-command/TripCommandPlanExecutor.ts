import {
  reportTripPlanDiagnostic,
  type TripPlanDiagnosticSink,
} from './TripCommandPlanDiagnostics';
import {
  createTripPlanPlaceRequests,
  type TripPlanPlaceRequests,
} from './TripCommandPlanPlaceRequests';
import type { TripPlanPlaceResolution } from './TripCommandPlanPlaceLookup';
import { resolvePlanDestination } from './TripCommandPlanDestination';
import type { RequestedDestination } from './TripCommandPlanRequestedDestination';
import {
  intentConflict,
  validateRequestedTripDayTotal,
} from './TripCommandPlanDayCount';
import {
  explicitDayScope,
  permitsPlaceRemoval,
} from './TripCommandPlanIntentEvidence';
import {
  reconcileDayRouteSegments,
  tripCommandPlanSchema,
  tripSchema,
  type Trip,
  type TripCommandPlanStepId,
  type TripCommandPlanValidationError,
} from '@trasolve/shared';
import type { TripCommand } from '@/features/map-workspace/command/TripCommand';
import { defineTripCommand } from '@/features/map-workspace/command/TripCommand';
import type {
  PersistedBatchOutcome,
  TripEditController,
} from '@/features/map-workspace/controller/TripEditController';
import type { PersistedBatchOptions } from '../controller/persistedTripBatch';
import {
  adaptTripCommandPlanOperation,
  getTripCommandPlanResultKind,
} from '@/features/map-workspace/ai-command/TripCommandPlanAdapter';
import { normalizeTripCommandPlanError } from '@/features/map-workspace/ai-command/TripCommandPlanError';
import { serializeTripCommandPlanState } from '@/features/map-workspace/ai-command/TripCommandPlanFingerprint';
import {
  computeTripCommandPlanDiff,
  type TripCommandPlanDiffEntry,
} from '@/features/map-workspace/ai-command/TripCommandPlanDiff';
import {
  computeTripCommandPlanRisk,
  type TripCommandPlanRisk,
} from '@/features/map-workspace/ai-command/TripCommandPlanRisk';
import {
  resolveTripCommandPlanPlace,
  type TripCommandPlanResultBinding,
  type TripCommandPlanResultKind,
} from '@/features/map-workspace/ai-command/TripCommandPlanResolver';
import { L } from '@/shared/i18n';

/**
 * Deterministic preview of what a prepared plan would change, computed from
 * the same before/after Trip states the preflight already produces. No
 * model reasoning, natural-language reconstruction, or generic patch format
 * is involved (see TripCommandPlanDiff / TripCommandPlanRisk).
 */
import {
  validateBase,
  validateSelection,
  createStepIndexes,
  findUnsupportedOperation,
} from '@/features/map-workspace/ai-command/TripCommandPlanValidation';

export type TripCommandPlanPreview = Readonly<{
  before: Trip;
  after: Trip;
  diff: readonly TripCommandPlanDiffEntry[];
  risk: TripCommandPlanRisk;
}>;

export type PreparedTripCommandPlan = Readonly<{
  tripId: string;
  fingerprint: string;
  operationCount: number;
  confirmationRequired: null;
  commands: readonly TripCommand[];
  baseState: string;
  preview: TripCommandPlanPreview;
}>;

export type PrepareTripCommandPlanResult =
  | { success: true; prepared: PreparedTripCommandPlan }
  | { success: false; error: TripCommandPlanValidationError };

export type ExecutePreparedTripCommandPlanResult =
  | { success: true }
  | {
      success: false;
      error: TripCommandPlanValidationError;
      /** Why a persisted Apply did not complete (conflict, busy, unknown...). */
      outcome?: PersistedBatchOutcome;
    };

export type PrepareTripCommandPlanOptions = {
  userRequest?: string;
  previousUserRequest?: string;
  followUpDestination?: RequestedDestination;
  selectedPlaceIds?: readonly string[];
  signal?: AbortSignal;
  onDiagnostic?: TripPlanDiagnosticSink;
  choosePlace?: TripPlanPlaceResolution['choosePlace'];
  placeRequests?: TripPlanPlaceRequests;
};

export async function prepareTripCommandPlan(
  input: unknown,
  currentTrip: Trip,
  options: PrepareTripCommandPlanOptions = {},
): Promise<PrepareTripCommandPlanResult> {
  const unsupported = findUnsupportedOperation(input);
  if (unsupported) {
    return {
      success: false,
      error: {
        code: 'unsupported_operation',
        message: L(
          'map:tripCommandPlanExecutor.prepareTripCommandPlan.message.containsUnsupportedTravelCommands',
        ),
      },
    };
  }

  const parsed = tripCommandPlanSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: 'schema_invalid',
        message: L(
          'map:tripCommandPlanExecutor.prepareTripCommandPlan.message.travelCommandPlanFormatIncorrect',
        ),
      },
    };
  }

  const plan = parsed.data;
  try {
    options.signal?.throwIfAborted();
    const initialTrip = tripSchema.parse(structuredClone(currentTrip));
    await validateBase(plan, initialTrip, options.onDiagnostic);
    options.signal?.throwIfAborted();
    const selectedPlaceIds = validateSelection(
      options.selectedPlaceIds ?? [],
      initialTrip,
    );
    validateRequestedTripDayTotal(
      plan,
      initialTrip,
      options.userRequest,
      options.onDiagnostic,
    );
    const stepIndexes = createStepIndexes(plan);
    const placeRequests =
      options.placeRequests ?? createTripPlanPlaceRequests(options.signal);
    const destination = await resolvePlanDestination(
      plan,
      placeRequests,
      options.userRequest,
      options.onDiagnostic,
      options.followUpDestination,
      options.previousUserRequest,
      options.choosePlace,
    );
    const stepResultKinds = new Map<
      TripCommandPlanStepId,
      TripCommandPlanResultKind | null
    >(
      plan.operations.map((operation) => [
        operation.stepId,
        getTripCommandPlanResultKind(operation),
      ]),
    );
    const results = new Map<
      TripCommandPlanStepId,
      TripCommandPlanResultBinding
    >();
    const commands: TripCommand[] = [];
    let workingTrip = structuredClone(initialTrip);

    for (const [stepIndex, operation] of plan.operations.entries()) {
      options.signal?.throwIfAborted();
      const context = {
        initialTrip,
        workingTrip,
        selectedPlaceIds,
        stepIndexes,
        stepResultKinds,
        results,
        stepIndex,
        stepId: operation.stepId,
      };
      if (operation.op === 'remove_place') {
        const placeId = resolveTripCommandPlanPlace(operation.place, context);
        const target = workingTrip.days
          .flatMap((day) => day.places)
          .find(({ id }) => id === placeId);
        if (
          target &&
          !permitsPlaceRemoval(
            options.userRequest,
            options.previousUserRequest,
            target.name,
            operation.place.kind === 'selection',
            plan.operations.some(({ op }) => op === 'add_place'),
          )
        ) {
          throw intentConflict();
        }
      }
      const adapted = await adaptTripCommandPlanOperation(operation, context, {
        requests: placeRequests,
        signal: options.signal,
        destination,
        userRequest: options.userRequest,
        previousUserRequest: options.previousUserRequest,
        choosePlace: options.choosePlace,
        onDiagnostic: (event) =>
          reportTripPlanDiagnostic(options.onDiagnostic, {
            ...event,
            operationOrdinal: stepIndex + 1,
          }),
      });
      options.signal?.throwIfAborted();
      for (const command of adapted.commands) {
        workingTrip = applyCommandForPreflight(workingTrip, command);
        commands.push(command);
      }
      if (adapted.result) {
        results.set(operation.stepId, adapted.result);
      }
    }

    validateDayScope(initialTrip, workingTrip, options.userRequest);
    const baseState = serializeTripCommandPlanState(initialTrip);
    const diff = computeTripCommandPlanDiff(initialTrip, workingTrip);
    const risk = computeTripCommandPlanRisk(plan);
    reportTripPlanDiagnostic(options.onDiagnostic, {
      stage: 'plan',
      outcome: 'resolved',
      reason: 'preview_ready',
    });
    return {
      success: true,
      prepared: Object.freeze({
        tripId: plan.base.tripId,
        fingerprint: plan.base.fingerprint,
        operationCount: plan.operations.length,
        confirmationRequired: null,
        commands: Object.freeze([
          createBaseStateGuardCommand(baseState),
          ...commands,
        ]),
        baseState,
        preview: Object.freeze({
          before: initialTrip,
          after: workingTrip,
          diff: Object.freeze(diff),
          risk,
        }),
      }),
    };
  } catch (cause) {
    const error = normalizeTripCommandPlanError(cause);
    if (error.code === 'internal_error' && !options.signal?.aborted) {
      reportTripPlanDiagnostic(options.onDiagnostic, {
        stage: 'plan',
        outcome: 'rejected',
        reason: 'prepare_error',
      });
    }
    return { success: false, error };
  }
}

export async function executePreparedTripCommandPlan(
  prepared: PreparedTripCommandPlan,
  currentTrip: Trip,
  controller: TripEditController,
  options: PersistedBatchOptions & { persist?: boolean } = {},
): Promise<ExecutePreparedTripCommandPlanResult> {
  if (
    currentTrip.id !== prepared.tripId ||
    serializeTripCommandPlanState(currentTrip) !== prepared.baseState
  ) {
    return {
      success: false,
      error: {
        code: 'stale_plan',
        message: L(
          'map:tripCommandPlanExecutor.executePreparedTripCommandPlan.message.tripHasChangedSinceItWas',
        ),
      },
    };
  }

  if (!options.persist) {
    return (await controller.executeBatch(prepared.commands))
      ? { success: true }
      : {
          success: false,
          error: {
            code: 'unsafe_operation',
            message: L(
              'map:tripCommandPlanExecutor.executePreparedTripCommandPlan.message.preparedTravelCommandCannotBeSafely',
            ),
          },
        };
  }
  const outcome = await controller.executePersistedBatchDetailed(
    prepared.commands,
    options,
  );
  if (outcome === 'committed') {
    return { success: true };
  }
  return {
    success: false,
    outcome,
    error:
      outcome === 'conflict'
        ? {
            code: 'stale_plan',
            message: L(
              'map:tripCommandPlanExecutor.executePreparedTripCommandPlan.message.tripHasChangedSinceItWas',
            ),
          }
        : {
            code: 'unsafe_operation',
            message:
              outcome === 'not_committed' || outcome === 'unknown_commit'
                ? L('map:tripEditController.runSave.error.failedSaveTrip')
                : L(
                    'map:tripCommandPlanExecutor.executePreparedTripCommandPlan.message.preparedTravelCommandCannotBeSafely',
                  ),
          },
  };
}

function validateDayScope(
  before: Trip,
  after: Trip,
  request: string | undefined,
) {
  const { only, firstUnchanged } = explicitDayScope(request);
  if (!only && !firstUnchanged) {
    return;
  }
  if (
    only &&
    (only > before.days.length ||
      after.days.length !== before.days.length ||
      after.title !== before.title ||
      after.startDate !== before.startDate ||
      after.endDate !== before.endDate)
  ) {
    throw intentConflict();
  }
  const changed = before.days.some((day, index) => {
    const protectedDay =
      (firstUnchanged && index === 0) || (only && index + 1 !== only);
    const next = after.days[index];
    return (
      protectedDay &&
      (!next ||
        serializeTripCommandPlanState({ ...before, days: [day] }) !==
          serializeTripCommandPlanState({ ...before, days: [next] }))
    );
  });
  if (changed) {
    throw intentConflict();
  }
}

function applyCommandForPreflight(trip: Trip, command: TripCommand): Trip {
  const next = command.apply(trip);
  for (const day of next.days) {
    reconcileDayRouteSegments(day, () => `pending-${crypto.randomUUID()}`);
  }
  return tripSchema.parse(next);
}

function createBaseStateGuardCommand(baseState: string): TripCommand {
  return defineTripCommand((trip) => {
    if (serializeTripCommandPlanState(trip) !== baseState) {
      throw new Error('Stale Trip command plan.');
    }
    return trip;
  });
}
