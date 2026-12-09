import {
  getGoogleMapsLocale,
  type GoogleMapsLanguageCode,
  type PlaceAutocompleteResponse,
  type PlaceDetails,
} from '@trasolve/shared';
import { getPlace, PlacesHttpError, searchPlaces } from '@/shared/api/places';
import { getLanguage, L } from '@/shared/i18n';
import {
  canRetryTripPlanLookup,
  classifyTripPlanLookupError,
  TripCommandPlanError,
} from './TripCommandPlanError';

const limits = { autocomplete: 21, details: 42, total: 56 } as const;

type PlaceRequestKind = 'autocomplete' | 'details';

/** Same Plan only. Keep the spent budget and completed requests on user Retry. */
export function createTripPlanPlaceRequestScope() {
  return {
    counts: { autocomplete: 0, details: 0 },
    searches: new Map<string, Promise<PlaceAutocompleteResponse>>(),
    details: new Map<string, Promise<PlaceDetails>>(),
    locale: getGoogleMapsLocale(getLanguage()),
  };
}

export function createTripPlanPlaceRequests(
  signal?: AbortSignal,
  scope = createTripPlanPlaceRequestScope(),
) {
  const { counts, searches, details, locale } = scope;
  // A different search in the same attempt can return the same failed ID.
  // Only a new preparation attempt may dispatch that lookup again.
  const failures = new Map<string, unknown>();

  function request<T>(
    kind: PlaceRequestKind,
    pending: Map<string, Promise<T>>,
    key: string,
    call: () => Promise<T>,
  ): Promise<T> {
    signal?.throwIfAborted();
    const existing = pending.get(key);
    if (existing) {
      return existing;
    }
    const failureKey = `${kind}:${key}`;
    if (failures.has(failureKey)) {
      return Promise.reject(failures.get(failureKey));
    }
    if (
      counts[kind] >= limits[kind] ||
      counts.autocomplete + counts.details >= limits.total
    ) {
      throw new TripCommandPlanError(
        'place_lookup_limit',
        L('place:googlePlaceCard.description.failedLoadLocationInformation'),
      );
    }
    counts[kind]++;
    const result = call().catch((cause: unknown) => {
      pending.delete(key);
      failures.set(failureKey, cause);
      throw cause;
    });
    pending.set(key, result);
    return result;
  }

  return {
    languageCode: locale.languageCode,
    search(input: string, countryCode?: string) {
      return request(
        'autocomplete',
        searches,
        JSON.stringify([input, countryCode]),
        () =>
          searchPlaces(input, {
            signal,
            includedRegionCodes: countryCode ? [countryCode] : undefined,
          }),
      );
    },
    details(placeId: string, languageCode = locale.languageCode) {
      return request(
        'details',
        details,
        JSON.stringify([placeId, languageCode]),
        () => getPlace(placeId, { ...locale, languageCode, signal }),
      );
    },
  };
}

export type TripPlanPlaceRequests = ReturnType<
  typeof createTripPlanPlaceRequests
>;

export async function readPlaceCandidateDetails(
  requests: TripPlanPlaceRequests,
  placeId: string,
  languageCode?: GoogleMapsLanguageCode,
): Promise<{ place: PlaceDetails } | { error: TripCommandPlanError }> {
  try {
    return { place: await requests.details(placeId, languageCode) };
  } catch (cause) {
    const error = classifyTripPlanLookupError(cause);
    if (
      error &&
      (error.code === 'lookup_invalid_response' ||
        (canRetryTripPlanLookup(error) &&
          error.code !== 'lookup_rate_limited') ||
        (cause instanceof PlacesHttpError &&
          cause.status === 404 &&
          cause.code === 'PLACE_NOT_FOUND'))
    ) {
      return { error };
    }
    throw cause;
  }
}
