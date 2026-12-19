import { z } from 'zod';
import { utcTimestampSchema, utf16String } from '../schemas/index.js';

export const AvailabilityStateSchema = z.enum(['available', 'degraded', 'idle', 'unknown']);
export const AvailabilityComponentSourceSchema = z.enum([
  'runtime-application',
  'mcp-manager',
  'health-check',
]);
const AvailabilityDiagnosticSchema = z
  .object({
    code: z.string().min(1),
    summary: utf16String({ minLength: 1, maxLength: 240 }),
  })
  .strict();
const AvailabilityComponentSchema = z
  .object({
    state: AvailabilityStateSchema,
    source: AvailabilityComponentSourceSchema,
    checkedAt: utcTimestampSchema,
    diagnostic: AvailabilityDiagnosticSchema.optional(),
  })
  .strict();
export const ServerAvailabilitySchema = z
  .object({
    generatedAt: utcTimestampSchema,
    components: z
      .object({
        api: AvailabilityComponentSchema,
        runtime: AvailabilityComponentSchema,
        mcp: AvailabilityComponentSchema,
      })
      .strict(),
  })
  .strict();

export type ServerAvailability = z.infer<typeof ServerAvailabilitySchema>;
