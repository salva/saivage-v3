import {
  canonicalJson,
  parseShowOnce,
  type RenderedText,
  type ShowOnceSpans,
} from '../schemas/index.js';
import {
  ToolResultSchema,
  assertToolActionOutcome,
  toolSucceeded,
  type ToolActionOutcome,
  type ToolResult,
} from './tool-result.js';
import { projectDynamicForOutbound } from '../redaction/index.js';

interface SettledToolResultProjection {
  readonly providerResult: ToolResult;
  readonly settledResultBytes: string;
  readonly show_once?: ShowOnceSpans;
}

export function settleToolActionOutcome(
  outcome: ToolActionOutcome,
  guidance?: RenderedText,
): SettledToolResultProjection {
  assertToolActionOutcome(outcome);
  const fields = {
    ...(outcome.data === undefined ? {} : { data: projectDynamicForOutbound(outcome.data) }),
    ...(guidance === undefined ? {} : { guidance: guidance?.text }),
  };
  const providerResult = ToolResultSchema.parse(
    outcome.kind === 'succeeded'
      ? {
          success: true,
          ...(outcome.content === undefined ? {} : { content: outcome.content }),
          ...fields,
        }
      : { success: false, error: outcome.error, ...fields },
  );
  if (guidance !== undefined && providerResult.guidance === undefined)
    throw new Error('Missing tool guidance text.');
  const show_once = parseShowOnce(providerResult.guidance, guidance?.show_once);
  return Object.freeze({
    providerResult,
    settledResultBytes: canonicalJson(providerResult),
    ...(show_once === undefined ? {} : { show_once }),
  });
}

export function settledSuccessBytes(data: unknown, guidance?: RenderedText): string {
  return settleToolActionOutcome(toolSucceeded(data), guidance).settledResultBytes;
}

export function projectHistoricalToolResultForOutbound(value: unknown): ToolResult {
  const result = ToolResultSchema.parse(value);
  return result.data === undefined
    ? result
    : { ...result, data: projectDynamicForOutbound(result.data) };
}
