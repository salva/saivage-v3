import { z } from 'zod';
import { integerSchema } from '../schemas/index.js';

export const llmUsageSchema = z
  .object({
    prompt_tokens: integerSchema.nonnegative().optional(),
    completion_tokens: integerSchema.nonnegative().optional(),
    total_tokens: integerSchema.nonnegative().optional(),
    cached_input_tokens: integerSchema.nonnegative().optional(),
    reasoning_output_tokens: integerSchema.nonnegative().optional(),
  })
  .strict();

export type LlmUsage = z.infer<typeof llmUsageSchema>;
