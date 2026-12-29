import type {
  AgentName,
  CardId,
  ContentPolicyRefusalBlockedResult,
  ConversationSessionId,
} from '../../schemas/index.js';
import type {
  ProviderConversationProjection,
  ToolDefinition,
  CompiledInvocationToolContract,
  PreparedInvocationContext,
  PreparedCompaction,
  InvocationRoutePass,
} from '../../contracts/index.js';
import type { CapabilityRequest, LlmModelParams } from '../../contracts/index.js';
import type { ContextBlock, ValidatedConversation } from '../../contracts/index.js';
import type { AgentMessage } from '../../schemas/index.js';

/** Transient node-bound synchronous preparation, never provider or durable data. */
export type RecordContextSupplier = (
  args: Readonly<{
    inputId: string;
    conversation: ValidatedConversation;
  }>,
) => Readonly<{
  recordBlocks: readonly ContextBlock[];
  recordProjections: PreparedInvocationContext['recordProjections'];
  rows: readonly AgentMessage[];
}>;

export type DirectRefusalReceipt = Readonly<{
  resultRowId: string;
  cardId: CardId;
  result: Readonly<ContentPolicyRefusalBlockedResult>;
}>;

interface LlmInvocationInputBase {
  directRefusalReceipt?: DirectRefusalReceipt;
  inputId: string;
  agentId: string;
  agentName: AgentName;
  /** Invocation/persistence owner. Ordinary actor turns require this to equal providerConversation.sourceSessionId. */
  sessionId: string;
  systemPrompt: string;
  /** Complete ordered request projection: frozen synthetic context plus current provider-eligible canonical rows. */
  providerConversation: ProviderConversationProjection;
  tools: ToolDefinition[];
  compiledToolContracts: readonly CompiledInvocationToolContract[];
  terminalToolNames: string[];
  capabilityRequest: CapabilityRequest;
  routePass: InvocationRoutePass;
}

export type LlmInvocationInput = LlmInvocationInputBase &
  (
    | {
        preparedCompaction: PreparedCompaction;
        preparedContext: PreparedInvocationContext;
        modelParams: Pick<LlmModelParams, 'temperature' | 'reasoningEffort'> & {
          maxTokens?: never;
        };
      }
    | {
        preparedCompaction?: never;
        preparedContext?: never;
        modelParams: Pick<LlmModelParams, 'temperature' | 'reasoningEffort'> & {
          maxTokens: number;
        };
      }
  );

export type CanonicalLlmInvocationInput = LlmInvocationInput & { sessionId: ConversationSessionId };
export type PreparedLlmInvocationInput = Extract<
  CanonicalLlmInvocationInput,
  { preparedCompaction: PreparedCompaction }
>;
