import { z } from 'zod';
import { integerSchema } from './scalar-values.js';
import { stringMap } from './string-map.js';
import { agentCapabilitiesSchema } from './agent-capabilities.js';
import { gitRefNameSchema } from './git-source.js';
import { qualityToolBindingsSchema, qualityToolNames } from './quality-operation-config.js';
import { agentNameSchema } from './agent-name.js';
import { recordNameSchema, type RecordName } from './record-name.js';
import { cardTypeNameSchema } from './card-type-name.js';
import { cardIdSchema } from './card-id.js';

// ── Zod Schemas ───────────────────────────────────────────────

// Routing profile
const routingProfileSchema = z
  .object({
    preferred: z.array(z.string()).prefault([]),
    allowed: z.array(z.string()).prefault([]),
  })
  .strict();

const modelEquivalentsSchema = z.array(z.array(z.string()));

const namedIdentifierSchema = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/u);
export const systemTemplateNameSchema = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/u);
const outcomeIdentifierSchema = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/u);
export const routeReasoningEffortSchema = z.enum(['low', 'medium', 'high', 'xhigh', 'max']);
export type RouteReasoningEffort = z.infer<typeof routeReasoningEffortSchema>;
const modelRouteSchema = z
  .object({
    candidates: z.array(z.string().min(1)).min(1).optional(),
    profile: namedIdentifierSchema.optional(),
    reasoning_effort: routeReasoningEffortSchema.optional(),
    temperature: z.number().min(0).max(2),
    max_tokens: integerSchema.positive(),
  })
  .strict()
  .superRefine((route, ctx) => {
    if ((route.candidates === undefined) === (route.profile === undefined))
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'exactly one of candidates or profile is required',
      });
  });
const modelsSectionSchema = z
  .object({
    routes: stringMap(namedIdentifierSchema, modelRouteSchema),
    profiles: stringMap(namedIdentifierSchema, routingProfileSchema).prefault({}),
    equivalents: modelEquivalentsSchema.prefault([]),
    failover: stringMap(z.string(), z.array(z.string().min(1))).prefault({}),
  })
  .strict();

// Provider capabilities
export const providerCapabilitySchema = z
  .object({
    transportProtocol: z
      .enum(['openai-chat-completions', 'openai-codex-backend', 'openai-responses'])
      .optional(),
    toolsMode: z.enum(['native', 'unsupported']).optional(),
    imageInput: z.boolean().optional(),
    exclusiveToolChoiceSupport: z.enum(['native', 'parallel_off', 'unsupported']).optional(),
    responsesReasoning: z
      .object({ effort: z.enum(['minimal', 'low', 'medium', 'high']).optional() })
      .strict()
      .optional(),
    contextWindowTokens: integerSchema.positive().optional(),
    maxOutputTokens: integerSchema.positive().optional(),
    quirks: z.array(z.string()).optional(),
  })
  .strict();

// Provider account
const providerAccountSchema = z
  .object({
    priority: integerSchema.optional(),
    apiKey: z.string().optional(),
    baseUrl: z.string().optional(),
    authProfile: z.string().optional(),
    models: z.array(z.string()).optional(),
    capabilities: providerCapabilitySchema.optional(),
  })
  .strict();

// Provider entry
const providerEntrySchema = z
  .object({
    priority: integerSchema.optional(),
    models: z.array(z.string()).optional(),
    apiKey: z.string().optional(),
    baseUrl: z.string().optional(),
    authProfile: z.string().optional(),
    capabilities: providerCapabilitySchema.optional(),
    modelCapabilities: stringMap(z.string(), providerCapabilitySchema).optional(),
    accounts: stringMap(z.string(), providerAccountSchema).optional(),
  })
  .strict();

// Server section
const serverSectionSchema = z
  .object({
    port: integerSchema.positive().default(8080),
    host: z.string().default('0.0.0.0'),
  })
  .strict();

