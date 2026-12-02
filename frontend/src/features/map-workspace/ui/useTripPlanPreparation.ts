import { useEffect, useEffectEvent, useMemo, useState } from 'react';
import {
  placeAutocompleteRequestSchema,
  type Trip,
  type TripCommandPlan,
  type TripCommandPlanValidationError,
} from '@trasolve/shared';
import { isDebugMode } from '@/shared/config/debugMode';
import { L } from '@/shared/i18n';
import {
  prepareTripCommandPlan,
  type PreparedTripCommandPlan,
} from '../ai-command/TripCommandPlanExecutor';
import type {
  TripPlanPlaceAnswer,
  TripPlanPlaceChoice,
} from '../ai-command/TripCommandPlanPlaceLookup';
import type { RequestedDestination } from '../ai-command/TripCommandPlanRequestedDestination';
import { serializeTripCommandPlanState } from '../ai-command/TripCommandPlanFingerprint';
import { normalizeTripCommandPlanError } from '../ai-command/TripCommandPlanError';
import {
  createTripPlanPlaceRequests,
  createTripPlanPlaceRequestScope,
} from '../ai-command/TripCommandPlanPlaceRequests';

type RequestContext = {
  requestId: string | undefined;
  planBase?: TripCommandPlan['base'];
  userRequest?: string;
  previousUserRequest?: string;
  followUpDestination?: RequestedDestination;
  selectedPlaceIds: readonly string[];
};

type Choice = TripPlanPlaceChoice & {
  select: (answer: TripPlanPlaceAnswer) => void;
};
type Preparation = {
  key: object;
  prepared?: PreparedTripCommandPlan;
  error?: TripCommandPlanValidationError;
  choice?: Choice;
  isCurrent?: () => boolean;
};

export function useTripPlanPreparation(
  plan: TripCommandPlan | undefined,
  trip: Trip,
  requestContext: string | undefined,
  placeRequestIsCurrent: (requestId: string) => boolean,
  attempt: number,
): Omit<Preparation, 'key'> | undefined {
  const request = useMemo(
    () => readRequestContext(requestContext),
    [requestContext],
  );
  const [state, setState] = useState<Preparation>();
  const addsPlaces =
    plan?.operations.some(({ op }) => op === 'add_place') ?? false;
  const requestRejection = plan
    ? getRequestRejection(request, plan.base, trip.id, placeRequestIsCurrent)
    : undefined;
  const currentRequestId =
    addsPlaces && !requestRejection ? request.requestId : undefined;
  const editableState = useMemo(
    () => serializeTripCommandPlanState(trip),
    [trip],
  );
  const tripId = trip.id;
  const readTrip = useEffectEvent(() => trip);
  const scope = useMemo(
    () => (currentRequestId ? createTripPlanPlaceRequestScope() : undefined),
    [currentRequestId],
  );
  const selections = useMemo(
    () => new Map<string, TripPlanPlaceAnswer>(),
    [currentRequestId],
  );
  const key = useMemo(
    () => ({ plan, tripId, editableState, request, requestRejection, attempt }),
    [plan, tripId, editableState, request, requestRejection, attempt],
  );

  useEffect(() => {
    const debug = import.meta.env.DEV && isDebugMode(window.location.search);
    if (!plan || requestRejection) {
      if (debug && requestRejection) {
        console.debug('trip_plan_prepare', {
          stage: 'plan',
          outcome: 'rejected',
          reason: requestRejection,
        });
      }
      return;
    }
    const snapshot = readTrip();
    const abort = new AbortController();
    const { signal } = abort;
    const attemptId = debug ? crypto.randomUUID() : undefined;
    let diagnosticCount = 0;
    const current = () =>
      !signal.aborted &&
      !!request.requestId &&
      placeRequestIsCurrent(request.requestId);
    const choosePlace = (offer: TripPlanPlaceChoice) => {
      signal.throwIfAborted();
      const selectionKey = JSON.stringify([
        offer.kind ?? 'place',
        offer.stepId,
        offer.kind === 'refine' ? offer.query : offer.name,
        offer.kind === 'refine' ? undefined : offer.refineQuery,
      ]);
      const isValid = (value: TripPlanPlaceAnswer) => {
        if (offer.kind === 'refine') {
          return placeAutocompleteRequestSchema.shape.input.safeParse(value)
            .success;
        }
        return typeof value === 'string'
          ? offer.candidates.some((candidate) => candidate.id === value)
          : offer.refineQuery !== undefined &&
              placeAutocompleteRequestSchema.shape.input.safeParse(value.query)
                .success;
      };
      const previous = selections.get(selectionKey);
      if (current() && previous !== undefined && isValid(previous)) {
        return Promise.resolve(previous);
      }
      return new Promise<TripPlanPlaceAnswer>((resolve, reject) => {
        const onAbort = () => reject(signal.reason);
        signal.addEventListener('abort', onAbort, { once: true });
        let settled = false;
        setState({
          key,
          choice: {
            ...offer,
            select(answer) {
              if (settled || !current() || !isValid(answer)) {
                return;
              }
              settled = true;
              selections.set(selectionKey, answer);
              signal.removeEventListener('abort', onAbort);
              setState((latest) => (latest?.key === key ? undefined : latest));
              resolve(answer);
            },
          },
        });
      });
    };
    // A superseded render must release its action before it can start a lookup.
    const start = window.requestAnimationFrame(() => {
      void prepareTripCommandPlan(plan, snapshot, {
        signal,
        ...request,
        choosePlace,
        placeRequests: createTripPlanPlaceRequests(signal, scope),
        onDiagnostic: debug
          ? (event) => {
              if (current() && diagnosticCount++ < 64) {
                console.debug('trip_plan_prepare', { attemptId, ...event });
              }
            }
          : undefined,
      }).then(
        (result) => {
          if (!current()) {
            return;
          }
          setState(
            result.success
              ? { key, prepared: result.prepared, isCurrent: current }
              : { key, error: result.error },
          );
        },
        (cause: unknown) => {
          if (current()) {
            setState({ key, error: normalizeTripCommandPlanError(cause) });
          }
        },
      );
    });
    return () => {
      window.cancelAnimationFrame(start);
      abort.abort();
    };
  }, [
    key,
    placeRequestIsCurrent,
    plan,
    request,
    requestRejection,
    scope,
    selections,
  ]);

  if (requestRejection) {
    return {
      error: {
        code: 'stale_plan',
        message: L(
          'map:tripCommandPlanError.normalizeTripCommandPlanError.message.travelOrderPlanCannotBeSafely',
        ),
      },
    };
  }
  return state?.key === key ? state : undefined;
}

