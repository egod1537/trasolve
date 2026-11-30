import type { TripCommandPlan } from '@trasolve/shared';
import {
  englishCount,
  japaneseCount,
  koreanCount,
} from './TripCommandPlanDayAddition';
import { isValidItineraryDuration } from './TripCommandPlanItineraryRequest';

type Intent = NonNullable<TripCommandPlan['intent']>;

const koSuffix =
  /^(?:으로|에서|에게|하고|까지|부터|이며|이고|이야|이라고|이라는|예요|입니다|야|만|은|는|을|를|이|가|에|로|의|도|랑|와|과)(?![\p{L}\p{N}])/u;
const jaSuffix = /^(?:です|でした|で|へ|に|の|を|と|が|は)/u;
const word = /[\p{L}\p{N}]/u;
const previousReference =
  /아까|앞서|전에 말|말한|그 일정|그 장소|그렇게|그대로|이번에는|\b(?:earlier|same|instead|that itinerary|those places|as discussed|go ahead)\b|先ほど|さっき|その旅程|同じ|そのまま|今回は/u;
const replacement =
  /이번에는|바꿔|바꾸|대신|말고|\b(?:instead|switch|change|replace)\b|今回は|変更|代わり|変え/u;

export function normalizeEvidence(text: string): string {
  return text.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu, ' ');
}

/** Exact labels in the user's messages, with lexical boundaries and attached particles. */
export function mentionsEvidence(text: string, label: string): boolean {
  const source = normalizeEvidence(text);
  const token = normalizeEvidence(label);
  if (!token) {
    return false;
  }
  const boundaries =
    !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(token);
  for (
    let index = source.indexOf(token);
    index !== -1;
    index = source.indexOf(token, index + token.length)
  ) {
    const right = source.slice(index + token.length);
    const leftFits = !boundaries || !word.test(source[index - 1] ?? '');
    const rightFits =
      !word.test(right[0] ?? '') ||
      (boundaries
        ? koSuffix.test(right)
        : jaSuffix.test(right) ||
          !/[\p{Script=Han}\p{Script=Katakana}]/u.test(right[0] ?? ''));
    if (leftFits && rightFits) {
      return true;
    }
  }
  return false;
}

export function referredUserRequest(
  latest: string | undefined,
  previous: string | undefined,
  subject: 'destination' | 'duration' | 'removal',
): string | undefined {
  if (
    !latest ||
    !previous ||
    !previousReference.test(normalizeEvidence(latest))
  ) {
    return;
  }
  if (
    subject === 'destination' &&
    replacement.test(normalizeEvidence(latest))
  ) {
    return;
  }
  return previous;
}

/** Interpret the quoted quantity, which is independent of sentence structure. */
export function durationEvidenceCount(phrase: string): number | undefined {
  const text = normalizeEvidence(phrase);
  const korean = /^(?:(\d+)\s*박\s*)?(\d+)\s*일(?:간|짜리|\s*동안)?$/u.exec(
    text,
  );
  if (korean) {
    const days = Number(korean[2]);
    return isValidItineraryDuration(
      days,
      korean[1] ? Number(korean[1]) : undefined,
    )
      ? days
      : undefined;
  }
  const english =
    /^(?:([a-z]+|\d+)[ -]nights?\s+)?([a-z]+|\d+)[ -]days?$/u.exec(text);
  if (english) {
    const days = englishCount(english[2]);
    return isValidItineraryDuration(
      days,
      english[1] ? englishCount(english[1]) : undefined,
    )
      ? days
      : undefined;
  }
  const japanese =
    /^(?:(\d+|[一二三四五六七八九十]+)\s*泊\s*)?(\d+|[一二三四五六七八九十]+)\s*日(?:間)?$/u.exec(
      text,
    );
  if (japanese) {
    const days = japaneseCount(japanese[2]);
    return isValidItineraryDuration(
      days,
      japanese[1] ? japaneseCount(japanese[1]) : undefined,
    )
      ? days
      : undefined;
  }
  const days = koreanCount(text);
  return isValidItineraryDuration(days) ? days : undefined;
}

export function conflictsWithDuration(intent: Intent, latest: string): boolean {
  const quotedCount = intent.duration
    ? durationEvidenceCount(intent.duration)
    : undefined;
  if (quotedCount !== undefined && quotedCount !== intent.days) {
    return true;
  }
  const source = normalizeEvidence(latest);
  const forms = source.matchAll(
    /(?:\d+\s*일(?!차)|하루|이틀|사흘|나흘|닷새|엿새|이레|여드레|아흐레|열흘|(?:[a-z]+|\d+)[ -]days?\b|(?:\d+|[一二三四五六七八九十]+)日(?:間)?)/gu,
  );
  const counts = new Set<number>();
  for (const { 0: form, index } of forms) {
    const isCalendarDate =
      /^\d+\s*[일日]/u.test(form) &&
      /\d+\s*[월月]\s*$/u.test(source.slice(0, index));
    if (isCalendarDate) {
      continue;
    }
    const days = durationEvidenceCount(form);
    if (days !== undefined && mentionsDuration(source, form)) {
      counts.add(days);
    }
  }
  return counts.size === 1 && !counts.has(intent.days);
}

export function expresslyExcludes(text: string, label: string): boolean {
  const source = normalizeEvidence(text);
  const token = normalizeEvidence(label);
  for (
    let at = source.indexOf(token);
    token && at !== -1;
    at = source.indexOf(token, at + token.length)
  ) {
    const before = source.slice(0, at);
    const after = source.slice(at + token.length);
    if (
      /\b(?:not|except|instead of)\s*$/u.test(before) ||
      /^(?:은|는|을|를)?\s*(?:말고|제외|빼고)|^(?:ではなく|じゃなく|を除く)/u.test(
        after,
      )
    ) {
      return true;
    }
  }
  return false;
}

