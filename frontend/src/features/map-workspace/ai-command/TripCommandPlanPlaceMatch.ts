import type {
  PlaceDetails,
  TripCommandPlanAddPlaceSource,
} from '@trasolve/shared';
const normalizePlaceText = (value: string): string =>
  value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\p{Z}\s]+/gu, ' ')
    .trim();

export const normalizePlaceLabel = (value: string): string =>
  normalizePlaceText(value).split(' ').sort().join(' ');
/** Strip only a trailing administrative classifier, never infer a city alias. */
export function normalizeAdministrativeRegionLabel(
  label: string,
  kind: 'city' | 'region',
): string {
  const key = normalizePlaceText(label);
  return kind === 'city'
    ? key
        .replace(
          /(?:\s+(?:(?:special|metropolitan)\s+)?city|市|특별자치시|특별시|광역시|시)$/u,
          '',
        )
        .trim()
    : key
        .replace(
          /(?:\s+prefecture|\s+metropolis|\s+(?:(?:special|metropolitan)\s+)?city|都|府|県|특별자치시|특별시|광역시|특별자치도|도|부)$/u,
          '',
        )
        .trim();
}

export type VerifiedDestination = {
  readonly requestedLabel: string;
  readonly languageCode: 'ko' | 'en' | 'ja';
  countryCode: string;
  kind: 'city' | 'region';
  names: readonly string[];
  aliases: readonly string[];
  localityAliases: readonly string[];
};
export function matchesDestination(
  place: PlaceDetails,
  destination: VerifiedDestination,
): boolean {
  return (
    place.countryCode === destination.countryCode &&
    !!place.address?.trim() &&
    addressIncludesDestination(
      place.address!,
      destination.localityAliases,
      destination.kind,
    ) &&
    place.regions?.some(
      (r) =>
        r.kind === destination.kind &&
        r.names.some((n) =>
          destination.names.some(
            (expected) =>
              normalizeAdministrativeRegionLabel(n, destination.kind) ===
              normalizeAdministrativeRegionLabel(expected, destination.kind),
          ),
        ),
    ) === true
  );
}
/** Classifier variants come only from the already verified destination. */
export function addressIncludesDestination(
  address: string,
  aliases: readonly string[],
  kind: 'city' | 'region',
): boolean {
  const compact = (value: string) =>
    value.normalize('NFKC').toLowerCase().replace(/\s/g, '');
  const normalized = compact(address);
  return aliases.some((alias) =>
    [alias, normalizeAdministrativeRegionLabel(alias, kind)].some((label) => {
      const needle = compact(label);
      return needle.length > 0 && normalized.includes(needle);
    }),
  );
}

export type PlaceNameMatch = 'qualified' | 'exact' | 'alias';

export function matchPlaceName(
  names: readonly string[],
  source: Extract<TripCommandPlanAddPlaceSource, { kind: 'search' }>,
  place: PlaceDetails,
  destination?: VerifiedDestination,
): PlaceNameMatch | undefined {
  const geographicWords = placeAddressWords(place, destination?.aliases);
  const labels = names.map(normalizePlaceText);
  const query = normalizePlaceText(source.query);
  const requestedName = normalizePlaceText(source.name);
  const exact = labels.some((label) =>
    includesOnlyAddressQualifier(requestedName, label, geographicWords),
  );
  const qualified = includesOnlyAddressQualifier(
    query,
    requestedName,
    geographicWords,
  );
  if (exact && qualified) {
    return 'qualified';
  }
  // A house number in the search must be supported by the candidate address.
  const hasStreetNumber = query.split(' ').some((word) => /^\d+$/u.test(word));
  if (!qualified && hasStreetNumber) {
    return undefined;
  }
  if (exact) {
    return 'exact';
  }
  const alias = requestedName;
  if (
    qualified &&
    hasStreetNumber &&
    !!place.countryCode &&
    !!(destination || source.locality) &&
    alias.includes(' ') &&
    names.some((name) => normalizePlaceText(name).endsWith(` ${alias}`))
  ) {
    return 'alias';
  }
  return undefined;
}

function includesOnlyAddressQualifier(
  requested: string,
  label: string,
  geographicWords: ReadonlySet<string>,
): boolean {
  if (!label) {
    return false;
  }
  const words = requested.split(' ');
  const remaining = [...words];
  const tokensMatched = label.split(' ').every((word) => {
    const index = remaining.indexOf(word);
    if (index < 0) {
      return false;
    }
    remaining.splice(index, 1);
    return true;
  });
  if (tokensMatched && remaining.every((word) => geographicWords.has(word))) {
    return true;
  }
  // Compare the full Hangul name when Google varies only word spacing.
  const nameWords = words.filter((word) => !geographicWords.has(word));
  return (
    /^[\p{Script=Hangul} ]+$/u.test(label) &&
    nameWords.join('') === label.replaceAll(' ', '')
  );
}

export function matchesPlaceLocality(
  place: PlaceDetails,
  locality: string,
): boolean {
  const label = normalizePlaceLabel(locality);
  const addressWords = placeAddressWords(place);
  return !!label && label.split(' ').every((word) => addressWords.has(word));
}

function placeAddressWords(
  place: PlaceDetails,
  aliases: readonly string[] = [],
): ReadonlySet<string> {
  return new Set(
    [place.address ?? '', ...placeRegionLabels(place), ...aliases].flatMap(
      (label) => normalizePlaceText(label).split(' '),
    ),
  );
}

function placeRegionLabels(place: PlaceDetails): string[] {
  return (
    place.regions?.flatMap(({ kind, names }) =>
      kind === 'country'
        ? []
        : names.flatMap((name) => [
            name,
            normalizeAdministrativeRegionLabel(name, kind),
          ]),
    ) ?? []
  );
}
