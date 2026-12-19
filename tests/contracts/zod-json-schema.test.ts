import { describe, expect, it } from '@jest/globals';
import { z } from 'zod';

import { zodToJsonSchemaMini } from '../../src/contracts/zod-json-schema.js';
import { stringMap } from '../../src/schemas/string-map.js';
import { integerSchema } from '../../src/schemas/scalar-values.js';
import { javascriptQualityConfigSchema } from '../../src/schemas/quality-operation-config.js';

describe('zodToJsonSchemaMini string constraints', () => {
  it('offers the declared path lengths but admits paths by UTF-16 units', () => {
    const { native_config, node_binary } = javascriptQualityConfigSchema.shape;
    for (const [schema, minLength, prefix] of [[native_config, 1, ''], [node_binary, 2, '/']] as const) {
      expect(JSON.stringify(zodToJsonSchemaMini(schema))).toBe(
        JSON.stringify({ type: 'string', minLength, maxLength: 4096 }),
      );
      const path = prefix + '😀' + 'x'.repeat(4094 - prefix.length);
      expect(schema.parse(path)).toBe(path);
      expect(schema.safeParse(path + 'x').error?.issues).toMatchObject([
        { code: 'too_big', origin: 'string', maximum: 4096 },
      ]);
    }
  });
  it('preserves ordered input properties, empty required lists and only advertised constraints', () => {
    const schema = z.strictObject({
      count: integerSchema.min(0).meta({ type: 'integer' }).describe('count').optional(),
      mode: z.enum(['only']).default('only'),
      env: stringMap(z.string(), z.string()).prefault({}),
      ids: z.array(z.guid()).max(4).optional(),
    });
    expect(JSON.stringify(zodToJsonSchemaMini(schema))).toBe(JSON.stringify({
      type: 'object',
      properties: {
        count: { type: 'integer', description: 'count' },
        mode: { type: 'string', enum: ['only'] },
        env: { type: 'object', additionalProperties: { type: 'string' } },
        ids: { type: 'array', items: { type: 'string' } },
      },
      additionalProperties: false,
      required: [],
    }));
    expect(schema.parse({})).toStrictEqual({ mode: 'only', env: {} });
  });

  it('refuses arbitrary custom nodes, transforms and pipes', () => {
    for (const schema of [z.custom(), z.string().transform(Number), z.string().pipe(z.string())])
      expect(() => zodToJsonSchemaMini(schema)).toThrow(/unsupported Zod node/);
  });
  it('preserves minimum, maximum, pattern and description together', () => {
    expect(
      zodToJsonSchemaMini(
        z
          .string()
          .min(2)
          .max(8)
          .regex(/^[a-z]+$/)
          .describe('bounded'),
      ),
    ).toEqual({
      type: 'string',
      minLength: 2,
      maxLength: 8,
      pattern: '^[a-z]+$',
      description: 'bounded',
    });
  });

  it('retains a maximum of zero without inventing a minimum', () => {
    expect(zodToJsonSchemaMini(z.string().max(0))).toEqual({ type: 'string', maxLength: 0 });
  });

  it('leaves unbounded strings unbounded', () => {
    expect(zodToJsonSchemaMini(z.string())).toEqual({ type: 'string' });
  });

  it('preserves a bounded nullable string and its outer description', () => {
    expect(
      zodToJsonSchemaMini(z.string().min(1).max(4).nullable().describe('optional value')),
    ).toEqual({
      anyOf: [{ type: 'string', minLength: 1, maxLength: 4 }, { type: 'null' }],
      description: 'optional value',
    });
  });

  it('leaves enum values unchanged', () => {
    expect(zodToJsonSchemaMini(z.enum(['done', 'blocked']).describe('outcome'))).toEqual({
      type: 'string',
      enum: ['done', 'blocked'],
      description: 'outcome',
    });
  });
});
