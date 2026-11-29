import { useEffect, useMemo, useState } from 'react';
import type {
  Trip,
  TripCommandPlan,
  TripCommandPlanValidationError,
} from '@trasolve/shared';
import { isDebugMode } from '@/shared/config/debugMode';
import { L } from '@/shared/i18n';
import {
  prepareTripCommandPlan,
  type PreparedTripCommandPlan,
} from '../ai-command/TripCommandPlanExecutor';
import type { TripPlanPlaceChoice } from '../ai-command/TripCommandPlanPlaceLookup';
import {
  createTripPlanPlaceRequests,
  createTripPlanPlaceRequestScope,
} from '../ai-command/TripCommandPlanPlaceRequests';

type RequestContext = {
  requestId: string | undefined;
  tripRevision: string | undefined;
  userRequest: string | undefined;
  selectedPlaceIds: readonly string[];
};

type Choice = TripPlanPlaceChoice & { select: (id: string) => void };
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
  const allowed =
    !addsPlaces ||
    (!!request.requestId &&
      request.tripRevision === trip.updatedAt &&
      placeRequestIsCurrent(request.requestId));
  const currentRequestId = allowed ? request.requestId : undefined;
  const scope = useMemo(
    () => (currentRequestId ? createTripPlanPlaceRequestScope() : undefined),
    [currentRequestId],
  );
  const key = useMemo(
    () => ({ plan, trip, request, allowed, attempt }),
    [plan, trip, request, allowed, attempt],
  );

  useEffect(() => {
    if (!plan || !allowed) {
      return;
    }
    const abort = new AbortController();
    const { signal } = abort;
    const debug = import.meta.env.DEV && isDebugMode(window.location.search);
    const attemptId = debug ? crypto.randomUUID() : undefined;
    let diagnosticCount = 0;
    const current = () =>
      !signal.aborted &&
      (!addsPlaces ||
        (!!request.requestId && placeRequestIsCurrent(request.requestId)));
    const choosePlace = (offer: TripPlanPlaceChoice) =>
      new Promise<string>((resolve, reject) => {
        signal.throwIfAborted();
        const onAbort = () => reject(signal.reason);
        signal.addEventListener('abort', onAbort, { once: true });
        let settled = false;
        setState({
          key,
          choice: {
            ...offer,
            select(id) {
              if (
                settled ||
                !current() ||
                !offer.candidates.some((candidate) => candidate.id === id)
              ) {
                return;
              }
              settled = true;
              signal.removeEventListener('abort', onAbort);
              setState((latest) => (latest?.key === key ? undefined : latest));
              resolve(id);
            },
          },
        });
      });
    // A superseded render must release its action before it can start a lookup.
    const start = window.requestAnimationFrame(() => {
      void prepareTripCommandPlan(plan, trip, {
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
        () => {
          if (!current()) {
            return;
          }
          setState({
            key,
            error: {
              code: 'unsafe_operation',
              message: L(
                'map:tripCommandPlanExecutor.prepareTripCommandPlan.message.travelCommandPlanFormatIncorrect',
              ),
            },
          });
        },
      );
    });
    return () => {
      window.cancelAnimationFrame(start);
      abort.abort();
    };
  }, [
    addsPlaces,
    allowed,
    key,
    placeRequestIsCurrent,
    plan,
    request,
    scope,
    trip,
  ]);

  if (!allowed) {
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
        tripRevision:
          'tripRevision' in value && typeof value.tripRevision === 'string'
            ? value.tripRevision
            : undefined,
        userRequest:
          'userRequest' in value && typeof value.userRequest === 'string'
            ? value.userRequest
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
    tripRevision: undefined,
    userRequest: undefined,
    selectedPlaceIds: [],
  };
}
