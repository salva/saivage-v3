import {
  ProcessToolResultSchema,
  ProcessViewSchema,
  type ProcessToolResult,
  type ProcessView,
} from '../../contracts/index.js';

type ProcessOutboundValue = ProcessView | ProcessToolResult;

export function projectProcessForOutbound<Value extends ProcessOutboundValue>(value: Value): Value {
  if ('process_id' in value) return ProcessToolResultSchema.parse(value) as Value;

  return ProcessViewSchema.parse(value) as Value;
}
