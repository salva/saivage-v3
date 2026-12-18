interface PersistedToolCallForModel {
  id: string;
  name: string;
  arguments: string;
}

type PersistedRowCorruptCode = 'not_object' | 'legacy_tool_calls_wrapper' | 'malformed_tool_call';

export class PersistedRowCorruptError extends Error {
  readonly code: PersistedRowCorruptCode;
  constructor(code: PersistedRowCorruptCode, message: string) {
    super(message);
    this.name = 'PersistedRowCorruptError';
    this.code = code;
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function parseToolCallMessageForModel(row: unknown): PersistedToolCallForModel {
  if (!isObject(row)) {
    throw new PersistedRowCorruptError(
      'not_object',
      `persisted tool-call row is not an object (got ${typeof row})`,
    );
  }
  if (Array.isArray((row as { toolCalls?: unknown }).toolCalls)) {
    throw new PersistedRowCorruptError(
      'legacy_tool_calls_wrapper',
      'persistence row uses deprecated {toolCalls:[...]} wrapper; expected one tool_call per row',
    );
  }
  const toolCalls = (row as { tool_calls?: unknown }).tool_calls;
  if (!Array.isArray(toolCalls) || toolCalls.length !== 1) {
    throw new PersistedRowCorruptError(
      'malformed_tool_call',
      `persisted tool-call row must have exactly one entry in tool_calls (got ${Array.isArray(toolCalls) ? toolCalls.length : typeof toolCalls})`,
    );
  }
  const call = toolCalls[0];
  if (
    row.role !== 'assistant' ||
    Object.keys(row).length !== 2 ||
    !isObject(call) ||
    Object.keys(call).length !== 3 ||
    call.type !== 'function' ||
    typeof call.id !== 'string' ||
    !call.id ||
    !isObject(call.function)
  ) {
    throw new PersistedRowCorruptError(
      'malformed_tool_call',
      'persisted tool-call entry is malformed (expected {id, type:"function", function:{name, arguments}})',
    );
  }
  const fn = call.function as { name?: unknown; arguments?: unknown };
  if (
    Object.keys(fn).length !== 2 ||
    typeof fn.name !== 'string' ||
    !fn.name ||
    typeof fn.arguments !== 'string'
  ) {
    throw new PersistedRowCorruptError(
      'malformed_tool_call',
      'persisted tool-call function must have string name and string arguments',
    );
  }
  return { id: call.id, name: fn.name, arguments: fn.arguments };
}
