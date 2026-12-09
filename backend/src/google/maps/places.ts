import { createHash } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import {
  GOOGLE_MAPS_DEFAULT_LANGUAGE_CODE,
  GOOGLE_MAPS_REGION_CODE,
  placeAutocompleteRequestSchema,
  placeAutocompleteResponseSchema,
  placeDetailsRequestSchema,
  placeDetailsSchema,
  placeIdSchema,
  placeOpeningScheduleSchema,
  type ApiErrorResponse,
  type PlaceAutocompleteRequest,
  type PlaceAutocompleteResponse,
  type PlaceDetailsRequest,
  type PlaceDetails,
} from '@trasolve/shared';
import { ApiError } from './errors.js';
import {
  ExternalApiPolicyError,
  loadExternalApiPolicy,
  type ExternalApiPolicy,
} from '../../configuration/externalApiPolicy.js';
import {
  assertInstrumentedNetworkAllowed,
  instrumentExternalApiFetch,
  resolveInstrumentedExternalApiMode,
} from '../../observability/externalApiUsage/externalApiUsage.js';

export class Places {
  public constructor(
    apiKey: string,
    private readonly timeoutMs = 15000,
    private readonly externalApiPolicy: ExternalApiPolicy = loadExternalApiPolicy(),
  ) {
    this.apiKey = apiKey.trim();
  }

  public async searchAutocomplete(
    request: PlaceAutocompleteRequest,
  ): Promise<PlaceAutocompleteResponse> {
    const input = this.validateRequest(placeAutocompleteRequestSchema, request);
    if (
      resolveInstrumentedExternalApiMode(
        this.externalApiPolicy,
        'google-places',
        'autocomplete',
      ) === 'mock'
    ) {
      return this.mockAutocomplete(input);
    }
    const raw = await this.fetchGoogle('places:autocomplete', {
      method: 'POST',
      fieldMask:
        'suggestions.placePrediction.placeId,suggestions.placePrediction.structuredFormat.mainText.text,suggestions.placePrediction.structuredFormat.secondaryText.text,suggestions.placePrediction.types',
      body: JSON.stringify({
        input: input.input,
        languageCode: input.languageCode ?? GOOGLE_MAPS_DEFAULT_LANGUAGE_CODE,
        regionCode: input.regionCode ?? GOOGLE_MAPS_REGION_CODE,
        sessionToken: input.sessionToken,
        includeQueryPredictions: false,
        includedRegionCodes: input.includedRegionCodes?.map((code) =>
          code === 'GB' ? 'uk' : code.toLowerCase(),
        ),
        locationBias: input.locationBias
          ? {
              circle: {
                center: {
                  latitude: input.locationBias.lat,
                  longitude: input.locationBias.lng,
                },
                radius: input.locationBias.radiusMeters,
              },
            }
          : undefined,
      }),
    });
    const result = this.validateResponse(Places.autocompleteSchema, raw);
    return this.validateResponse(placeAutocompleteResponseSchema, {
      suggestions: result.suggestions.map(({ placePrediction }) => ({
        placeId: placePrediction.placeId,
        text: placePrediction.structuredFormat.mainText.text,
        secondaryText:
          placePrediction.structuredFormat.secondaryText?.text ?? '',
        types: placePrediction.types,
      })),
    });
  }

