import {
  agentMessageSchema,
  canonicalJson,
  DURABLE_PRIMARY_CONTENT_POLICY,
  STRUCTURAL_ROW_POLICY,
  type AgentMessage,
  type ConversationSessionId,
  type SettledToolEvidence,
  type ShowOnceSpans,
  type ToolResultPolicyTemplate,
  type ToolSettlementOrigin,
} from '../../schemas/index.js';
import { deterministicRoundId } from '../../schemas/round-id-server.js';
import { sha256Hex, canonicalValueSha256 } from '../../schemas/index.js';
import type { ProviderPrivateContext, ToolCall } from '../../contracts/index.js';
import type { ValidatedConversation } from '../../contracts/index.js';
import type { CanonicalLlmInvocationInput } from './llm-invocation.js';
import {
  UNSUPPORTED_TOOL_RESULT_POLICY_TEMPLATE,
  syntheticToolSettlement,
  type ToolSettlementInput,
} from '../../tools/tool-api.js';
import type { ToolResult } from '../../contracts/index.js';
import { settleToolActionOutcome } from '../../contracts/index.js';
import {
  appendConversationBatch,
  type ConversationFileContext,
} from '../../persistence/session-api.js';
import { isValidToolTurn } from '../../contracts/index.js';

export type InvocationResultPolicy = Readonly<{
  resultPolicyTemplate: ToolResultPolicyTemplate;
  resultPolicyTemplateBytes: string;
  resultPolicyTemplateSha256: string;
}>;

const UNSUPPORTED_INVOCATION_RESULT_POLICY: InvocationResultPolicy = Object.freeze({
  resultPolicyTemplate: UNSUPPORTED_TOOL_RESULT_POLICY_TEMPLATE,
  resultPolicyTemplateBytes: canonicalJson(UNSUPPORTED_TOOL_RESULT_POLICY_TEMPLATE),
  resultPolicyTemplateSha256: canonicalValueSha256(UNSUPPORTED_TOOL_RESULT_POLICY_TEMPLATE),
});

export function selectInvocationResultPolicy(
  input: CanonicalLlmInvocationInput,
  toolName: string,
): InvocationResultPolicy {
  const contract = input.compiledToolContracts.find(
    (candidate) => candidate.providerDefinition.function.name === toolName,
  );
  return contract ?? UNSUPPORTED_INVOCATION_RESULT_POLICY;
}

function assertResultPolicyConsistency(
  resultPolicy: InvocationResultPolicy,
  toolName: string,
): void {
  const bytes = canonicalJson(resultPolicy.resultPolicyTemplate);
  if (
    bytes !== resultPolicy.resultPolicyTemplateBytes ||
    sha256Hex(bytes) !== resultPolicy.resultPolicyTemplateSha256
  )
    throw new Error(
      `Result policy template for tool '${toolName}' does not commit to its canonical bytes and hash.`,
    );
}

export type SettledToolResultFacts = Readonly<{
  recordObservations: Extract<
    import('../../contracts/tool-result.js').ToolActionOutcome,
    { kind: 'succeeded' }
  >['record_observations'];
  providerResult: ToolResult;
  settledResultBytes: string;
  show_once?: ShowOnceSpans;
  resultContentSha256: string;
  settlementOrigin: ToolSettlementOrigin;
  evidence: SettledToolEvidence;
  callPolicySha256: string;
}>;

export function settleToolResultForConversation(
  toolName: string,
  resultPolicy: InvocationResultPolicy,
  settlement: ToolSettlementInput,
): SettledToolResultFacts {
  assertResultPolicyConsistency(resultPolicy, toolName);
  const { providerOutcome: outcome, guidance } =
    settlement.kind === 'executed' ? settlement.execution : settlement;
  const { providerResult, settledResultBytes, show_once } = settleToolActionOutcome(
    outcome,
    guidance,
  );
  const resultContentSha256 = sha256Hex(settledResultBytes);
  const settlementOrigin: ToolSettlementOrigin =
    settlement.kind === 'executed' ? 'executed' : settlement.kind;
  const evidence = settledEvidence(resultPolicy, settlement, providerResult, toolName);
  return Object.freeze({
    recordObservations: outcome.kind === 'succeeded' ? outcome.record_observations : undefined,
    providerResult,
    settledResultBytes,
    ...(show_once === undefined ? {} : { show_once }),
    resultContentSha256,
    settlementOrigin,
    evidence,
    callPolicySha256: resultPolicy.resultPolicyTemplateSha256,
  });
}

