import type {
  PlaceDetails,
  TripCommandPlanAddPlaceSource,
} from '@trasolve/shared';
import { L } from '@/shared/i18n';
import type { TripPlanDiagnosticSink } from './TripCommandPlanDiagnostics';
import {
  canRetryTripPlanLookup,
  TripCommandPlanError,
} from './TripCommandPlanError';
import { expresslyExcludes } from './TripCommandPlanIntentEvidence';
import {
  destinationFit,
  matchesPlaceAddress,
  matchesPlaceIdentity,
  matchesPlaceLocality,
  matchesPlaceName,
  type VerifiedDestination,
} from './TripCommandPlanPlaceMatch';
import {
  readPlaceCandidateDetails,
  type TripPlanPlaceRequests,
} from './TripCommandPlanPlaceRequests';

export type PlaceSearch = Extract<
  TripCommandPlanAddPlaceSource,
  { kind: 'search' }
>;
export type SearchAttempt = 1 | 2 | 3;

type Candidate = {
  place: PlaceDetails;
  nameMatches: boolean;
  needsConfirmation: boolean;
};

export type PlaceSearchResult = {
  matches: Candidate[];
  failure?: TripCommandPlanError;
};

type SearchContext = {
  requests: TripPlanPlaceRequests;
  destination?: VerifiedDestination;
  signal?: AbortSignal;
  userRequest?: string;
};

export async function inspectPlaceSearch(
  source: PlaceSearch,
  { requests, destination, signal, userRequest }: SearchContext,
  query: string,
  searchAttempt: SearchAttempt,
  locality: string | undefined,
  address: readonly string[],
  report: TripPlanDiagnosticSink,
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
  const ordered = candidates
    .map((candidate) => ({
      candidate,
      exact: matchesPlaceName(candidate.text, source.name),
    }))
    .sort((left, right) => Number(right.exact) - Number(left.exact));
  const matches: Candidate[] = [];
  let verifiedExactSuggestion = false;
  let regionMatchCount = 0;
  let failure: TripCommandPlanError | undefined;
  for (const { candidate, exact } of ordered) {
    if (!exact && verifiedExactSuggestion) {
      break;
    }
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
    if (!matchesPlaceIdentity(place, candidate.placeId)) {
      const invalid = invalidPlaceIdentity(report);
      failure ??= invalid;
      continue;
    }
    const fit = destination ? destinationFit(place, destination) : 'confirmed';
    if (
      expresslyExcludes(userRequest ?? '', place.name) ||
      (source.countryCode &&
        place.countryCode &&
        source.countryCode !== place.countryCode) ||
      fit === 'outside'
    ) {
      continue;
    }
    regionMatchCount++;
    if (matchesPlaceAddress(place, address)) {
      const nameMatches = matchesPlaceName(place.name, source.name);
      verifiedExactSuggestion ||= exact && nameMatches;
      matches.push({
        place,
        nameMatches,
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

export function invalidPlaceIdentity(report: TripPlanDiagnosticSink) {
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
