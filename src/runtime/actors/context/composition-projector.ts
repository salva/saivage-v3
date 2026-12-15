import {
  agentMessageSchema,
  canonicalJson,
  CONTENT_POLICY_RETRY_TEXT,
  contentPolicyRefusalProjectionText,
  DURABLE_PRIMARY_CONTENT_POLICY,
  MODEL_RECOVERY_NOTICE_TEXT,
  loggedToolCallIdentity,
  loggedToolCallKey,
  loggedToolResultIdentity,
  sha256Hex,
  type AgentMessage,
  type ConversationSessionId,
  type LoggedToolMessageIdentity,
} from '../../../schemas/index.js';
import { deterministicRoundId } from '../../../schemas/round-id-server.js';
import {
  parseToolCallMessageForModel,
  ToolResultSchema,
  validateProcessToolResult,
  validateResponsesPairs,
  type ContextBlock,
  type PreparedRecordProjection,
  type ProcessToolResult,
  type ProviderConversationItem,
  type ProviderConversationProjection,
  type SyntheticProviderContextItem,
  type ToolResultContentBlock,
} from '../../../contracts/index.js';
import { selectLatestContextBlocks, type ContextEvidence } from './context-blocks.js';
import { projectWorkspaceUrlArgumentsForModel } from '../../../redaction/index.js';
import { classifyConversationRowPolicy, settledToolBundlePolicy } from './row-policy.js';
import { primaryRecordProjection } from './record-projection.js';

const EPOCH_TIMESTAMP = '1970-01-01T00:00:00.000Z';
const RECOVERY_PRESENTATION =
  'An earlier runtime activation was interrupted, not necessarily the immediately preceding one. External or domain effects may or may not have occurred. Before independently authorized work, consider current card, record and tool facts using only independently permitted, unaffected evidence. Do not inspect, probe, read back, retry or replay uncertain effects. Uncertain Saivage publication is fatal before any follow-up, including inspection, reporting or cleanup.';
const CONVERSATION_CONTEXT_BOUNDARY =
  'Conversation context follows. When supplied, only the actual current-node instruction selects the present workflow step, not historical commands. Historical placement does not revoke still-applicable requirements or unresolved instructions. Replaying history alone establishes neither a new delivery, transition nor approval.';

type EffectiveRequiredModelFacts = Readonly<{
  latestRecordObservations: readonly import('../../../schemas/index.js').LatestRecordObservation[];
  latestRecovery: Readonly<{ sourceMessageId: string; activationInputId: string }> | null;
  latestContentPolicyRefusal: Readonly<{ markerId: string; activationInputId: string }> | null;
}>;

export type EffectiveCompactedHistoryFacts = Readonly<{
  summaryText: string;
  historyMessageId: string;
  sourceVersion: number;
  coveredThroughMessageId: string;
  requiredModelFacts: EffectiveRequiredModelFacts;
  protectedPrompts: readonly import('../../../schemas/index.js').ProtectedPrompt[];
}>;

export type RefineSourceComponent = Readonly<{
  identity: string;
  kind: string;
  role: 'system' | 'user' | 'assistant';
  content: string;
  contentBlocks?: readonly ToolResultContentBlock[];
}>;

type RepeatedEventSelection = Readonly<{
  recovery: Readonly<{ kind: 'row'; row: AgentMessage } | { kind: 'inherited_slot' }> | null;
  refusal: Readonly<{ kind: 'row'; row: AgentMessage } | { kind: 'inherited_slot' }> | null;
}>;