function settledEvidence(
  resultPolicy: InvocationResultPolicy,
  settlement: ToolSettlementInput,
  projected: ToolResult,
  toolName: string,
): SettledToolEvidence {
  if (settlement.kind !== 'executed') return { kind: 'none' };
  if (!projected.success) return { kind: 'none' };
  const executionEvidence = settlement.execution.evidence;
  switch (resultPolicy.resultPolicyTemplate.evidenceMode) {
    case 'observational_query':
      if (executionEvidence.kind !== 'observational_result_bytes')
        throw new Error(
          `Executed observational tool '${toolName}' must supply observational result bytes evidence.`,
        );
      return { kind: 'observational_query', observedSha256: canonicalValueSha256(projected) };
    case 'canonical_locator':
      if (executionEvidence.kind !== 'canonical_locator')
        throw new Error(
          `Executed canonical-locator tool '${toolName}' must supply its validated locator evidence.`,
        );
      return {
        kind: 'canonical_locator',
        locator: executionEvidence.locator,
        sha256: executionEvidence.sha256,
      };
    case 'none':
      if (executionEvidence.kind !== 'none')
        throw new Error(`Executed none-evidence tool '${toolName}' must supply none evidence.`);
      return { kind: 'none' };
  }
}

export function appendLlmTurnStarted(
  conversations: ConversationFileContext,
  input: CanonicalLlmInvocationInput,
): AgentMessage[] {
  const messages: AgentMessage[] = [
    agentMessageSchema.parse({
      id: `${input.inputId}:started`,
      session_id: input.sessionId,
      role: 'system',
      kind: 'activity',
      content: JSON.stringify({
        event: 'llm_turn_started',
        inputId: input.inputId,
        agent_name: input.agentName,
      }),
      context_policy: STRUCTURAL_ROW_POLICY.activation_boundary,
      round_id: deterministicRoundId('pre', input.inputId),
      message_index: 0,
      block_index: 0,
      timestamp: new Date().toISOString(),
    }),
  ];
  appendConversationBatch(conversations, messages);
  return messages;
}

function appendLlmTurnMessage(
  conversations: ConversationFileContext,
  input: CanonicalLlmInvocationInput,
  content: string,
): AgentMessage {
  const message = buildLlmTurnMessage(input, content);
  appendOne(conversations, message);
  return message;
}

export function buildLlmTurnMessage(
  input: CanonicalLlmInvocationInput,
  content: string,
): AgentMessage {
  return agentMessageSchema.parse({
    id: `${input.inputId}:message`,
    session_id: input.sessionId,
    role: 'assistant',
    kind: 'text',
    content,
    context_policy: DURABLE_PRIMARY_CONTENT_POLICY,
    round_id: deterministicRoundId('assistant', input.inputId),
    message_index: 1,
    block_index: 0,
    timestamp: new Date().toISOString(),
  });
}

function providerPrivateResponsesMessage(
  input: CanonicalLlmInvocationInput,
  projectionMessageIds: string[],
  privateContext: ProviderPrivateContext,
): AgentMessage {
  if (privateContext.kind !== 'openai_responses')
    throw new Error(`Unsupported provider private context kind '${privateContext.kind}'.`);
  if (privateContext.source_input_id !== input.inputId)
    throw new Error(
      `Provider private context source_input_id '${privateContext.source_input_id}' does not match input '${input.inputId}'.`,
    );
  return agentMessageSchema.parse({
    id: `${input.inputId}:provider-private:openai-responses`,
    session_id: input.sessionId,
    role: 'system',
    kind: 'provider_private',
    content: JSON.stringify({
      transport: 'openai-responses',
      producer_account_id: privateContext.producer_account_id,
      source_input_id: input.inputId,
      projection_message_ids: projectionMessageIds,
      provider: privateContext.provider,
      model: privateContext.model,
      output: privateContext.output,
    }),
    context_policy: STRUCTURAL_ROW_POLICY.responses_private,
    round_id: deterministicRoundId('assistant', `${input.inputId}:provider-private`),
    message_index: 1,
    block_index: 0,
    timestamp: new Date().toISOString(),
  });
}

