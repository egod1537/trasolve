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
  const labels = names.map(normalizePlaceLabel);
  const query = normalizePlaceLabel(source.query);
  const requestedName = source.name && normalizePlaceLabel(source.name);
  if (!requestedName) {
    return labels.some((label) =>
      includesOnlyAddressQualifier(query, label, geographicWords),
    )
      ? 'qualified'
      : undefined;
  }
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
  if (!qualified && query.split(' ').some((word) => /^\d+$/u.test(word))) {
    return undefined;
  }
  if (exact) {
    return 'exact';
  }
  const alias = normalizePlaceText(source.name ?? '');
  if (
    qualified &&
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
  for (const word of label.split(' ')) {
    const index = words.indexOf(word);
    if (index < 0) {
      return false;
    }
    words.splice(index, 1);
  }
  return words.every((word) => geographicWords.has(word));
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