const candidateSchema = z
  .object({
    provider: z.string().min(1),
    account: z.union([z.string().min(1), z.literal(null)]),
    model: z.string().min(1),
  })
  .strict();

const compactionSectionSchema = z
  .object({
    enabled: z.literal(true),
    context_utilization_fraction: z.number().positive().max(1).default(0.8),
    trigger_fraction: z.number().positive().max(1).default(0.9),
    tail_fraction: z.number().nonnegative().max(1).default(0.25),
    snap: z
      .enum(['keep_straddler_verbatim', 'compact_straddler'])
      .default('keep_straddler_verbatim'),
    summarizer_candidate: candidateSchema,
  })
  .strict()
  .superRefine(validateCompaction);

const oversightSectionSchema = z
  .object({
    enabled: z.boolean(),
    agent: agentNameSchema,
    interval_seconds: z
      .number()
      .positive()
      .refine(
        (seconds) => Number.isFinite(seconds * 1000) && seconds * 1000 > 0,
        'interval_seconds must convert to a finite positive millisecond duration',
      ),
  })
  .strict();

function validateCompaction(
  value: {
    trigger_fraction: number;
    tail_fraction: number;
  },
  ctx: z.RefinementCtx,
): void {
  if (value.tail_fraction > value.trigger_fraction)
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['tail_fraction'],
      message: 'tail_fraction must be <= trigger_fraction',
    });
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

// MCP Server entry
const stdioMcpConnectionSchema = z
  .object({
    transport: z.literal('stdio'),
    command: z.string().min(1),
    args: z.array(z.string()).optional(),
    env: stringMap(z.string(), z.string()).optional(),
  })
  .strict();

const streamableHttpMcpConnectionSchema = z
  .object({
    transport: z.literal('streamable-http'),
    url: z.string().refine(isHttpUrl, 'url must be an absolute HTTP(S) URL'),
  })
  .strict();

export const mcpConnectionSchema = z.discriminatedUnion('transport', [
  stdioMcpConnectionSchema,
  streamableHttpMcpConnectionSchema,
]);
export type McpConnection = z.infer<typeof mcpConnectionSchema>;

export const mcpAccessPolicySchema = z
  .object({
    controllerCardId: cardIdSchema,
    exposure: z.enum(['card', 'subtree']),
  })
  .strict();
export type McpAccessPolicy = z.infer<typeof mcpAccessPolicySchema>;

const lifecycleFields = {
  format_version: z.literal(1),
  policy: mcpAccessPolicySchema,
  disabled: z.boolean().default(false),
  autostart: z.boolean().default(true),
};
const stdioMcpServerSchema = stdioMcpConnectionSchema.extend(lifecycleFields);
const streamableHttpMcpServerSchema = streamableHttpMcpConnectionSchema.extend(lifecycleFields);

export const mcpServerEntrySchema = z.discriminatedUnion('transport', [
  stdioMcpServerSchema,
  streamableHttpMcpServerSchema,
]);

const processTerminalPortSchema = z.enum(['DONE', 'BLOCKED', 'FAILED']);
const staticPromptDeclarationSchema = z
  .object({ reference: namedIdentifierSchema, compactable: z.boolean().optional().default(true) })
  .strict();
const durablePromptDeclarationSchema = z
  .object({
    reference: namedIdentifierSchema,
    compactable: z.boolean().optional().default(true),
    compaction_key: z.string().min(1).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.compaction_key !== undefined && value.compactable)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['compaction_key'],
        message: 'compaction_key is allowed only when compactable is false',
      });
  });
const processEntrySchema = z
  .object({
    node: z.string(),
    prompt: durablePromptDeclarationSchema.optional(),
  })
  .strict();

// Provisioning input only. Native repository qualification belongs to bootstrap,
// not schema parsing or workflow compilation.
const gitSourcePathSchema = z
  .string()
  .min(1)
  .refine(
    (value) =>
      value === '.' ||
      (![...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) &&
        !/[\\:*?[\]]/u.test(value) &&
        value.split('/').every((part) => part.length > 0 && part !== '.' && part !== '..')),
    'Expected a project-relative source path or dot, not a URL or glob.',
  );