export function appendLlmTurnMessageBatch(
  conversations: ConversationFileContext,
  input: CanonicalLlmInvocationInput,
  content: string,
  privateContext?: ProviderPrivateContext,
): AgentMessage {
  if (!privateContext) return appendLlmTurnMessage(conversations, input, content);
  const visible = buildLlmTurnMessage(input, content);
  const privateRow = providerPrivateResponsesMessage(input, [visible.id], privateContext);
  visible.provider_projection = {
    kind: 'openai_responses',
    source_input_id: input.inputId,
    private_message_id: privateRow.id,
    projection_kind: 'assistant_message',
  };
  appendConversationBatch(conversations, [privateRow, visible]);
  return visible;
}

export function appendLlmTurnError(
  conversations: ConversationFileContext,
  input: CanonicalLlmInvocationInput,
  error: string,
): AgentMessage {
  const message = agentMessageSchema.parse({
    id: `${input.inputId}:error`,
    session_id: input.sessionId,
    role: 'assistant',
    kind: 'model_issue',
    content: error,
    context_policy: STRUCTURAL_ROW_POLICY.provider_failure,
    round_id: deterministicRoundId('assistant', input.inputId),
    message_index: 1,
    block_index: 0,
    timestamp: new Date().toISOString(),
  });
  appendOne(conversations, message);
  return message;
}

interface ToolSettlementAppendRecord {
  readonly block_index: number;
  readonly session_id: ConversationSessionId;
  readonly source_input_id: string;
  readonly tool_call_id: string;
  readonly tool_name: string;
  readonly resultPolicy: InvocationResultPolicy;
  readonly settlement: ToolSettlementInput;
}

export function appendToolResults(
  conversations: ConversationFileContext,
  records: readonly ToolSettlementAppendRecord[],
): SettledToolResultFacts[] {
  const results = records.map(buildSettledToolResult);
  appendConversationBatch(
    conversations,
    results.map((result) => result.message),
  );
  return results.map((result) => result.facts);
}

export function buildSettledToolResult(
  record: ToolSettlementAppendRecord,
): Readonly<{ facts: SettledToolResultFacts; message: AgentMessage }> {
  const facts = settleToolResultForConversation(
    record.tool_name,
    record.resultPolicy,
    record.settlement,
  );
  return Object.freeze({
    facts,
    message: buildToolResultMessage(record, facts, new Date().toISOString()),
  });
}

function toolCallAgentMessage(
  input: CanonicalLlmInvocationInput,
  toolCall: ToolCall,
  resultPolicy: InvocationResultPolicy,
  index: number,
  batchSize: number,
  timestamp: string,
): AgentMessage {
  assertResultPolicyConsistency(resultPolicy, toolCall.function.name);
  return agentMessageSchema.parse({
    id: `${input.inputId}:tool-call:${toolCall.id}`,
    session_id: input.sessionId,
    role: 'assistant',
    kind: 'tool_call',
    content: JSON.stringify(toolCallAgentContent(toolCall)),
    context_policy: {
      kind: 'tool_call',
      batch_size: batchSize,
      template: resultPolicy.resultPolicyTemplate,
      template_bytes: resultPolicy.resultPolicyTemplateBytes,
      template_sha256: resultPolicy.resultPolicyTemplateSha256,
    },
    tool: toolCall.function.name,
    tool_call_id: toolCall.id,
    round_id: deterministicRoundId('assistant', input.inputId),
    message_index: 1,
    block_index: index,
    timestamp,
  });
}

export function appendLlmTurnToolCallBatch(
  conversations: ConversationFileContext,
  input: CanonicalLlmInvocationInput,
  slots: readonly Readonly<{ toolCall: ToolCall; resultPolicy: InvocationResultPolicy }>[],
  privateContext?: ProviderPrivateContext,
): AgentMessage[] {
  if (
    !isValidToolTurn(
      slots.map((slot) => slot.toolCall),
      input.terminalToolNames,
    )
  )
    throw new Error('Invalid tool turn declaration.');
  const timestamp = new Date().toISOString();
  const visible = slots.map(({ toolCall, resultPolicy }, index) =>
    toolCallAgentMessage(input, toolCall, resultPolicy, index, slots.length, timestamp),
  );
  if (!privateContext) {
    appendConversationBatch(conversations, visible);
    return visible;
  }
  const privateRow = providerPrivateResponsesMessage(
    input,
    visible.map((row) => row.id),
    privateContext,
  );
  for (const row of visible)
    row.provider_projection = {
      kind: 'openai_responses',
      source_input_id: input.inputId,
      private_message_id: privateRow.id,
      projection_kind: 'assistant_tool_call',
    };
  appendConversationBatch(conversations, [privateRow, ...visible]);
  return visible;
}

