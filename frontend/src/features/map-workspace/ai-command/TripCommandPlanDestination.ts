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
import {
  classifyTripDayIntent,
  intentConflict,
} from './TripCommandPlanDayCount';
import { isCountryLabel } from './TripCommandPlanIntentEvidence';
import type { TripPlanPlaceResolution } from './TripCommandPlanPlaceLookup';
import {
  readExplicitTripRequest,
  resolveGroundedDestination,
  type RequestedDestination,
} from './TripCommandPlanRequestedDestination';
import {
  normalizePlaceLabel,
  normalizeAdministrativeRegionLabel,
  addressIncludesDestination,
  type VerifiedDestination,
} from './TripCommandPlanPlaceMatch';
import { PlacesResponseError } from '@/shared/api/places';

type PlaceSuggestion = PlaceAutocompleteResponse['suggestions'][number];

function destinationError(
  code:
    'destination_required' | 'destination_ambiguous' | 'destination_not_found',
) {
  return new TripCommandPlanError(
    code,
    code === 'destination_ambiguous'
      ? L('map:tripCommandPlanPlaceLookup.error.thereWasNoSingleSearchResult')
      : code === 'destination_not_found'
        ? L('place:mapSearchToolbar.description.noSearchResults')
        : L('map:tripCommandPlanResolver.error.locationDestinationNotFound'),
  );
}

export async function resolvePlanDestination(
  plan: TripCommandPlan,
  requests: TripPlanPlaceRequests,
  userRequest?: string,
  onDiagnostic?: TripPlanDiagnosticSink,
  followUpDestination?: RequestedDestination,
  previousUserRequest?: string,
  choosePlace?: TripPlanPlaceResolution['choosePlace'],
): Promise<VerifiedDestination | undefined> {
  const firstPlace = plan.operations.find((op) => op.op === 'add_place');
  if (!firstPlace) {
    return undefined;
  }
  const proposed = plan.intent?.destination;
  const explicit = proposed
    ? resolveGroundedDestination(
        proposed,
        userRequest ?? '',
        previousUserRequest,
      )
    : (readExplicitTripRequest(userRequest) ?? followUpDestination);
  const newDays = plan.operations.filter((op) => op.op === 'add_day').length;
  if (!explicit) {
    if (
      (newDays && classifyTripDayIntent(userRequest).kind === 'TOTAL_PLAN') ||
      plan.intent?.kind === 'itinerary'
    ) {
      reportTripPlanDiagnostic(onDiagnostic, {
        stage: 'destination',
        outcome: 'rejected',
        reason: 'destination_context',
      });
      throw destinationError('destination_required');
    }
    return undefined;
  }
  // Total duration is validated against existing + added days by the executor
  // before any lookup. This resolver checks destination identity only.
  let destination: VerifiedDestination;
  try {
    destination = await lookupDestination(
      explicit,
      requests,
      onDiagnostic,
      choosePlace &&
        ((candidates) =>
          choosePlace({
            kind: 'destination',
            stepId: firstPlace.stepId,
            name: explicit.destination,
            candidates,
          })),
    );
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
      throw intentConflict();
    }
  }
  return destination;
}
type DestinationChoice = (
  candidates: readonly Pick<PlaceDetails, 'id' | 'name' | 'address'>[],
) => Promise<string>;

async function lookupDestination(
  requested: RequestedDestination,
  requests: TripPlanPlaceRequests,
  onDiagnostic?: TripPlanDiagnosticSink,
  choose?: DestinationChoice,
): Promise<VerifiedDestination> {
  const { destination: query, qualifier, countryCode } = requested;
  const search = qualifier ? `${query}, ${qualifier}` : query;
  const first = await requests.search(search, countryCode);
  let matches = await verifyDestinationCandidates(
    first.suggestions,
    requested,
    requests,
    onDiagnostic,
  );
  if (!matches.length && search !== query) {
    const alternate = await requests.search(query, countryCode);
    matches = await verifyDestinationCandidates(
      alternate.suggestions,
      requested,
      requests,
      onDiagnostic,
    );
  }

  if (!matches.length) {
    reportTripPlanDiagnostic(onDiagnostic, {
      stage: 'destination',
      outcome: 'rejected',
      reason: 'destination_candidates',
    });
    throw destinationError('destination_not_found');
  }
  // A locality contained in one identically named region is the narrower match.
  const city = matches.find((match) => match.destination.kind === 'city');
  const region = matches.find((match) => match.destination.kind === 'region');
  const unique =
    matches.length === 1
      ? matches[0]
      : matches.length === 2 &&
          city &&
          region &&
          isInVerifiedRegion(city.place, region.place, region.place.id)
        ? city
        : undefined;
  if (unique) {
    return unique.destination;
  }
  const id = await choose?.(matches.map(({ place }) => place));
  const selected = matches.find(({ place }) => place.id === id);
  if (!selected) {
    throw destinationError('destination_ambiguous');
  }
  return selected.destination;
}

