import {
  projectMcpConnectionDefinitionSlots,
  projectPrivateToolUrl,
  projectWorkspaceUrlArguments,
  SECRET_REDACTION_PLACEHOLDER,
} from '../redaction/index.js';
import { providerOutcomePresentation } from './provider-outcome-presentation.js';

export function diagnosticProjectionCounts() {
  return {
    structured_private: 0,
    images: 0,
    private_replay: 0,
    data_urls: 0,
    tool_arguments_reencoded: 0,
    unprojectable_tool_arguments: 0,
    tool_results_reencoded: 0,
    unprojectable_tool_results: 0,
    text_redactions: 0,
  };
}

const dataUrlPattern = String.raw`data:[^\s"'<>]*;base64,[A-Za-z0-9+/=]+`;
const DATA_URL = new RegExp(dataUrlPattern, 'gi');
const DESCRIPTIVE_URL = new RegExp(`https?://[^\\s]+|${dataUrlPattern}`, 'gi');

export function projectDiagnosticText(raw: string, literal: string | undefined, omitUrls = false) {
  const exact = literal && raw.includes(literal) ? literal : undefined;
  let textRedacted = false;
  let dataUrls = 0;
  const redact = (part: string) => {
    if (exact === undefined || !part.includes(exact)) return part;
    textRedacted = true;
    return part.replaceAll(exact, SECRET_REDACTION_PLACEHOLDER);
  };
  const parts: string[] = [];
  let end = 0;
  for (const { 0: value, index } of raw.matchAll(omitUrls ? DESCRIPTIVE_URL : DATA_URL)) {
    parts.push(redact(raw.slice(end, index)));
    end = index + value.length;
    if (value.slice(0, 5).toLowerCase() === 'data:') {
      dataUrls++;
      parts.push('[OMITTED_DATA_URL]');
    } else parts.push('[OMITTED_URL]');
  }
  parts.push(redact(raw.slice(end)));
  const projected = parts.join('');
  if (exact !== undefined && projected.includes(exact))
    return { value: null, matched: true, textRedacted: true, dataUrls };
  return { value: projected, matched: exact !== undefined, textRedacted, dataUrls };
}

type JsonObject = Record<string, unknown>;
type Fields = Record<string, (value: unknown) => unknown>;
type SlotCounts = Pick<
  ReturnType<typeof diagnosticProjectionCounts>,
  'text_redactions' | 'structured_private' | 'data_urls'
