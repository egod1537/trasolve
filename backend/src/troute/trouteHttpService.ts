import type { IncomingMessage, ServerResponse } from 'node:http';
import type { TokenMeter } from '../billing/billingHttpService.js';
import { BillingError } from '../billing/paymentProvider.js';
import {
  trouteOptimizeRequestSchema,
  routeValidationRequestSchema,
  type ApiErrorResponse,
} from '@trasolve/shared';
import { TrouteClientError, TrouteHttpError } from './errors.js';
import {
  TrouteJobRepository,
  TrouteJobRepositoryError,
} from '../internal/troute/trouteJobRepository.js';
import type { TrouteClient } from './trouteClient.js';
import type { JobEventSubscriptionManager } from '../internal/troute/jobEventSubscriptionManager.js';
import {
  ExternalApiPolicyError,
  loadExternalApiPolicy,
  type ExternalApiPolicy,
} from '../configuration/externalApiPolicy.js';

type TrouteApiErrorResponse = ApiErrorResponse & {
  error: ApiErrorResponse['error'] & { upstreamStatus?: number };
};

export class TrouteHttpService {
  public constructor(
    private readonly client: TrouteClient | null,
    private readonly jobs: TrouteJobRepository,
    private readonly subscriptions: JobEventSubscriptionManager | null = null,
    private readonly partialVisitEnabled = false,
    private readonly externalApiPolicy: ExternalApiPolicy = loadExternalApiPolicy(),
  ) {}

  public setTokenMeter(meter: TokenMeter): void {
    this.tokenMeter = meter;
  }

  public async handleValidation(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.setHeader('Cache-Control', 'no-store');
    const controller = new AbortController();
    const abort = () => {
      if (!response.writableEnded) {
        controller.abort();
      }
    };
    response.once('close', abort);
    try {
      if (request.method !== 'POST') {
        response.setHeader('Allow', 'POST');
        throw new TrouteHttpError(
          405,
          'METHOD_NOT_ALLOWED',
          'POST 요청을 사용해 주세요.',
        );
      }
      if (
        request.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !==
        'application/json'
      ) {
        throw new TrouteHttpError(
          415,
          'UNSUPPORTED_MEDIA_TYPE',
          'Content-Type을 application/json으로 지정해 주세요.',
        );
      }
      if (!this.client) {
        throw this.notConfiguredError();
      }
      const parsed = routeValidationRequestSchema.safeParse(
        await this.readJson(request),
      );
      if (!parsed.success) {
        throw new TrouteHttpError(
          400,
          'INVALID_TROUTE_REQUEST',
          'troute 최적화 요청의 형식과 값을 확인해 주세요.',
        );
      }
      const result = await this.client.validateRoute(
        {
          ...parsed.data,
          route: this.prepareRequestForServer(parsed.data.route),
        },
        controller.signal,
      );
      if (!response.destroyed) {
        response.writeHead(200);
        response.end(JSON.stringify(result));
      }
    } catch (cause) {
      if (!controller.signal.aborted && !response.destroyed) {
        const error = this.toHttpError(cause, null);
        response.writeHead(error.status);
        response.end(
          JSON.stringify({
            error: {
              code: error.code,
              message: error.message,
              ...(error.service ? { service: error.service } : {}),
            },
          }),
        );
      }
    } finally {
      response.off('close', abort);
    }
  }