  public async getPlace(request: PlaceDetailsRequest): Promise<PlaceDetails> {
    const input = this.validateRequest(placeDetailsRequestSchema, request);
    if (
      resolveInstrumentedExternalApiMode(
        this.externalApiPolicy,
        'google-places',
        'details',
      ) === 'mock'
    ) {
      return this.mockPlace(input);
    }
    const query = new URLSearchParams({
      languageCode: input.languageCode ?? GOOGLE_MAPS_DEFAULT_LANGUAGE_CODE,
      regionCode: input.regionCode ?? GOOGLE_MAPS_REGION_CODE,
    });
    if (input.sessionToken) {
      query.set('sessionToken', input.sessionToken);
    }
    const raw = await this.fetchGoogle(
      `places/${encodeURIComponent(input.placeId)}?${query}`,
      {
        method: 'GET',
        fieldMask:
          'id,displayName,formattedAddress,addressComponents,location,rating,userRatingCount,websiteUri,nationalPhoneNumber,internationalPhoneNumber,googleMapsUri,primaryType,primaryTypeDisplayName,currentOpeningHours,regularOpeningHours,timeZone,utcOffsetMinutes',
      },
    );
    const place = this.validateResponse(Places.detailsSchema, raw);
    if (place.id !== input.placeId) {
      throw this.invalidResponse();
    }
    const currentHours = placeOpeningScheduleSchema.safeParse(
      place.currentOpeningHours,
    ).data;
    const regularHours = placeOpeningScheduleSchema.safeParse(
      place.regularOpeningHours,
    ).data;
    return this.validateResponse(placeDetailsSchema, {
      id: place.id,
      name: place.displayName?.text ?? place.formattedAddress ?? input.placeId,
      address: place.formattedAddress,
      countryCode: place.addressComponents?.find(
        (c) =>
          c.types.includes('country') && /^[A-Z]{2}$/.test(c.shortText ?? ''),
      )?.shortText,
      regions: place.addressComponents?.flatMap((c) => {
        const kind =
          c.types.includes('locality') || c.types.includes('postal_town')
            ? 'city'
            : c.types.includes('administrative_area_level_1')
              ? 'region'
              : c.types.includes('country')
                ? 'country'
                : null;
        const names = [
          ...new Set([c.longText, c.shortText].filter((v): v is string => !!v)),
        ];
        return kind && names.length ? [{ kind, names }] : [];
      }),
      location: {
        lat: place.location.latitude,
        lng: place.location.longitude,
      },
      rating: place.rating,
      userRatingCount: place.userRatingCount,
      website: place.websiteUri,
      phoneNumber: place.internationalPhoneNumber ?? place.nationalPhoneNumber,
      googleMapsUrl: place.googleMapsUri,
      category: place.primaryTypeDisplayName?.text ?? place.primaryType,
      openingHours:
        currentHours || regularHours
          ? {
              fetchedAt: new Date().toISOString(),
              timeZone: place.timeZone?.id,
              utcOffsetMinutes: place.utcOffsetMinutes,
              current: currentHours,
              regular: regularHours,
            }
          : undefined,
    });
  }

  public async handleAutocomplete(
    request: IncomingMessage,
    response: ServerResponse,
  ) {
    await this.handleRequest(request, response, 'POST', async () => {
      if (
        request.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !==
        'application/json'
      ) {
        throw new ApiError(
          415,
          'UNSUPPORTED_MEDIA_TYPE',
          'Content-Type을 application/json으로 지정해 주세요.',
        );
      }
      return this.searchAutocomplete(
        this.validateRequest(
          placeAutocompleteRequestSchema,
          await this.readJson(request),
        ),
      );
    });
  }

  public async handlePlace(
    request: IncomingMessage,
    response: ServerResponse,
    encodedPlaceId: string,
  ) {
    await this.handleRequest(request, response, 'GET', async () => {
      let placeId: string;
      try {
        placeId = decodeURIComponent(encodedPlaceId);
      } catch {
        throw this.invalidRequest();
      }
      const query = new URL(request.url ?? '/', 'http://localhost')
        .searchParams;
      const options: Record<string, string> = {};
      for (const [key, value] of query) {
        if (
          !['languageCode', 'regionCode', 'sessionToken'].includes(key) ||
          key in options
        ) {
          throw this.invalidRequest();
        }
        options[key] = value;
      }
      return this.getPlace(
        this.validateRequest(placeDetailsRequestSchema, {
          ...options,
          placeId,
        }),
      );
    });
  }

  private readonly apiKey: string;
  private readonly maxBodyBytes = 16384;

  private static readonly autocompleteSchema = z.object({
    suggestions: z
      .array(
        z.object({
          placePrediction: z.object({
            placeId: placeIdSchema,
            types: z.array(z.string().min(1).max(100)).max(32).default([]),
            structuredFormat: z.object({
              mainText: z.object({ text: z.string().min(1) }),
              secondaryText: z.object({ text: z.string() }).optional(),
            }),
          }),
        }),
      )
      .default([]),
  });

