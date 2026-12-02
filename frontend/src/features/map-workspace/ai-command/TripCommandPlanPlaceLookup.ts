import {
  placeAutocompleteRequestSchema,
  type PlaceDetails,
  type TripCommandPlanAddPlaceSource,
  type TripCommandPlanStepId,
} from '@trasolve/shared';
import { PlacesResponseError } from '@/shared/api/places';
import { L } from '@/shared/i18n';
import {
  reportTripPlanDiagnostic,
  type TripPlanDiagnostic,
  type TripPlanDiagnosticSink,
} from './TripCommandPlanDiagnostics';
import {
  TripCommandPlanError,
  canRetryTripPlanLookup,
  classifyTripPlanLookupError,
} from './TripCommandPlanError';
import {
  mentionsEvidence,
  referredUserRequest,
} from './TripCommandPlanIntentEvidence';
import {
  destinationFit,
  matchesPlaceLocality,
  matchesPlaceName,
  requestedAddressWords,
  matchesPlaceAddress,
  type VerifiedDestination,
} from './TripCommandPlanPlaceMatch';
import {
  readPlaceCandidateDetails,
  type TripPlanPlaceRequests,
} from './TripCommandPlanPlaceRequests';

type PlaceSearch = Extract<TripCommandPlanAddPlaceSource, { kind: 'search' }>;
type Report = (event: TripPlanDiagnostic) => void;
type SearchAttempt = 1 | 2 | 3;
type Candidate = {
  place: PlaceDetails;
  nameMatches: boolean;
  needsConfirmation: boolean;
};
type PlaceSearchResult = {
  matches: Candidate[];
  failure?: TripCommandPlanError;
};

export type TripPlanPlaceChoice = Readonly<
  {
    stepId: TripCommandPlanStepId;
    name: string;
  } & (
    | { kind: 'refine'; query: string }
    | {
        kind?: 'destination';
        candidates: readonly Pick<PlaceDetails, 'id' | 'name' | 'address'>[];
        refineQuery?: string;
      }
  )
>;

export type TripPlanPlaceAnswer = string | Readonly<{ query: string }>;

export type TripPlanPlaceResolution = {
  requests: TripPlanPlaceRequests;
  signal?: AbortSignal;
  destination?: VerifiedDestination;
  userRequest?: string;
  previousUserRequest?: string;
  choosePlace?: (choice: TripPlanPlaceChoice) => Promise<TripPlanPlaceAnswer>;
  onDiagnostic?: TripPlanDiagnosticSink;
};

export async function lookupTripCommandPlanPlace(
  source: TripCommandPlanAddPlaceSource,
  stepId: TripCommandPlanStepId,
  resolution: TripPlanPlaceResolution,
): Promise<PlaceDetails> {
  const report: Report = (event) =>
    reportTripPlanDiagnostic(resolution.onDiagnostic, {
      ...event,
      hasName: source.kind === 'search',
      hasLocality: source.kind === 'search' && !!source.locality,
      hasCountryCode: source.kind === 'search' && !!source.countryCode,
    });
  try {
    if (source.kind === 'search') {
      return await resolvePlaceSearch(source, stepId, resolution, report);
    }
    const { destination, requests } = resolution;
    const place = await requests.details(
      source.placeId,
      destination?.languageCode,
    );
    if (place.id !== source.placeId || !hasPlaceLabel(place)) {
      throw invalidPlaceIdentity(report);
    }
    const fit = destination ? destinationFit(place, destination) : 'confirmed';
    if (fit === 'outside') {
      report({ stage: 'place', outcome: 'rejected', reason: 'place_region' });
      throw missingPlace(stepId);
    }
    return fit === 'review'
      ? await chooseVerifiedPlace(
          [place],
          place.name,
          stepId,
          resolution,
          report,
        )
      : place;
  } catch (cause) {
    resolution.signal?.throwIfAborted();
    if (cause instanceof TripCommandPlanError) {
      if (cause.code === 'place_lookup_limit') {
        report({
          stage: 'place',
          outcome: 'rejected',
          reason: 'place_lookup_limit',
        });
      }
      throw new TripCommandPlanError(
        cause.code,
        cause.message,
        cause.stepId ?? stepId,
      );
    }
    report({
      stage: 'place',
      outcome: 'rejected',
      reason:
        cause instanceof PlacesResponseError
          ? cause.stage === 'json'
            ? 'lookup_response_json'
            : 'lookup_response_schema'
          : 'lookup_request_failed',
    });
    throw classifyTripPlanLookupError(cause, stepId) ?? cause;
  }
}