>;
const objectValue = (value: unknown): value is JsonObject =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Projects captured wire JSON only; native discriminators have authority only at protocol positions. */
export function projectFailedProviderRequest(
  serialized: string,
  protocol: string,
  credential: string | undefined,
  counts: ReturnType<typeof diagnosticProjectionCounts>,
): string {
  const presentation = providerOutcomePresentation(credential);
  const { matches } = presentation;
  const safeMarker = (source: unknown, marker: string) =>
    matches(source) && matches(marker) ? '' : marker;
  const replayMarker = '[OMITTED_PRIVATE_REPLAY]';
  const privateReplay = (value: unknown) => {
    const projected = safeMarker(value, replayMarker);
    if (projected !== value) counts.private_replay++;
    return projected;
  };
  const text = (value: string, target: SlotCounts = counts, noteMatch?: () => void) => {
    const projection = projectDiagnosticText(value, credential);
    if (projection.matched) noteMatch?.();
    if (projection.textRedacted) target.text_redactions++;
    target.data_urls += projection.dataUrls;
    return projection.value;
  };
  const ordinaryProjector = (target: SlotCounts = counts, noteMatch?: () => void) => {
    const ordinary = (value: unknown): unknown => {
      if (typeof value === 'string') return text(value, target, noteMatch) ?? '';
      if (Array.isArray(value)) return value.map(ordinary);
      if (typeof value === 'number' && !Number.isFinite(value))
        throw new RangeError('JSON number is not representable.');
      return objectValue(value) ? members(value) : value;
    };
    const members = (
      source: JsonObject,
      select: (key: string, value: unknown) => unknown = (_key, value) => value,
      fixed: Fields = {},
    ): JsonObject => {
      const result = new Map<string, unknown>();
      for (const [key, child] of Object.entries(source)) {
        if (Object.hasOwn(fixed, key)) {
          result.set(key, fixed[key]!(child));
          continue;
        }
        const storedKey = text(key, target, noteMatch);
        if (storedKey === null) continue;
        if (storedKey !== key && (Object.hasOwn(source, storedKey) || result.has(storedKey)))
          continue;
        const selected = select(key, child);
        result.set(storedKey, selected !== child ? selected : ordinary(child));
      }
      return Object.fromEntries(result);
    };
    return members;
  };
  const encodedObject = (value: unknown, kind: 'arguments' | 'results', name?: unknown) => {
    const omit = () => {
      if (kind === 'arguments') counts.unprojectable_tool_arguments++;
      else counts.unprojectable_tool_results++;
      return safeMarker(
        value,
        kind === 'arguments' ? '[OMITTED_TOOL_ARGUMENTS]' : '[OMITTED_TOOL_RESULT]',
      );
    };
    if (typeof value !== 'string' || (kind === 'arguments' && (typeof name !== 'string' || !name)))
      return omit();
    let decoded: unknown;
    try {
      decoded = JSON.parse(value);
    } catch {
      return omit();
    }
    if (!objectValue(decoded)) return omit();

    let affected = matches(value);
    const noteMatch = () => {
      affected = true;
    };
    const slotCounts = { text_redactions: 0, structured_private: 0, data_urls: 0 };
    const members = ordinaryProjector(slotCounts, noteMatch);
    const privateSlot = (source: unknown, display: string) => {
      if (matches(source)) noteMatch();
      if (display !== source) slotCounts.structured_private++;
      const data = projectDiagnosticText(display, undefined);
      slotCounts.data_urls += data.dataUrls;
      const safe = safeMarker(source, data.value!);
      if (safe !== data.value && display === source) slotCounts.text_redactions++;
      return safe;
    };
    let projected: string;
    try {
      if (name === 'resolve_workspace_url') {
        const slots = projectWorkspaceUrlArguments(decoded, privateSlot);
        if (slots === undefined) return omit();
        projected = JSON.stringify(slots);
      } else {
        projected = JSON.stringify(
          name === 'mcp_server_register' || name === 'mcp_server_replace'
            ? projectMcpConnectionDefinitionSlots(decoded, privateSlot, members)
            : name === 'webfetch'
              ? members(decoded, (key, child) =>
                  key === 'url' ? projectPrivateToolUrl(child, privateSlot) : child,
                )
              : members(decoded),
        );
      }
    } catch (error) {
      // An opaque native slot can contain JSON outside the representable size/depth or numeric range.
      if (!(error instanceof RangeError)) throw error;
      return omit();
    }
    counts.structured_private += slotCounts.structured_private;
    counts.data_urls += slotCounts.data_urls;
    counts.text_redactions += slotCounts.text_redactions;
    if (affected && matches(projected)) {
      counts.text_redactions++;
      return '';
    }
    if (kind === 'arguments') counts.tool_arguments_reencoded++;
    else counts.tool_results_reencoded++;
    return projected;
  };
  const literalText = (value: unknown) =>
    typeof value === 'string' ? (text(value) ?? '') : privateReplay(value);
  const structural = (value: unknown) => {
    if (typeof value !== 'string') return privateReplay(value);
    const projected = presentation.text(value);
    if (projected !== value) counts.text_redactions++;
    return projected;
  };
  // Unknown keys are never echoed. The fixed marker cannot collide with any visible field.
  const visible = (object: JsonObject, fields: Fields): unknown => {
    const output: JsonObject = {};
    for (const [key, value] of Object.entries(object)) {
      if (Object.hasOwn(fields, key)) output[key] = fields[key]!(value);
      else {
        counts.private_replay++;
        output._diagnostic_omitted_extensions = replayMarker;
      }
    }
    return output;
  };
  const content = (value: unknown, chat = false): unknown => {
    if (!objectValue(value)) return privateReplay(value);
    if (['input_image', 'image_url', 'image'].includes(value.type as string)) {
      counts.images++;
      return '[OMITTED_IMAGE]';
    }
    if (value.type === (chat ? 'text' : 'input_text') || (!chat && value.type === 'output_text'))
      return visible(value, { type: structural, text: literalText });
    if (!chat && value.type === 'refusal')
      return visible(value, { type: structural, refusal: literalText });
    return privateReplay(value);
  };
  const messageContent = (value: unknown, chat = false): unknown =>
    typeof value === 'string'
      ? literalText(value)
      : Array.isArray(value)
        ? value.map((block) => content(block, chat))
        : privateReplay(value);
  const resultString = (value: unknown) => encodedObject(value, 'results');
  const responsesOutput = (value: unknown): unknown => {
    if (!Array.isArray(value)) return resultString(value);
    const [first, ...rest] = value;
    if (!objectValue(first) || first.type !== 'input_text' || !Object.hasOwn(first, 'text'))
      return resultString(value);
    return [
      visible(first, { type: structural, text: resultString }),
      ...rest.map((block) => content(block)),
    ];
  };
  const responsesItem = (value: unknown): unknown => {
    if (!objectValue(value)) return privateReplay(value);
    if (
      value.type === 'message' ||
      (value.type === undefined && typeof value.role === 'string' && 'content' in value)
    )
      return visible(value, {
        type: structural,
        role: structural,
        status: structural,
        content: (child) => messageContent(child),
      });
    if (value.type === 'function_call')
      return visible(value, {
        type: structural,
        status: structural,
        name: literalText,
        call_id: structural,
        arguments: (child) => encodedObject(child, 'arguments', value.name),
      });
    if (value.type === 'function_call_output')
      return visible(value, {
        type: structural,
        status: structural,
        call_id: structural,
        output: responsesOutput,
      });
    return content(value);
  };
  const chatFunction = (value: unknown): unknown =>
    objectValue(value)
      ? visible(value, {
          name: literalText,
          arguments: (child) => encodedObject(child, 'arguments', value.name),
        })
      : privateReplay(value);
  const chatCall = (value: unknown): unknown =>
    objectValue(value) && (value.type === undefined || value.type === 'function')
      ? visible(value, { id: structural, type: structural, function: chatFunction })
      : privateReplay(value);
  const chatMessage = (value: unknown): unknown =>
    objectValue(value)
      ? visible(value, {
          role: structural,
          name: literalText,
          tool_call_id: structural,
          content: value.role === 'tool' ? resultString : (child) => messageContent(child, true),
          tool_calls: (child) =>
            Array.isArray(child) ? child.map(chatCall) : privateReplay(child),
        })
      : privateReplay(value);
  const body: unknown = JSON.parse(serialized);
  if (!objectValue(body)) throw new Error('Diagnostic request must be an object.');
  const members = ordinaryProjector();
  switch (protocol) {
    case 'openai-codex-backend':
    case 'openai-responses':
      if (protocol === 'openai-codex-backend' && Object.hasOwn(body, 'prompt_cache_key')) {
        delete body.prompt_cache_key;
        counts.structured_private++;
      }
      return JSON.stringify(
        members(body, undefined, {
          input: (value) =>
            Array.isArray(value) ? value.map(responsesItem) : privateReplay(value),
          conversation: privateReplay,
          previous_response_id: privateReplay,
        }),
      );
    case 'openai-chat-completions':
      return JSON.stringify(
        members(body, undefined, {
          messages: (value) =>
            Array.isArray(value) ? value.map(chatMessage) : privateReplay(value),
        }),
      );
    default:
      throw new Error('Unsupported diagnostic protocol.');
  }
}