const gitSourcePathsSchema = z
  .array(gitSourcePathSchema)
  .min(1)
  .refine((values) => new Set(values).size === values.length, 'Duplicate source path.');
export const gitWorkflowSchema = z.discriminatedUnion('enabled', [
  z.object({ format_version: z.literal(1), enabled: z.literal(false) }).strict(),
  z
    .object({
      format_version: z.literal(1),
      enabled: z.literal(true),
      delivery_branch: gitRefNameSchema.refine(
        (value) => !value.startsWith('refs/') && !value.startsWith('-') && value !== 'HEAD',
        'Use the attached branch name, not a full ref or revision.',
      ),
      private_ref_namespace: gitRefNameSchema.refine(
        (value) => value.startsWith('refs/saivage/'),
        'Private namespace must be beneath refs/saivage/.',
      ),
      source_roots: gitSourcePathsSchema,
      excluded_paths: gitSourcePathsSchema,
      integration: z.literal('squash'),
      preservation: z
        .object({
          source_checkpoint: z.literal('eligible-worktree'),
          interrupted_rebase: z.literal('preserve-source-before-abort'),
        })
        .strict(),
      correction: z
        .object({
          agent: agentNameSchema,
          prompt: staticPromptDeclarationSchema,
          correction_prompt: durablePromptDeclarationSchema,
        })
        .strict(),
      review_bindings: stringMap(
        cardTypeNameSchema,
        z
          .object({
            node: namedIdentifierSchema,
            approved_outcome: outcomeIdentifierSchema,
          })
          .strict()
          .nullable(),
      ),
    })
    .strict(),
]);
export type GitWorkflowInput = z.infer<typeof gitWorkflowSchema>;
/** Exact project provisioning, using the native policy's owning field schemas. */
export const gitProvisioningSchema = gitWorkflowSchema.options[1]
  .pick({
    delivery_branch: true,
    private_ref_namespace: true,
    source_roots: true,
    excluded_paths: true,
  })
  .superRefine((input, ctx) => {
    if (!input.excluded_paths.includes('.git') || !input.excluded_paths.includes('.saivage'))
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['excluded_paths'],
        message: 'Explicit exclusions must include .git and .saivage.',
      });
    for (const root of input.source_roots)
      if (
        input.excluded_paths.some(
          (excluded) => excluded === '.' || root === excluded || root.startsWith(`${excluded}/`),
        )
      )
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['source_roots'],
          message: `Git source root '${root}' is excluded.`,
        });
  });
const stoppedProcessEntrySchema = z
  .object({
    node: z.string(),
    prompt: durablePromptDeclarationSchema,
  })
  .strict();
const promotionSchema = z.union([
  z.literal('current'),
  z.object({ latest_node: namedIdentifierSchema }).strict(),
]);
const processEdgeTargetSchema = z.union([
  z.object({ node: namedIdentifierSchema }).strict(),
  z
    .object({
      terminal: processTerminalPortSchema,
      promote: promotionSchema,
      export_records: z.array(recordNameSchema),
    })
    .strict(),
]);
const pendingNotificationsEdgeSchema = z
  .object({
    node: namedIdentifierSchema,
    prompt: durablePromptDeclarationSchema,
  })
  .strict();
const inputBindingSchema = z.union([
  z
    .object({
      literal: z.union([z.string(), z.boolean(), z.number().int().safe(), z.array(z.string())]),
    })
    .strict(),
  z.object({ source: z.enum(['card_id', 'card_type', 'card_title', 'committed_status']) }).strict(),
]);
const edgeInputsSchema = stringMap(z.string(), z.object({ output: z.string() }).strict());
const dataFieldSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('string'), enum: z.array(z.string()).optional() }).strict(),
  z
    .object({
      type: z.literal('integer'),
      min: z.number().int().safe().optional(),
      max: z.number().int().safe().optional(),
    })
    .strict(),
  z.object({ type: z.literal('boolean') }).strict(),
  z.object({ type: z.literal('strings') }).strict(),
]);
const actionExecutionSchema = z
  .object({
    kind: z.literal('action'),
    action: z.string(),
    contract_version: z.literal(1),
    config: z.unknown().optional(),
    inputs: stringMap(z.string(), inputBindingSchema),
  })
  .strict();
