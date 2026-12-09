/** Extract one internal proposal without exposing the surrounding protocol as chat text. */
export type ChatAssistantDocument =
  { kind: 'text' } | { kind: 'invalid' } | { kind: 'proposal'; json: string };

const operationList = /["']operations["']\s*:/iu;
const operationField = /["']op["']\s*:/iu;
const internalMarker = /(?:["']?fingerprint["']?\s*:|\bworkspace_command\b)/iu;

export function readChatAssistantDocument(
  content: string,
  expectsProposal = false,
): ChatAssistantDocument {
  const text = content.trim();
  const first = text.indexOf('{');
  const fence = expectsProposal
    ? /(?:^|\n)\s*```(?:json\b|[ \t]*\n(?=\s*\{))/iu.exec(text)
    : null;
  const directJson = expectsProposal && /^(?:\{|\[\s*(?:\{|\]))/u.test(text);
  const expected = directJson
    ? first
    : fence
      ? text.indexOf('{', fence.index + fence[0].length)
      : -1;
  const structured = directJson || !!fence;
  const isInternal = (value: string) =>
    internalMarker.test(value) ||
    (operationField.test(value) &&
      (expectsProposal || operationList.test(value)));
  if (first === -1) {
    return { kind: structured ? 'invalid' : 'text' };
  }
  if (!structured && !isInternal(text)) {
    return { kind: 'text' };
  }
  let document: string | undefined;
  for (let start = first; start !== -1;) {
    const end = findObjectEnd(text, start);
    const object = text.slice(start, end);
    if (isInternal(object) || start === expected) {
      if (
        end === undefined ||
        document !== undefined ||
        /^\s*\[/u.test(text) ||
        text.slice(0, start).trimEnd().endsWith('[')
      ) {
        return { kind: 'invalid' };
      }
      document = object;
    }
    start = end === undefined ? -1 : text.indexOf('{', end);
  }
  return document
    ? { kind: 'proposal', json: document }
    : { kind: structured ? 'invalid' : 'text' };
}

function findObjectEnd(text: string, start: number): number | undefined {
  let depth = 0;
  let quoted = false;
  for (let index = start; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '\\') {
        index++;
      } else if (char === '"') {
        quoted = false;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === '{') {
      depth++;
    } else if (char === '}' && --depth === 0) {
      return index + 1;
    }
  }
}
