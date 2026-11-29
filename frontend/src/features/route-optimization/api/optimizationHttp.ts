import {
  API_ROUTES,
  isTrouteJobTerminalStatus,
  trouteJobStateSchema,
  type TrouteJobState,
  type TrouteOptimizeResponse,
} from '@trasolve/shared';
import { L } from '@/shared/i18n';
import { captureUnexpectedApiException } from '@/shared/observability/sentry';
import {
  ROUTE_OPTIMIZATION_API_CONFIG,
  type ParsedResponseBody,
  type RouteOptimizationProgress,
  RouteOptimizationApiError,
} from '@/features/route-optimization/api/optimizationApiTypes';
import {
  formatOptimizationJobError,
  readApiError,
  captureContractViolation,
} from '@/features/route-optimization/api/optimizationApiErrors';

export async function getOptimizationJobState(
  jobId: string,
  signal: AbortSignal,
): Promise<TrouteJobState> {
  const response = await fetch(
    `${API_ROUTES.trouteJobs}/${encodeURIComponent(jobId)}`,
    { signal },
  );
  const responseBody = await readResponseBody(response);
  if (!response.ok) {
    const error = new RouteOptimizationApiError(
      readApiError(
        responseBody.body,
        L(
          'routeOptimization:routeOptimizationApi.error.optimizationStatusQueryFailedHttp',
          { status: response.status },
        ),
      ),
      null,
      response.status,
    );
    captureUnexpectedApiException(
      new Error('ROUTE_OPTIMIZATION_UNEXPECTED_HTTP_ERROR'),
      {
        operation: 'route-optimization.get-job',
        httpStatus: response.status,
      },
    );
    throw error;
  }
  const parsed = trouteJobStateSchema.safeParse(responseBody.body);
  if (!responseBody.isJson || !parsed.success || parsed.data.job_id !== jobId) {
    throw captureContractViolation(
      'route-optimization.validate-job',
      L(
        'routeOptimization:routeOptimizationApi.error.optimizationStatusResponseFormatIncorrect',
      ),
    );
  }
  return parsed.data;
}

export function isOptimizationConnectionFailure(cause: unknown): boolean {
  return (
    cause instanceof TypeError ||
    (cause instanceof RouteOptimizationApiError &&
      (cause.httpStatus ?? 0) >= 500)
  );
}

export async function waitForOptimizationResult(
  jobId: string,
  onProgress: (progress: RouteOptimizationProgress) => void,
  signal: AbortSignal,
  submissionReceived: boolean,
): Promise<TrouteJobState> {
  let missingReads = submissionReceived ? 0 : 2;
  let delay = 500;
  for (;;) {
    signal.throwIfAborted();
    let state: TrouteJobState | undefined;
    try {
      state = await getOptimizationJobState(jobId, signal);
    } catch (cause) {
      const isWaitingForSubmission =
        cause instanceof RouteOptimizationApiError &&
        cause.httpStatus === 404 &&
        missingReads > 0;
      if (isWaitingForSubmission) {
        missingReads -= 1;
      } else if (!isOptimizationConnectionFailure(cause)) {
        throw cause;
      }
    }
    if (state) {
      missingReads = 0;
      onProgress(state);
      if (isTrouteJobTerminalStatus(state.status)) {
        return state;
      }
    }
    await waitForReadback(delay, signal);
    delay = Math.min(delay * 2, 4000);
  }
}

function waitForReadback(delay: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => {
      window.clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, delay);
    signal.addEventListener('abort', abort, { once: true });
  });
}

export function getOptimizationResult(
  state: TrouteJobState,
): TrouteOptimizeResponse {
  if (state.status === 'completed') {
    if (state.result) {
      return state.result;
    }
    throw captureContractViolation(
      'route-optimization.completed-without-result',
      L(
        'routeOptimization:routeOptimizationApi.error.completedOptimizationJobHasNoResults',
      ),
    );
  }
  if (state.status === 'failed') {
    throw new RouteOptimizationApiError(
      formatOptimizationJobError(state.error),
      state.error,
    );
  }
  if (state.status === 'cancelled') {
    throw new RouteOptimizationApiError(
      L(
        'routeOptimization:routeOptimizationApi.error.routeOptimizationHasBeenCancelled',
      ),
    );
  }
  throw captureContractViolation(
    'route-optimization.non-terminal-result',
    L(
      'routeOptimization:routeOptimizationApi.error.optimizationProgressConnectionTerminatedWithoutResult',
    ),
  );
}

export async function cancelOptimizationJob(jobId: string): Promise<void> {
  try {
    await fetch(
      `${API_ROUTES.trouteJobs}/${encodeURIComponent(jobId)}/cancel`,
      {
        method: 'POST',
        signal: AbortSignal.timeout(
          ROUTE_OPTIMIZATION_API_CONFIG.cancelTimeoutMs,
        ),
      },
    );
  } catch {
    // 원래 abort/timeout 오류를 유지하기 위한 best-effort 취소 요청이다.
  }
}

export async function readResponseBody(
  response: Response,
): Promise<ParsedResponseBody> {
  const text = await response.text();
  if (text.trim().length === 0) {
    return { body: null, isJson: false };
  }
  try {
    return { body: JSON.parse(text) as unknown, isJson: true };
  } catch {
    return { body: null, isJson: false };
  }
}
