import {
  getGoogleMapsLocale,
  type GoogleMapsLanguageCode,
  type PlaceAutocompleteResponse,
  type PlaceDetails,
} from '@trasolve/shared';
import { getPlace, searchPlaces } from '@/shared/api/places';
import { getLanguage, L } from '@/shared/i18n';
import { TripCommandPlanError } from './TripCommandPlanError';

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
    if (
      counts[kind] >= limits[kind] ||
      counts.autocomplete + counts.details >= limits.total
    ) {
      throw new TripCommandPlanError(
        'place_lookup_limit',
        L(
          'map:tripCommandPlanPlaceLookup.error.privilegedLocationInformationCouldNotBe',
        ),
      );
    }
    counts[kind]++;
    const result = call().catch((cause: unknown) => {
      pending.delete(key);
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

export function matchingPlaceLanguage(
  name: string,
): GoogleMapsLanguageCode | undefined {
  if (/\p{Script=Hangul}/u.test(name)) {
    return 'ko';
  }
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(name)) {
    return 'ja';
  }
  if (/\p{Script=Cyrillic}/u.test(name)) {
    return 'mn';
  }
  return /\p{Script=Latin}/u.test(name) ? 'en' : undefined;
}
