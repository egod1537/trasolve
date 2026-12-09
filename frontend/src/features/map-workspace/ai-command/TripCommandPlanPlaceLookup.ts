import {
  placeAutocompleteRequestSchema,
  type PlaceDetails,
  type TripCommandPlanAddPlaceSource,
  type TripCommandPlanStepId,
} from '@trasolve/shared';
import { PlacesResponseError } from '@/shared/api/places';
import { L } from '@/shared/i18n';
import { intentConflict } from './TripCommandPlanDayCount';
import {
  reportTripPlanDiagnostic,
  type TripPlanDiagnosticSink,
} from './TripCommandPlanDiagnostics';
import {
  TripCommandPlanError,
  canRetryTripPlanLookup,
  classifyTripPlanLookupError,
} from './TripCommandPlanError';
import {
  expresslyExcludes,
  mentionsEvidence,
  referredUserRequest,
} from './TripCommandPlanIntentEvidence';
import {
  destinationFit,
  matchesPlaceIdentity,
  normalizePlaceSearchQuery,
  requestedAddressWords,
  type VerifiedDestination,
} from './TripCommandPlanPlaceMatch';
import type { TripPlanPlaceRequests } from './TripCommandPlanPlaceRequests';
import {
  inspectPlaceSearch,
  invalidPlaceIdentity,
  type PlaceSearch,
  type PlaceSearchResult,
  type SearchAttempt,
} from './TripCommandPlanPlaceSearch';

type PlaceRefinement = Readonly<{
  query: string;
  canSearch: (query: string) => boolean;
}>;

export type TripPlanPlaceChoice = Readonly<
  {
    stepId: TripCommandPlanStepId;
    name: string;
  } & (
    | { kind: 'refine'; refinement: PlaceRefinement }
    | {
        kind?: 'destination';
        candidates: readonly Pick<PlaceDetails, 'id' | 'name' | 'address'>[];
        refinement?: PlaceRefinement;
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
  const report: TripPlanDiagnosticSink = (event) =>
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
    if (!matchesPlaceIdentity(place, source.placeId)) {
      throw invalidPlaceIdentity(report);
    }
    if (expresslyExcludes(resolution.userRequest ?? '', place.name)) {
      throw intentConflict();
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
  report: TripPlanDiagnosticSink,
): Promise<PlaceDetails> {
  const { destination, choosePlace, signal, userRequest, previousUserRequest } =
    resolution;
  const current = userRequest ?? '';
  if (expresslyExcludes(current, source.name)) {
    throw intentConflict();
  }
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
  const searched = new Set([normalizePlaceSearchQuery(source.query)]);
  let { matches, failure } = await find(source.query, 1);
  if (
    !matches.some(({ nameMatches }) => nameMatches) &&
    !canRetryTripPlanLookup(failure)
  ) {
    const label = destination?.requestedLabel ?? source.locality;
    const alternatives = label
      ? [`${source.name} ${label}`, `${label} ${source.name}`, source.name]
      : [source.name];
    const alternate = alternatives.find(
      (query) =>
        !searched.has(normalizePlaceSearchQuery(query)) &&
        placeAutocompleteRequestSchema.shape.input.safeParse(query).success,
    );
    if (alternate) {
      searched.add(normalizePlaceSearchQuery(alternate));
      const result = await find(alternate, 2);
      if (
        result.matches.some(({ nameMatches }) => nameMatches) ||
        !matches.length
      ) {
        matches = result.matches;
      }
      failure = result.failure ?? failure;
    }
  }
  const refined =
    !matches.length && !!choosePlace && !canRetryTripPlanLookup(failure);
  const refinement: PlaceRefinement = {
    query: source.query,
    canSearch: (query) =>
      placeAutocompleteRequestSchema.shape.input.safeParse(query).success &&
      !searched.has(normalizePlaceSearchQuery(query)),
  };
  const search = (input: TripPlanPlaceAnswer) =>
    typeof input === 'string' && refinement.canSearch(input)
      ? find(input.trim(), 3)
      : undefined;
  if (refined) {
    const reply = await choosePlace({
      kind: 'refine',
      stepId,
      name: source.name,
      refinement,
    });
    signal?.throwIfAborted();
    const result = await search(reply);
    if (result) {
      matches = result.matches;
      failure = result.failure ?? failure;
    }
  }
  const exact = matches.filter(({ nameMatches }) => nameMatches);
  if (exact.length) {
    matches = exact;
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
      ? { ...refinement, search }
      : undefined,
  );
}

async function chooseVerifiedPlace(
  places: readonly PlaceDetails[],
  name: string,
  stepId: TripCommandPlanStepId,
  resolution: TripPlanPlaceResolution,
  report: TripPlanDiagnosticSink,
  refinement?: PlaceRefinement & {
    search: (query: string) => Promise<PlaceSearchResult> | undefined;
  },
): Promise<PlaceDetails> {
  const answer = await resolution.choosePlace?.({
    stepId,
    name,
    candidates: places.map(({ id, name, address }) => ({ id, name, address })),
    ...(refinement && { refinement }),
  });
  resolution.signal?.throwIfAborted();
  if (refinement && typeof answer === 'object') {
    const result = await refinement.search(answer.query);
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

function missingPlace(stepId: TripCommandPlanStepId) {
  return new TripCommandPlanError(
    'unresolved_target',
    L('map:tripCommandPlanPlaceLookup.error.iCanTFindPlaceAdd'),
    stepId,
  );
}
