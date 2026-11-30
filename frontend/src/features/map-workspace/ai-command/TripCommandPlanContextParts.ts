import { CHAT_LIMITS } from '@trasolve/shared';
import {
  TRIP_COMMAND_PLAN_SYSTEM_PROMPT,
  createTripCommandPlanSystemPrompt,
  type TripCommandPlanContext,
} from '@/features/map-workspace/ai-command/TripCommandPlanContext';

type ContextSection =
  'days' | 'places' | 'placeMemos' | 'polylines' | 'selection';

type ContextPiece =
  | Readonly<{ section: 'trip'; value: object }>
  | Readonly<{ section: ContextSection; value: object }>;

type ContextPart = Partial<Record<ContextSection, object[]> & { trip: object }>;

// Worst-case prefix width ("99/99"), so the part count can be filled in after
// packing without any part growing past the message limit.
const RESERVED_PART_LABEL = 'Trip context part 99/99\n';

/**
 * System messages that carry the instructions and the full trip context.
 *
 * The existing single message (the original form, or its id-indexed compact
 * form when the original is too long) is used whenever it fits, so every trip
 * that works today produces exactly the same message. Only when even the
 * compact form exceeds one message, the context is split into several system
 * messages, each within the shared message limit. An oversized memo is
 * sent as ordered chunks keyed by its place ID.
 */
export function createTripCommandPlanSystemMessages(
  context: TripCommandPlanContext,
): string[] | null {
  const single = createTripCommandPlanSystemPrompt(context);
  if (single.length <= CHAT_LIMITS.messageLength) {
    return [single];
  }

  const parts = packContextParts(context);
  if (!parts) {
    return null;
  }
  const total = parts.length;
  const instructions = `Current tripContext is split into ${total} following system messages labelled "Trip context part i/${total}". Combine the sections from all parts. Rows keep their exact id strings. To reconstruct a place memo, concatenate the placeMemos text chunks with that placeId in ascending part order, with no separator.`;
  const combined = `${TRIP_COMMAND_PLAN_SYSTEM_PROMPT}\n\n${instructions}`;
  const prelude =
    combined.length <= CHAT_LIMITS.messageLength
      ? [combined]
      : [TRIP_COMMAND_PLAN_SYSTEM_PROMPT, instructions];
  if (prelude.length + total >= CHAT_LIMITS.messages) {
    return null;
  }
  const messages = [
    ...prelude,
    ...parts.map(
      (part, index) =>
        `Trip context part ${index + 1}/${total}\n${JSON.stringify(part)}`,
    ),
  ];
  return messages.every(
    (message) => message.length <= CHAT_LIMITS.messageLength,
  )
    ? messages
    : null;
}

function listPieces(context: TripCommandPlanContext): ContextPiece[] {
  return [
    { section: 'trip', value: context.trip },
    ...context.days.map((value) => ({ section: 'days' as const, value })),
    ...context.places.flatMap(listPlacePieces),
    ...context.polylines.map((value) => ({
      section: 'polylines' as const,
      value,
    })),
    ...context.selection.map((value) => ({
      section: 'selection' as const,
      value,
    })),
  ];
}

function listPlacePieces(
  place: TripCommandPlanContext['places'][number],
): ContextPiece[] {
  if (fits({ places: [place] }) || place.memo === undefined) {
    return [{ section: 'places', value: place }];
  }
  const { memo, ...placeFields } = place;
  const pieces: ContextPiece[] = [{ section: 'places', value: placeFields }];
  const glyphs = Array.from(memo);
  // A single code point can take six characters after JSON escaping.
  const chunkSize = 600;
  for (let offset = 0; offset < glyphs.length; offset += chunkSize) {
    pieces.push({
      section: 'placeMemos',
      value: {
        placeId: place.id,
        part: 1 + offset / chunkSize,
        text: glyphs.slice(offset, offset + chunkSize).join(''),
      },
    });
  }
  return pieces;
}

function withPiece(part: ContextPart, piece: ContextPiece): ContextPart {
  return piece.section === 'trip'
    ? { ...part, trip: piece.value }
    : {
        ...part,
        [piece.section]: [...(part[piece.section] ?? []), piece.value],
      };
}

function fits(part: ContextPart): boolean {
  return (
    RESERVED_PART_LABEL.length + JSON.stringify(part).length <=
    CHAT_LIMITS.messageLength
  );
}

/** Greedy, order-preserving packing of whole rows. Returns null if a row alone is too large. */
function packContextParts(
  context: TripCommandPlanContext,
): ContextPart[] | null {
  const parts: ContextPart[] = [];
  let current: ContextPart = {};
  let currentCount = 0;
  for (const piece of listPieces(context)) {
    const candidate = withPiece(current, piece);
    if (fits(candidate)) {
      current = candidate;
      currentCount += 1;
      continue;
    }
    if (currentCount > 0) {
      parts.push(current);
    }
    current = withPiece({}, piece);
    currentCount = 1;
    if (!fits(current)) {
      return null;
    }
  }
  if (currentCount > 0) {
    parts.push(current);
  }
  return parts;
}
