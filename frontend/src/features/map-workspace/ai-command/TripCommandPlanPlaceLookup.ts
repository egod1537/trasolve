import {
  placeAutocompleteRequestSchema,
  type PlaceDetails,
  type TripCommandPlanAddPlaceSource,
  type TripCommandPlanStepId,
} from '@trasolve/shared';
import { L } from '@/shared/i18n';
import {
  reportTripPlanDiagnostic,
  type TripPlanDiagnostic,
  type TripPlanDiagnosticSink,
} from './TripCommandPlanDiagnostics';
import {
  TripCommandPlanError,
  classifyTripPlanLookupError,
} from './TripCommandPlanError';
import {
  matchesDestination,
  matchesPlaceLocality,
  matchPlaceName,
  normalizeAdministrativeRegionLabel,
  type VerifiedDestination,
  type PlaceNameMatch,
} from './TripCommandPlanPlaceMatch';
import {
  matchingPlaceLanguage,
  type TripPlanPlaceRequests,
} from './TripCommandPlanPlaceRequests';
import { PlacesResponseError } from '@/shared/api/places';

type PlaceSearch = Extract<TripCommandPlanAddPlaceSource, { kind: 'search' }>;
type Report = (event: TripPlanDiagnostic) => void;
type PlaceMatches = Record<PlaceNameMatch, PlaceDetails[]>;

export type TripPlanPlaceChoice = Readonly<{
  kind?: 'destination';
  stepId: TripCommandPlanStepId;
  name: string;
  candidates: readonly Pick<PlaceDetails, 'id' | 'name' | 'address'>[];
}>;

