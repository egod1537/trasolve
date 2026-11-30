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

/** Strip only a trailing administrative classifier. */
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
  readonly countryCode: string;
  readonly kind: 'city' | 'region';
  readonly names: readonly string[];
  readonly regionNames: readonly string[];
};

type DestinationFit = 'confirmed' | 'review' | 'outside';

const regionScripts = [
  /\p{Script=Hangul}/u,
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u,
  /\p{Script=Latin}/u,
  /\p{Script=Cyrillic}/u,
];

export function destinationFit(
  place: PlaceDetails,
  destination: VerifiedDestination,
): DestinationFit {
  if (place.countryCode && place.countryCode !== destination.countryCode) {
    return 'outside';
  }

  // A district's locality can differ from the city. Compare the provider's
  // upper-level regions for conflicts and leave uncertain labels to the user.
  const expectedRegion = destination.regionNames
    .map((name) => normalizeAdministrativeRegionLabel(name, 'region'))
    .filter(Boolean);
  const actualRegion = (place.regions ?? [])
    .filter(({ kind }) => kind === 'region')
    .flatMap(({ names }) => names)
    .map((name) => normalizeAdministrativeRegionLabel(name, 'region'))
    .filter(Boolean);
  const sameRegion = expectedRegion.some((name) => actualRegion.includes(name));
  if (
    expectedRegion.length &&
    actualRegion.length &&
    !sameRegion &&
    regionScripts.some(
      (script) =>
        expectedRegion.some((name) => script.test(name)) &&
        actualRegion.every((name) => script.test(name)),
    )
  ) {
    return 'outside';
  }
  const sameScope = place.regions?.some(
    ({ kind, names }) =>
      kind === destination.kind &&
      names.some((name) => matchesRegionLabel(name, destination)),
  );
  return place.countryCode &&
    sameScope &&
    (!expectedRegion.length || !actualRegion.length || sameRegion)
    ? 'confirmed'
    : 'review';
}

function matchesRegionLabel(
  label: string,
  destination: VerifiedDestination,
): boolean {
  const key = normalizeAdministrativeRegionLabel(label, destination.kind);
  return (
    !!key &&
    destination.names.some(
      (name) =>
        normalizeAdministrativeRegionLabel(name, destination.kind) === key,
    )
  );
}

export function matchesPlaceName(actual: string, expected: string): boolean {
  const label = normalizePlaceText(expected);
  const name = normalizePlaceText(actual);
  return (
    name === label ||
    (/^[\p{Script=Hangul} ]+$/u.test(label) &&
      name.replaceAll(' ', '') === label.replaceAll(' ', ''))
  );
}

export function matchesPlaceLocality(
  place: PlaceDetails,
  locality: string,
  destination: VerifiedDestination | undefined,
): boolean {
  if (destination && matchesRegionLabel(locality, destination)) {
    return true;
  }
  const localNames =
    place.regions?.flatMap(({ kind, names }) =>
      kind === 'country' ? [] : names,
    ) ?? [];
  const words = new Set(
    normalizePlaceText([place.address ?? '', ...localNames].join(' ')).split(
      ' ',
    ),
  );
  return normalizePlaceText(locality)
    .split(' ')
    .every((part) => words.has(part));
}

function addressWords(value: string): string[] {
  return (
    value
      .normalize('NFKC')
      .toLowerCase()
      .match(/[\p{L}\p{N}]+(?:-\d+)*/gu) ?? []
  );
}

/** Treat a numbered address fragment as a constraint only when the user supplied it. */
export function requestedAddressWords(
  source: Extract<TripCommandPlanAddPlaceSource, { kind: 'search' }>,
  latest: string,
  prior: string,
): string[] {
  const name = new Set(addressWords(source.name));
  const query = addressWords(source.query);
  const current = ` ${addressWords(latest).join(' ')} `;
  const previous = ` ${addressWords(prior).join(' ')} `;
  const supplied = new Set<string>();
  for (const [index, word] of query.entries()) {
    if (name.has(word) || !/\d/u.test(word)) {
      continue;
    }
    for (const pair of [
      query.slice(Math.max(0, index - 1), index + 1),
      query.slice(index, index + 2),
    ]) {
      if (pair.length !== 2 || pair.some((part) => name.has(part))) {
        continue;
      }
      const fragment = ` ${pair.join(' ')} `;
      if (current.includes(fragment) || previous.includes(fragment)) {
        pair.forEach((part) => supplied.add(part));
      }
    }
    // A contiguous address label such as a numbered Japanese block may be one token.
    if (
      /\p{L}/u.test(word) &&
      (current.includes(` ${word} `) || previous.includes(` ${word} `))
    ) {
      supplied.add(word);
    }
  }
  return [...supplied];
}

export function matchesPlaceAddress(
  place: PlaceDetails,
  expected: readonly string[],
): boolean {
  const actual = new Set(addressWords(place.address ?? ''));
  return expected.every((part) => actual.has(part));
}