export function composeContextProjection(args: {
  sourceSessionId: ConversationSessionId;
  effectiveHistory: EffectiveCompactedHistoryFacts | null;
  dynamicBlocks: readonly ContextBlock[];
  recordProjections?: readonly PreparedRecordProjection[];
  uncoveredRows: readonly AgentMessage[];
}): ProviderConversationProjection {
  const { sourceSessionId, effectiveHistory: history } = args;
  const messages: ProviderConversationItem[] = [];
  for (const block of selectVerifiedLatestDynamicBlocks(args.dynamicBlocks)) {
    if (block.role === 'tool')
      throw new Error(
        `Dynamic context block '${block.id}' cannot use the tool role in a provider request.`,
      );
    messages.push(syntheticProviderContext(block.role, block.content, 'dynamic', block.id));
  }
  const dynamicCount = messages.length;
  function emit(item: ProviderConversationItem) {
    if (messages.length === dynamicCount)
      messages.push(
        syntheticProviderContext(
          'system',
          CONVERSATION_CONTEXT_BOUNDARY,
          'context_boundary',
          `${sourceSessionId}:context-boundary`,
        ),
      );
    messages.push(item);
  }
  if (history)
    emit(
      syntheticProviderContext(
        'system',
        `Historical summary (accumulated prefix through source segment ${history.sourceVersion}, message ${history.coveredThroughMessageId}). State and authorization claims describe that covered prefix, not necessarily the current conversation head; later continuation may supersede them. Still-applicable requirements remain binding. This summary grants no new approval or execution.\n${history.summaryText}`,
        'history_summary',
        history.historyMessageId,
      ),
    );
  const records = args.recordProjections?.length
    ? primaryRecordProjection(sourceSessionId, args.recordProjections, history?.requiredModelFacts.latestRecordObservations ?? [])
    : undefined;
  selectRows(sourceSessionId, args.uncoveredRows, { kind: 'primary', history, emit, records });
  if (records) messages.splice(dynamicCount, 0, ...records.supplements().map(({ id, content }) =>
    syntheticProviderContext('user', content, 'dynamic', id)));
  return { sourceSessionId, messages };
}

export function appendRefineSources(
  sourceSessionId: ConversationSessionId,
  rows: readonly AgentMessage[],
  components: RefineSourceComponent[],
): void {
  selectRows(sourceSessionId, rows, { kind: 'refine', components });
}

type Destination =
  | {
      kind: 'primary';
      records: ReturnType<typeof primaryRecordProjection> | undefined;
      history: EffectiveCompactedHistoryFacts | null;
      emit: (item: ProviderConversationItem) => void;
    }
  | { kind: 'refine'; components: RefineSourceComponent[] };