  public async handle(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    let createdJobId: string | null = null;
    let optimizeRequest: Parameters<TrouteClient['submitJob']>[0] | null = null;
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.setHeader('Cache-Control', 'no-store');
    try {
      if (request.method !== 'POST') {
        response.setHeader('Allow', 'POST');
        throw new TrouteHttpError(
          405,
          'METHOD_NOT_ALLOWED',
          'POST 요청을 사용해 주세요.',
        );
      }
      if (
        request.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !==
        'application/json'
      ) {
        throw new TrouteHttpError(
          415,
          'UNSUPPORTED_MEDIA_TYPE',
          'Content-Type을 application/json으로 지정해 주세요.',
        );
      }
      if (!this.client) {
        throw this.notConfiguredError();
      }

      const parsed = trouteOptimizeRequestSchema.safeParse(
        await this.readJson(request),
      );
      if (!parsed.success) {
        throw new TrouteHttpError(
          400,
          'INVALID_TROUTE_REQUEST',
          'troute 최적화 요청의 형식과 값을 확인해 주세요.',
        );
      }
      optimizeRequest = this.prepareRequestForServer(parsed.data);

      this.externalApiPolicy.resolve('troute', 'submit-job');

      const submit = async (ownerUserId?: string) => {
        this.jobs.create(optimizeRequest!, ownerUserId);
        createdJobId = optimizeRequest!.job_id;
        this.jobs.markGatewayRequestStarted(createdJobId);
        return this.client!.submitJob(optimizeRequest!);
      };
      const acceptedJobId = this.tokenMeter
        ? await this.tokenMeter.run(
            request,
            'optimize',
            submit,
            optimizeRequest.locations.length,
          )
        : await submit();
      void this.subscriptions?.track(acceptedJobId).catch((cause) => {
        console.warn('제출한 troute Job SSE 추적을 시작하지 못했습니다.', {
          jobId: acceptedJobId,
          cause,
        });
      });
      if (response.destroyed) {
        return;
      }
      response.writeHead(202);
      response.end(JSON.stringify({ job_id: acceptedJobId }));
    } catch (cause) {
      if (response.destroyed || response.writableEnded) {
        return;
      }
      const error = this.toHttpError(cause, optimizeRequest);
      if (createdJobId !== null) {
        let synchronized = false;
        try {
          if (this.client) {
            this.jobs.syncRemoteJob(await this.client.getJob(createdJobId));
            synchronized = true;
          }
        } catch (persistenceCause) {
          console.warn(
            '실패한 optimize 요청의 원격 Job을 조회하지 못했습니다.',
            {
              jobId: createdJobId,
              cause: persistenceCause,
            },
          );
        }
        if (!synchronized && this.isDefinitiveRejection(cause)) {
          try {
            this.jobs.markGatewayFailed(createdJobId, {
              code: error.code,
              message: error.message,
              ...(error.upstreamStatus === undefined
                ? {}
                : { detail: `upstream HTTP ${error.upstreamStatus}` }),
            });
          } catch (persistenceCause) {
            console.error('troute Job 실패 상태를 저장하지 못했습니다.', {
              jobId: createdJobId,
              cause: persistenceCause,
            });
          }
        }
      }
      const body: TrouteApiErrorResponse = {
        error: {
          code: error.code,
          message: error.message,
          ...(error.upstreamStatus === undefined
            ? {}
            : { upstreamStatus: error.upstreamStatus }),
          ...(error.service ? { service: error.service } : {}),
        },
      };
      if (response.headersSent) {
        response.end();
        return;
      }
      response.writeHead(error.status);
      response.end(JSON.stringify(body));
    } finally {
      if (createdJobId !== null) {
        this.jobs.markGatewayRequestFinished(createdJobId);
      }
    }
  }

  private readonly maxBodyBytes = 1_048_576;
  private tokenMeter?: TokenMeter;

  private prepareRequestForServer(
    request: Parameters<TrouteClient['submitJob']>[0],
  ): Parameters<TrouteClient['submitJob']>[0] {
    if (this.partialVisitEnabled) {
      return request;
    }
    const locations = request.locations.map(
      ({ required: _required, priority: _priority, ...location }) => location,
    );
    const compatible = { ...request, locations };
    delete compatible.visit_policy;
    return compatible;
  }

