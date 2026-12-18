import { MAX_TOOL_BATCH_SIZE } from '../schemas/index.js';
import type { ToolCall } from './provider-turn.js';
import { TERMINAL_RESULT_TOOL_NAME } from './result-envelope.js';

export function isExclusiveTool(name: string, terminalToolNames: readonly string[]): boolean {
  return (
    name === TERMINAL_RESULT_TOOL_NAME ||
    name === 'restart_server' ||
    terminalToolNames.includes(name)
  );
}

export function isValidToolTurn(
  calls: readonly ToolCall[],
  terminalToolNames: readonly string[],
): boolean {
  if (!Array.isArray(calls) || calls.length < 1 || calls.length > MAX_TOOL_BATCH_SIZE) return false;
  const ids = new Set<string>();
  for (const call of calls) {
    if (
      call?.type !== 'function' ||
      typeof call.id !== 'string' ||
      !call.id ||
      ids.has(call.id) ||
      typeof call.function?.name !== 'string' ||
      !call.function.name ||
      typeof call.function.arguments !== 'string' ||
      (calls.length > 1 && isExclusiveTool(call.function.name, terminalToolNames))
    )
      return false;
    ids.add(call.id);
  }
  return true;
}