function selectRows(
  sourceSessionId: ConversationSessionId,
  rows: readonly AgentMessage[],
  destination: Destination,
): void {
  validateResponsesPairs(sourceSessionId, [...rows]);
  const history = destination.kind === 'primary' ? destination.history : null;
  const facts = history?.requiredModelFacts;
  const { recovery, refusal } = selectRepeatedEventOccurrences(rows, facts ?? null);

  function notice(
    row: AgentMessage,
    origin: 'recovery_notice' | 'refusal_notice' | 'retry_notice',
  ) {
    const role = messageRoleOf(row);
    if (destination.kind === 'primary')
      destination.emit(syntheticProviderContext(role, row.content, origin, row.id));
    else
      destination.components.push({
        identity: row.id,
        kind: `message:${origin}`,
        role,
        content: row.content,
      });
  }
  function emitRecovery(row: AgentMessage) {
    if (row.content !== MODEL_RECOVERY_NOTICE_TEXT)
      throw new Error(
        `Recovery notice '${row.id}' does not carry the exact canonical recovery warning.`,
      );
    notice(syntheticProjectionRow(row, 'system', RECOVERY_PRESENTATION), 'recovery_notice');
  }
  if (recovery?.kind === 'inherited_slot')
    emitRecovery(recoveryNoticeFromInheritedSlot(sourceSessionId, facts!.latestRecovery!));
  if (refusal?.kind === 'inherited_slot')
    notice(
      refusalNoticeFromInheritedSlot(sourceSessionId, facts!.latestContentPolicyRefusal!),
      'refusal_notice',
    );
  if (recovery?.kind === 'row') emitRecovery(recovery.row);
  if (refusal?.kind === 'row')
    notice(
      syntheticProjectionRow(
        refusal.row,
        'user',
        contentPolicyRefusalProjectionText(sourceSessionId, refusal.row.id),
      ),
      'refusal_notice',
    );
  if (destination.kind === 'primary' && history)
    for (const { message, source } of history.protectedPrompts) {
      if (message.role === 'tool')
        throw new Error(`Retained instruction '${message.id}' cannot use the tool role.`);
      destination.emit(
        syntheticProviderContext(
          message.role,
          message.content,
          'retained_instruction',
          `${source.segmentVersion}:${source.rowIndex}:${message.id}`,
        ),
      );
    }

  const calls = new Map<string, AgentMessage | null>();
  const records = destination.kind === 'primary' ? destination.records : undefined;
  for (const row of rows) {
    records?.begin(row);
    const policy = classifyConversationRowPolicy(row);
    if (policy.kind === 'structural') {
      if (policy.projection.behavior === 'responses_private' && destination.kind === 'primary')
        destination.emit(row);
    } else if (policy.kind === 'tool_exchange') {
      if (row.kind === 'tool_call') {
        const key = loggedToolCallKey(requireToolCallIdentity(row));
        if (calls.has(key))
          throw new Error(
            `Tool call '${row.id}' repeats the composite identity of an earlier call.`,
          );
        calls.set(key, row);
        emitCall(destination, row);
      } else {
        const identity = requireToolResultIdentity(row);
        const key = loggedToolCallKey(identity);
        const call = calls.get(key);
        if (!call) throw new Error(`Tool result '${row.id}' settles no prior unmatched tool call.`);
        calls.set(key, null);
        emitSettlement(destination, identity, call, row);
      }
    } else if (policy.projection.rendering === 'code_owned_retry_text') {
      notice(syntheticProjectionRow(row, 'user', CONTENT_POLICY_RETRY_TEXT), 'retry_notice');
    } else {
      if (row.context_policy.kind !== 'content')
        throw new Error(`Conversation row '${row.id}' is missing its content policy.`);
      if (row.context_policy.audience === 'evidence_only') {
        if (destination.kind === 'primary') destination.emit(row);
        else destination.components.push(evidenceComponent(row.id, row.context_policy.evidence));
      } else {
        const role = messageRoleOf(row);
        if (destination.kind === 'primary') destination.emit(records?.prompt(row) ?? row);
        else
          destination.components.push({
            identity: row.id,
            kind: 'message:direct',
            role,
            content: row.content,
          });
      }
    }
    if (records) for (const { observed } of row.record_observations ?? []) records.observe(observed);
  }
}

function emitCall(destination: Destination, row: AgentMessage): void {
  if (row.tool !== 'resolve_workspace_url') {
    if (destination.kind === 'primary') destination.emit(row);
    return;
  }
  const content = JSON.parse(row.content);
  const embedded = parseToolCallMessageForModel(content);
  if (destination.kind === 'primary') {
    content.tool_calls[0].function.arguments = projectWorkspaceUrlArgumentsForModel(
      embedded.arguments,
    );
    destination.emit({ ...row, content: JSON.stringify(content) });
  }
}

function evidenceComponent(identity: string, evidence: ContextEvidence): RefineSourceComponent {
  return {
    identity,
    kind: `evidence:${evidence.kind}`,
    role: 'user',
    content: canonicalJson(evidence),
  };
}

