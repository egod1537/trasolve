import type {
  TripCommandPlanStepId,
  TripCommandPlanValidationError,
  TripCommandPlanValidationErrorCode,
} from '@trasolve/shared';
import { L } from '@/shared/i18n';
import { PlacesHttpError } from '@/shared/api/places';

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

export function retryableTripPlanLookupError(
  cause: unknown,
  stepId?: TripCommandPlanStepId,
): TripCommandPlanError | undefined {
  const retryable =
    cause instanceof PlacesHttpError
      ? cause.status === 408 || cause.status === 429 || cause.status >= 500
      : cause instanceof TypeError ||
        (cause instanceof DOMException && cause.name === 'TimeoutError');
  return retryable
    ? new TripCommandPlanError(
        'lookup_unavailable',
        L(
          'map:tripCommandPlanPlaceLookup.error.privilegedLocationInformationCouldNotBe',
        ),
        stepId,
      )
    : undefined;
}

export function normalizeTripCommandPlanError(
  cause: unknown,
  stepId?: TripCommandPlanStepId,
): TripCommandPlanValidationError {
  return cause instanceof TripCommandPlanError
    ? cause.toValidationError()
    : {
        code: 'unsafe_operation',
        message: L(
          'map:tripCommandPlanError.normalizeTripCommandPlanError.message.travelOrderPlanCannotBeSafely',
        ),
        ...(stepId ? { stepId } : {}),
      };
}
