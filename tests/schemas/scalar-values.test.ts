import { describe, expect, it } from '@jest/globals';
import { z } from 'zod';
import {
  globWorkspaceInputSchema,
  readWorkspaceInputSchema,
} from '../../src/contracts/builtin-tool-inputs.js';
import { McpToolCallArgumentsSchema } from '../../src/contracts/mcp-invocation.js';
import { WorkGcRequestSchema } from '../../src/contracts/work-gc.js';
import { NativeMcpResultSchema } from '../../src/mcp/native-result.js';
import {
  integerSchema,
  nonnegativeNumberSchema,
  numberValueSchema,
  utcTimestampSchema,
} from '../../src/schemas/scalar-values.js';
import { mcpConnectionSchema } from '../../src/schemas/saivage-config.js';
import { stringMap } from '../../src/schemas/string-map.js';
import { uuidV4Schema } from '../../src/schemas/uuid.js';

describe('scalar admission boundaries', () => {
  it('distinguishes generic GUIDs from canonical version-four selectors', () => {
    const bindingId = 'ABCDEF01-1234-F123-0123-123456789ABC';
    const call = { bindingId, catalogId: bindingId.toLowerCase(), serverName: 'a', toolName: 'b' };
    expect(McpToolCallArgumentsSchema.parse(call)).toStrictEqual(call);
    expect(
      McpToolCallArgumentsSchema.safeParse({ ...call, bindingId: bindingId.slice(1) }).success,
    ).toBe(false);
    expect(uuidV4Schema.safeParse(call.catalogId).success).toBe(false);
    expect(uuidV4Schema.safeParse('abcdef01-1234-4123-8123-123456789abc').success).toBe(true);
  });

  it('checks calendar and clock without normalizing the source or broadening offset admission', () => {
    const gc = (before: string) => WorkGcRequestSchema.safeParse({ mode: 'dry_run', before });
    for (const value of [
      '0000-02-29T00:00Z',
      '2000-02-29T23:59:59Z',
      '2024-02-29T01:02:03.123456789Z',
    ]) {
      expect(utcTimestampSchema.parse(value)).toBe(value);
      expect(gc(value).data?.before).toBe(value);
    }
    for (const value of ['2024-02-29T23:59+23:59', '2024-02-29T00:00:00.1-00:30']) {
      expect(utcTimestampSchema.safeParse(value).success).toBe(false);
      expect(gc(value).data?.before).toBe(value);
    }
    for (const value of [
      '1900-02-29T00:00Z',
      '2024-04-31T12:00Z',
      ...[
        '24:00Z',
        '00:60Z',
        '00:00:60Z',
        '00:00.1Z',
        '00:00:01.Z',
        '00:00',
        '00:00z',
        '00:00+24:00',
        '00:00-10:60',
        '00:00+0100',
      ].map((time) => `2024-01-01T${time}`),
    ]) {
      expect(utcTimestampSchema.safeParse(value).success).toBe(false);
      expect(gc(value).success).toBe(false);
    }
  });

  it('reserves safe bounds for line pages, not ordinary byte offsets or integer values', () => {
    const large = 2 ** 53;
    for (const n of [large, -large, Number.MAX_SAFE_INTEGER])
      expect(integerSchema.parse(n)).toBe(n);
    expect(integerSchema.safeParse(1.5).success).toBe(false);
    const read = (position: unknown) => readWorkspaceInputSchema.safeParse({ path: 'a', position });
    expect(read({ kind: 'text', byte_offset: large }).success).toBe(true);
    expect(read({ kind: 'text', byte_offset: -1 }).success).toBe(false);
    const page = (item_index: number) =>
      read({
        kind: 'lines',
        start_line: 1,
        end_line: 2,
        page: { item_index, item_byte_offset: 0 },
      });
    expect(page(Number.MAX_SAFE_INTEGER).success).toBe(true);
    expect(page(large).success).toBe(false);
    const search = { directory: '.', pattern: '*' };
    const first = globWorkspaceInputSchema.parse(search);
    first.position.item_index++;
    expect(globWorkspaceInputSchema.parse(search).position).toEqual({
      item_index: 0,
      item_byte_offset: 0,
    });
  });

  it('admits exponent overflow only under unrestricted number predicates and the applicable sign', () => {
    const overflow = JSON.parse('1e400');
    expect(nonnegativeNumberSchema.parse(overflow)).toBe(Infinity);
    expect(numberValueSchema.parse(-overflow)).toBe(-Infinity);
    expect(nonnegativeNumberSchema.safeParse(-overflow).success).toBe(false);
    expect(integerSchema.safeParse(overflow).success).toBe(false);
    expect(numberValueSchema.safeParse(NaN).success).toBe(false);
  });
});

describe('decoded string maps', () => {
  it('checks omitted reserved entries against their own key and nested value contracts', () => {
    const connection = { transport: 'stdio', command: 'demo' };
    expect(mcpConnectionSchema.parse(connection)).toStrictEqual(connection);
    const env = JSON.parse('{"__proto__":"valid","name":"kept"}');
    expect(mcpConnectionSchema.parse({ ...connection, env })).toStrictEqual({
      ...connection,
      env: { name: 'kept' },
    });
    expect(Object.hasOwn(env, '__proto__')).toBe(true);
    expect(
      mcpConnectionSchema.safeParse({ ...connection, env: JSON.parse('{"__proto__":1}') }).success,
    ).toBe(false);
    const nested = stringMap(
      z.string(),
      stringMap(z.string().regex(/^[a-z]+$/), z.object({ n: z.number() })),
    );
    expect(nested.parse({})).toEqual({});
    expect(nested.safeParse(undefined).success).toBe(false);
    for (const key of ['__proto__', 'ordinary']) {
      const parsed = nested.safeParse({ [key]: { child: { n: false } } });
      expect(parsed.error?.issues[0]?.path).toEqual([key, 'child', 'n']);
    }
    for (const key of ['__proto__', 'BAD']) {
      expect(nested.safeParse({ parent: { [key]: { n: 1 } } }).success).toBe(false);
    }
  });

  it('preserves arbitrary MCP extension values without accepting malformed maps or content', () => {
    const extra = { nested: [null, { value: false }] };
    const block = { type: 'text', text: 'sample', _meta: extra, vendor: extra };
    const result = { content: [block], structuredContent: extra, _meta: {}, vendor: 1 };
    expect(NativeMcpResultSchema.parse(result)).toStrictEqual(result);
    for (const delta of [
      { content: [{ ...block, text: null }] },
      { structuredContent: [] },
      { _meta: 1 },
    ]) {
      expect(NativeMcpResultSchema.safeParse({ ...result, ...delta }).success).toBe(false);
    }
  });
});