const agentExecutionSchema = z
  .object({
    kind: z.literal('agent'),
    agent: agentNameSchema,
    prompt: staticPromptDeclarationSchema,
    correction_prompt: durablePromptDeclarationSchema,
    data_inputs: stringMap(z.string(), dataFieldSchema).optional(),
    inputs: stringMap(z.string(), inputBindingSchema).optional(),
  })
  .strict();
const processRouteSchema = z
  .object({
    target: processEdgeTargetSchema,
    prompt: durablePromptDeclarationSchema.optional(),
    pending_notifications: pendingNotificationsEdgeSchema.optional(),
    inputs: edgeInputsSchema.optional(),
  })
  .strict();
const processEdgeSchema = z.union([
  processRouteSchema,
  z
    .object({
      cases: z
        .array(
          processRouteSchema.extend({
            id: namedIdentifierSchema,
            when: z
              .object({
                field: z.string(),
                op: z.enum(['eq', 'gt', 'gte', 'lt', 'lte']),
                value: z.union([z.string(), z.boolean(), z.number().int().safe()]),
              })
              .strict(),
          }),
        )
        .min(1)
        .max(8),
      otherwise: processRouteSchema,
    })
    .strict(),
]);
const processNodeSchema = z
  .object({
    execution: z.discriminatedUnion('kind', [agentExecutionSchema, actionExecutionSchema]),
    output_record: recordNameSchema.optional(),
    initialize_records: z
      .array(recordNameSchema)
      .refine((values) => new Set(values).size === values.length, 'Duplicate initialized record.')
      .optional(),
    record_prompts: z
      .array(
        z
          .object({
            record: recordNameSchema,
            selection: z.enum(['accepted', 'effective']),
            presence: z.enum(['required', 'optional']),
            prompt: durablePromptDeclarationSchema,
          })
          .strict(),
      )
      .optional(),
    records: stringMap(
      recordNameSchema,
      z
        .object({ mode: z.enum(['clean', 'continue']), gate: z.enum(['exists', 'updated']) })
        .strict(),
    ).prefault({}),
    descendant_context: z
      .object({ records: z.array(recordNameSchema), require_unchanged_until_accept: z.boolean() })
      .strict()
      .optional(),
    edges: stringMap(outcomeIdentifierSchema, processEdgeSchema),
  })
  .strict();
const cardProcessSchema = z
  .object({
    format_version: z.literal(7),
    after_activation_commit: z
      .object({
        statuses: z
          .array(z.enum(['done', 'blocked', 'failed']))
          .min(1)
          .refine((values) => new Set(values).size === values.length, 'Duplicate hook status.'),
        execution: actionExecutionSchema,
      })
      .strict()
      .optional(),
    notification_recipient: agentNameSchema,
    entries: z
      .object({
        BACKLOG: processEntrySchema,
        CHANGED: processEntrySchema,
        BLOCKED: processEntrySchema,
        STOPPED: stoppedProcessEntrySchema,
      })
      .strict(),
    nodes: stringMap(z.string(), processNodeSchema),
  })
  .strict();

const recordDefinitionSchema = z
  .object({
    format: z.literal('markdown'),
    schema: z.string().regex(/^[a-z][a-z0-9-]{0,63}\.v[1-9][0-9]*$/u),
    bootstrap: z.boolean(),
    initialization: z
      .object({
        format_version: z.literal(1),
        template: z
          .string()
          .refine((value) => value.trim().length > 0, 'Initializer must not be empty.'),
      })
      .strict()
      .nullable()
      .optional(),
  })
  .strict();