export type TripPlanPlaceResolution = {
  requests: TripPlanPlaceRequests;
  signal?: AbortSignal;
  destination?: VerifiedDestination;
  choosePlace?: (choice: TripPlanPlaceChoice) => Promise<string>;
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
    const { destination, requests } = resolution;
    if (source.kind === 'external_place_id') {
      const place = await requests.details(
        source.placeId,
        destination?.languageCode,
      );
      if (
        place.id !== source.placeId ||
        (destination && !matchesDestination(place, destination))
      ) {
        report({ stage: 'place', outcome: 'rejected', reason: 'place_region' });
        throw missingPlace(stepId);
      }
      return place;
    }

    const { matches, hasCandidates } = await findPlaceMatches(
      source,
      resolution,
      report,
    );
    report({
      stage: 'place',
      outcome:
        matches.length === 1
          ? 'resolved'
          : matches.length
            ? 'pending'
            : 'rejected',
      reason: 'place_matches',
      matchCount: matches.length,
    });
    if (matches.length === 1) {
      return matches[0];
    }
    if (!matches.length) {
      throw hasCandidates
        ? missingPlace(stepId)
        : new TripCommandPlanError(
            'unresolved_target',
            L('place:mapSearchToolbar.description.noSearchResults'),
            stepId,
          );
    }

    const choice = await resolution.choosePlace?.({
      stepId,
      name: source.name,
      candidates: matches.map(({ id, name, address }) => ({
        id,
        name,
        address,
      })),
    });
    resolution.signal?.throwIfAborted();
    const selected = matches.find(({ id }) => id === choice);
    if (selected) {
      report({
        stage: 'place',
        outcome: 'resolved',
        reason: 'place_matches',
        matchCount: 1,
      });
      return selected;
    }
    throw new TripCommandPlanError(
      'ambiguous_target',
      L('map:tripCommandPlanPlaceLookup.error.thereWasNoSingleSearchResult'),
      stepId,
    );
  } catch (cause) {
    resolution.signal?.throwIfAborted();
    if (cause instanceof TripCommandPlanError) {
      if (cause.code === 'place_lookup_limit') {
        report({
          stage: 'place',
          outcome: 'rejected',
          reason: 'place_lookup_limit',
        });
        throw new TripCommandPlanError(cause.code, cause.message, stepId);
      }
      throw cause;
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

async function findPlaceMatches(
  source: PlaceSearch,
  resolution: TripPlanPlaceResolution,
  report: Report,
) {
  const matches: PlaceMatches = { qualified: [], exact: [], alias: [] };
  const untranslated = new Map<string, PlaceDetails>();
  const state = { matches, untranslated, report };
  let candidateCount = await inspectPlaceSearch(
    source,
    resolution,
    state,
    source.query,
    1,
  );

  // Expand the candidate set before spending more Details calls on translations.
  if (!strongestMatch(matches).length) {
    const alternate = alternatePlaceQuery(source, resolution.destination);
    if (alternate) {
      candidateCount += await inspectPlaceSearch(
        source,
        resolution,
        state,
        alternate,
        2,
      );
    }
  }
  if (!matches.qualified.length && !matches.exact.length) {
    await matchPlaceTranslations(
      source,
      resolution,
      matches,
      untranslated,
      report,
    );
  }
  return {
    matches: strongestMatch(matches),
    hasCandidates: candidateCount > 0,
  };
}

function alternatePlaceQuery(
  source: PlaceSearch,
  destination: VerifiedDestination | undefined,
): string | undefined {
  if (!destination) {
    return;
  }
  const key = (value: string) =>
    value.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu, ' ');
  const primary = key(source.query);
  const label = destination.requestedLabel;
  // Keep the original (possibly address-qualified) query for all match checks.
  for (const query of [`${source.name} ${label}`, `${label} ${source.name}`]) {
    if (
      key(query) !== primary &&
      placeAutocompleteRequestSchema.shape.input.safeParse(query).success
    ) {
      return query;
    }
  }
}

async function inspectPlaceSearch(
  source: PlaceSearch,
  { requests, destination, signal }: TripPlanPlaceResolution,
  {
    matches,
    untranslated,
    report,
  }: {
    matches: PlaceMatches;
    untranslated: Map<string, PlaceDetails>;
    report: Report;
  },
  query: string,
  searchAttempt: 1 | 2,
): Promise<number> {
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
  let regionMatchCount = 0;
  let nameMatchCount = 0;
  const language = destination?.languageCode ?? requests.languageCode;
  for (const candidate of candidates) {
    signal?.throwIfAborted();
    const place = await requests.details(candidate.placeId, language);
    if (place.id !== candidate.placeId) {
      report({
        stage: 'place',
        outcome: 'rejected',
        reason: 'place_details_identity',
      });
      throw invalidPlaceIdentity();
    }
    if (!matchesRegion(place, source, destination)) {
      continue;
    }
    regionMatchCount++;
    const match = matchPlaceName(
      [candidate.text, place.name],
      source,
      place,
      destination,
    );
    if (match) {
      nameMatchCount++;
      matches[match].push(place);
      untranslated.delete(place.id);
    } else {
      untranslated.set(place.id, place);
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
    nameMatchCount,
  });
  return candidates.length;
}

async function matchPlaceTranslations(
  source: PlaceSearch,
  { requests, destination, signal }: TripPlanPlaceResolution,
  matches: PlaceMatches,
  untranslated: ReadonlyMap<string, PlaceDetails>,
  report: Report,
): Promise<void> {
  const language = destination?.languageCode ?? requests.languageCode;
  const preferred = matchingPlaceLanguage(source.name);
  const fallbacks = [
    ...new Set([
      preferred,
      ...(language === 'ko'
        ? (['ja', 'en'] as const)
        : (['en', 'ja'] as const)),
    ]),
  ]
    .filter((candidate) => candidate && candidate !== language)
    .slice(0, 2);

  for (const alternate of fallbacks) {
    for (const place of untranslated.values()) {
      signal?.throwIfAborted();
      const translated = await requests.details(place.id, alternate);
      if (
        translated.id !== place.id ||
        translated.countryCode !== place.countryCode ||
        translated.location.lat !== place.location.lat ||
        translated.location.lng !== place.location.lng
      ) {
        report({
          stage: 'place',
          outcome: 'rejected',
          reason: 'place_translation_identity',
        });
        throw invalidPlaceIdentity();
      }
      const match = matchPlaceName(
        [translated.name],
        source,
        place,
        destination,
      );
      if (match && !matches[match].some(({ id }) => id === place.id)) {
        matches[match].push(place);
      }
    }
    if (matches.qualified.length || matches.exact.length) {
      break;
    }
  }
}

function strongestMatch(matches: PlaceMatches) {
  return (
    [matches.qualified, matches.exact, matches.alias].find(
      (set) => set.length,
    ) ?? []
  );
}

function matchesRegion(
  place: PlaceDetails,
  source: PlaceSearch,
  destination: VerifiedDestination | undefined,
) {
  if (source.countryCode && place.countryCode !== source.countryCode) {
    return false;
  }
  if (destination && !matchesDestination(place, destination)) {
    return false;
  }
  return (
    !source.locality ||
    matchesPlaceLocality(place, source.locality) ||
    destination?.localityAliases.some(
      (label) =>
        normalizeAdministrativeRegionLabel(label, destination.kind) ===
        normalizeAdministrativeRegionLabel(source.locality!, destination.kind),
    ) === true
  );
}

function invalidPlaceIdentity() {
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