async function resolvePlaceSearch(
  source: PlaceSearch,
  stepId: TripCommandPlanStepId,
  resolution: TripPlanPlaceResolution,
  report: Report,
): Promise<PlaceDetails> {
  const { destination, choosePlace, signal, userRequest, previousUserRequest } =
    resolution;
  const current = userRequest ?? '';
  const prior =
    referredUserRequest(current, previousUserRequest, 'destination') ?? '';
  const locality =
    source.locality &&
    (mentionsEvidence(current, source.locality) ||
      mentionsEvidence(prior, source.locality))
      ? source.locality
      : undefined;
  const address = requestedAddressWords(source, current, prior);
  const find = (query: string, attempt: SearchAttempt) =>
    inspectPlaceSearch(
      source,
      resolution,
      query,
      attempt,
      locality,
      address,
      report,
    );
  const searched = new Set([queryKey(source.query)]);
  let { matches, failure } = await find(source.query, 1);
  if (!matches.length && !canRetryTripPlanLookup(failure)) {
    const label = destination?.requestedLabel ?? source.locality;
    const alternate =
      label &&
      [`${source.name} ${label}`, `${label} ${source.name}`].find(
        (query) =>
          !searched.has(queryKey(query)) &&
          placeAutocompleteRequestSchema.shape.input.safeParse(query).success,
      );
    if (alternate) {
      searched.add(queryKey(alternate));
      const result = await find(alternate, 2);
      matches = result.matches;
      failure = result.failure ?? failure;
    }
  }
  const refined =
    !matches.length && !!choosePlace && !canRetryTripPlanLookup(failure);
  if (refined) {
    const reply = await choosePlace({
      kind: 'refine',
      stepId,
      name: source.name,
      query: source.query,
    });
    signal?.throwIfAborted();
    const query = placeAutocompleteRequestSchema.shape.input.safeParse(reply);
    if (query.success && !searched.has(queryKey(query.data))) {
      const result = await find(query.data, 3);
      matches = result.matches;
      failure = result.failure ?? failure;
    }
  }
  const automatic =
    !refined &&
    !failure &&
    matches.length === 1 &&
    matches[0].nameMatches &&
    !matches[0].needsConfirmation;
  report({
    stage: 'place',
    outcome: automatic ? 'resolved' : matches.length ? 'pending' : 'rejected',
    reason: 'place_matches',
    matchCount: matches.length,
  });
  if (!matches.length) {
    throw failure ?? missingPlace(stepId);
  }
  if (automatic) {
    return matches[0].place;
  }
  return chooseVerifiedPlace(
    matches.map(({ place }) => place),
    source.name,
    stepId,
    resolution,
    report,
    !refined &&
      !canRetryTripPlanLookup(failure) &&
      !matches.some((match) => match.nameMatches)
      ? {
          query: source.query,
          search: (query) =>
            !searched.has(queryKey(query)) ? find(query, 3) : undefined,
        }
      : undefined,
  );
}

async function chooseVerifiedPlace(
  places: readonly PlaceDetails[],
  name: string,
  stepId: TripCommandPlanStepId,
  resolution: TripPlanPlaceResolution,
  report: Report,
  refine?: {
    query: string;
    search: (query: string) => Promise<PlaceSearchResult> | undefined;
  },
): Promise<PlaceDetails> {
  const answer = await resolution.choosePlace?.({
    stepId,
    name,
    candidates: places.map(({ id, name, address }) => ({ id, name, address })),
    ...(refine && { refineQuery: refine.query }),
  });
  resolution.signal?.throwIfAborted();
  if (refine && typeof answer === 'object') {
    const input = placeAutocompleteRequestSchema.shape.input.safeParse(
      answer.query,
    );
    const result = input.success ? await refine.search(input.data) : undefined;
    resolution.signal?.throwIfAborted();
    if (!result?.matches.length) {
      throw result?.failure ?? missingPlace(stepId);
    }
    return chooseVerifiedPlace(
      result.matches.map(({ place }) => place),
      name,
      stepId,
      resolution,
      report,
    );
  }
  const selected = places.find((place) => place.id === answer);
  if (!selected) {
    throw new TripCommandPlanError(
      'ambiguous_target',
      L('map:tripCommandPlanPlaceLookup.error.thereWasNoSingleSearchResult'),
      stepId,
    );
  }
  report({
    stage: 'place',
    outcome: 'resolved',
    reason: 'place_matches',
    matchCount: 1,
  });
  return selected;
}