function getRequestRejection(
  request: RequestContext,
  base: TripCommandPlan['base'],
  tripId: string,
  isCurrent: (requestId: string) => boolean,
) {
  if (!request.requestId || !request.planBase) {
    return 'request_context_missing';
  }
  if (!isCurrent(request.requestId)) {
    return 'request_superseded';
  }
  if (request.planBase.tripId !== tripId || base.tripId !== tripId) {
    return 'request_trip_mismatch';
  }
  if (request.planBase.fingerprint !== base.fingerprint) {
    return 'request_fingerprint_mismatch';
  }
}

function readRequestContext(context: string | undefined): RequestContext {
  try {
    const value: unknown = JSON.parse(context ?? 'null');
    if (
      value &&
      typeof value === 'object' &&
      'version' in value &&
      value.version === 1
    ) {
      const ids =
        'selectedPlaceIds' in value ? value.selectedPlaceIds : undefined;
      return {
        requestId:
          'requestId' in value && typeof value.requestId === 'string'
            ? value.requestId
            : undefined,
        planBase: readPlanBase(
          'planBase' in value ? value.planBase : undefined,
        ),
        followUpDestination: readDestination(
          'followUpDestination' in value
            ? value.followUpDestination
            : undefined,
        ),
        userRequest:
          'userRequest' in value && typeof value.userRequest === 'string'
            ? value.userRequest
            : undefined,
        previousUserRequest:
          'previousUserRequest' in value &&
          typeof value.previousUserRequest === 'string'
            ? value.previousUserRequest
            : undefined,
        selectedPlaceIds:
          Array.isArray(ids) && ids.every((id) => typeof id === 'string')
            ? ids
            : [],
      };
    }
  } catch {
    // An unrecognized stored request must not authorize another search.
  }
  return {
    requestId: undefined,
    selectedPlaceIds: [],
  };
}

function readPlanBase(value: unknown): TripCommandPlan['base'] | undefined {
  if (
    value &&
    typeof value === 'object' &&
    'tripId' in value &&
    typeof value.tripId === 'string' &&
    'fingerprint' in value &&
    typeof value.fingerprint === 'string'
  ) {
    return { tripId: value.tripId, fingerprint: value.fingerprint };
  }
}

function readDestination(value: unknown): RequestedDestination | undefined {
  if (
    value &&
    typeof value === 'object' &&
    'destination' in value &&
    typeof value.destination === 'string'
  ) {
    return {
      destination: value.destination,
      qualifier:
        'qualifier' in value && typeof value.qualifier === 'string'
          ? value.qualifier
          : undefined,
    };
  }
}
