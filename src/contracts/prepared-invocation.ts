import type { Candidate } from './provider-candidate.js';
import type { CompiledPromptTemplate } from '../utils/prompt-api.js';
import type { ToolDefinition } from './provider-turn.js';
import type {
  ContextAudience,
  CardTypeName,
  RecordSelectionObservation,
  ContextEvidence,
  ContextReplacement,
  ShowOnceSpans,
  ToolResultPolicyTemplate,
} from '../schemas/index.js';

export type PreparedCompaction = {
  readonly routeUsableInputTokens: number;
  readonly requestedCompletionTokens: number;
  readonly triggerLineTokens: number;
  readonly estimatedStaticTokens: number;
  readonly triggerMessageThreshold: number;
  readonly canonicalMessageHardCeiling: number;
  readonly tailBudgetTokens: number;
  readonly triggerFraction: number;
  readonly contextUtilizationFraction: number;
  readonly tailFraction: number;
  readonly snap: 'keep_straddler_verbatim' | 'compact_straddler';
};

export type InvocationRoutePass =
  | { kind: 'ordinary'; candidateChain: readonly Candidate[] }
  | { kind: 'pinned-content-policy-retry'; candidate: Candidate };

type ContextStorage = 'durable' | 'activation_local';
export type ContextBlock = Readonly<{
  id: string;
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  show_once?: ShowOnceSpans;
  storage: ContextStorage;
  replacement: ContextReplacement;
  audience: ContextAudience;
  evidence: ContextEvidence;
}>;

export type ProviderToolDefinition = ToolDefinition;
export type CompiledInvocationToolContract = Readonly<{
  providerDefinition: ProviderToolDefinition;
  resultPolicyTemplate: ToolResultPolicyTemplate;
  resultPolicyTemplateBytes: string;
  resultPolicyTemplateSha256: string;
}>;
export type StaticInvocationPrefix = Readonly<{
  instructionText: string;
  terminalToolNames: readonly string[];
}>;
export type PreparedRecordProjection = Readonly<{
  key: string;
  cardType: CardTypeName;
  reference: string;
  compiled: CompiledPromptTemplate;
  accepted: Readonly<{ observed: RecordSelectionObservation; preparedValue: string }> | null;
}>;
export type PreparedInvocationContext = Readonly<{
  prefix: StaticInvocationPrefix;
  compiledTools: readonly CompiledInvocationToolContract[];
  stableBlocks: readonly ContextBlock[];
  noticeBlock: ContextBlock | null;
  recordBlocks: readonly ContextBlock[];
  recordProjections: readonly PreparedRecordProjection[];
  preparedCompaction: PreparedCompaction;
}>;
