import { TRIP_MAX_DAYS } from '@trasolve/shared';
import { englishCount, japaneseCount } from './TripCommandPlanDayAddition';

export function readKoreanItineraryDuration(text: string) {
  const durations = text.matchAll(
    /(?:(\d+)\s*박\s*)?(\d+)\s*일(?!차)(?=\s|간|짜리|동안|여행|일정|계획|[,.!?。]|$)/gu,
  );
  return [...durations].find(
    ({ index }) => !/\d+\s*월\s*$/u.test(text.slice(0, index)),
  );
}

export function readKoreanDateRanges(text: string) {
  return Array.from(
    text.matchAll(
      /(?:(\d{4})\s*년\s*)?(\d{1,2})\s*월\s*(\d{1,2})\s*(?:일\s*부터\s*(\d{1,2})\s*일\s*까지|일?\s*[-~–〜]\s*(\d{1,2})\s*일(?!간))/gu,
    ),
    (match) => {
      // For a range within one month, an unspecified year may be a leap year.
      const year = Number(match[1] ?? 2024);
      const month = Number(match[2]);
      const first = Number(match[3]);
      const last = Number(match[4] ?? match[5]);
      const end = new Date(Date.UTC(year, month - 1, last));
      const valid =
        month >= 1 &&
        month <= 12 &&
        first >= 1 &&
        first <= last &&
        end.getUTCMonth() === month - 1;
      return {
        start: match.index,
        end: match.index + match[0].length,
        days: valid ? last - first + 1 : 0,
      };
    },
  );
}

type ItineraryRequest = {
  days: number;
  nights?: number;
  destination?: string;
  qualifier?: string;
};

/** Destination and duration come from the user, independently of the plan. */
export function readLocalizedItineraryRequest(
  text: string,
): ItineraryRequest | undefined {
  const english =
    /^(?:please\s+)?(?:plan|create|make|build|draft)\s+(?:(?:a|an|the)\s+)?(?:([a-z]+|\d+)\s*[- ]\s*nights?\s+(?:and\s+)?)?([a-z]+|\d+)\s*[- ]\s*days?\s+(?:travel\s+)?(?:itinerary|trip|plan)\b(?:\s+(?:for|in|to)\s+([^,.;!?\n]+?)(?:,\s*([^,.;!?\n]+))?)?(?=[.;!?\n]|$)/iu.exec(
      text,
    );
  if (english) {
    return {
      days: englishCount(english[2]),
      nights: english[1] ? englishCount(english[1]) : undefined,
      destination: english[3]?.trim(),
      qualifier: english[4]?.trim(),
    };
  }
  const japanese =
    /^(?:([^。!?、,\n]+?)\s*(?:で|の|への?)\s*)?(?:([\d〇一二三四五六七八九十百千]+)\s*泊\s*)?([\d〇一二三四五六七八九十百千]+)\s*日(?:間)?\s*の\s*(?:旅行(?:計画|プラン|日程)|旅程)\s*(?:を)?\s*(?:作(?:って|成して)|立て|組んで|考えて|計画して)/u.exec(
      text,
    );
  if (japanese) {
    return {
      days: japaneseCount(japanese[3]!),
      nights: japanese[2] ? japaneseCount(japanese[2]) : undefined,
      destination: japanese[1]?.trim(),
    };
  }
}

export function isValidItineraryDuration(
  days: number,
  nights?: number,
): boolean {
  return (
    Number.isSafeInteger(days) &&
    days > 0 &&
    days <= TRIP_MAX_DAYS &&
    (nights === undefined || (nights >= 0 && nights + 1 === days))
  );
}
