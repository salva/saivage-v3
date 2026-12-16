import { ProcessToolResultSchema, type ProcessToolResult } from './operator-api-processes.js';
import { toolSucceeded } from './tool-result.js';
import { canonicalJson } from '../schemas/index.js';
import { DISCOVERY_RESPONSE_MAX_BYTES } from './builtin-tool-inputs.js';
import { settleToolActionOutcome } from './tool-result-projection.js';

export function validateProcessToolResult(value: unknown, guidance?: string): ProcessToolResult {
  const data = ProcessToolResultSchema.parse(value);
  const { providerResult: settled, settledResultBytes: bytes } = settleToolActionOutcome(
    toolSucceeded(data),
    guidance === undefined ? undefined : { text: guidance },
  );
  if (new TextEncoder().encode(bytes).byteLength > DISCOVERY_RESPONSE_MAX_BYTES) {
    throw new Error(
      'Process result exceeded the complete successful provider-envelope byte limit.',
    );
  }
  if (
    !settled.success ||
    settled.data === undefined ||
    canonicalJson(settled.data) !== canonicalJson(data)
  ) {
    throw new Error('Process result changed during outbound settlement.');
  }
  return data;
}