  private static readonly detailsSchema = z.object({
    id: placeIdSchema,
    displayName: z.object({ text: z.string().min(1) }).optional(),
    formattedAddress: z.string().min(1).optional(),
    addressComponents: z
      .array(
        z.object({
          longText: z.string().min(1).optional(),
          shortText: z.string().optional(),
          types: z.array(z.string()).default([]),
        }),
      )
      .optional(),
    location: z.object({
      latitude: z.number().min(-90).max(90),
      longitude: z.number().min(-180).max(180),
    }),
    rating: z.number().min(1).max(5).optional(),
    userRatingCount: z.number().int().nonnegative().optional(),
    websiteUri: z.string().url().optional(),
    nationalPhoneNumber: z.string().min(1).optional(),
    internationalPhoneNumber: z.string().min(1).optional(),
    googleMapsUri: z.string().url().optional(),
    primaryType: z.string().min(1).optional(),
    primaryTypeDisplayName: z.object({ text: z.string().min(1) }).optional(),
    // A partial schedule is unknown; it must never become a closed interval.
    currentOpeningHours: z.unknown().optional(),
    regularOpeningHours: z.unknown().optional(),
    timeZone: z.object({ id: z.string().min(1).max(100) }).optional(),
    utcOffsetMinutes: z.number().int().min(-840).max(840).optional(),
  });

  private async fetchGoogle(
    path: string,
    options: { method: 'POST' | 'GET'; fieldMask: string; body?: string },
  ): Promise<unknown> {
    const operation = options.method === 'POST' ? 'autocomplete' : 'details';
    assertInstrumentedNetworkAllowed(
      this.externalApiPolicy,
      'google-places',
      operation,
    );
    if (!this.apiKey) {
      throw new ApiError(
        503,
        'PLACES_NOT_CONFIGURED',
        '서버의 GOOGLE_PLACES_API_KEY를 설정해 주세요.',
      );
    }
    const signal = AbortSignal.timeout(this.timeoutMs);
    try {
      const response = await instrumentExternalApiFetch(
        'google-places',
        operation,
        () =>
          fetch(`https://places.googleapis.com/v1/${path}`, {
            method: options.method,
            headers: {
              'Content-Type': 'application/json',
              'X-Goog-Api-Key': this.apiKey,
              'X-Goog-FieldMask': options.fieldMask,
            },
            body: options.body,
            signal,
          }),
      );
      if (!response.ok) {
        // Never relay Google's error body or request credentials to the client.
        void response.body?.cancel().catch(() => {});
        if (response.status === 400) {
          throw this.invalidRequest();
        }
        if (response.status === 404 && options.method === 'GET') {
          throw new ApiError(
            404,
            'PLACE_NOT_FOUND',
            '장소를 찾을 수 없습니다.',
          );
        }
        if (response.status === 408 || response.status === 504) {
          throw this.timeout();
        }
        if (response.status === 429) {
          throw new ApiError(
            429,
            'PLACES_RATE_LIMITED',
            'Google 장소 조회 요청이 제한됐습니다.',
          );
        }
        if (response.status === 401 || response.status === 403) {
          throw new ApiError(
            502,
            'PLACES_PROVIDER_DENIED',
            'Google 장소 조회 권한을 확인해 주세요.',
          );
        }
        throw new ApiError(
          502,
          'PLACES_UNAVAILABLE',
          'Google 장소 조회에 실패했습니다.',
        );
      }
      try {
        return await response.json();
      } catch (cause) {
        if (!(cause instanceof SyntaxError)) {
          throw cause;
        }
        throw new ApiError(
          502,
          'PLACES_INVALID_JSON',
          'Google 장소 응답 형식이 올바르지 않습니다.',
        );
      }
    } catch (cause) {
      if (cause instanceof ApiError) {
        throw cause;
      }
      if (signal.aborted) {
        throw this.timeout();
      }
      throw new ApiError(
        502,
        'PLACES_NETWORK_ERROR',
        'Google 장소 서버에 연결할 수 없습니다.',
      );
    }
  }

