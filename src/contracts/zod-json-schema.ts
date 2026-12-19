import { z } from 'zod';
import { ConversationSessionIdSchema } from '../schemas/index.js';

type JsonSchema = { description?: string } & (
  | { type: 'string'; enum?: string[]; minLength?: number; maxLength?: number; pattern?: string }
  | { type: 'number' | 'integer' | 'boolean' | 'null' }
  | { type: 'array'; items: JsonSchema }
  | {
      type: 'object';
      properties?: Record<string, JsonSchema>;
      required?: string[];
      additionalProperties: boolean | JsonSchema;
    }
  | { const: unknown }
  | { anyOf: JsonSchema[] }
  | { type?: never }
);

function optionalInput(node: z.core.$ZodType) {
  return (
    node instanceof z.ZodOptional || node instanceof z.ZodDefault || node instanceof z.ZodPrefault
  );
}

function project(node: z.ZodType): JsonSchema {
  if (node instanceof z.ZodGUID) return { type: 'string' };
  if (node instanceof z.ZodString) {
    const { minLength, maxLength, pattern } = z.toJSONSchema(node, { io: 'input' });
    const out: JsonSchema = { type: 'string' };
    if (typeof minLength === 'number') out.minLength = minLength;
    if (typeof maxLength === 'number') out.maxLength = maxLength;
    if (node.format === 'regex' && typeof pattern === 'string') out.pattern = pattern;
    return out;
  }
  if (node instanceof z.ZodNumber) {
    return { type: node.isInt || node.meta()?.type === 'integer' ? 'integer' : 'number' };
  }
  if (node instanceof z.ZodBoolean) return { type: 'boolean' };
  if (node instanceof z.ZodNull) return { type: 'null' };
  if (node instanceof z.ZodArray) return { type: 'array', items: convert(node.element) };
  if (node instanceof z.ZodEnum && node.options.every((value) => typeof value === 'string')) {
    return { type: 'string', enum: node.options };
  }
  if (node instanceof z.ZodLiteral) return { const: node.value };
  if (
    node instanceof z.ZodUnknown ||
    node instanceof z.ZodAny ||
    node === ConversationSessionIdSchema
  )
    return {};
  if (node instanceof z.ZodObject) {
    const properties: Record<string, JsonSchema> = {};
    const required: string[] = [];
    for (const [key, child] of Object.entries(node.shape)) {
      if (!(child instanceof z.ZodType)) throw new Error(`Unsupported field: ${key}`);
      properties[key] = convert(child);
      if (!optionalInput(child)) required.push(key);
    }
    return {
      type: 'object',
      properties,
      additionalProperties: !(node.def.catchall instanceof z.ZodNever),
      required,
    };
  }
  if (node instanceof z.ZodPreprocess && node.out instanceof z.ZodRecord) return project(node.out);
  if (node instanceof z.ZodRecord) {
    return { type: 'object', additionalProperties: convert(node.valueType) };
  }
  if (node instanceof z.ZodUnion) return { anyOf: node.options.map(convert) };
  throw new Error(`zodToJsonSchemaMini: unsupported Zod node: ${node.type}`);
}

function convert(schema: z.core.$ZodType): JsonSchema {
  let node = schema;
  while (optionalInput(node)) node = node.unwrap();
  const nullable = node instanceof z.ZodNullable ? node : undefined;
  if (nullable) node = nullable.unwrap();
  if (!(schema instanceof z.ZodType && node instanceof z.ZodType))
    throw new Error('Unsupported tool schema');
  const inner = project(node);
  const out: JsonSchema = nullable ? { anyOf: [inner, { type: 'null' }] } : inner;
  const description = schema.description ?? node.description;
  if (description) out.description = description;
  return out;
}

export function zodToJsonSchemaMini(schema: z.ZodType): JsonSchema {
  return convert(schema);
}
