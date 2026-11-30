import {
  API_ROUTES,
  getGoogleMapsLocale,
  placeAutocompleteRequestSchema,
  placeAutocompleteResponseSchema,
  placeDetailsRequestSchema,
  placeDetailsSchema,
  type PlaceAutocompleteRequest,
  type PlaceAutocompleteResponse,
  type PlaceDetails,
  type PlaceDetailsRequest,
} from '@trasolve/shared';
import { throwIfExternalApiDisabled } from '@/shared/api/externalApiDisabled';
import { getLanguage, L } from '@/shared/i18n';
import { createRequestCoalescer } from './inflightRequests';

const placeDetailsRequests = createRequestCoalescer<PlaceDetails>();

export class PlacesHttpError extends Error {
  public constructor(public readonly status: number) {
    super(L('errors:places.error.placeLookupFailedHttp', { status }));
  }
}

export class PlacesTransportError extends Error {}

export class PlacesResponseError extends Error {
  public constructor(
    public readonly stage: 'json' | 'schema',
    message: string,
  ) {
    super(message);
  }
}

type SearchOptions = Omit<PlaceAutocompleteRequest, 'input'> & {
  signal?: AbortSignal;
};
type DetailsOptions = Omit<PlaceDetailsRequest, 'placeId'> & {
  signal?: AbortSignal;
};

async function requestPlaces(
  url: string,
  init: RequestInit,
  signal?: AbortSignal,
): Promise<unknown> {
  const timeout = AbortSignal.timeout(20000);
  const response = await fetch(url, {
    ...init,
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  }).catch(rethrowPlacesTransportError);
  if (!response.ok) {
    throwIfExternalApiDisabled(await response.json().catch(() => null));
    throw new PlacesHttpError(response.status);
  }
  try {
    return await response.json();
  } catch (cause) {
    if (!(cause instanceof SyntaxError)) {
      return rethrowPlacesTransportError(cause);
    }
    throw new PlacesResponseError(
      'json',
      L('errors:places.error.placeSearchResponseFormatIncorrect'),
    );
  }
}

function rethrowPlacesTransportError(cause: unknown): never {
  if (
    cause instanceof TypeError ||
    (cause instanceof DOMException && cause.name === 'TimeoutError')
  ) {
    throw new PlacesTransportError(
      L(
        'map:tripCommandPlanPlaceLookup.error.privilegedLocationInformationCouldNotBe',
      ),
    );
  }
  throw cause;
}

export async function searchPlaces(
  input: string,
  { signal, ...options }: SearchOptions = {},
): Promise<PlaceAutocompleteResponse> {
  const request = placeAutocompleteRequestSchema.parse({
    input,
    ...options,
    ...getGoogleMapsLocale(getLanguage()),
  });
  const body = await requestPlaces(
    API_ROUTES.placesAutocomplete,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    },
    signal,
  );
  const parsed = placeAutocompleteResponseSchema.safeParse(body);
  if (!parsed.success) {
    throw new PlacesResponseError(
      'schema',
      L('errors:places.error.placeSearchResponseFormatIncorrect'),
    );
  }
  return parsed.data;
}

export async function getPlace(
  placeId: string,
  { signal, ...options }: DetailsOptions = {},
): Promise<PlaceDetails> {
  const request = placeDetailsRequestSchema.parse({
    placeId,
    ...getGoogleMapsLocale(getLanguage()),
    ...options,
  });
  return placeDetailsRequests(
    JSON.stringify(request),
    (sharedSignal) => fetchPlaceDetails(request, sharedSignal),
    signal,
  );
}

async function fetchPlaceDetails(
  request: PlaceDetailsRequest,
  signal: AbortSignal,
): Promise<PlaceDetails> {
  const query = new URLSearchParams();
  if (request.languageCode) {
    query.set('languageCode', request.languageCode);
  }
  if (request.regionCode) {
    query.set('regionCode', request.regionCode);
  }
  if (request.sessionToken) {
    query.set('sessionToken', request.sessionToken);
  }
  const body = await requestPlaces(
    `${API_ROUTES.places}/${encodeURIComponent(request.placeId)}?${query}`,
    { method: 'GET' },
    signal,
  );
  const parsed = placeDetailsSchema.safeParse(body);
  if (!parsed.success) {
    throw new PlacesResponseError(
      'schema',
      L('errors:places.error.venueDetailResponseFormatIncorrect'),
    );
  }
  return parsed.data;
}
