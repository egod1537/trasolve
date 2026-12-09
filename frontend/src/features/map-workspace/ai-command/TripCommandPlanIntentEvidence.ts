import type { TripCommandPlan } from '@trasolve/shared';
import {
  englishCount,
  japaneseCount,
  koreanCount,
  readDayAdditions,
} from './TripCommandPlanDayAddition';
import {
  isValidItineraryDuration,
  readKoreanDateRanges,
  readKoreanItineraryDuration,
} from './TripCommandPlanItineraryRequest';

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
  const { done } = evidenceOffsets(
    normalizeEvidence(text),
    normalizeEvidence(label),
  ).next();
  return !done;
}

function* evidenceOffsets(source: string, token: string): Generator<number> {
  if (!token) {
    return;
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
      yield index;
    }
  }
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
  const duration = readDurationEvidence(normalizeEvidence(phrase));
  return duration && isValidItineraryDuration(duration.days, duration.nights)
    ? duration.days
    : undefined;
}

function readDurationEvidence(
  text: string,
): { days: number; nights?: number } | undefined {
  const korean = /^(?:(\d+)\s*박\s*)?(\d+)\s*일(?:간|짜리|\s*동안)?$/u.exec(
    text,
  );
  if (korean) {
    return {
      days: Number(korean[2]),
      nights: korean[1] ? Number(korean[1]) : undefined,
    };
  }
  const english =
    /^(?:([a-z]+|\d+)[ -]nights?\s+(?:and\s+)?)?([a-z]+|\d+)[ -]days?$/u.exec(
      text,
    );
  if (english) {
    return {
      days: englishCount(english[2]),
      nights: english[1] ? englishCount(english[1]) : undefined,
    };
  }
  const japanese =
    /^(?:(\d+|[〇一二三四五六七八九十]+)\s*泊\s*)?(\d+|[〇一二三四五六七八九十]+)\s*日(?:間)?$/u.exec(
      text,
    );
  if (japanese) {
    return {
      days: japaneseCount(japanese[2]),
      nights: japanese[1] ? japaneseCount(japanese[1]) : undefined,
    };
  }
  const days = koreanCount(text);
  return Number.isNaN(days) ? undefined : { days };
}

export function conflictsWithDuration(intent: Intent, latest: string): boolean {
  const quotedCount = intent.duration
    ? durationEvidenceCount(intent.duration)
    : undefined;
  if (quotedCount !== undefined && quotedCount !== intent.days) {
    return true;
  }
  const source = normalizeEvidence(latest);
  const additions = readDayAdditions(source);
  if (additions.length > 1) {
    return true;
  }
  if (additions.length === 1) {
    return intent.kind !== 'extend' || additions[0].added !== intent.days;
  }
  const forms = source.matchAll(
    /(?:(?:\d+\s*박\s*)?\d+\s*일(?!차)(?:간|짜리|\s*동안)?|하루|이틀|사흘|나흘|닷새|엿새|이레|여드레|아흐레|열흘|(?:(?:[a-z]+|\d+)[ -]nights?\s+(?:and\s+)?)?(?:[a-z]+|\d+)[ -]days?\b|(?:(?:\d+|[〇一二三四五六七八九十]+)\s*泊\s*)?(?:\d+|[〇一二三四五六七八九十]+)\s*日(?:間)?)/gu,
  );
  const dates = readKoreanDateRanges(source);
  if (dates.some(({ days }) => !days)) {
    return true;
  }
  const counts = new Set(dates.map(({ days }) => days));
  const korean = readKoreanItineraryDuration(source);
  for (const { 0: form, index } of forms) {
    const isCalendarDate =
      /^\d+\s*[일日]/u.test(form) &&
      /\d+\s*[월月]\s*$/u.test(source.slice(0, index));
    if (
      isCalendarDate ||
      dates.some(({ start, end }) => start <= index && index < end)
    ) {
      continue;
    }
    const duration = readDurationEvidence(form);
    if (
      !duration ||
      Number.isNaN(duration.days) ||
      (duration.nights !== undefined && Number.isNaN(duration.nights)) ||
      (korean?.index !== index && !mentionsDuration(source, form, index)) ||
      expresslyExcludes(source, form)
    ) {
      continue;
    }
    if (!isValidItineraryDuration(duration.days, duration.nights)) {
      return true;
    }
    counts.add(duration.days);
  }
  return counts.size === 1 && !counts.has(intent.days);
}

export function expresslyExcludes(text: string, label: string): boolean {
  const source = normalizeEvidence(text);
  const token = normalizeEvidence(label);
  for (const at of evidenceOffsets(source, token)) {
    const before = source.slice(0, at);
    const after = source.slice(at + token.length);
    if (
      /\b(?:not|except|instead of|excluding|skip|avoid)\s*$/u.test(before) ||
      /^(?:은|는|을|를)?\s*(?:말고|제외|빼고|빼\s*줘)|^(?:ではなく|じゃなく|を除く)/u.test(
        after,
      )
    ) {
      return true;
    }
  }
  return false;
}

