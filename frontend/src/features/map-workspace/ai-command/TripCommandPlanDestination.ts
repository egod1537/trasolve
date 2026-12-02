import {
  reportTripPlanDiagnostic,
  type TripPlanDiagnosticSink,
} from './TripCommandPlanDiagnostics';
import type {
  GoogleMapsLanguageCode,
  PlaceAutocompleteResponse,
  PlaceDetails,
  TripCommandPlan,
} from '@trasolve/shared';
import {
  readPlaceCandidateDetails,
  type TripPlanPlaceRequests,
} from './TripCommandPlanPlaceRequests';
import { L } from '@/shared/i18n';
import {
  TripCommandPlanError,
  canRetryTripPlanLookup,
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
  if (!explicit) {
    if (
      plan.intent?.kind === 'itinerary' ||
      (plan.operations.some(({ op }) => op === 'add_day') &&
        classifyTripDayIntent(userRequest).kind === 'TOTAL_PLAN')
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
        (async (candidates) => {
          const answer = await choosePlace({
            kind: 'destination',
            stepId: firstPlace.stepId,
            name: explicit.destination,
            candidates,
          });
          if (typeof answer !== 'string') {
            throw destinationError('destination_ambiguous');
          }
          return answer;
        }),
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
  let { matches, failure } = await verifyDestinationCandidates(
    first.suggestions,
    requested,
    requests,
    onDiagnostic,
  );
  if (!matches.length && !canRetryTripPlanLookup(failure) && search !== query) {
    const alternate = await requests.search(query, countryCode);
    const result = await verifyDestinationCandidates(
      alternate.suggestions,
      requested,
      requests,
      onDiagnostic,
    );
    matches = result.matches;
    failure = result.failure ?? failure;
  }

  if (!matches.length) {
    reportTripPlanDiagnostic(onDiagnostic, {
      stage: 'destination',
      outcome: 'rejected',
      reason: 'destination_candidates',
    });
    throw failure ?? destinationError('destination_not_found');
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
  if (unique && !failure && !unique.needsConfirmation) {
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
) {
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
  let failure: TripCommandPlanError | undefined;
  const read = async (id: string, language: GoogleMapsLanguageCode) => {
    const result = await readPlaceCandidateDetails(requests, id, language);
    if ('place' in result) {
      return result.place;
    }
    if (!canRetryTripPlanLookup(failure)) {
      failure = result.error;
    }
    reportTripPlanDiagnostic(onDiagnostic, {
      stage: 'destination',
      outcome: 'pending',
      reason: 'lookup_request_failed',
    });
  };
  for (const candidate of candidates) {
    const kind = isLocality(candidate) ? 'city' : 'region';
    const place = await read(candidate.placeId, languageCode);
    if (
      !place ||
      place.id !== candidate.placeId ||
      !place.countryCode ||
      (countryCode && countryCode !== place.countryCode)
    ) {
      continue;
    }
    const confirmedCountry = place.countryCode;
    const key = normalizeAdministrativeRegionLabel(query, kind);
    const namesFrom = (details: PlaceDetails) => regionNames(details, kind);
    const matchesLabel = (names: readonly string[]) =>
      !!key &&
      names.some(
        (name) => normalizeAdministrativeRegionLabel(name, kind) === key,
      );
    const matchesScope = (details: PlaceDetails) =>
      !qualifier ||
      matchesQualifier(details, qualifier) ||
      isCountryLabel(confirmedCountry, qualifier);
    let names = namesFrom(place);
    let administrativeRegions = regionNames(place, 'region');
    let scopeMatches = matchesScope(place);
    if (!matchesLabel(names) || !scopeMatches) {
      const alternate = await read(
        place.id,
        languageCode === 'en' ? 'ja' : 'en',
      );
      if (
        alternate &&
        (alternate.id !== place.id ||
          alternate.countryCode !== place.countryCode ||
          alternate.location.lat !== place.location.lat ||
          alternate.location.lng !== place.location.lng)
      ) {
        reportTripPlanDiagnostic(onDiagnostic, {
          stage: 'destination',
          outcome: 'rejected',
          reason: 'destination_translations',
        });
        continue;
      }
      if (alternate) {
        names = [...new Set([...names, ...namesFrom(alternate)])];
        administrativeRegions = [
          ...new Set([
            ...administrativeRegions,
            ...regionNames(alternate, 'region'),
          ]),
        ];
        scopeMatches ||= matchesScope(alternate);
      }
    }
    const needsConfirmation = !matchesLabel(names);
    if (
      !scopeMatches ||
      (needsConfirmation && !normalizedMatches.includes(candidate))
    ) {
      continue;
    }
    const destination = Object.freeze({
      requestedLabel: query,
      languageCode,
      countryCode: place.countryCode,
      kind,
      names: Object.freeze(names),
      regionNames: Object.freeze(administrativeRegions),
    });
    const label = place.name.trim();
    matches.push({
      place:
        label && label !== place.id
          ? place
          : {
              ...place,
              name: candidate.text,
              address: place.address || candidate.secondaryText || undefined,
            },
      destination,
      needsConfirmation,
    });
  }
  reportTripPlanDiagnostic(onDiagnostic, {
    stage: 'destination',
    outcome: matches.length ? 'resolved' : 'rejected',
    reason: 'destination_details',
    autocompleteCount: suggestions.length,
    candidateCount: candidates.length,
    matchCount: matches.length,
  });
  return { matches, failure };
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
