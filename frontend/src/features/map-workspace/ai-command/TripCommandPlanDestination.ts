import {
  reportTripPlanDiagnostic,
  type TripPlanDiagnosticSink,
} from './TripCommandPlanDiagnostics';
import type {
  PlaceAutocompleteResponse,
  PlaceDetails,
  TripCommandPlan,
} from '@trasolve/shared';
import { getPlace, searchPlaces } from '@/shared/api/places';
import { L } from '@/shared/i18n';
import {
  TripCommandPlanError,
  retryableTripPlanLookupError,
} from './TripCommandPlanError';
import { classifyTripDayIntent } from './TripCommandPlanDayCount';
import {
  isValidItineraryDuration,
  readLocalizedItineraryRequest,
} from './TripCommandPlanItineraryRequest';
import {
  normalizePlaceLabel,
  normalizeAdministrativeRegionLabel,
  addressIncludesDestination,
  type VerifiedDestination,
} from './TripCommandPlanPlaceMatch';

type RequestedDestination = { destination: string; qualifier?: string };
type PlaceSuggestion = PlaceAutocompleteResponse['suggestions'][number];

/** Explicit duration syntax only; season adjectives never become invented dates. */
export function readExplicitTripRequest(
  text: string | undefined,
): RequestedDestination | undefined {
  const request = text?.normalize('NFKC').trim() ?? '';
  const localized = readLocalizedItineraryRequest(request);
  if (localized) {
    return localized.destination &&
      isValidItineraryDuration(localized.days, localized.nights)
      ? { destination: localized.destination, qualifier: localized.qualifier }
      : undefined;
  }
  const korean = request.replace(
    /^(?:현재\s*)?(?:(?:이|빈|새)\s+)?(?:여행|일정|지도)에(?:다가)?\s+/u,
    '',
  );
  const match = /^([^\n,;!?]+?)\s+(?:(\d+)\s*박\s*)?(\d+)\s*일(?:\s|$)/u.exec(
    korean,
  );
  return match &&
    isValidItineraryDuration(
      Number(match[3]),
      match[2] ? Number(match[2]) : undefined,
    )
    ? { destination: match[1].trim() }
    : undefined;
}
export function destinationError(): TripCommandPlanError {
  return new TripCommandPlanError(
    'ambiguous_target',
    L('map:tripCommandPlanPlaceLookup.error.thereWasNoSingleSearchResult'),
  );
}
export async function resolvePlanDestination(
  plan: TripCommandPlan,
  userRequest?: string,
  signal?: AbortSignal,
  onDiagnostic?: TripPlanDiagnosticSink,
): Promise<VerifiedDestination | undefined> {
  if (!plan.operations.some((op) => op.op === 'add_place')) {
    return undefined;
  }
  const explicit = readExplicitTripRequest(userRequest);
  const newDays = plan.operations.filter((op) => op.op === 'add_day').length;
  if (!explicit) {
    if (newDays && classifyTripDayIntent(userRequest).kind === 'TOTAL_PLAN') {
      reportTripPlanDiagnostic(onDiagnostic, {
        stage: 'destination',
        outcome: 'rejected',
        reason: 'destination_context',
      });
      throw destinationError();
    }
    return undefined;
  }
  // Total duration is validated against existing + added days by the executor
  // before any lookup. This resolver checks destination identity only.
  let destination: VerifiedDestination;
  try {
    destination = await lookupDestination(explicit, signal, onDiagnostic);
  } catch (cause) {
    if (!(cause instanceof TripCommandPlanError)) {
      reportTripPlanDiagnostic(onDiagnostic, {
        stage: 'destination',
        outcome: 'rejected',
        reason: 'lookup_request_failed',
      });
    }
    throw retryableTripPlanLookupError(cause) ?? cause;
  }
  for (const [index, op] of plan.operations.entries()) {
    if (op.op !== 'add_place' || op.source.kind !== 'search') {
      continue;
    }
    const source = op.source;
    if (source.countryCode && source.countryCode !== destination.countryCode) {
      reportTripPlanDiagnostic(onDiagnostic, {
        stage: 'destination',
        outcome: 'rejected',
        reason: 'plan_destination_conflict',
        operationOrdinal: index + 1,
        hasName: !!source.name,
        hasLocality: !!source.locality,
        hasCountryCode: !!source.countryCode,
      });
      throw destinationError();
    }
  }
  return destination;
}
async function lookupDestination(
  { destination: query, qualifier }: RequestedDestination,
  signal?: AbortSignal,
  onDiagnostic?: TripPlanDiagnosticSink,
): Promise<VerifiedDestination> {
  const search = qualifier ? `${query}, ${qualifier}` : query;
  const response = await searchPlaces(search, { signal });
  const { candidate, enclosing, candidateCount } = selectDestinationCandidate(
    response.suggestions,
    query,
    onDiagnostic,
  );
  const languageCode = /[가-힣]/u.test(query)
    ? 'ko'
    : /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(query)
      ? 'ja'
      : 'en';
  const [city, enclosingRegion] = await Promise.all([
    getPlace(candidate.placeId, { signal, languageCode }),
    enclosing && getPlace(enclosing.placeId, { signal, languageCode }),
  ]);
  const kind = isLocality(candidate) ? 'city' : 'region';
  // The frozen request text is the authority. Neither a search label nor an ID
  // is proof that the returned Details describe the user's destination.
  const requestedRegion = normalizeAdministrativeRegionLabel(query, kind);
  const matchesRequest = (label: string): boolean =>
    requestedRegion.length > 0 &&
    normalizeAdministrativeRegionLabel(label, kind) === requestedRegion;
  const names = regionNames(city, kind).filter(matchesRequest);
  if (
    city.id !== candidate.placeId ||
    !city.countryCode ||
    !city.address?.trim() ||
    !matchesRequest(city.name) ||
    !names.length ||
    (qualifier && !matchesQualifier(city, qualifier)) ||
    (enclosing &&
      (!enclosingRegion ||
        !isInVerifiedRegion(city, enclosingRegion, enclosing.placeId)))
  ) {
    reportTripPlanDiagnostic(onDiagnostic, {
      stage: 'destination',
      outcome: 'rejected',
      reason: 'destination_details',
      candidateCount,
      matchCount: 0,
      identityMatch: city.id === candidate.placeId,
      countryPresent: !!city.countryCode,
      addressPresent: !!city.address?.trim(),
      labelMatch: matchesRequest(city.name),
      typedRegionMatch: names.length > 0,
    });
    throw destinationError();
  }
  const versions = await getDestinationLanguages(
    city,
    languageCode,
    signal,
    onDiagnostic,
  );
  const verifiedNames = [
    ...new Set([query, ...versions.flatMap((p) => regionNames(p, kind))]),
  ];
  const localityAliases = [
    ...new Set([...verifiedNames, ...versions.map((p) => p.name)]),
  ];
  if (!addressIncludesDestination(city.address, localityAliases, kind)) {
    reportTripPlanDiagnostic(onDiagnostic, {
      stage: 'destination',
      outcome: 'rejected',
      reason: 'destination_address',
    });
    throw destinationError();
  }
  reportTripPlanDiagnostic(onDiagnostic, {
    stage: 'destination',
    outcome: 'resolved',
    reason: 'destination_details',
    candidateCount,
    matchCount: 1,
  });
  return Object.freeze({
    requestedLabel: query,
    languageCode,
    countryCode: city.countryCode,
    kind,
    names: Object.freeze(verifiedNames),
    aliases: Object.freeze([
      ...localityAliases,
      ...versions.flatMap((p) => regionNames(p, 'country')),
    ]),
    localityAliases: Object.freeze(localityAliases),
  });
}