function buildToolResultMessage(
  record: ToolSettlementAppendRecord,
  facts: SettledToolResultFacts,
  createdAt: string,
): AgentMessage {
  return agentMessageSchema.parse({
    id: `${record.source_input_id}:tool-result:${record.tool_call_id}`,
    session_id: record.session_id,
    role: 'tool',
    kind: 'tool_result',
    content: facts.settledResultBytes,
    context_policy: {
      kind: 'tool_result',
      settlement_origin: facts.settlementOrigin,
      result_content_sha256: facts.resultContentSha256,
      call_policy_sha256: facts.callPolicySha256,
      evidence: facts.evidence,
      ...(facts.show_once === undefined ? {} : { show_once: facts.show_once }),
    },
    tool: record.tool_name,
    tool_call_id: record.tool_call_id,
    round_id: deterministicRoundId('user', record.source_input_id),
    message_index: 2,
    block_index: record.block_index,
    timestamp: createdAt,
    ...(facts.recordObservations && facts.recordObservations.observations.length > 0
      ? {
          record_observations: facts.recordObservations.observations.map((observed) => ({
            observed,
            source: {
              kind: facts.recordObservations!.kind,
              input_id: record.source_input_id,
              tool_call_id: record.tool_call_id,
              tool_name: record.tool_name,
            },
          })),
        }
      : {}),
  });
}

export function appendUncertainPriorToolResults(
  conversations: ConversationFileContext,
  conversation: ValidatedConversation,
  context: 'actual-use' | 'recovery',
): void {
  const calls = conversation.outstandingCalls;
  if (!calls.length) return;
  appendToolResults(
    conversations,
    calls.map((call): ToolSettlementAppendRecord => {
      const message = call.message;
      if (
        message.kind !== 'tool_call' ||
        message.context_policy.kind !== 'tool_call' ||
        message.tool !== call.toolName ||
        message.tool_call_id !== call.toolCallId
      )
        throw new Error(
          `Unmatched tool call '${message.id}' is missing its tool identity or tool_call context policy.`,
        );
      return {
        block_index: message.block_index,
        session_id: call.sessionId,
        source_input_id: call.sourceInputId,
        tool_call_id: call.toolCallId,
        tool_name: call.toolName,
        resultPolicy: Object.freeze({
          resultPolicyTemplate: message.context_policy.template,
          resultPolicyTemplateBytes: message.context_policy.template_bytes,
          resultPolicyTemplateSha256: message.context_policy.template_sha256,
        }),
        settlement: syntheticToolSettlement(
          'execution_failed',
          context === 'actual-use'
            ? 'Prior activation ended without a recorded tool result. External or domain effects may or may not have happened. The prior call will not be replayed.'
            : 'Runtime activation was interrupted before completion. External or domain effects may or may not have happened.',
          { outcome_unknown: true },
        ),
      };
    }),
  );
}

function toolCallAgentContent(toolCall: ToolCall): unknown {
  return {
    role: 'assistant',
    tool_calls: [
      {
        id: toolCall.id,
        type: 'function',
        function: {
          name: toolCall.function.name,
          arguments: toolCall.function.arguments,
        },
      },
    ],
  };
}

export function buildModelRepairMessage(
  input: CanonicalLlmInvocationInput,
  directive: import('./conversation-session.js').ProviderVisibleUserContextMessage,
): AgentMessage {
  return agentMessageSchema.parse({
    id: `${input.inputId}:repair`,
    session_id: input.sessionId,
    role: 'user',
    kind: 'model_repair',
    content: directive.content,
    ...(directive.instruction_origin === undefined
      ? {}
      : { instruction_origin: directive.instruction_origin }),
    context_policy: {
      ...DURABLE_PRIMARY_CONTENT_POLICY,
      ...directive.protection,
      ...(directive.show_once === undefined ? {} : { show_once: directive.show_once }),
    },
    round_id: deterministicRoundId('user', input.inputId),
    message_index: 3,
    block_index: 0,
    timestamp: new Date().toISOString(),
  });
}

function appendOne(conversations: ConversationFileContext, message: AgentMessage): void {
  appendConversationBatch(conversations, [message]);
}
