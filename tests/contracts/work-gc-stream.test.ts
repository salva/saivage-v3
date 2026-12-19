import { expect, it, jest } from '@jest/globals';
import { WorkGcStreamDecoder } from '../../src/contracts/work-gc-stream.js';
import { WORK_GC_FRAME_MAX_BYTES, FirstGlobalProtectionSchema, WorkGcProgressSchema, WorkGcResponseSchema } from '../../src/contracts/work-gc.js';

const response = { mode: 'dry_run', disposition: 'refused', reason: 'reference_scope_unresolved', restoration: 'not_resumed', failure: { code: 'EACCES', syscall: 'realpath' }, result: null };
const terminal = JSON.stringify({ type: 'result', response }) + '\n';
const observation = JSON.stringify({ type: 'progress', progress: { phase: 'inventory', elapsed_ms: 0, observed_count: 0, first_global_protection: null } }) + '\n';
it('qualifies only confirmed deletions and never completes with failed notices', () => {
  const result = { mode: 'delete', observed_count: 1, observed_logical_bytes: 0, opaque_entries: 0,
    whole_work_size_known: false, first_global_protection: null,
    retained: { protected: 0, recent: 0, stale: 0, opaque: 0, target: 0 },
    would_delete_count: 0, would_delete_logical_bytes: 0, deleted_count: 1, deleted_logical_bytes: 0,
    expected_accounted_logical_bytes_remaining: 0, accounted_target_shortfall: null };
  function read(outcome: unknown, disposition = 'completed', deleted_count = 1) {
    const decoder = new WorkGcStreamDecoder('application/x-ndjson');
    decoder.push(Buffer.from(JSON.stringify({ type: 'result', response: {
      mode: 'delete', disposition, reason: disposition === 'completed' ? 'completed' : 'cancelled',
      restoration: 'not_resumed', failure: null, result: { ...result, deleted_count, deletion_notices: outcome },
    } }) + '\n'));
    return decoder.finish().result;
  }
  expect(read('published')).toEqual({ ...result, deletion_notices: 'published' });
  for (const outcome of ['published', 'failed']) {
    expect(read(outcome, 'interrupted')).toEqual({ ...result, deletion_notices: outcome });
    expect(() => read(outcome, 'interrupted', 0)).toThrow();
  }
  for (const outcome of [undefined, 'failed', 'unknown', null]) expect(() => read(outcome)).toThrow();
  expect(() => read('failed', 'refused')).toThrow();
});
it('decodes arbitrary chunk boundaries and resolves only at terminal plus EOF', () => {
  const sink = jest.fn();
  const decoder = new WorkGcStreamDecoder('application/x-ndjson; charset=utf-8', sink);
  for (const byte of Buffer.from(observation + terminal)) decoder.push(Uint8Array.of(byte));
  expect(decoder.finish()).toEqual(response);
  expect(sink).toHaveBeenCalledWith({ phase: 'inventory', elapsed_ms: 0, observed_count: 0, first_global_protection: null });
});
it.each([
  ['', false], [observation, false], [terminal.slice(0, -1), false],
  [terminal + terminal, true], [terminal + observation, true],
  ['{}\n', true], ['{"type":"progress","progress":{"phase":"inventory","elapsed_ms":-1}}\n', true],
  ['{"type":"progress","progress":{"phase":"inventory","elapsed_ms":0,"path":"SECRET"}}\n', true],
  ['x'.repeat(WORK_GC_FRAME_MAX_BYTES), true],
  ['\n', true],
] as const)('refuses malformed, oversized, truncated and misordered streams %#', (input, duringPush) => {
  const decoder = new WorkGcStreamDecoder('application/x-ndjson');
  if (duringPush) expect(() => decoder.push(Buffer.from(input))).toThrow();
  else { decoder.push(Buffer.from(input)); expect(() => decoder.finish()).toThrow('incomplete'); }
});
it('uses byte limits, permits the exact limit including newline and rejects invalid UTF-8', () => {
  const decoder = new WorkGcStreamDecoder('application/x-ndjson');
  const padding = ' '.repeat(WORK_GC_FRAME_MAX_BYTES - Buffer.byteLength(terminal));
  decoder.push(Buffer.from(padding + terminal));
  expect(decoder.finish()).toEqual(response);
  const invalid = new WorkGcStreamDecoder('application/x-ndjson');
  expect(() => invalid.push(Uint8Array.of(0xff, 10))).toThrow();
  const multibyte = new WorkGcStreamDecoder('application/x-ndjson');
  // Unicode JSON whitespace is not legal; decoding a split codepoint must still reach JSON validation.
  const bytes = Buffer.from('"é"\n');
  for (const byte of bytes.subarray(0, -1)) multibyte.push(Uint8Array.of(byte));
  expect(() => multibyte.push(Uint8Array.of(10))).toThrow();
});
it('rejects wrong MIME and disables a failing optional observer', () => {
  expect(() => new WorkGcStreamDecoder('application/json')).toThrow('requires');
  const sink = jest.fn(() => { throw new Error('observer'); });
  const decoder = new WorkGcStreamDecoder('application/x-ndjson', sink);
  decoder.push(Buffer.from(observation + observation + terminal));
  expect(decoder.finish()).toEqual(response);
  expect(sink).toHaveBeenCalledTimes(1);
});
it('accepts omitted, zero and positive floor retention counts and rejects malformed counts', () => {
  const retained = { protected: 0, recent: 0, stale: 0, opaque: 0, target: 0 };
  const completed = { mode: 'dry_run', disposition: 'completed', reason: 'completed', restoration: 'not_resumed',
    failure: null, result: { mode: 'dry_run', observed_count: 1, observed_logical_bytes: 3, opaque_entries: 0,
      whole_work_size_known: false, first_global_protection: null, retained,
      would_delete_count: 0, would_delete_logical_bytes: 0, deleted_count: 0, deleted_logical_bytes: 0,
      expected_accounted_logical_bytes_remaining: 3, accounted_target_shortfall: null } };
  function read(count?: unknown) {
    const decoder = new WorkGcStreamDecoder('application/x-ndjson');
    decoder.push(Buffer.from(JSON.stringify({ type: 'result', response: { ...completed,
      result: { ...completed.result, retained: { ...retained, below_min_file_bytes: count } } } }) + '\n'));
    return decoder.finish();
  }
  expect(read()).toEqual(completed);
  for (const count of [0, 1])
    expect(read(count)?.result?.retained).toEqual({ ...retained, below_min_file_bytes: count });
  for (const count of [-1, 1.5, '1', null, Number.MAX_SAFE_INTEGER + 1])
    expect(() => read(count)).toThrow();
});
it('requires strict enum-only attribution on progress and every non-null result', () => {
  const mark = { reason: 'operational_root', source: 'operational_input' };
  expect(FirstGlobalProtectionSchema.parse(mark)).toEqual(mark);
  const progress = { phase: 'selection', elapsed_ms: 0, first_global_protection: mark };
  expect(WorkGcProgressSchema.parse(progress)).toEqual(progress);
  const result = { mode: 'dry_run', observed_count: 1, observed_logical_bytes: 4, opaque_entries: 0,
    whole_work_size_known: false, first_global_protection: mark,
    retained: { protected: 1, recent: 0, stale: 0, opaque: 0, target: 0 },
    would_delete_count: 0, would_delete_logical_bytes: 0, deleted_count: 0, deleted_logical_bytes: 0,
    expected_accounted_logical_bytes_remaining: 4, accounted_target_shortfall: null };
  const completed = { mode: 'dry_run', disposition: 'completed', reason: 'completed', restoration: 'not_resumed', failure: null, result };
  expect(WorkGcResponseSchema.parse(completed)).toEqual(completed);
  for (const value of [undefined, { ...mark, reason: 'PRIVATE' }, { ...mark, source: 'PRIVATE' },
    { ...mark, source: 'record_content' }, { ...mark, source: 'process_owner' }, { ...mark, path: 'PRIVATE' }]) {
    const invalid = { ...progress, first_global_protection: value };
    expect(WorkGcProgressSchema.safeParse(invalid).success).toBe(false);
    expect(WorkGcResponseSchema.safeParse({ ...completed, result: { ...result, first_global_protection: value } }).success).toBe(false);
    const decoder = new WorkGcStreamDecoder('application/x-ndjson');
    expect(() => decoder.push(Buffer.from(JSON.stringify({ type: 'progress', progress: invalid }) + '\n'))).toThrow();
  }
  expect(WorkGcProgressSchema.parse({ ...progress, first_global_protection: null }).first_global_protection).toBeNull();
  expect(WorkGcResponseSchema.parse(response).result).toBeNull();
  expect(WorkGcResponseSchema.safeParse({ ...response, disposition: 'interrupted', result }).success).toBe(false);
});
