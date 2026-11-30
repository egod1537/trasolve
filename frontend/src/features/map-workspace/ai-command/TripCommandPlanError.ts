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
  const retryable =
    cause instanceof PlacesHttpError
      ? cause.status === 408 || cause.status === 429 || cause.status >= 500
      : cause instanceof PlacesTransportError;
  return retryable
    ? new TripCommandPlanError(
        'lookup_unavailable',
        L(
          'map:tripCommandPlanPlaceLookup.error.privilegedLocationInformationCouldNotBe',
        ),
        stepId,
      )
    : cause instanceof PlacesHttpError ||
        cause instanceof ExternalApiDisabledError
      ? new TripCommandPlanError('lookup_failed', cause.message, stepId)
      : undefined;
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