function mentionsDuration(
  source: string,
  token: string,
  index: number,
): boolean {
  const after = source.slice(index + token.length);
  if (!token.includes('日')) {
    // Ignore per-day wording at this occurrence only.
    return (
      [...evidenceOffsets(source, token)].includes(index) &&
      !/^(?:에|\s*당)/u.test(after)
    );
  }
  // Japanese quantities may be followed directly by a verb, without spaces.
  return (
    !/[\d一二三四五六七八九十]/u.test(source[index - 1] ?? '') &&
    !/^(?:目|毎|ごと|あたり)/u.test(after)
  );
}

export function isAdviceOnly(text: string): boolean {
  const request = normalizeEvidence(text);
  const affirmative = request.replace(
    /(?:수정|변경|삭제|추가|계획)하지\s*(?:마|말[고아])|\b(?:do not|don't|never)\s+(?:create|build|add|move|change|remove|replace|save|draft|plan)\b|(?:追加|変更|削除)しない/gu,
    '',
  );
  const action =
    /만들|짜\s*(?:줘|주세)|세워|계획해|추가|옮겨|넣어|바꿔|수정|삭제|\b(?:create|build|add|move|change|remove|replace|save|draft)\b|(?:^|[.!?]\s*|\bplease\s+|\b(?:can|could|would) you\s+)plan\b|作っ|作成|組ん|立てて|追加|移動|変更|削除/u;
  const advice =
    /추천|가볼\s*만|어디가\s*좋|\b(?:recommend|suggest|best places|what should)\b|おすすめ|教えて/u;
  return advice.test(request) && !action.test(affirmative);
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
          mentionsEvidence(text, name) &&
          !expresslyExcludes(text, name),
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

const removalOnly =
  /만(?:을|를)?\s*(?:삭제|지워|제거|빼)|\b(?:(?:remove|delete|drop)\s+only|only\s+(?:remove|delete|drop))\b|だけ(?:を)?(?:削除|外して)/u;
const removalProhibited =
  /삭제하지\s*(?:마|말|않)|지우지\s*(?:마|말)|빼지\s*(?:마|말)|삭제\s*(?:없이|금지)|(?:삭제하|제거하|지우|빼)면\s*안|\b(?:do not|don't|never)\s+(?:remove|delete|drop)\b|\bwithout\s+(?:removing|deleting)\b|削除しない|削除せず/u;

function readRemovalTarget(text: string, name: string) {
  const token = normalizeEvidence(name);
  let mentioned = false;
  let direct = false;
  let only = false;
  for (const at of evidenceOffsets(text, token)) {
    mentioned = true;
    const before = text.slice(0, at);
    const after = text.slice(at + token.length);
    const suffix = after
      .replace(/^(?:은|는|을|를|도|は|を)\s*/u, '')
      .trimStart();
    if (
      /\b(?:keep|(?:do not|don't|never)\s+(?:remove|delete|drop))\s+(?:the\s+)?$/u.test(
        before,
      ) ||
      /^(?:그대로|유지|보존|건드리지\s*(?:마|말)|(?:삭제|제거|지우|빼)(?:하지|지)\s*(?:마|말|않)|(?:삭제하|제거하|지우|빼)면\s*안|そのまま|残して|削除しない|削除せず)/u.test(
        suffix,
      )
    ) {
      return { mentioned, direct, only, protected: true };
    }
    only ||=
      /^(?:만(?:을|를)?\s*(?:삭제|지워|제거|빼)|だけ(?:を)?(?:削除|外して))/u.test(
        suffix,
      ) ||
      /\b(?:(?:remove|delete|drop)\s+only|only\s+(?:remove|delete|drop))\s+(?:the\s+)?$/u.test(
        before,
      );
    direct ||=
      only ||
      /^(?:삭제|지워|제거|빼\s*줘|빼고|削除|外して)/u.test(suffix) ||
      /\b(?:remove|delete|drop)\s+(?:the\s+)?$/u.test(before);
  }
  return { mentioned, direct, only, protected: false };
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
  const target = readRemovalTarget(text, name);
  const selected = selection && /선택|selected|選択/u.test(text);
  if (
    target.protected ||
    (removalProhibited.test(text) && !target.direct) ||
    (removalOnly.test(text) && !target.only && !selected)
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
    target.mentioned ||
    (replacementRequested && !!prior && mentionsEvidence(prior, name)) ||
    selected ||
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
    /(?:첫\s*날|(?<!\d)1\s*일차)(?:은|는|을)?\s*(?:그대로|유지)|\bkeep\s+(?:the first day|day\s+1)\s+(?:the same|unchanged)\b|(?:初日|1日目)(?:は|を)?そのまま/u.test(
      latest,
    );
  return { only, firstUnchanged };
}
