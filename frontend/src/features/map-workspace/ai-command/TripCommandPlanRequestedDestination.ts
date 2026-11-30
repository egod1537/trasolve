import type { TripCommandPlan } from '@trasolve/shared';
import {
  classifyTripDayIntent,
  intentConflict,
} from './TripCommandPlanDayCount';
import {
  isValidItineraryDuration,
  koreanItineraryDuration,
  readLocalizedItineraryRequest,
} from './TripCommandPlanItineraryRequest';
import {
  expresslyExcludes,
  isCountryLabel,
  mentionedCountries,
  mentionsEvidence,
  referredUserRequest,
} from './TripCommandPlanIntentEvidence';

export type RequestedDestination = {
  destination: string;
  qualifier?: string;
  countryCode?: string;
};

const affirmativePrefix = /^(?:네|예|그럼|좋아요)[,，]?\s+/u;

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

export function resolveGroundedDestination(
  proposed: NonNullable<NonNullable<TripCommandPlan['intent']>['destination']>,
  latest: string,
  previous: string | undefined,
): RequestedDestination {
  const { city, country } = proposed;
  const latestMentionsCity = mentionsEvidence(latest, city);
  const legacy = readExplicitTripRequest(latest);
  // An understood current destination cannot be replaced by an old one.
  const prior = referredUserRequest(latest, previous, 'destination');
  const source = latestMentionsCity ? latest : !legacy ? prior : undefined;
  if (
    !source ||
    expresslyExcludes(latest, city) ||
    !mentionsEvidence(source, city) ||
    (legacy &&
      !mentionsEvidence(legacy.destination, city) &&
      !mentionsEvidence(city, legacy.destination))
  ) {
    throw intentConflict();
  }
  const currentCountries = mentionedCountries(latest, city);
  const countries = currentCountries.length
    ? currentCountries
    : mentionedCountries(source, city);
  if (
    countries.length > 1 ||
    (country &&
      !mentionsEvidence(latest, country) &&
      !mentionsEvidence(source, country)) ||
    (country &&
      countries.length === 1 &&
      !isCountryLabel(countries[0], country))
  ) {
    throw intentConflict();
  }
  // An explicit country is also enforced when omitted from the model's proposal.
  return { destination: city, qualifier: country, countryCode: countries[0] };
}
