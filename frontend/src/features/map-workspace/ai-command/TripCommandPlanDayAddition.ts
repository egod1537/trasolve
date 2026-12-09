type DayAddition = {
  phrase: string;
  offset: number;
  added: number;
  ordinal?: number;
};

const koreanCounts = [
  '하루',
  '이틀',
  '사흘',
  '나흘',
  '닷새',
  '엿새',
  '이레',
  '여드레',
  '아흐레',
  '열흘',
];
const englishCounts = [
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
  'twenty',
];
const japaneseCounts = '〇一二三四五六七八九';

export function readDayAdditions(text: string): DayAddition[] {
  const korean = text.matchAll(
    /(?:(?<word>하루|이틀|사흘|나흘|닷새|엿새|이레|여드레|아흐레|열흘)|(?<count>\d+)\s*일(?!차)|(?<ordinal>\d+)\s*일차|Day\s*(?<day>\d+)|(?:새(?:로운)?|빈)\s*(?:일차|날|레이어)(?:\s*(?:하나|한\s*개|1\s*개))?|일차\s*(?:하나|한\s*개|1\s*개))\s*(?:만(?:을|를)?|을|를)?\s*(?:(?:더|새로)\s*)?(?:추가|늘려|만들)(?!하지|면\s*안|지\s*(?:마|말|않))/giu,
  );
  const namedKoreanLayer = text.matchAll(
    /(?<![\p{L}\p{N}])새(?:로운)?\s*레이어(?:의)?\s*이름(?:은|을)\s+[^,，;.!?\n]+?(?:으)?로\s*하고(?=[\s,，]|$)/gu,
  );
  const english = text.matchAll(
    /(?:^|[.!?;\n]\s*)(?:please\s+|(?:can|could|would)\s+you\s+(?:please\s+)?)?(?:add|append|insert)\s+(?:(?:just|only|exactly)\s+)?(?:day\s+(\d+)\b|(\d+|a|an|another|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:(?:empty|blank|extra|more|new)\s+)*days?\b)/giu,
  );
  const japanese = text.matchAll(
    /(?<![月\d〇一二三四五六七八九十百千])(\d+|[〇一二三四五六七八九十百千]+)\s*日(?:間)?\s*(?:だけ)?\s*(?:を)?\s*(?:追加|増や)(?:して(?!は|も|ない|いない)|する(?!な)|[。.!?、,]|$)/gu,
  );
  return [
    ...Array.from(korean, (match) => {
      const { word, count, ordinal, day } = match.groups ?? {};
      const added = word ? koreanCounts.indexOf(word) + 1 : Number(count ?? 1);
      return addition(match, added, ordinal ?? day);
    }),
    ...Array.from(namedKoreanLayer, (match) => addition(match, 1)),
    ...Array.from(english, (match) =>
      addition(match, englishCount(match[2]), match[1]),
    ),
    ...Array.from(japanese, (match) =>
      addition(match, japaneseCount(match[1]!)),
    ),
  ];
}

function addition(
  match: RegExpMatchArray,
  added: number,
  ordinal?: string,
): DayAddition {
  return {
    phrase: match[0],
    offset: match.index ?? 0,
    added,
    ordinal: ordinal === undefined ? undefined : Number(ordinal),
  };
}

export function koreanCount(value: string): number {
  const index = koreanCounts.indexOf(value);
  return index < 0 ? NaN : index + 1;
}

export function englishCount(value: string | undefined): number {
  if (!value || /^(?:a|an|another)$/i.test(value)) {
    return 1;
  }
  if (/^\d+$/u.test(value)) {
    return Number(value);
  }
  const word = value.toLowerCase();
  if (word === 'zero') {
    return 0;
  }
  const index = englishCounts.indexOf(word);
  return index < 0 ? NaN : index + 1;
}

export function japaneseCount(value: string): number {
  if (/^\d+$/u.test(value)) {
    return Number(value);
  }
  const parts = /^([二三四五六七八九])?十([一二三四五六七八九])?$/u.exec(value);
  if (parts) {
    const tens = parts[1] ? japaneseCounts.indexOf(parts[1]) : 1;
    return 10 * tens + (parts[2] ? japaneseCounts.indexOf(parts[2]) : 0);
  }
  return value.length === 1 ? japaneseCounts.indexOf(value) : NaN;
}