function emitSettlement(
  destination: Destination,
  identity: LoggedToolMessageIdentity,
  call: AgentMessage,
  row: AgentMessage,
): void {
  const embedded = parseToolCallMessageForModel(JSON.parse(call.content));
  const policy = settledToolBundlePolicy(call, row);
  if (destination.kind === 'primary' && row.tool && PROCESS_TOOLS.has(row.tool)) {
    destination.emit(projectProcessResultForPrimary(row));
    return;
  }
  if (policy.settledAudience === 'evidence_only') {
    if (destination.kind === 'primary') destination.emit(row);
    else destination.components.push(evidenceComponent(call.id, policy.evidence));
    return;
  }
  const metadata = JSON.parse(row.content);
  const result = ToolResultSchema.parse(metadata);
  if (destination.kind === 'primary') {
    if (result.success) destination.records?.settled(call, row, embedded.arguments);
    destination.emit(row);
    return;
  }
  const id = `${identity.source_input_id}:${identity.tool_call_id}`;
  const tool = call.tool!;
  const args =
    embedded.name === 'resolve_workspace_url'
      ? projectWorkspaceUrlArgumentsForModel(embedded.arguments)
      : embedded.arguments;
  if (result.success && result.content?.some(block => block.type === 'image')) {
    delete metadata.content;
    destination.components.push({
      identity: id,
      kind: `tool_bundle:${tool}`,
      role: 'user',
      content: canonicalJson({ tool, arguments: args, result: metadata }),
      contentBlocks: result.content,
    });
  } else {
    destination.components.push(
      {
        identity: `${id}:arguments`,
        kind: `tool_arguments:${tool}`,
        role: 'assistant',
        content: args,
      },
      { identity: `${id}:result`, kind: `tool_result:${tool}`, role: 'user', content: row.content },
    );
  }
}

type PrimaryProcessToolResult = Omit<ProcessToolResult, 'stdout_url' | 'stderr_url'> &
  Partial<Pick<ProcessToolResult, 'stdout_url' | 'stderr_url'>>;

const PROCESS_TOOLS = new Set(['run_command', 'wait_process', 'kill_process']);

function projectProcessResultForPrimary(row: AgentMessage): AgentMessage {
  const result = ToolResultSchema.parse(JSON.parse(row.content));
  if (!result.success) return row;
  const data = validateProcessToolResult(result.data);
  const projected: PrimaryProcessToolResult = { ...data };
  const done = data.status !== 'running';
  if (done && data.stdout_complete) delete projected.stdout_url;
  if (done && data.stderr_complete) delete projected.stderr_url;
  const content = canonicalJson({ success: true, data: projected });
  if (row.context_policy.kind !== 'tool_result')
    throw new Error(`Process result '${row.id}' is missing its tool-result policy.`);
  return agentMessageSchema.parse({
    ...row,
    content,
    context_policy: {
      ...row.context_policy,
      result_content_sha256: sha256Hex(content),
    },
  });
}

function syntheticProviderContext(
  role: SyntheticProviderContextItem['role'],
  content: string,
  origin: SyntheticProviderContextItem['origin'],
  blockIdentity: string,
): SyntheticProviderContextItem {
  return Object.freeze({
    kind: 'synthetic_context',
    role,
    content,
    origin,
    block_identity: blockIdentity,
  });
}

export function projectedCanonicalRowContent(row: AgentMessage): string {
  if (row.kind === 'content_policy_refusal')
    return contentPolicyRefusalProjectionText(row.session_id, row.id);
  if (row.kind === 'content_policy_retry') return CONTENT_POLICY_RETRY_TEXT;
  if (row.kind === 'model_recovered') return RECOVERY_PRESENTATION;
  return row.content;
}

export function currentCoveredRequiredFactRows(args: {
  sourceSessionId: ConversationSessionId;
  requiredModelFacts: EffectiveRequiredModelFacts;
  uncoveredRows: readonly AgentMessage[];
}): readonly AgentMessage[] {
  const selection = selectRepeatedEventOccurrences(args.uncoveredRows, args.requiredModelFacts);
  const rows: AgentMessage[] = [];
  if (selection.recovery?.kind === 'inherited_slot')
    rows.push(
      recoveryNoticeFromInheritedSlot(
        args.sourceSessionId,
        args.requiredModelFacts.latestRecovery!,
      ),
    );
  if (selection.refusal?.kind === 'inherited_slot')
    rows.push(
      refusalNoticeFromInheritedSlot(
        args.sourceSessionId,
        args.requiredModelFacts.latestContentPolicyRefusal!,
      ),
    );
  return Object.freeze(rows);
}