function mentionsDuration(text: string, quote: string): boolean {
  const source = normalizeEvidence(text);
  const token = normalizeEvidence(quote);
  if (!token.includes('日')) {
    // “하루에” is a per-day constraint, not a one-day trip.
    return mentionsEvidence(source, token) && !source.includes(token + '에');
  }
  // Japanese quantities may be followed directly by a verb, without spaces.
  for (
    let index = source.indexOf(token);
    index !== -1;
    index = source.indexOf(token, index + token.length)
  ) {
    if (
      !/[\d一二三四五六七八九十]/u.test(source[index - 1] ?? '') &&
      !/^(?:目|毎|ごと|あたり)/u.test(source.slice(index + token.length))
    ) {
      return true;
    }
  }
  return false;
}

export function isAdviceOnly(text: string): boolean {
  const request = normalizeEvidence(text);
  const action =
    /만들|짜\s*줘|세워|추가|옮겨|넣어|바꿔|수정|삭제|\b(?:create|build|add|move|change|remove|replace|save|draft)\b|作っ|作成|組ん|追加|移動|変更|削除/u;
  const advice =
    /추천|가볼\s*만|어디가\s*좋|\b(?:recommend|suggest|best places|what should)\b|おすすめ|教えて/u;
  return advice.test(request) && !action.test(request);
}

let regionLabels: ReadonlyMap<string, readonly string[]> | undefined;

function getRegionLabels(): ReadonlyMap<string, readonly string[]> {
  if (!regionLabels) {
    const displayNames = ['ko', 'en', 'ja'].map(
      (locale) =>
        new Intl.DisplayNames([locale], { type: 'region', fallback: 'none' }),
    );
    const labels = new Map<string, string[]>();
    for (const first of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
      for (const second of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
        const code = first + second;
        if (code === 'ZZ' || code === 'EU' || code === 'UN') {
          continue;
        }
        const names = displayNames
          .map((display) => display.of(code))
          .filter((value): value is string => value !== undefined);
        if (names.length) {
          labels.set(code, names);
        }
      }
    }
    regionLabels = labels;
  }
  return regionLabels;
}

export function mentionedCountries(text: string, city: string): string[] {
  return [...getRegionLabels()]
    .filter(([, names]) =>
      names.some(
        (name) =>
          normalizeEvidence(name) !== normalizeEvidence(city) &&
          mentionsEvidence(text, name),
      ),
    )
    .map(([code]) => code);
}

export function isCountryLabel(code: string, label: string): boolean {
  return (
    getRegionLabels()
      .get(code)
      ?.some((name) => normalizeEvidence(name) === normalizeEvidence(label)) ??
    false
  );
}

export function permitsPlaceRemoval(
  latest: string | undefined,
  previous: string | undefined,
  name: string,
  selection: boolean,
  hasReplacement: boolean,
): boolean {
  if (!latest) {
    return false;
  }
  const text = normalizeEvidence(latest);
  if (
    /삭제하지\s*마|지우지\s*마|빼지\s*마|삭제하지\s*않|삭제\s*(?:없이|금지)|\b(?:do not|don't|never)\s+(?:remove|delete)\b|\bwithout\s+(?:removing|deleting)\b|削除しない|削除せず/u.test(
      text,
    )
  ) {
    return false;
  }
  const deletion =
    /삭제|지워|제거|빼\s*줘|빼고|\b(?:remove|delete|drop)\b|削除|外して/u.test(
      text,
    );
  const replacementRequested = replacement.test(text) && hasReplacement;
  if (!deletion && !replacementRequested) {
    return false;
  }
  const prior = referredUserRequest(latest, previous, 'removal');
  return (
    mentionsEvidence(latest, name) ||
    (replacementRequested && !!prior && mentionsEvidence(prior, name)) ||
    (selection && /선택|selected|選択/u.test(text)) ||
    (deletion &&
      /(?:모든|전체)\s*장소|장소를?\s*전부|\ball\s+(?:the\s+)?places\b|すべての場所/u.test(
        text,
      ))
  );
}

export function explicitDayScope(text: string | undefined) {
  const latest = normalizeEvidence(text ?? '');
  const koreanOnly =
    /(?:(\d+)\s*일차|(첫|둘째|셋째|넷째)\s*날)만(?:을)?\s*(?:수정|변경|바꿔|편집|옮겨)/u.exec(
      latest,
    );
  const englishOnly =
    /\b(?:only\s+(?:edit|change|adjust)\s+day\s+(\d+)|day\s+(\d+)\s+only)\b/u.exec(
      latest,
    );
  const japaneseOnly =
    /(\d+|[一二三四五六七八九十]+)日目だけ(?:を)?(?:変更|修正)/u.exec(latest);
  const day = koreanOnly?.[1] ?? englishOnly?.[1] ?? englishOnly?.[2];
  const only = day
    ? Number(day)
    : japaneseOnly
      ? japaneseCount(japaneseOnly[1])
      : ['첫', '둘째', '셋째', '넷째'].indexOf(koreanOnly?.[2] ?? '') + 1;
  const firstUnchanged =
    /첫날(?:은|을)?\s*(?:그대로|유지)|\bkeep\s+(?:the first day|day\s+1)\s+(?:the same|unchanged)\b|初日(?:は|を)?そのまま/u.test(
      latest,
    );
  return { only, firstUnchanged };
}
