import { z } from 'zod';

const date = z.iso.date();
const time = 'T(?:[01]\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d(?:\\.\\d+)?)?';

function timestamp(zone: string) {
  const grammar = new RegExp(`^\\d{4}-\\d{2}-\\d{2}${time}${zone}$`, 'u');
  return z
    .string()
    .refine((value) => grammar.test(value) && date.safeParse(value.slice(0, 10)).success);
}

export const utcTimestampSchema = timestamp('Z');
export const offsetTimestampSchema = timestamp('(?:Z|[+-](?:[01]\\d|2[0-3]):[0-5]\\d)');

// These fields constrain integrality, not safe representability.
export const integerSchema = z.number().refine(Number.isInteger);
export const numberValueSchema = z.custom<number>(
  (value) => typeof value === 'number' && !Number.isNaN(value),
);
export const nonnegativeNumberSchema = numberValueSchema.refine((value) => value >= 0);

// Zod's string checks count code points. These contracts count JavaScript string
// units, while their input projections still advertise the declared bounds.
export function utf16String(
  bounds: { minLength?: number; maxLength: number },
  schema = z.string(),
) {
  return schema
    .superRefine((value, ctx) => {
      if (bounds.minLength !== undefined && value.length < bounds.minLength)
        ctx.addIssue({
          code: 'too_small',
          origin: 'string',
          minimum: bounds.minLength,
          inclusive: true,
        });
      if (value.length > bounds.maxLength)
        ctx.addIssue({
          code: 'too_big',
          origin: 'string',
          maximum: bounds.maxLength,
          inclusive: true,
        });
    })
    .meta(bounds);
}
