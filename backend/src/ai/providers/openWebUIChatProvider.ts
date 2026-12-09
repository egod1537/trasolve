import { randomUUID } from 'node:crypto';
import type { ChatRequest, ChatResponse } from '@trasolve/shared';
import type { ChatProvider, ChatStreamOptions } from '../chatProvider.js';
import { OpenWebUIClient, OpenWebUIClientError } from '../openWebUIClient.js';

export class OpenWebUIChatProvider implements ChatProvider {
  public constructor(client: OpenWebUIClient, defaultModel: string) {
    this.client = client;
    this.defaultModel = defaultModel.trim();
  }

  public async chat(
    request: ChatRequest,
    signal?: AbortSignal,
  ): Promise<ChatResponse> {
    const model = request.model ?? this.defaultModel;
    const webSearch = request.webSearch ?? model === this.defaultModel;
    const requestId = randomUUID();
    const startedAt = performance.now();
    if (!model) {
      const error = new OpenWebUIClientError(
        'configuration',
        'The OpenWebUI chat model is not configured.',
      );
      this.logRequest({
        requestId,
        requestedModel: model,
        returnedModel: null,
        elapsedMs: Math.round(performance.now() - startedAt),
        result: 'error',
        errorKind: error.kind,
        upstreamStatus: error.upstreamStatus ?? null,
        upstreamCode: error.upstream?.code ?? null,
        upstreamType: error.upstream?.type ?? null,
        upstreamRequestId: error.upstream?.requestId ?? null,
        retryAfterMs: error.upstream?.retryAfterMs ?? null,
        localAbortSignalTimeout: false,
      });
      throw error;
    }
    try {
      const result = await this.client.chat(
        {
          model,
          messages: request.messages,
          webSearch,
          maxOutputTokens: request.maxOutputTokens,
        },
        signal,
      );
      this.logRequest({
        requestId,
        requestedModel: model,
        returnedModel: result.model,
        elapsedMs: Math.round(performance.now() - startedAt),
        result: 'success',
        errorKind: null,
        upstreamStatus: null,
        upstreamCode: null,
        upstreamType: null,
        upstreamRequestId: null,
        retryAfterMs: null,
        localAbortSignalTimeout: false,
      });
      return {
        model: result.model,
        message: result.message,
        ...(result.webImages ? { webImages: result.webImages } : {}),
      };
    } catch (cause) {
      const error = cause instanceof OpenWebUIClientError ? cause : undefined;
      this.logRequest({
        requestId,
        requestedModel: model,
        returnedModel: null,
        elapsedMs: Math.round(performance.now() - startedAt),
        result: 'error',
        errorKind: error?.kind ?? 'unexpected',
        upstreamStatus: error?.upstreamStatus ?? null,
        upstreamCode: error?.upstream?.code ?? null,
        upstreamType: error?.upstream?.type ?? null,
        upstreamRequestId: error?.upstream?.requestId ?? null,
        retryAfterMs: error?.upstream?.retryAfterMs ?? null,
        localAbortSignalTimeout: error?.kind === 'timeout',
      });
      throw cause;
    }
  }

  public async stream(
    request: ChatRequest,
    options: ChatStreamOptions,
  ): Promise<ChatResponse> {
    const model = request.model ?? this.defaultModel;
    const webSearch = request.webSearch ?? model === this.defaultModel;
    if (!model) {
      throw new OpenWebUIClientError(
        'configuration',
        'The OpenWebUI chat model is not configured.',
      );
    }
    return this.client.stream(
      {
        model,
        messages: request.messages,
        webSearch,
        maxOutputTokens: request.maxOutputTokens,
        allowLongTripPlan: request.tools?.includes('propose_trip_command_plan'),
      },
      options,
    );
  }

  private logRequest(fields: {
    requestId: string;
    requestedModel: string;
    returnedModel: string | null;
    elapsedMs: number;
    result: 'success' | 'error';
    errorKind: string | null;
    upstreamStatus: number | null;
    upstreamCode: string | null;
    upstreamType: string | null;
    upstreamRequestId: string | null;
    retryAfterMs: number | null;
    localAbortSignalTimeout: boolean;
  }): void {
    console.info(JSON.stringify({ event: 'openwebui_chat', ...fields }));
  }

  private readonly client: OpenWebUIClient;
  private readonly defaultModel: string;
}