function selectDestinationCandidate(
  suggestions: readonly PlaceSuggestion[],
  query: string,
  onDiagnostic: TripPlanDiagnosticSink | undefined,
): {
  candidate: PlaceSuggestion;
  enclosing?: PlaceSuggestion;
  candidateCount: number;
} {
  const places = suggestions.filter(
    (p) => isLocality(p) || p.types.includes('administrative_area_level_1'),
  );
  const unique = [...new Map(places.map((p) => [p.placeId, p])).values()];
  const exact = unique.filter(
    (p) => normalizePlaceLabel(p.text) === normalizePlaceLabel(query),
  );
  const matches = exact.length
    ? exact
    : unique.filter((p) => {
        const kind = isLocality(p) ? 'city' : 'region';
        return (
          normalizeAdministrativeRegionLabel(p.text, kind) ===
          normalizeAdministrativeRegionLabel(query, kind)
        );
      });
  const selected = unique.length === 1 ? unique : matches;
  if (selected.length === 1) {
    return { candidate: selected[0], candidateCount: unique.length };
  }
  const locality = selected.find(isLocality);
  const region = selected.find((p) => !isLocality(p));
  if (selected.length === 2 && locality && region) {
    return {
      candidate: locality,
      enclosing: region,
      candidateCount: unique.length,
    };
  }
  reportTripPlanDiagnostic(onDiagnostic, {
    stage: 'destination',
    outcome: 'rejected',
    reason: 'destination_candidates',
    autocompleteCount: suggestions.length,
    candidateCount: unique.length,
    matchCount: selected.length,
  });
  throw destinationError();
}

