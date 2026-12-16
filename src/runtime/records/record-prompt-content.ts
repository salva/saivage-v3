import {
  canonicalJson,
  publicRecordSelection,
  type RecordSelectionObservation,
  type RenderedText,
} from '../../schemas/index.js';
import type { PreparedRecordProjection } from '../../contracts/index.js';
import { renderCompiledPrompt } from '../../utils/prompt-api.js';

export function ordinaryRecordField(preparedValue: string): string {
  return `Selected record data (JSON string, possibly a marked encoded display preview, or null): ${preparedValue}`;
}

export function renderRecordPrompt(
  {
    cardType,
    reference,
    compiled,
  }: Pick<PreparedRecordProjection, 'cardType' | 'reference' | 'compiled'>,
  current: RecordSelectionObservation,
  prior: RecordSelectionObservation | undefined,
  preparedValue: string,
  referenceWrite = false,
): RenderedText {
  return renderCompiledPrompt({ kind: 'record-context', cardType }, reference, compiled, {
    cardType,
    recordSelection: canonicalJson({
      current: publicRecordSelection(current),
      prior: prior ? publicRecordSelection(prior) : null,
      reason: prior ? 'changed' : 'initial',
    }),
    recordContent: preparedValue,
    recordDataOrWrite: referenceWrite
      ? 'Selected accepted record data: exactly the decoded `content` argument of the nearest `write` tool call preceding this record prompt.'
      : ordinaryRecordField(preparedValue),
  });
}

export const RECORD_PROMPT_BODY_LIMIT_BYTES = 32768;
const DISPLAY_END_BYTES = 8192;

/** Prepare one JSON value for substitution without parsing the opaque display fragments. */
export function prepareRecordPromptContent(body: string | null, currentUrl: string): string {
  if (body === null || Buffer.byteLength(body, 'utf8') <= RECORD_PROMPT_BODY_LIMIT_BYTES)
    return canonicalJson(body);

  const display = canonicalJson(body);
  const bytes = Buffer.from(display, 'utf8');
  let head = display;
  let tail = '';
  let omission = 'No further middle elision was needed.';
  if (bytes.length > 2 * DISPLAY_END_BYTES) {
    let headEnd = DISPLAY_END_BYTES;
    while ((bytes[headEnd]! & 0xc0) === 0x80) headEnd--;
    let tailStart = bytes.length - DISPLAY_END_BYTES;
    while ((bytes[tailStart]! & 0xc0) === 0x80) tailStart++;
    head = bytes.subarray(0, headEnd).toString('utf8');
    tail = bytes.subarray(tailStart).toString('utf8');
    omission = `Middle omitted: ${tailStart - headEnd} UTF-8 display bytes.`;
  }
  const notice = `Oversized record preview: this JSON string contains a shortened display of the encoded record. Treat the fragments as display only, not as a record to decode. ${omission} Read ${currentUrl} for the latest effective record; that versionless address may return a different selection. The preview is not a summary and does not establish that requirements are absent.`;
  return canonicalJson(`${head}\n\n${notice}\n\n${tail}`);
}
