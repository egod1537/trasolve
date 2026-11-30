import {
  reportTripPlanDiagnostic,
  type TripPlanDiagnosticSink,
} from './TripCommandPlanDiagnostics';
import type {
  PlaceAutocompleteResponse,
  PlaceDetails,
  TripCommandPlan,
} from '@trasolve/shared';
import type { TripPlanPlaceRequests } from './TripCommandPlanPlaceRequests';
import { L } from '@/shared/i18n';
import {
  TripCommandPlanError,
  classifyTripPlanLookupError,
} from './TripCommandPlanError';
import { classifyTripDayIntent } from './TripCommandPlanDayCount';
import {
  isValidItineraryDuration,
  koreanItineraryDuration,
  readLocalizedItineraryRequest,
} from './TripCommandPlanItineraryRequest';
import {
  normalizePlaceLabel,
  normalizeAdministrativeRegionLabel,
  addressIncludesDestination,
  type VerifiedDestination,
} from './TripCommandPlanPlaceMatch';
import { PlacesResponseError } from '@/shared/api/places';

export type RequestedDestination = {
  destination: string;
  qualifier?: string;
};

const affirmativePrefix = /^(?:네|예|그럼|좋아요)[,，]?\s+/u;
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
  const korean = request
    .replace(affirmativePrefix, '')
    .replace(
      /^(?:현재\s*)?(?:(?:이|빈|새)\s+)?(?:여행|일정|지도)에(?:다가)?\s+/u,
      '',
    );
  const duration = koreanItineraryDuration.exec(korean);
  if (
    !duration ||
    !isValidItineraryDuration(
      Number(duration[2]),
      duration[1] ? Number(duration[1]) : undefined,
    )
  ) {
    return undefined;
  }
  const leading = korean.slice(0, duration.index).trim();
  const trailing = korean.slice(duration.index + duration[0].length);
  const destination = leading
    ? /^(?!.*(?:연결|제외하고|입력한|말한|순서대로|그대로))[^\d\n,;!?。]+$/u.test(
        leading,
      )
      ? leading.replace(/(?:에서|\s+여행)$/u, '').trim()
      : undefined
    : /^\s*(?:간|짜리|동안)?\s+([^\d\n,;!?。]+?)\s+(?:여행|일정|계획)(?=\s|[을를]|$)/u
        .exec(trailing)?.[1]
        ?.replace(/에서$/u, '')
        .trim();
  return destination ? { destination } : undefined;
}

/** Inherit a destination only for an explicit reference to the prior request. */
export function readFollowUpTripDestination(
  text: string,
  previousUserRequest?: string,
): RequestedDestination | undefined {
  const request = text.normalize('NFKC').trim();
  if (
    readExplicitTripRequest(request) ||
    !/^(?:네|예|그럼|좋아요)[,，]?\s+(?:(?:직선\s*연결|연결선|이동\s*방식|경로)(?:\s*요청)?(?:은|을)?\s*(?:제외하고|빼고|생략하고)\s+)?(?:(?:앞서\s*)?(?:입력한|말한|정한)\s*)(?:장소(?:의)?\s*)?(?:순서대로|그대로)\s+\d+\s*일\s*(?:여행\s*)?(?:일정|계획)(?:을|를)?\s*(?:다시\s*)?(?:(?:만들어|짜|세워)(?:\s*줘|\s*주세요)|부탁(?:해|합니다))[.!?。]?$/u.test(
      request,
    )
  ) {
    return undefined;
  }
  const current = classifyTripDayIntent(request);
  const previous = classifyTripDayIntent(previousUserRequest);
  return current.kind === 'TOTAL_PLAN' &&
    previous.kind === 'TOTAL_PLAN' &&
    current.total === previous.total
    ? readExplicitTripRequest(previousUserRequest)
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
  requests: TripPlanPlaceRequests,
  userRequest?: string,
  onDiagnostic?: TripPlanDiagnosticSink,
  followUpDestination?: RequestedDestination,
): Promise<VerifiedDestination | undefined> {
  if (!plan.operations.some((op) => op.op === 'add_place')) {
    return undefined;
  }
  const explicit = readExplicitTripRequest(userRequest) ?? followUpDestination;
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
    destination = await lookupDestination(explicit, requests, onDiagnostic);
  } catch (cause) {
    if (!(cause instanceof TripCommandPlanError)) {
      reportTripPlanDiagnostic(onDiagnostic, {
        stage: 'destination',
        outcome: 'rejected',
        reason:
          cause instanceof PlacesResponseError
            ? cause.stage === 'json'
              ? 'lookup_response_json'
              : 'lookup_response_schema'
            : 'lookup_request_failed',
      });
    }
    throw classifyTripPlanLookupError(cause) ?? cause;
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
  requests: TripPlanPlaceRequests,
  onDiagnostic?: TripPlanDiagnosticSink,
): Promise<VerifiedDestination> {
  const search = qualifier ? `${query}, ${qualifier}` : query;
  const response = await requests.search(search);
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
    requests.details(candidate.placeId, languageCode),
    enclosing && requests.details(enclosing.placeId, languageCode),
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
    requests,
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
  requests: TripPlanPlaceRequests,
  onDiagnostic?: TripPlanDiagnosticSink,
): Promise<PlaceDetails[]> {
  const versions = await Promise.all(
    (['en', 'ja'] as const).map((languageCode) =>
      language === languageCode
        ? place
        : requests.details(place.id, languageCode),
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
