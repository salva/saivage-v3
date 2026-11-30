import { canonicalJson } from '../schemas/index.js';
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
}

export function settleToolActionOutcome(outcome: ToolActionOutcome): SettledToolResultProjection {
  assertToolActionOutcome(outcome);
  const data = outcome.data === undefined ? {} : { data: projectDynamicForOutbound(outcome.data) };
  const providerResult = ToolResultSchema.parse(
    outcome.kind === 'succeeded'
      ? {
          success: true,
          ...(outcome.content === undefined ? {} : { content: outcome.content }),
          ...data,
        }
      : { success: false, error: outcome.error, ...data },
  );
  return Object.freeze({ providerResult, settledResultBytes: canonicalJson(providerResult) });
}

export function settledSuccessBytes(data: unknown): string {
  return settleToolActionOutcome(toolSucceeded(data)).settledResultBytes;
}

export function projectHistoricalToolResultForOutbound(value: unknown): ToolResult {
  const result = ToolResultSchema.parse(value);
  return result.data === undefined
    ? result
    : { ...result, data: projectDynamicForOutbound(result.data) };
}