function queryKey(value: string): string {
  return value.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu, ' ');
}

async function inspectPlaceSearch(
  source: PlaceSearch,
  { requests, destination, signal }: TripPlanPlaceResolution,
  query: string,
  searchAttempt: SearchAttempt,
  locality: string | undefined,
  address: readonly string[],
  report: Report,
): Promise<PlaceSearchResult> {
  const { suggestions } = await requests.search(
    query,
    destination?.countryCode ?? source.countryCode,
  );
  const candidates = [
    ...new Map(suggestions.map((item) => [item.placeId, item])).values(),
  ];
  if (candidates.length > 5) {
    report({
      stage: 'place',
      outcome: 'rejected',
      reason: 'place_candidate_limit',
    });
    throw new TripCommandPlanError(
      'ambiguous_target',
      L('map:tripCommandPlanPlaceLookup.error.thereWasNoSingleSearchResult'),
    );
  }
  const matches: Candidate[] = [];
  let regionMatchCount = 0;
  let failure: TripCommandPlanError | undefined;
  for (const candidate of candidates) {
    signal?.throwIfAborted();
    const result = await readPlaceCandidateDetails(
      requests,
      candidate.placeId,
      destination?.languageCode,
    );
    if ('error' in result) {
      if (!canRetryTripPlanLookup(failure)) {
        failure = result.error;
      }
      report({
        stage: 'place',
        outcome: 'pending',
        reason: 'lookup_request_failed',
      });
      continue;
    }
    const { place } = result;
    if (place.id !== candidate.placeId || !hasPlaceLabel(place)) {
      const invalid = invalidPlaceIdentity(report);
      failure ??= invalid;
      continue;
    }
    const fit = destination ? destinationFit(place, destination) : 'confirmed';
    if (
      (source.countryCode &&
        place.countryCode &&
        source.countryCode !== place.countryCode) ||
      fit === 'outside'
    ) {
      continue;
    }
    regionMatchCount++;
    if (matchesPlaceAddress(place, address)) {
      matches.push({
        place,
        nameMatches: matchesPlaceName(place.name, source.name),
        needsConfirmation:
          fit === 'review' ||
          (!!source.countryCode && !place.countryCode) ||
          (!!locality && !matchesPlaceLocality(place, locality, destination)),
      });
    }
  }
  report({
    stage: 'place',
    outcome: 'pending',
    reason: candidates.length
      ? 'place_search_candidates'
      : 'place_autocomplete_empty',
    searchAttempt,
    autocompleteCount: suggestions.length,
    candidateCount: candidates.length,
    regionMatchCount,
    addressMatchCount: matches.length,
    nameMatchCount: matches.filter(({ nameMatches }) => nameMatches).length,
  });
  return { matches, failure };
}

function hasPlaceLabel(place: PlaceDetails): boolean {
  const label = place.name.trim();
  return !!label && label !== place.id;
}

function invalidPlaceIdentity(report: Report) {
  report({
    stage: 'place',
    outcome: 'rejected',
    reason: 'place_details_identity',
  });
  return new TripCommandPlanError(
    'lookup_invalid_response',
    L('errors:places.error.venueDetailResponseFormatIncorrect'),
  );
}

function missingPlace(stepId: TripCommandPlanStepId) {
  return new TripCommandPlanError(
    'unresolved_target',
    L('map:tripCommandPlanPlaceLookup.error.iCanTFindPlaceAdd'),
    stepId,
  );
}