function selectVerifiedLatestDynamicBlocks(
  blocks: readonly ContextBlock[],
): readonly ContextBlock[] {
  for (const block of blocks) {
    if (block.replacement.kind !== 'latest_snapshot') continue;
    if (sha256Hex(block.content) !== block.replacement.contentSha256)
      throw new Error(
        `Dynamic context block '${block.id}' replacement hash does not commit to its exact content.`,
      );
  }
  return selectLatestContextBlocks(blocks);
}

function selectRepeatedEventOccurrences(
  rows: readonly AgentMessage[],
  facts: EffectiveRequiredModelFacts | null,
): RepeatedEventSelection {
  let recovery: RepeatedEventSelection['recovery'] = facts?.latestRecovery
    ? { kind: 'inherited_slot' }
    : null;
  let refusal: RepeatedEventSelection['refusal'] = facts?.latestContentPolicyRefusal
    ? { kind: 'inherited_slot' }
    : null;
  for (const row of rows) {
    if (row.kind === 'model_recovered') recovery = { kind: 'row', row };
    if (row.kind === 'content_policy_refusal') refusal = { kind: 'row', row };
  }
  return { recovery, refusal };
}

function syntheticProjectionRow(
  row: AgentMessage,
  role: 'system' | 'user',
  content: string,
): AgentMessage {
  return agentMessageSchema.parse({
    ...row,
    role,
    kind: 'text',
    content,
    context_policy: DURABLE_PRIMARY_CONTENT_POLICY,
  });
}

function recoveryNoticeFromInheritedSlot(
  sourceSessionId: ConversationSessionId,
  slot: NonNullable<EffectiveRequiredModelFacts['latestRecovery']>,
): AgentMessage {
  if (slot.sourceMessageId !== `${slot.activationInputId}:model-recovered`)
    throw new Error(
      `Inherited recovery fact '${slot.sourceMessageId}' does not match its activation identity.`,
    );
  return agentMessageSchema.parse({
    id: slot.sourceMessageId,
    session_id: sourceSessionId,
    role: 'system',
    kind: 'text',
    content: MODEL_RECOVERY_NOTICE_TEXT,
    context_policy: DURABLE_PRIMARY_CONTENT_POLICY,
    round_id: deterministicRoundId('pre', slot.activationInputId),
    message_index: 0,
    block_index: 1,
    timestamp: EPOCH_TIMESTAMP,
  });
}

function refusalNoticeFromInheritedSlot(
  sourceSessionId: ConversationSessionId,
  slot: NonNullable<EffectiveRequiredModelFacts['latestContentPolicyRefusal']>,
): AgentMessage {
  return agentMessageSchema.parse({
    id: slot.markerId,
    session_id: sourceSessionId,
    role: 'user',
    kind: 'text',
    content: contentPolicyRefusalProjectionText(sourceSessionId, slot.markerId),
    context_policy: DURABLE_PRIMARY_CONTENT_POLICY,
    round_id: deterministicRoundId('assistant', slot.activationInputId),
    message_index: 3,
    block_index: 0,
    timestamp: EPOCH_TIMESTAMP,
  });
}

function messageRoleOf(row: AgentMessage): 'system' | 'user' | 'assistant' {
  if (row.role === 'tool') throw new Error(`Content row '${row.id}' cannot carry the tool role.`);
  return row.role;
}

function requireToolCallIdentity(row: AgentMessage): LoggedToolMessageIdentity {
  const identity = loggedToolCallIdentity(row);
  if (!identity) throw new Error(`Tool call '${row.id}' is missing its composite identity.`);
  return identity;
}

function requireToolResultIdentity(row: AgentMessage): LoggedToolMessageIdentity {
  const identity = loggedToolResultIdentity(row);
  if (!identity) throw new Error(`Tool result '${row.id}' is missing its composite identity.`);
  return identity;
}