async function verifyDestinationCandidates(
  suggestions: readonly PlaceSuggestion[],
  requested: RequestedDestination,
  requests: TripPlanPlaceRequests,
  onDiagnostic?: TripPlanDiagnosticSink,
): Promise<{ place: PlaceDetails; destination: VerifiedDestination }[]> {
  const { destination: query, qualifier, countryCode } = requested;
  const typed = suggestions.filter(
    (candidate) =>
      isLocality(candidate) ||
      candidate.types.includes('administrative_area_level_1'),
  );
  const unique = [
    ...new Map(
      typed.map((candidate) => [candidate.placeId, candidate]),
    ).values(),
  ];
  const normalizedMatches = unique.filter((candidate) => {
    const kind = isLocality(candidate) ? 'city' : 'region';
    return (
      normalizeAdministrativeRegionLabel(candidate.text, kind) ===
      normalizeAdministrativeRegionLabel(query, kind)
    );
  });
  const candidates = normalizedMatches.length ? normalizedMatches : unique;
  if (candidates.length > 5) {
    throw destinationError('destination_ambiguous');
  }
  const languageCode = /[가-힣]/u.test(query)
    ? 'ko'
    : /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(query)
      ? 'ja'
      : 'en';
  const matches = [];
  for (const candidate of candidates) {
    const kind = isLocality(candidate) ? 'city' : 'region';
    const place = await requests.details(candidate.placeId, languageCode);
    if (
      place.id !== candidate.placeId ||
      !place.countryCode ||
      !place.address?.trim() ||
      (countryCode && countryCode !== place.countryCode)
    ) {
      continue;
    }
    const versions = await getDestinationLanguages(
      place,
      languageCode,
      requests,
      onDiagnostic,
    );
    if (!versions.length) {
      continue;
    }
    const key = normalizeAdministrativeRegionLabel(query, kind);
    const names = versions.flatMap((version) => regionNames(version, kind));
    const typedMatch = names.some(
      (name) => normalizeAdministrativeRegionLabel(name, kind) === key,
    );
    const labelMatch = versions.some(
      (version) =>
        normalizeAdministrativeRegionLabel(version.name, kind) === key,
    );
    const localityAliases = [
      ...new Set([...names, ...versions.map((version) => version.name)]),
    ];
    if (
      !key ||
      !typedMatch ||
      !labelMatch ||
      (qualifier &&
        !versions.some((version) => matchesQualifier(version, qualifier)) &&
        !isCountryLabel(place.countryCode, qualifier)) ||
      !addressIncludesDestination(place.address, localityAliases, kind)
    ) {
      continue;
    }
    const aliases = [
      ...new Set([
        ...localityAliases,
        ...versions.flatMap((version) => regionNames(version, 'country')),
      ]),
    ];
    const destination = Object.freeze({
      requestedLabel: query,
      languageCode,
      countryCode: place.countryCode,
      kind,
      names: Object.freeze(names),
      aliases: Object.freeze(aliases),
      localityAliases: Object.freeze(localityAliases),
    });
    matches.push({ place, destination });
  }
  reportTripPlanDiagnostic(onDiagnostic, {
    stage: 'destination',
    outcome: matches.length ? 'resolved' : 'rejected',
    reason: 'destination_details',
    autocompleteCount: suggestions.length,
    candidateCount: candidates.length,
    matchCount: matches.length,
  });
  return matches;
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
    return [];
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
