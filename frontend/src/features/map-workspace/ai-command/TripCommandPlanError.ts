import type {
  TripCommandPlanStepId,
  TripCommandPlanValidationError,
  TripCommandPlanValidationErrorCode,
} from '@trasolve/shared';
import { L } from '@/shared/i18n';
import {
  PlacesHttpError,
  PlacesResponseError,
  PlacesTransportError,
} from '@/shared/api/places';
import { ExternalApiDisabledError } from '@/shared/api/externalApiDisabled';

export class TripCommandPlanError extends Error {
  public constructor(
    public readonly code: TripCommandPlanValidationErrorCode,
    message: string,
    public readonly stepId?: TripCommandPlanStepId,
  ) {
    super(message);
    this.name = 'TripCommandPlanError';
  }

  public toValidationError(): TripCommandPlanValidationError {
    return {
      code: this.code,
      message: this.message,
      ...(this.stepId ? { stepId: this.stepId } : {}),
    };
  }
}

export function classifyTripPlanLookupError(
  cause: unknown,
  stepId?: TripCommandPlanStepId,
): TripCommandPlanError | undefined {
  if (cause instanceof PlacesResponseError) {
    return new TripCommandPlanError(
      'lookup_invalid_response',
      cause.message,
      stepId,
    );
  }
  if (cause instanceof PlacesHttpError) {
    return new TripCommandPlanError(
      classifyPlacesHttpError(cause),
      cause.message,
      stepId,
    );
  }
  if (cause instanceof PlacesTransportError) {
    return new TripCommandPlanError(
      cause.timedOut ? 'lookup_timeout' : 'lookup_network_error',
      cause.message,
      stepId,
    );
  }
  if (cause instanceof ExternalApiDisabledError) {
    return new TripCommandPlanError('lookup_failed', cause.message, stepId);
  }
}

function classifyPlacesHttpError({
  status,
  code,
}: PlacesHttpError): TripCommandPlanValidationErrorCode {
  switch (code) {
    case 'PLACES_INVALID_JSON':
    case 'PLACES_INVALID_RESPONSE':
      return 'lookup_invalid_response';
    case 'PLACES_NOT_CONFIGURED':
      return 'lookup_failed';
    case 'PLACES_PROVIDER_DENIED':
      return 'lookup_provider_denied';
    case 'PLACES_NETWORK_ERROR':
      return 'lookup_network_error';
  }
  if (status === 429) {
    return 'lookup_rate_limited';
  }
  if (status === 408 || status === 504) {
    return 'lookup_timeout';
  }
  return status >= 500 ? 'lookup_unavailable' : 'lookup_failed';
}

export function canRetryTripPlanLookup(
  error: TripCommandPlanValidationError | undefined,
): boolean {
  return (
    error?.code === 'lookup_unavailable' ||
    error?.code === 'lookup_rate_limited' ||
    error?.code === 'lookup_timeout' ||
    error?.code === 'lookup_network_error'
  );
}

export function normalizeTripCommandPlanError(
  cause: unknown,
  stepId?: TripCommandPlanStepId,
): TripCommandPlanValidationError {
  return cause instanceof TripCommandPlanError
    ? cause.toValidationError()
    : {
        code: 'internal_error',
        message: L(
          'map:tripCommandPlanError.normalizeTripCommandPlanError.message.travelOrderPlanCannotBeSafely',
        ),
        ...(stepId ? { stepId } : {}),
      };
}