  private readJson(request: IncomingMessage): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let size = 0;
      request.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > this.maxBodyBytes) {
          chunks.length = 0;
          reject(
            new TrouteHttpError(
              413,
              'REQUEST_TOO_LARGE',
              '요청 본문은 1MiB 이하여야 합니다.',
            ),
          );
          return;
        }
        chunks.push(chunk);
      });
      request.on('end', () => {
        if (size > this.maxBodyBytes) {
          return;
        }
        try {
          resolve(
            JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown,
          );
        } catch {
          reject(
            new TrouteHttpError(
              400,
              'INVALID_JSON',
              '올바른 JSON 본문을 보내 주세요.',
            ),
          );
        }
      });
      request.on('error', reject);
      request.on('aborted', () =>
        reject(
          new TrouteHttpError(
            400,
            'INVALID_TROUTE_REQUEST',
            'troute 최적화 요청을 읽을 수 없습니다.',
          ),
        ),
      );
    });
  }

  private toHttpError(
    cause: unknown,
    request: Parameters<TrouteClient['submitJob']>[0] | null,
  ): TrouteHttpError {
    if (cause instanceof BillingError) {
      return new TrouteHttpError(cause.status, cause.code, cause.code);
    }
    if (cause instanceof TrouteHttpError) {
      return cause;
    }
    if (cause instanceof ExternalApiPolicyError) {
      return new TrouteHttpError(
        503,
        cause.code,
        cause.message,
        undefined,
        cause.service,
      );
    }
    if (cause instanceof TrouteJobRepositoryError) {
      return cause.kind === 'job_already_exists'
        ? new TrouteHttpError(
            409,
            'TROUTE_JOB_ALREADY_EXISTS',
            '같은 ID의 troute job이 이미 존재합니다.',
          )
        : new TrouteHttpError(
            400,
            'INVALID_TROUTE_REQUEST',
            'troute 최적화 요청의 job_id를 확인해 주세요.',
          );
    }
    if (!(cause instanceof TrouteClientError)) {
      return new TrouteHttpError(
        500,
        'INTERNAL_ERROR',
        'troute 최적화 요청을 처리할 수 없습니다.',
      );
    }

    switch (cause.kind) {
      case 'configuration':
        return this.notConfiguredError();
      case 'invalid_request':
        return new TrouteHttpError(
          400,
          'INVALID_TROUTE_REQUEST',
          'troute 최적화 요청의 형식과 값을 확인해 주세요.',
        );
      case 'timeout':
        return new TrouteHttpError(
          504,
          'TROUTE_TIMEOUT',
          'troute 최적화 요청 시간이 초과됐습니다.',
        );
      case 'connection_failure':
        return new TrouteHttpError(
          503,
          'TROUTE_UNAVAILABLE',
          'troute 서버에 연결할 수 없습니다.',
        );
      case 'invalid_response':
        return new TrouteHttpError(
          502,
          'INVALID_TROUTE_RESPONSE',
          'troute 서버의 응답 형식이 올바르지 않습니다.',
        );
      case 'upstream_http': {
        const upstreamStatus = cause.upstreamStatus;
        if (
          upstreamStatus === 400 &&
          request?.start_policy !== undefined &&
          isInvalidUpstreamRequest(cause.upstreamBody)
        ) {
          return new TrouteHttpError(
            400,
            'TROUTE_START_POLICY_UNSUPPORTED',
            '현재 troute 서버가 선택한 시작 방식을 지원하지 않습니다.',
            upstreamStatus,
          );
        }
        const status =
          upstreamStatus !== undefined &&
          upstreamStatus >= 400 &&
          upstreamStatus < 500
            ? upstreamStatus
            : 502;
        return new TrouteHttpError(
          status,
          'TROUTE_UPSTREAM_ERROR',
          'troute 서버가 최적화 요청을 처리하지 못했습니다.',
          upstreamStatus,
        );
      }
    }
  }

  private isDefinitiveRejection(cause: unknown): boolean {
    return (
      cause instanceof TrouteClientError &&
      cause.kind === 'upstream_http' &&
      cause.upstreamStatus !== undefined &&
      cause.upstreamStatus >= 400 &&
      cause.upstreamStatus < 500
    );
  }

  private notConfiguredError(): TrouteHttpError {
    return new TrouteHttpError(
      503,
      'TROUTE_NOT_CONFIGURED',
      '서버의 TROUTE_BASE_URL 설정을 확인해 주세요.',
    );
  }
}

function isInvalidUpstreamRequest(body: unknown): boolean {
  if (!body || typeof body !== 'object' || !('error' in body)) {
    return false;
  }
  const error = body.error;
  return (
    !!error &&
    typeof error === 'object' &&
    'code' in error &&
    error.code === 'INVALID_REQUEST'
  );
}