  private async handleRequest(
    request: IncomingMessage,
    response: ServerResponse,
    method: 'GET' | 'POST',
    action: () => Promise<PlaceAutocompleteResponse | PlaceDetails>,
  ) {
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.setHeader('Cache-Control', 'no-store');
    try {
      if (request.method !== method) {
        response.setHeader('Allow', method);
        throw new ApiError(
          405,
          'METHOD_NOT_ALLOWED',
          `${method} 요청을 사용해 주세요.`,
        );
      }
      const result = await action();
      if (response.destroyed) {
        return;
      }
      response.writeHead(200);
      response.end(JSON.stringify(result));
    } catch (cause) {
      if (response.destroyed) {
        return;
      }
      const error =
        cause instanceof ExternalApiPolicyError
          ? new ApiError(
              503,
              cause.code,
              cause.message,
              undefined,
              cause.service,
            )
          : cause instanceof ApiError
            ? cause
            : new ApiError(
                500,
                'INTERNAL_ERROR',
                '장소 요청을 처리할 수 없습니다.',
              );
      const body: ApiErrorResponse = {
        error: {
          code: error.code,
          message: error.message,
          ...(error.service ? { service: error.service } : {}),
        },
      };
      response.writeHead(error.status);
      response.end(JSON.stringify(body));
    }
  }

  private invalidResponse() {
    return new ApiError(
      502,
      'PLACES_INVALID_RESPONSE',
      'Google 장소 응답 형식이 올바르지 않습니다.',
    );
  }

  private timeout() {
    return new ApiError(
      504,
      'PLACES_TIMEOUT',
      '장소 조회 시간이 초과됐습니다.',
    );
  }

  private invalidRequest() {
    return new ApiError(
      400,
      'INVALID_PLACE_REQUEST',
      '장소 검색어, 장소 ID 또는 검색 옵션을 확인해 주세요.',
    );
  }

  private mockAutocomplete(
    request: PlaceAutocompleteRequest,
  ): PlaceAutocompleteResponse {
    const suffix = this.fixtureHash(request.input);
    return this.validateResponse(placeAutocompleteResponseSchema, {
      suggestions: [
        {
          placeId: `mock-place-${suffix}`,
          text: request.input.trim(),
          secondaryText: 'Trasolve deterministic mock',
          types: ['point_of_interest'],
        },
      ],
    });
  }

  private mockPlace(request: PlaceDetailsRequest): PlaceDetails {
    const hash = this.fixtureHash(request.placeId);
    const latitudeOffset = Number.parseInt(hash.slice(0, 4), 16) / 0xffff;
    const longitudeOffset = Number.parseInt(hash.slice(4, 8), 16) / 0xffff;
    return this.validateResponse(placeDetailsSchema, {
      id: request.placeId,
      name: `Mock place ${hash.slice(0, 8)}`,
      address: 'Trasolve deterministic mock',
      location: {
        lat: 37.5 + latitudeOffset * 0.1,
        lng: 126.9 + longitudeOffset * 0.1,
      },
      category: 'point_of_interest',
    });
  }

  private fixtureHash(value: string): string {
    return createHash('sha256')
      .update('trasolve-external-api-mock-v1', 'utf8')
      .update(value, 'utf8')
      .digest('hex')
      .slice(0, 16);
  }

  private validateRequest<T>(schema: z.ZodType<T>, value: unknown): T {
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      throw this.invalidRequest();
    }
    return parsed.data;
  }

  private validateResponse<T>(schema: z.ZodType<T>, value: unknown): T {
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      throw this.invalidResponse();
    }
    return parsed.data;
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
            new ApiError(
              413,
              'REQUEST_TOO_LARGE',
              '요청 본문은 16KB 이하여야 합니다.',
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
          reject(this.invalidRequest());
        }
      });
      request.on('error', reject);
      request.on('aborted', () => reject(this.invalidRequest()));
    });
  }
}