async function getDestinationLanguages(
  place: PlaceDetails,
  language: VerifiedDestination['languageCode'],
  signal?: AbortSignal,
  onDiagnostic?: TripPlanDiagnosticSink,
): Promise<PlaceDetails[]> {
  const versions = await Promise.all(
    (['en', 'ja'] as const).map((languageCode) =>
      language === languageCode
        ? place
        : getPlace(place.id, { signal, languageCode }),
    ),
  );
  const verified = versions.every(
    (version) =>
      version.id === place.id &&
      version.countryCode === place.countryCode &&
      version.location.lat === place.location.lat &&
      version.location.lng === place.location.lng,
  );
  if (!verified) {
    reportTripPlanDiagnostic(onDiagnostic, {
      stage: 'destination',
      outcome: 'rejected',
      reason: 'destination_translations',
    });
    throw destinationError();
  }
  return [place, ...versions.filter((version) => version !== place)];
}

function regionNames(
  place: PlaceDetails,
  kind: 'city' | 'region' | 'country',
): string[] {
  return (
    place.regions?.filter((r) => r.kind === kind).flatMap((r) => r.names) ?? []
  );
}

function isLocality(place: { types: readonly string[] }): boolean {
  return place.types.some(
    (type) => type === 'locality' || type === 'postal_town',
  );
}

function matchesQualifier(place: PlaceDetails, qualifier: string): boolean {
  return (
    place.regions?.some((region) =>
      region.names.some((name) =>
        region.kind === 'region'
          ? normalizeAdministrativeRegionLabel(name, 'region') ===
            normalizeAdministrativeRegionLabel(qualifier, 'region')
          : region.kind === 'country' &&
            normalizePlaceLabel(name) === normalizePlaceLabel(qualifier),
      ),
    ) ?? false
  );
}

/** For a city and region with the same label, using the city fits both scopes. */
function isInVerifiedRegion(
  city: PlaceDetails,
  region: PlaceDetails,
  expectedId: string,
): boolean {
  const name = normalizeAdministrativeRegionLabel(region.name, 'region');
  const hasRegion = (place: PlaceDetails) =>
    place.regions?.some(
      (entry) =>
        entry.kind === 'region' &&
        entry.names.some(
          (label) =>
            normalizeAdministrativeRegionLabel(label, 'region') === name,
        ),
    );
  return (
    region.id === expectedId &&
    region.countryCode === city.countryCode &&
    name.length > 0 &&
    Boolean(hasRegion(region) && hasRegion(city))
  );
}

/** Context stored by the UI, not a field returned by the model. */
export function readRequestUserText(
  context: string | undefined,
): string | undefined {
  try {
    const value: unknown = JSON.parse(context ?? 'null');
    return value &&
      typeof value === 'object' &&
      'userRequest' in value &&
      typeof value.userRequest === 'string'
      ? value.userRequest
      : undefined;
  } catch {
    return undefined;
  }
}