const cardTypeWorkflowSchema = z
  .object({
    permitted_child_types: z.array(cardTypeNameSchema),
    records: stringMap(recordNameSchema, recordDefinitionSchema),
    workflow: cardProcessSchema,
  })
  .strict();
const cardTypesSchema = stringMap(cardTypeNameSchema, cardTypeWorkflowSchema).superRefine(
  (cardTypes, ctx) => {
    if (!Object.prototype.hasOwnProperty.call(cardTypes, 'project')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['project'],
        message: "card_types must contain the reserved 'project' entry",
      });
    }
    for (const [cardType, source] of Object.entries(cardTypes)) {
      const seen = new Set<string>();
      source.permitted_child_types.forEach((childType, index) => {
        const path = [cardType, 'permitted_child_types', index];
        if (childType === 'project')
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path,
            message: "permitted_child_types cannot contain the reserved 'project' type",
          });
        if (seen.has(childType))
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path,
            message: `duplicate permitted child type '${childType}'`,
          });
        seen.add(childType);
        if (!Object.prototype.hasOwnProperty.call(cardTypes, childType))
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path,
            message: `permitted child type '${childType}' has no card_types entry`,
          });
      });
    }
  },
);

const agentDefinitionFieldsSchema = z
  .object({
    prompt: staticPromptDeclarationSchema,
    capabilities: agentCapabilitiesSchema,
    model_route: namedIdentifierSchema,
    skills: z.boolean(),
    session: z.enum(['global', 'card']),
    project_descendant_delivery: z.literal('on_demand').optional(),
    quality_tools: qualityToolBindingsSchema.optional(),
  })
  .strict();

function validateProjectDelivery(
  agent: z.infer<typeof agentDefinitionFieldsSchema>,
  ctx: z.RefinementCtx,
) {
  if (agent.project_descendant_delivery && agent.session !== 'card')
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['project_descendant_delivery'],
      message: 'Project descendant delivery requires a card session.',
    });
}

const agentDefinitionSchema = agentDefinitionFieldsSchema.superRefine((agent, ctx) => {
  validateProjectDelivery(agent, ctx);
  for (const name of qualityToolNames) {
    if (
      agent.capabilities.grants.some((grant) => grant.tools.includes(name)) !==
      (agent.quality_tools?.[name] !== undefined)
    )
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['quality_tools', name],
        message: `Quality tool '${name}' requires both its selected tool grant and operator binding.`,
      });
  }
});

const effectiveRoutingProfileSchema = z
  .object({
    preferred: z.array(z.string()),
    allowed: z.array(z.string()),
  })
  .strict();
const effectiveModelsSectionSchema = z
  .object({
    routes: stringMap(namedIdentifierSchema, modelRouteSchema),
    profiles: stringMap(namedIdentifierSchema, effectiveRoutingProfileSchema),
    equivalents: z.array(z.array(z.string())),
    failover: stringMap(z.string(), z.array(z.string())),
  })
  .strict();
const outboundEffectiveProviderAccountSchema = providerAccountSchema.omit({ baseUrl: true });
const outboundEffectiveProviderEntrySchema = providerEntrySchema
  .omit({ baseUrl: true, accounts: true })
  .extend({ accounts: stringMap(z.string(), outboundEffectiveProviderAccountSchema).optional() });
const effectiveServerSectionSchema = z
  .object({
    port: integerSchema.positive(),
    host: z.string(),
  })
  .strict();
const effectiveCompactionSectionSchema = z
  .object({
    enabled: z.literal(true),
    context_utilization_fraction: z.number().positive().max(1),
    trigger_fraction: z.number().positive().max(1),
    tail_fraction: z.number().nonnegative().max(1),
    snap: z.enum(['keep_straddler_verbatim', 'compact_straddler']),
    summarizer_candidate: candidateSchema,
  })
  .strict()
  .superRefine(validateCompaction);
