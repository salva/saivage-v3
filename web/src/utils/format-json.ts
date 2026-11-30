/**
 * Pretty-print a value as JSON with 2-space indent.
 *
 * - `undefined` returns the literal string `'undefined'` (JSON.stringify
 *   would return the `undefined` value itself, breaking string callers).
 * - Circular references or other JSON.stringify errors fall back to
 *   `String(value)` — never throws.
 */
export function formatJson(value: unknown): string {
  if (value === undefined) return 'undefined';
  try {
    const out = JSON.stringify(value, null, 2);
    // JSON.stringify returns `undefined` (the value) for functions / symbols
    // at the top level. Fall back to String(value) in that case so callers
    // always receive a string.
    return out ?? String(value);
  } catch {
    return String(value);
  }
}
