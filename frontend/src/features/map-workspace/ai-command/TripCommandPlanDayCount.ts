import {
  TRIP_COMMAND_PLAN_MAX_OPERATIONS,
  TRIP_MAX_DAYS,
  type Trip,
  type TripCommandPlan,
} from '@trasolve/shared';
import { L } from '@/shared/i18n';
import { readDayAdditions } from './TripCommandPlanDayAddition';
import {
  isValidItineraryDuration,
  koreanItineraryDuration,
  readLocalizedItineraryRequest,
} from './TripCommandPlanItineraryRequest';
import { TripCommandPlanError } from './TripCommandPlanError';
import {
  hasGroundedDuration,
  isAdviceOnly,
} from './TripCommandPlanIntentEvidence';
import {
  reportTripPlanDiagnostic,
  type TripPlanDiagnosticSink,
} from './TripCommandPlanDiagnostics';

type DayIntent =
  | { kind: 'TOTAL_PLAN'; total: number }
  | {
      kind: 'INCREMENTAL_ADD';
      added: number;
      describedTotal?: number;
      ordinal?: number;
    }
  | { kind: 'DAY_CONTENT_EDIT' }
  | { kind: 'AMBIGUOUS' };

/** Classify the original request only. Plan operations never establish intent. */
export function classifyTripDayIntent(request: string | undefined): DayIntent {
  const text = request?.normalize('NFKC').trim() ?? '';
  const additions = readDayAdditions(text);
  const add = additions[0];
  // Remove the increment phrase before reading a descriptive total duration.
  // "2일 더 추가" is +2, never a claim that the current Trip has two Days.
  const context = add
    ? `${text.slice(0, add.offset)} ${text.slice(add.offset + add.phrase.length)}`
    : text;
  const duration = koreanItineraryDuration.exec(context);
  const localized = readLocalizedItineraryRequest(text);
  const total = localized?.days ?? (duration ? Number(duration[2]) : undefined);
  const nights =
    localized?.nights ?? (duration?.[1] ? Number(duration[1]) : undefined);
  const validDuration =
    total !== undefined && isValidItineraryDuration(total, nights);
  const generation =
    !!localized ||
    /계획해\s*(?:줘|주세요)/u.test(text) ||
    /(?:계획|일정|여행|코스)\s*(?:을|를)?\s*(?:다시\s*)?(?:만들|짜|세워|작성|생성|추천|계획|부탁)/u.test(
      text,
    );
  if (
    additions.length > 1 ||
    (total !== undefined && !validDuration) ||
    (generation && add)
  ) {
    return { kind: 'AMBIGUOUS' };
  }
  if (add) {
    // An ordinal Day label denotes the next Day, not that many extra Days.
    const { added, ordinal } = add;
    if (
      !Number.isSafeInteger(added) ||
      added < 1 ||
      added > TRIP_COMMAND_PLAN_MAX_OPERATIONS
    ) {
      return { kind: 'AMBIGUOUS' };
    }
    return {
      kind: 'INCREMENTAL_ADD',
      added,
      describedTotal: total,
      ordinal,
    };
  }
  const itineraryFragment =
    /(?:\d+\s*일\s*(?:여행)?|(?:여행\s*)?(?:계획|일정))\s*[.!?]?\s*$/u.test(
      text,
    );
  if (validDuration && (generation || itineraryFragment)) {
    return { kind: 'TOTAL_PLAN', total };
  }
  return { kind: 'DAY_CONTENT_EDIT' };
}

export function validateRequestedTripDayTotal(
  plan: TripCommandPlan,
  trip: Trip,
  userRequest: string | undefined,
  onDiagnostic?: TripPlanDiagnosticSink,
  previousUserRequest?: string,
): void {
  const detected = classifyTripDayIntent(userRequest);
  const semantic = plan.intent;
  if (userRequest && isAdviceOnly(userRequest)) {
    throw intentConflict();
  }
  if (
    semantic &&
    (!hasGroundedDuration(semantic, userRequest ?? '', previousUserRequest) ||
      (detected.kind === 'TOTAL_PLAN' &&
        (semantic.kind !== 'itinerary' || semantic.days !== detected.total)) ||
      (detected.kind === 'INCREMENTAL_ADD' &&
        (semantic.kind !== 'extend' || semantic.days !== detected.added)) ||
      (semantic.kind === 'extend' &&
        detected.kind === 'DAY_CONTENT_EDIT' &&
        !/추가|연장|늘려|\b(?:extra|longer|add|extend)\b|追加|延長|増や/i.test(
          userRequest ?? '',
        )))
  ) {
    throw intentConflict();
  }
  const intent: DayIntent =
    detected.kind !== 'DAY_CONTENT_EDIT' || !semantic
      ? detected
      : semantic.kind === 'itinerary'
        ? { kind: 'TOTAL_PLAN', total: semantic.days }
        : { kind: 'INCREMENTAL_ADD', added: semantic.days };
  const additions = plan.operations.filter((op) => op.op === 'add_day').length;
  const existing = trip.days.length;
  const proposed = existing + additions;
  const expected =
    intent.kind === 'TOTAL_PLAN'
      ? intent.total
      : intent.kind === 'INCREMENTAL_ADD'
        ? existing + intent.added
        : existing;
  const valid =
    proposed <= TRIP_MAX_DAYS &&
    (intent.kind === 'TOTAL_PLAN'
      ? proposed === expected
      : intent.kind === 'INCREMENTAL_ADD'
        ? additions === intent.added &&
          (intent.ordinal === undefined || intent.ordinal === existing + 1) &&
          (intent.describedTotal === undefined ||
            intent.describedTotal === existing)
        : intent.kind === 'DAY_CONTENT_EDIT' && additions === 0);
  if (valid) {
    return;
  }
  // Preserve the complete Plan or reject before destination/Places resolution.
  // Never delete operations, truncate existing Days, or rebind result references.
  reportTripPlanDiagnostic(onDiagnostic, {
    stage: 'plan',
    outcome: 'rejected',
    reason:
      intent.kind === 'TOTAL_PLAN' && existing === expected && additions > 0
        ? 'duplicate_days'
        : 'day_total_mismatch',
    existingDays: existing,
    addedDays: additions,
    requestedDays: expected,
    proposedDays: proposed,
  });
  throw intentConflict();
}

export function intentConflict() {
  return new TripCommandPlanError(
    'intent_conflict',
    L(
      'map:tripCommandPlanError.normalizeTripCommandPlanError.message.travelOrderPlanCannotBeSafely',
    ),
  );
}