const effectiveLifecycleFields = {
  format_version: z.literal(1),
  policy: mcpAccessPolicySchema,
  disabled: z.boolean(),
  autostart: z.boolean(),
};
const effectiveStdioMcpServerSchema = stdioMcpConnectionSchema.extend(effectiveLifecycleFields);
const effectiveStreamableHttpMcpServerSchema =
  streamableHttpMcpConnectionSchema.extend(effectiveLifecycleFields);
const effectiveMcpServerEntrySchema = z.discriminatedUnion('transport', [
  effectiveStdioMcpServerSchema,
  effectiveStreamableHttpMcpServerSchema,
]);
// ── Full Config Schema ────────────────────────────────────────

export const saivageConfigSchema = z
  .object({
    agents: stringMap(agentNameSchema, agentDefinitionSchema),
    analyst_agent: agentNameSchema,
    oversight: oversightSectionSchema,
    models: modelsSectionSchema,
    providers: stringMap(z.string(), providerEntrySchema).prefault({}),
    server: serverSectionSchema.prefault({}),
    compaction: compactionSectionSchema,
    card_types: cardTypesSchema.optional(),
    mcpServers: stringMap(z.string(), mcpServerEntrySchema).optional(),
    git_workflow: gitWorkflowSchema.optional(),
  })
  .strict();

const effectiveSaivageConfigShape = {
  agents: stringMap(agentNameSchema, agentDefinitionSchema),
  analyst_agent: agentNameSchema,
  oversight: oversightSectionSchema,
  models: effectiveModelsSectionSchema,
  providers: stringMap(z.string(), providerEntrySchema),
  server: effectiveServerSectionSchema,
  compaction: effectiveCompactionSectionSchema,
  card_types: cardTypesSchema,
  mcpServers: stringMap(z.string(), effectiveMcpServerEntrySchema).optional(),
  git_workflow: gitWorkflowSchema.optional(),
};

export const effectiveSaivageConfigSchema = z.object(effectiveSaivageConfigShape).strict();

export const outboundEffectiveSaivageConfigSchema = z
  .object({
    ...effectiveSaivageConfigShape,
    agents: stringMap(
      agentNameSchema,
      agentDefinitionFieldsSchema
        .omit({ quality_tools: true })
        .superRefine(validateProjectDelivery),
    ),
    providers: stringMap(z.string(), outboundEffectiveProviderEntrySchema),
    git_workflow: z
      .object({ format_version: z.literal(1), enabled: z.boolean() })
      .strict()
      .optional(),
  })
  .strict();

// ── Derived Types ─────────────────────────────────────────────

export type SaivageConfig = z.infer<typeof effectiveSaivageConfigSchema>;
export type SaivageConfigSource = z.input<typeof saivageConfigSchema>;
export type SystemTemplateName = z.infer<typeof systemTemplateNameSchema>;
export type OutboundEffectiveSaivageConfig = z.infer<typeof outboundEffectiveSaivageConfigSchema>;
export type McpServerConfig = z.infer<typeof effectiveMcpServerEntrySchema>;
export type StdioMcpServerConfig = z.infer<typeof effectiveStdioMcpServerSchema>;
export type StreamableHttpMcpServerConfig = z.infer<typeof effectiveStreamableHttpMcpServerSchema>;
export type ProviderEntry = z.infer<typeof providerEntrySchema>;
export type ProviderAccount = z.infer<typeof providerAccountSchema>;
export type ProviderCapabilities = z.infer<typeof providerCapabilitySchema>;
export type CardTypesSource = z.input<typeof cardTypesSchema>;
export type CardTypeSource = SaivageConfig['card_types'][keyof SaivageConfig['card_types']];
export type RecordDeclaration = z.infer<typeof recordDefinitionSchema>;
export type RecordDefinition = Readonly<
  Omit<RecordDeclaration, 'initialization'> & {
    filename: RecordName;
    declared: boolean;
  }
>;
export type StaticPromptDeclaration = z.infer<typeof staticPromptDeclarationSchema>;
export type DurablePromptDeclaration = z.infer<typeof durablePromptDeclarationSchema>;
