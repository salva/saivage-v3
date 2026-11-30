export function projectDynamicForOutbound(value: unknown): unknown {
  return projectValue(value, new WeakSet<object>());
}

function projectValue(value: unknown, activePath: WeakSet<object>): unknown {
  if (typeof value === 'function') return undefined;
  if (value instanceof Error) return value.message;
  if (value === null || typeof value !== 'object') return value;
  if (activePath.has(value)) return '[Circular]';

  activePath.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((entry) => projectValue(entry, activePath));
    }

    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, projectValue(entry, activePath)]),
    );
  } finally {
    activePath.delete(value);
  }
}
