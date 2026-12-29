import { z } from 'zod';

import { agentMessageSchema } from './validators.js';
import { latestRecordObservationSchema, recordObservationKey } from './record-observation.js';

const positiveSafeInteger = z.number().int().safe().positive();
const nonNegativeSafeInteger = z.number().int().safe().nonnegative();
const canonicalUuidSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

const protectedPromptSchema = z
  .object({
    source: z
      .object({ segmentVersion: positiveSafeInteger, rowIndex: nonNegativeSafeInteger })
      .strict(),
    message: agentMessageSchema,
  })
  .strict();

export const requiredModelFactSlotsSchema = z
  .object({
    latestRecordObservations: z.array(latestRecordObservationSchema),
    latestRecovery: z
      .object({ sourceMessageId: z.string().min(1), activationInputId: canonicalUuidSchema })
      .strict()
      .nullable(),
    latestContentPolicyRefusal: z
      .object({ markerId: canonicalUuidSchema, activationInputId: canonicalUuidSchema })
      .strict()
      .nullable(),
  })
  .strict()
  .superRefine((facts, ctx) => {
    const keys = facts.latestRecordObservations.map((entry) =>
      recordObservationKey(entry.observation.observed),
    );
    if (new Set(keys).size !== keys.length)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['latestRecordObservations'],
        message: 'Latest observations must be unique per card/record/view.',
      });
    for (let index = 1; index < facts.latestRecordObservations.length; index++) {
      const prior = facts.latestRecordObservations[index - 1]!.source;
      const current = facts.latestRecordObservations[index]!.source;
      if (
        current.segmentVersion < prior.segmentVersion ||
        (current.segmentVersion === prior.segmentVersion && current.rowIndex < prior.rowIndex)
      )
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['latestRecordObservations', index],
          message: 'Latest observation descriptors must retain actual source occurrence order.',
        });
    }
    if (
      facts.latestRecovery &&
      facts.latestRecovery.sourceMessageId !==
        `${facts.latestRecovery.activationInputId}:model-recovered`
    )
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['latestRecovery', 'sourceMessageId'],
        message: 'Recovery sourceMessageId must equal the activation-derived recovery identity.',
      });
  });

export const compactedHistorySchema = z
  .object({
    summaryText: z.string().min(1),
    protectedPrompts: z.array(protectedPromptSchema),
    requiredModelFacts: requiredModelFactSlotsSchema,
  })
  .strict();

export const restartedContextSchema = compactedHistorySchema
  .omit({ summaryText: true })
  .refine((context) => context.requiredModelFacts.latestRecordObservations.length === 0, {
    path: ['requiredModelFacts', 'latestRecordObservations'],
    message: 'A restarted conversation cannot inherit record observations.',
  });

export type RestartedContext = z.infer<typeof restartedContextSchema>;
export type RequiredModelFactSlots = z.infer<typeof requiredModelFactSlotsSchema>;
export type CompactedHistory = z.infer<typeof compactedHistorySchema>;
export type ProtectedPrompt = z.infer<typeof protectedPromptSchema>;
