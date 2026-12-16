import {
  canonicalJson,
  type RecordSelectionObservation,
  type RenderedText,
} from '../../schemas/index.js';
import type { PreparedRecordProjection } from '../../contracts/index.js';
import { renderCompiledPrompt } from '../../utils/prompt-api.js';

export function ordinaryRecordField(preparedValue: string): string {
  return `Selected record data (JSON string, possibly a marked encoded display preview, or null): ${preparedValue}`;
}

type RecordRender = 'ordinary' | 'projectable' | 'projectable-write';

function selectionLabel({ selection, head }: RecordSelectionObservation): string {
  switch (selection.kind) {
    case 'accepted':
      return `accepted v${selection.version}`;
    case 'baseline':
      return 'baseline v0';
    case 'draft':
      return selection.version === 0
        ? 'starter draft0 targeting v1'
        : `unaccepted draft targeting v${selection.target_version}`;
    case 'absent':
      return head ? 'existing record with no accepted selection' : 'missing record';
    case 'empty':
      return 'empty record with no effective selection';
  }
}

function currentSelection(
  current: RecordSelectionObservation,
  prior: RecordSelectionObservation['selection'] | undefined,
  render: RecordRender,
): string {
  const { selection, record_name, card_id } = current;
  if (selection.kind === 'accepted') {
    const opening =
      prior?.kind === 'accepted' &&
      prior.version === selection.version &&
      prior.entry_id !== selection.entry_id
        ? 'different accepted entry at'
        : 'accepted';
    const citation = render === 'ordinary' ? '' : ` (entry ${selection.entry_id})`;
    return `${opening} \`${selection.locator}\`${citation}`;
  }
  const url = `record:///${encodeURIComponent(record_name)}?card=${encodeURIComponent(card_id)}`;
  const changed =
    selection.kind === 'draft' &&
    selection.version > 0 &&
    prior?.kind === 'draft' &&
    prior.version > 0 &&
    prior.target_version === selection.target_version;
  const backing =
    selection.kind === 'draft' && selection.accepted_backing
      ? `; separate accepted backing: \`${selection.accepted_backing.locator}\``
      : '';
  return `${changed ? 'changed ' : ''}${selectionLabel(current)} at \`${url}\`${backing}`;
}

function displayLabel({ exposure }: RecordSelectionObservation): string {
  switch (exposure.kind) {
    case 'reference_only':
      return 'Reference only.';
    case 'full_body':
      return 'Data supplied for current.';
    case 'excerpt':
      return 'Shortened display preview of current.';
    case 'metadata':
      return 'No selected data.';
    case 'slice':
      throw new Error('A record prompt cannot supply a read slice.');
  }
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
  render: RecordRender,
): RenderedText {
  const transition = prior
    ? `selection changed from ${selectionLabel(prior)}`
    : 'initial observation';
  const selection = currentSelection(current, prior?.selection, render);
  return renderCompiledPrompt({ kind: 'record-context', cardType }, reference, compiled, {
    cardType,
    recordSelection: `${current.view} view, ${transition}; current at observation: ${selection}. ${displayLabel(current)}`,
    recordContent: preparedValue,
    recordDataOrWrite:
      render === 'projectable-write'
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
