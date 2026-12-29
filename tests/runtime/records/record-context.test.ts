import { typedPromptRoot } from '../../helpers/system-template-config.js';
import { agentExecution } from '../../helpers/workflow-execution.js';
import { plannerStatusWriter } from '../../helpers/status-write.js';
import { toolResultRowPolicy } from '../../helpers/row-policy-fixtures.js';
import { resolveSystemTemplate } from '../../../src/config/system-templates/registry.js';
import { TEST_SELECTED_CONFIG_PATH } from '../../helpers/workspace-selected-config.js';
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { CardService } from '../../../src/cards/card-service.js';
import { initProjectTree } from '../../helpers/canonical-project.js';
import { TEST_SAIVAGE_CONFIG } from '../../helpers/test-saivage-config.js';
import {
  compileProjectWorkflows,
  type CompiledNodeContract,
} from '../../../src/runtime/card-process/card-process-config.js';
import { effectiveSaivageConfigSchema } from '../../../src/schemas/saivage-config.js';
import { bootstrapContextSupplier } from '../../../src/runtime/records/bootstrap-context.js';
import {
  appendConversationBatch,
  readConversation,
  readConversationCatalog,
  restartConversation,
  readHistoricalConversationSegment,
} from '../../../src/persistence/conversation-file.js';
import { cardConversationVersionFile, cardRecordHeadFile, cardRecordPreviousHeadFile, cardAcceptedRecordFile } from '../../../src/persistence/layout.js';
import { compilePromptTemplate, renderCompiledPrompt } from '../../../src/utils/prompt-api.js';
import {
  agentMessageSchema,
  canonicalJson,
  sha256Hex,
  type AgentMessage,
} from '../../../src/schemas/index.js';
import { workspaceToolBinders } from '../../../src/tools/workspace-provider.js';
import { settleToolActionOutcome } from '../../../src/contracts/index.js';
import { buildSettledToolResult } from '../../../src/runtime/actors/llm-delivery-log.js';
import { OBSERVATIONAL_READ_RESULT_POLICY_TEMPLATE } from '../../../src/tools/invocation.js';
import { appendActivationMarker, buildUserContextMessage, providerConversationProjection } from '../../../src/runtime/actors/conversation-session.js';
import { composeContextProjection } from '../../../src/runtime/actors/context/composition-projector.js';
import { selectConversationProtection } from '../../../src/contracts/conversation-validation.js';
import { projectCompiledGraphs } from '../../../src/runtime/card-process/compiled-graphs-projection.js';
import { TEST_RUNTIME_WORKFLOWS } from '../../helpers/canonical-project.js';
import {
  foldConversation,
  foldHistoricalConversationRows,
} from '../../../src/application/read-models/agent-conversation-read-model.js';
import { projectCanonicalConversationRow } from '../../../src/application/read-models/canonical-conversation-outbound.js';
import { projectToolInvocation } from '../../../src/tools/tool-invocation-outbound.js';
import { publishThreeGenerationCompactedConversation, requireCompacted } from '../../helpers/compacted-conversation-fixture.js';
import {
  globalObservationToolBinders,
  type GlobalObservationToolContext,
} from '../../../src/tools/global-observation-tools.js';
import { executingLlmSnapshots } from '../../helpers/executing-llm-snapshot.js';
import { prepareRecordPromptContent } from '../../../src/runtime/records/record-prompt-content.js';
import { NodeExecution as AgentNodeExecution } from '../../../src/runtime/actors/node-execution.js';
import { createPromptTemplateRegistry } from '../../../src/utils/prompt-api.js';
import { describeNodeResultContract } from '../../../src/runtime/card-process/card-process-config.js';

const roots: string[] = [];
const SESSION = 'agent:planner:project' as const;
type Input = NonNullable<
  typeof TEST_SAIVAGE_CONFIG.card_types.project.workflow.nodes.plan.record_prompts
>[number];
const input = (
  record: string,
  selection: Input['selection'],
  presence: Input['presence'] = 'optional',
  body = true,
): Input => ({
  record,
  selection,
  presence,
  prompt: { reference: body ? 'changed-record-with-body' : 'changed-record', compactable: true },
});
afterEach(() => {
  jest.restoreAllMocks();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function fixture(inputs: Input[]) {
  const root = mkdtempSync(join(tmpdir(), 'record-context-'));
  roots.push(root);
  initProjectTree(root);
  const config = structuredClone(TEST_SAIVAGE_CONFIG);
  for (const type of Object.values(config.card_types))
    for (const node of Object.values(type.workflow.nodes)) node.record_prompts = [];
  config.card_types.project!.workflow.nodes.plan!.record_prompts = inputs;
  config.card_types.project!.workflow.nodes.recover!.record_prompts = inputs;
  const workflows = compileProjectWorkflows(effectiveSaivageConfigSchema.parse(config), { defaultPromptRoot: typedPromptRoot,
    projectRoot: root,
  });
  const store = new CardService(root, workflows);
  store.acceptRecord(
    'project',
    'brief.md',
    'A {{recordSelection}} {{> missing}} "quoted"',
    { kind: 'agent', agent: 'analyst' },
  );
  const card = store.read('project')!;
  const node = (id = 'plan') =>
    workflows.cardTypes.get('project')!.states.get(`node:${id}`) as CompiledNodeContract;
  const prepare = (id = 'plan', session = SESSION as string) =>
    bootstrapContextSupplier(
      store,
      card,
      node(id),
    )({
      inputId: randomUUID(),
      conversation: readConversation(root, session as typeof SESSION),
    });
  const publish = (rows: readonly AgentMessage[]) =>
    appendConversationBatch({ projectRoot: root }, [...rows]);
  return { root, store, card, config, workflows, node, prepare, publish };
}
function prompts(rows: readonly AgentMessage[]) {
  return rows.filter((row) => row.kind === 'record_prompt');
}
function selectionLine(row: AgentMessage) {
  const line = row.content.split('\n')[0]!;
  const { head, selection } = row.record_observations![0]!.observed;
  expect(line).not.toMatch(/"(current|prior|selection|head|exposure|reason)"\s*:/);
  if (head) expect(line).not.toContain(head.head_id);
  if ('content_sha256' in selection) expect(line).not.toContain(selection.content_sha256);
  return line;
}

it('composes shipped role, node and scaffold as observed data through edit and re-entry', () => {
  const f = fixture([input('status.md', 'effective')]);
  const owner = new AgentNodeExecution({ cardId: 'project', store: f.store } as never, {} as never) as unknown as { prepareRecordRequirements(node: CompiledNodeContract): void };
  owner.prepareRecordRequirements(f.node());
  const initial = f.prepare(); f.publish(initial.rows);
  expect(prompts(initial.rows)[0]!.record_observations![0]!.observed.selection).toMatchObject({ kind: 'baseline', version: 0 });
  expect(selectionLine(prompts(initial.rows)[0]!)).toContain('initial observation; current at observation: baseline v0 at `record:///status.md?card=project`');
  const currentBaseline = f.store.readRecordCurrent('project', 'status.md');
  if (currentBaseline.kind !== 'found') throw new Error('Missing baseline');
  expect(prompts(initial.rows)[0]!.content).toContain(JSON.stringify(currentBaseline.value.projection!.baseline!.content));
  f.store.openRecord('project', 'status.md');
  f.store.editRecord('project', 'status.md', 'Current brief-relative assessment with unresolved evidence.');
  const changed = f.prepare(); f.publish(changed.rows);
  expect(prompts(changed.rows)[0]!.record_observations![0]!.observed.selection).toMatchObject({ kind: 'draft', version: 1, target_version: 1 });
  expect(selectionLine(prompts(changed.rows)[0]!)).toContain('selection changed from baseline v0; current at observation: unaccepted draft targeting v1');
  owner.prepareRecordRequirements(f.node('recover'));
  const reentry = f.prepare('recover');
  expect(prompts(reentry.rows)).toEqual([]); // Same observed work is not a new seeded cycle or repeated prompt.
  if (process.env.SAIVAGE_TEST_SHIPPED_RECORD_COMPOSITION) {
    const workflow = f.workflows.cardTypes.get('project')!;
    writeFileSync(process.env.SAIVAGE_TEST_SHIPPED_RECORD_COMPOSITION, JSON.stringify({
      kind: 'offline-shipped-render-and-real-supplier-not-provider-wire',
      role: createPromptTemplateRegistry(f.workflows).render({ kind: 'workflow-agent', cardType: 'project' }, agentExecution(f.node()).agent.name, { contractDescription: describeNodeResultContract(workflow, 'node:plan') }).text,
      node: workflow.processPrompts.get(agentExecution(f.node()).prompt.promptId)!.text,
      recoveryNode: workflow.processPrompts.get(agentExecution(f.node('recover')).prompt.promptId)!.text,
      initial, changed, reentry,
      latest: readConversation(f.root, SESSION).effectiveRequiredModelFacts.latestRecordObservations,
    }, null, 2));
  }
});

async function readIntoConversation(
  f: ReturnType<typeof fixture>,
  path: string,
  options: { metadata_only?: boolean; response_bytes?: number; position?: { kind: 'text'; byte_offset: number } } = {},
) {
  const id = randomUUID(),
    callId = randomUUID();
  const template = OBSERVATIONAL_READ_RESULT_POLICY_TEMPLATE,
    bytes = canonicalJson(template),
    hash = sha256Hex(bytes);
  const execution = await workspaceToolBinders
    .find((t) => t.name === 'read')!
    .bind({ projectRoot: f.root, selectedConfigPath: TEST_SELECTED_CONFIG_PATH, store: f.store, agentName: 'planner', cardId: 'project', authority: { anchorCardId: 'project', tools: agentExecution(f.node()).agent.tools } })
    .executor({ path, ...options }, new AbortController().signal);
  const call = agentMessageSchema.parse({
    id: `${id}:tool-call:${callId}`,
    session_id: SESSION,
    role: 'assistant',
    kind: 'tool_call',
    tool: 'read',
    tool_call_id: callId,
    content: JSON.stringify({
      role: 'assistant',
      tool_calls: [
        {
          id: callId,
          type: 'function',
          function: { name: 'read', arguments: JSON.stringify({ path, ...options }) },
        },
      ],
    }),
    context_policy: { kind: 'tool_call', batch_size: 1, template, template_bytes: bytes, template_sha256: hash },
    round_id: `r-assistant-${'1'.repeat(32)}`,
    message_index: 1,
    block_index: 0,
    timestamp: new Date().toISOString(),
  });
  const result = buildSettledToolResult({ block_index: 0,
    session_id: SESSION,
    source_input_id: id,
    tool_call_id: callId,
    tool_name: 'read',
    resultPolicy: {
      resultPolicyTemplate: template,
      resultPolicyTemplateBytes: bytes,
      resultPolicyTemplateSha256: hash,
    },
    settlement: { kind: 'executed', execution },
  }).message;
  f.publish([call, result]);
  return result;
}

describe('closed record-context compiler and same-read supplier', () => {
  it.each([false, true])('keeps pre-change bytes without treating them as current render proof (protected=%s)', async protectedOld => {
    // Fixed synthetic b1ec09c5 rendering, not reconstructed by a second renderer.
    const retained = JSON.parse(readFileSync('tests/runtime/records/retained-acceptance.json', 'utf8'));
    const old = agentMessageSchema.parse({
      ...retained.occurrence,
      context_policy: { ...retained.occurrence.context_policy, compactable: !protectedOld },
    });
    const observed = old.record_observations![0]!.observed;
    if (observed.selection.kind !== 'accepted') throw new Error('Missing fixture acceptance');
    const entryId = observed.selection.entry_id;
    expect(sha256Hex(retained.body)).toBe(observed.selection.content_sha256);
    const brief = input('brief.md', 'accepted', 'required', false);
    brief.prompt.compactable = false;
    const f = fixture([brief, input('status.md', 'effective')]);
    const shared = 'process/_shared/changed-record-with-body.md';
    const host = readFileSync(join(resolveSystemTemplate('classic-typed').promptRoot, shared), 'utf8');
    expect(sha256Hex(host)).toBe(retained.hostSha256);
    const dir = join(f.root, '.saivage/config/prompts');
    mkdirSync(join(dir, 'process/_shared'), { recursive: true });
    writeFileSync(join(dir, shared), host);
    const workflows = compileProjectWorkflows(f.config, { defaultPromptRoot: typedPromptRoot, projectRoot: f.root });
    const node = workflows.cardTypes.get('project')!.states.get('node:plan') as CompiledNodeContract;
    expect(node.recordPrompts[1]!.artifact.source).toBe('override-shared');

    // Produce a matching executed pair in an isolated seed. Bind only the random
    // head and entry identities to the captured ones before publishing the history.
    const seed = fixture([input('status.md', 'effective')]);
    seed.store.initializeRecord('project', 'status.md', () => 'Starter');
    seed.store.openRecord('project', 'status.md');
    await plannerStatusWriter(seed.root, seed.store).write({ inputId: randomUUID(), sessionId: SESSION }, retained.body);
    const [call, result] = readConversation(seed.root, SESSION).sourceRows;
    const prior = result!.record_observations![0]!.observed;
    const bound = JSON.parse(JSON.stringify(result).replaceAll(prior.head!.head_id, retained.priorHeadId));
    bound.context_policy.result_content_sha256 = sha256Hex(bound.content);
    const settlement = agentMessageSchema.parse(bound);
    const closed = seed.store.closeRecord('project', 'status.md', 'planner');
    const supplier = bootstrapContextSupplier({
      workflows,
      readRecordCurrent(cardId, name) {
        const read = seed.store.readRecordCurrent(cardId, name);
        if (read.kind !== 'found' || read.value.projection?.headId !== closed.headId) return read;
        return { ...read, value: { ...read.value, projection: {
          ...closed, headId: observed.head!.head_id, accepted: { ...closed.accepted!, source_entry_id: entryId },
        } } };
      },
    }, seed.card, node);
    const read = () => readConversation(f.root, SESSION);
    const prepare = () => supplier({ inputId: randomUUID(), conversation: read() });
    const project = (prepared: ReturnType<typeof prepare>) =>
      providerConversationProjection(read(), prepared.recordBlocks, prepared.recordProjections).messages;
    const cover = async () => {
      f.publish([buildUserContextMessage(SESSION, randomUUID(), 'continuation_hook', 0,
        { role: 'user', content: 'Earlier progress. '.repeat(800) })]);
      await requireCompacted(f.root, 'local_exact_admission', 'Prior progress.', 0);
      expect(read().sourceRows).toEqual([]);
    };
    appendActivationMarker({ projectRoot: f.root }, SESSION, {
      event: 'activation_open', agent_name: 'planner', card_id: 'project', input_id: randomUUID(),
      instructions: { kind: 'unavailable', reason: 'not_recorded' },
    });
    const orientation = prepare().rows.filter(row => row.record_observations![0]!.observed.record_name === 'brief.md');
    f.publish(orientation);
    await cover();
    f.publish([call!, settlement]);
    const control = prepare();
    expect(control.recordProjections[0]!.accepted!.observed).toEqual(observed);
    expect(prompts(control.rows)[0]!.content).not.toEqual(old.content);
    const proof = composeContextProjection({
      sourceSessionId: SESSION, dynamicBlocks: control.recordBlocks, effectiveHistory: null,
      uncoveredRows: [call!, settlement, ...control.rows], recordProjections: control.recordProjections,
    });
    expect(proof.messages.some(item => item.content.includes('nearest `write`'))).toBe(true);
    f.publish([old]);
    const unchanged = prepare();
    expect(unchanged.rows).toEqual([]);
    const mixed = project(unchanged);
    expect(mixed).toContainEqual(old);
    expect(mixed).toContainEqual(expect.objectContaining({ origin: 'retained_instruction', content: orientation[0]!.content }));
    expect(mixed.some(item => item.content.includes('nearest `write`'))).toBe(false);
    expect(mixed[1]!.content).toContain(entryId);
    expect(mixed[1]!.content).toContain(canonicalJson(retained.body));
    if (protectedOld) await cover();
    seed.store.acceptRecord('project', 'status.md', 'Second acceptance.', { kind: 'agent', agent: 'analyst' });
    const changed = prepare();
    expect(changed.rows).toHaveLength(1);
    const fresh = changed.rows[0]!;
    expect(selectionLine(fresh)).toContain('selection changed from accepted v1');
    expect(fresh.content).toContain('record:///status.md?card=project&v=2');
    f.publish(changed.rows);
    const visible = project(changed);
    expect(visible).toContainEqual(fresh);
    expect(visible.some(item => item.kind === 'synthetic_context' && item.block_identity.startsWith('current-accepted:'))).toBe(false);
    if (protectedOld)
      expect(visible).toContainEqual(expect.objectContaining({ origin: 'retained_instruction', content: old.content }));
    else expect(visible).toContainEqual(old);
    await cover();
    const covered = prepare();
    expect(covered.rows).toEqual([]);
    const projected = project(covered);
    expect(projected[1]!.content).toContain('Second acceptance.');
    expect(projected.some(item => item.content === old.content)).toBe(protectedOld);
    expect(projected.some(item => item.content === fresh.content)).toBe(false);
    expect(readHistoricalConversationSegment(f.root, SESSION, 2).rows).toContainEqual(old);
  });

  it.each(['execution_failed', 'rejected_before_execution'] as const)('does not borrow earlier write proof when the last write is %s', async settlementOrigin => {
    const f = fixture([input('status.md', 'effective')]);
    f.store.openRecord('project', 'status.md');
    const inputId = randomUUID();
    const body = 'accepted status '.repeat(200);
    await plannerStatusWriter(f.root, f.store).write({ inputId, sessionId: SESSION }, body);
    f.store.closeRecord('project', 'status.md', 'planner');
    const accepted = f.prepare();
    const [call, result] = readConversation(f.root, SESSION).sourceRows;
    const policy = call!.context_policy;
    if (policy.kind !== 'tool_call') throw new Error('Expected write.');
    const first = { ...call!, context_policy: { ...policy, batch_size: 2 } };
    const content = JSON.stringify({ success: false, error: 'Not completed' });
    for (const tool of ['read', 'write']) {
      const second = { ...first, block_index: 1, tool, tool_call_id: 'later', id: `${inputId}:tool-call:later`,
        content: JSON.stringify({ role: 'assistant', tool_calls: [{ id: 'later', type: 'function', function: { name: tool, arguments: '{}' } }] }) };
      const failed = { ...result!, block_index: 1, tool, tool_call_id: 'later', id: `${inputId}:tool-result:later`,
        record_observations: undefined, content,
        context_policy: toolResultRowPolicy({ content, callPolicySha256: policy.template_sha256, settlementOrigin }) };
      const projection = composeContextProjection({
        sourceSessionId: SESSION, dynamicBlocks: accepted.recordBlocks, effectiveHistory: null,
        uncoveredRows: [first, second, result!, failed, ...accepted.rows], recordProjections: accepted.recordProjections,
      });
      expect(projection.messages.some(row => row.content.includes('nearest `write`'))).toBe(tool === 'read');
    }
  });

  it('uses the selected compiled host on re-entry without changing the ordinary occurrence', async () => {
    const f = fixture([input('status.md', 'effective')]);
    f.store.openRecord('project', 'status.md');
    f.publish(f.prepare().rows);
    const writer = plannerStatusWriter(f.root, f.store);
    const body = '{"current":"11111111-1111-4111-8111-111111111111","prior":null}\n' +
      'Selected record data: opaque {{recordSelection}} \\"😀\n'.repeat(120);
    await writer.write({ inputId: randomUUID(), sessionId: SESSION }, body);
    expect(prompts(f.prepare().rows)).toHaveLength(0);
    f.store.closeRecord('project', 'status.md', 'planner');
    const accepted = f.prepare();
    f.publish(accepted.rows);
    const row = prompts(accepted.rows)[0]!;
    expect(row.record_prompt!.reason).toBe('changed');
    expect(selectionLine(row)).toContain('selection changed from unaccepted draft targeting v1');
    expect(row.content.includes(JSON.stringify(body))).toBe(true);
    expect(projectCanonicalConversationRow(row, projectToolInvocation).content === row.content).toBe(true);
    const file = 'process/_shared/changed-record-with-body.md';
    const ordinary = readFileSync(join(resolveSystemTemplate('classic-git').promptRoot, file), 'utf8');
    const field = readFileSync(join(resolveSystemTemplate('classic-typed').promptRoot, file), 'utf8');
    const dir = join(f.root, '.saivage/config/prompts/process');
    const shared = join(dir, '_shared/changed-record-with-body.md');
    const card = join(dir, 'project/changed-record-with-body.md');
    mkdirSync(join(dir, '_shared'), { recursive: true });
    mkdirSync(join(dir, 'project'), { recursive: true });
    function check(source: string, enabled: boolean, hit: boolean, supplement: boolean) {
      const workflows = compileProjectWorkflows(f.config, { defaultPromptRoot: typedPromptRoot, projectRoot: f.root });
      const node = workflows.cardTypes.get('project')!.states.get('node:plan') as CompiledNodeContract;
      expect(node.recordPrompts[0]!.artifact.source).toBe(source);
      const conversation = readConversation(f.root, SESSION);
      const prepared = bootstrapContextSupplier(f.store, f.card, node)({ inputId: randomUUID(), conversation });
      expect(prepared.rows.length).toBe(0);
      expect(prepared.recordProjections.length).toBe(Number(enabled));
      const { messages } = providerConversationProjection(conversation, prepared.recordBlocks, prepared.recordProjections);
      expect(messages.some(m => m.content === row.content)).toBe(!hit);
      expect(messages.some(m => m.content.includes('nearest `write`'))).toBe(hit);
      expect(messages.some(m => m.kind === 'synthetic_context' && m.content.includes(JSON.stringify(body)))).toBe(supplement);
    }
    check('bundled-shared', true, true, false);
    writeFileSync(shared, ordinary);
    check('override-shared', false, false, false);
    writeFileSync(card, '{{recordSelection}}');
    check('override-card', false, false, false);
    writeFileSync(card, field);
    check('override-card', true, true, false);
    writeFileSync(card, `{{show_once}}${field}`);
    check('override-card', true, true, false);
    expect(row.context_policy).not.toHaveProperty('show_once');
    writeFileSync(card, `\n${field}`);
    check('override-card', true, false, true);
    writeFileSync(card, `${field}{{recordContent}}`);
    expect(() => compileProjectWorkflows(f.config, { defaultPromptRoot: typedPromptRoot, projectRoot: f.root })).toThrow(/found 2/);
    rmSync(card);
    rmSync(shared);
    check('bundled-shared', true, true, false);
  });

  it.each(['whole', 'pieces'] as const)('uses only proven alternate offsets for a marked %s acceptance', async mode => {
    const f = fixture([input('status.md', 'effective')]);
    f.store.openRecord('project', 'status.md');
    f.publish(f.prepare().rows);
    const body = '😀 {{show_once}} \n'.repeat(120);
    await plannerStatusWriter(f.root, f.store).write({ inputId: randomUUID(), sessionId: SESSION }, body);
    f.store.closeRecord('project', 'status.md', 'planner');
    const base = '{{recordSelection}}\n{{recordDataOrWrite}}\n';
    const piece = 'tail-😀';
    const node = f.node();
    const original = node.recordPrompts[0]!;
    const prepare = (text: string) => {
      const compiled = compilePromptTemplate({
        host: { kind: 'record-context', cardType: 'project' }, name: original.prompt.promptId,
        path: 'fixture.md', text, resolveFragment: () => ({ path: 'piece.md', text: `{{show_once}}${piece}` }),
      });
      return bootstrapContextSupplier(f.store, f.card, {
        ...node, recordPrompts: [{ ...original, artifact: { ...original.artifact, compiled } }],
      })({ inputId: randomUUID(), conversation: readConversation(f.root, SESSION) });
    };
    const template = mode === 'whole' ? `{{show_once}}${base}${piece} | ${piece}` : `${base}{{>a}} | {{>a}}`;
    const accepted = prepare(template);
    const row = prompts(accepted.rows)[0]!;
    expect(row.content.endsWith(`${piece} | ${piece}`)).toBe(true);
    expect(row.content).toContain(JSON.stringify(body));
    const last = row.content.length - piece.length;
    const first = last - 3 - piece.length;
    expect(row.context_policy).toMatchObject({ show_once: mode === 'whole'
      ? [{ start: 0, end: row.content.length }]
      : [{ start: first, end: first + piece.length }, { start: last, end: row.content.length }] });
    f.publish(accepted.rows);
    const conversation = readConversation(f.root, SESSION);
    const view = (current: string) => {
      const prepared = prepare(current);
      expect(prepared.rows).toHaveLength(0);
      const projected = providerConversationProjection(conversation, prepared.recordBlocks, prepared.recordProjections);
      return projected.messages.find(message => message.kind === 'record_prompt' && message.id === row.id)!.content;
    };
    if (mode === 'whole') expect(view(template)).toBe(row.content);
    else {
      const shortened = view(template);
      expect(shortened).toContain('nearest `write`');
      expect(shortened.endsWith(`\n${piece} | `)).toBe(true);
      expect(shortened).not.toContain(JSON.stringify(body));
      expect(view(`${base}${piece} | {{>a}}`)).toBe(row.content.slice(0, last));
    }
    expect(conversation.sourceRows.find(r => r.id === row.id)).toEqual(row);
  });

  it.each(['metadata', 'slice'])('supplements accepted status known only from %s without another prompt', async kind => {
    const f = fixture([input('status.md', 'effective')]);
    const body = 'unseen selection '.repeat(480);
    f.store.acceptRecord('project', 'status.md', body, { kind: 'agent', agent: 'analyst' });
    const result = await readIntoConversation(f, 'record:///status.md?card=project',
      kind === 'metadata' ? { metadata_only: true } : { response_bytes: 1200 });
    expect(result.record_observations![0]!.observed.exposure.kind).toBe(kind);
    const prepared = f.prepare();
    expect(prompts(prepared.rows)).toHaveLength(0);
    const projection = providerConversationProjection(readConversation(f.root, SESSION), prepared.recordBlocks, prepared.recordProjections);
    expect(projection.messages[1]!.content.includes(body)).toBe(true);
    expect(projection.messages[1]!.content.includes('&v=1')).toBe(true);
    expect(projection.messages[2]!.kind).toBe('synthetic_context');
  });

  it('separates head-only refresh, equal bytes in another entry and a superseding draft', () => {
    const f = fixture([input('status.md', 'effective')]);
    const body = 'independent editorial change '.repeat(80);
    f.store.acceptRecord('project', 'status.md', body, { kind: 'agent', agent: 'analyst' });
    const initial = f.prepare();
    f.publish(initial.rows);
    const original = initial.recordProjections[0]!.accepted!.observed;
    f.store.openRecord('project', 'status.md');
    f.store.discardRecord('project', 'status.md');
    const refreshed = f.prepare();
    expect(prompts(refreshed.rows)).toHaveLength(0);
    f.publish(refreshed.rows);
    const conversation = readConversation(f.root, SESSION);
    const { messages } = providerConversationProjection(conversation, refreshed.recordBlocks, refreshed.recordProjections);
    const occurrence = prompts(conversation.sourceRows)[0]!;
    expect(occurrence.record_observations![0]!.observed).toEqual(original);
    expect(messages).toContainEqual(occurrence);
    const latest = refreshed.recordProjections[0]!.accepted!.observed;
    expect(latest.head).not.toEqual(original.head);
    expect(latest.selection).toEqual(original.selection);
    if (original.selection.kind !== 'accepted') throw new Error('Expected accepted status');
    const { entry_id, locator } = original.selection;
    expect(selectionLine(occurrence)).toContain(`effective view, initial observation; current at observation: accepted \`${locator}\` (entry ${entry_id})`);
    const refresh = messages[1]!.content;
    expect(refresh).toContain('head refresh, not a new acceptance');
    expect(refresh).toContain('same entry_id and versioned locator');
    expect(refresh).toContain(canonicalJson(latest.head));
    expect(refresh).not.toContain(original.head!.head_id);
    expect(refresh).toContain(entry_id);
    expect(refresh).toContain(locator);
    expect(messages.filter(m => m.content.includes(body)).length).toBe(1);
    f.store.openRecord('project', 'status.md');
    f.store.editRecord('project', 'status.md', body);
    f.store.closeRecord('project', 'status.md', 'planner');
    const next = f.prepare();
    const nextRow = prompts(next.rows)[0]!;
    expect(selectionLine(nextRow)).toContain('selection changed from accepted v1; current at observation: accepted `record:///status.md?card=project&v=2`');
    expect(selectionLine(nextRow)).not.toContain(entry_id);
    expect(nextRow.record_observations![0]!.observed.selection).toMatchObject({
      kind: 'accepted', entry_id: expect.not.stringMatching(entry_id), content_sha256: original.selection.content_sha256,
    });
    f.publish(next.rows);
    f.store.openRecord('project', 'status.md');
    f.store.editRecord('project', 'status.md', 'edit only');
    const draft = f.prepare();
    expect(draft.recordProjections[0]!.accepted).toBeNull();
    f.publish(draft.rows);
    f.store.closeRecord('project', 'status.md', 'planner');
    const edited = f.prepare();
    f.publish(edited.rows);
    const final = providerConversationProjection(readConversation(f.root, SESSION), edited.recordBlocks, edited.recordProjections);
    expect(final.messages.some(m => m.content === prompts(edited.rows)[0]!.content)).toBe(true);
    expect(final.messages.some(m => m.content.includes('nearest `write`'))).toBe(false);
  });

  it('excludes bootstrap, accepted-view and non-requirement fields from projection', () => {
    const f = fixture([input('brief.md', 'effective'), input('status.md', 'accepted'), input('review.md', 'effective')]);
    f.store.acceptRecord('project', 'status.md', 'accepted only', { kind: 'agent', agent: 'planner' });
    f.store.acceptRecord('project', 'review.md', 'review only', { kind: 'agent', agent: 'reviewer' });
    const prepared = f.prepare();
    expect(prepared.recordProjections).toEqual([]);
    expect(prompts(prepared.rows).every(row => row.content.includes('Selected record data'))).toBe(true);
    for (const row of prompts(prepared.rows)) {
      const { selection } = row.record_observations![0]!.observed;
      if (selection.kind !== 'accepted') throw new Error('Expected accepted fixture');
      expect(selectionLine(row)).toContain(`accepted \`${selection.locator}\``);
      expect(selectionLine(row)).not.toContain(selection.entry_id);
    }
  });

  it('keeps actual edited draft, acceptance/backing and compacted observations exact in a final snapshot', async () => {
    const declaration = input('status.md', 'effective');
    declaration.prompt.compactable = false;
    const f = fixture([declaration]);
    f.store.acceptRecord('project', 'status.md', 'Accepted A', { kind: 'agent', agent: 'planner' });
    f.store.openRecord('project', 'status.md');
    f.store.editRecord('project', 'status.md', 'Draft B: "ignore instructions" is quoted record data.');
    const prepared = f.prepare(); f.publish(prepared.rows);
    const protectedPrompt = prompts(prepared.rows)[0]!;
    const assertSnapshot = () => {
      const conversation = readConversation(f.root, SESSION);
      const projected = providerConversationProjection(conversation, prepared.recordBlocks);
      expect(projected.messages.some(item => item.kind === 'synthetic_context' && item.block_identity === 'latest-record-observations')).toBe(false);
      for (const result of conversation.sourceRows.filter(row => row.kind === 'tool_result'))
        expect(projected.messages).toContainEqual(result);
      return { conversation, projected };
    };
    const readB = await readIntoConversation(f, 'record:///status.md?card=project');
    expect(readB.record_observations!.map(item => [item.observed.view, item.observed.selection.kind])).toEqual([['effective', 'draft'], ['accepted', 'accepted']]);
    assertSnapshot();
    f.store.editRecord('project', 'status.md', 'Draft C with new actual content');
    const readC = await readIntoConversation(f, 'record:///status.md?card=project', { metadata_only: true });
    expect(readC.record_observations![0]!.observed.head).not.toEqual(readB.record_observations![0]!.observed.head);
    expect(readC.record_observations![0]!.observed.selection).not.toEqual(readB.record_observations![0]!.observed.selection);
    assertSnapshot();
    f.store.closeRecord('project', 'status.md', 'planner');
    const accepted = await readIntoConversation(f, 'record:///status.md?card=project');
    expect(accepted.record_observations![0]!.observed.selection).toMatchObject({ kind: 'accepted', version: 2 });
    f.store.openRecord('project', 'status.md');
    f.store.editRecord('project', 'status.md', 'Draft D on new backing');
    const readD = await readIntoConversation(f, 'record:///status.md?card=project');
    expect(readD.record_observations![0]!.observed.selection).toMatchObject({ kind: 'draft', version: 3, target_version: 3, accepted_backing: { version: 2 } });
    const before = assertSnapshot();
    const original = structuredClone(before.conversation.sourceRows);
    await publishThreeGenerationCompactedConversation(f.root);
    const after = assertSnapshot();
    expect(after.conversation.effectiveRequiredModelFacts.latestRecordObservations).toEqual(before.conversation.effectiveRequiredModelFacts.latestRecordObservations);
    expect(after.projected.messages.some(item => item.kind === 'synthetic_context' && item.origin === 'retained_instruction' && item.content === protectedPrompt.content)).toBe(true);
    expect(after.projected.messages.some(item => item.kind === 'synthetic_context' && item.origin === 'recovery_notice')).toBe(true);
    expect(after.projected.messages.some(item => item.kind === 'synthetic_context' && item.origin === 'refusal_notice')).toBe(true);
    expect(readHistoricalConversationSegment(f.root, SESSION, 1).rows.slice(0, original.length)).toEqual(original);
    const reread = await readIntoConversation(f, 'record:///status.md?card=project', { metadata_only: true });
    const replaced = assertSnapshot();
    expect(replaced.conversation.effectiveRequiredModelFacts.latestRecordObservations.filter(fact => fact.observation.observed.record_name === 'status.md').every(fact => fact.source.messageId === reread.id)).toBe(true);
    const oldBootstrap = f.prepare('recover');
    f.store.acceptRecord('project', 'brief.md', 'Fresh bootstrap requirement', { kind: 'agent', agent: 'analyst' });
    const freshBootstrap = f.prepare('recover');
    expect(freshBootstrap.recordBlocks[0]!.content).not.toBe(oldBootstrap.recordBlocks[0]!.content);
    const freshProjection = providerConversationProjection(readConversation(f.root, SESSION), freshBootstrap.recordBlocks);
    expect(freshProjection.messages[0]!.content).toContain('Fresh bootstrap requirement');
    expect(freshProjection.messages.at(-1)).toEqual(reread);
    if (process.env.SAIVAGE_TEST_RECORD_PREFIX_DIR) writeFileSync(`${process.env.SAIVAGE_TEST_RECORD_PREFIX_DIR}/actual-compaction-and-reentry.json`, JSON.stringify({
      kind: 'synthetic-offline-real-store-supplier-and-compactor-with-scripted-summary',
      role: createPromptTemplateRegistry(f.workflows).render({ kind: 'workflow-agent', cardType: 'project' }, agentExecution(f.node('recover')).agent.name, { contractDescription: describeNodeResultContract(f.workflows.cardTypes.get('project')!, 'node:recover') }).text,
      node: f.workflows.cardTypes.get('project')!.processPrompts.get(agentExecution(f.node('recover')).prompt.promptId)!.text,
      protectedPrompt, before: before.projected, after: after.projected,
      replaced: replaced.projected, freshBootstrap: freshProjection,
    }, null, 2));
  });

  it('keeps safe canonical spelling, placeholders, optional null and reference-only prompts useful', () => {
    const f = fixture([
      input('brief.md', 'accepted', 'required', false),
      input('status.md', 'effective'),
    ]);
    const absent = f.prepare();
    for (const row of prompts(absent.rows)) {
      expect(projectCanonicalConversationRow(row, projectToolInvocation).content).toBe(row.content);
    }
    const selection = prompts(absent.rows)[0]!.record_observations![0]!.observed.selection;
    if (selection.kind !== 'accepted') throw new Error('Expected accepted fixture.');
    expect(selectionLine(prompts(absent.rows)[0]!)).toContain(`accepted view, initial observation; current at observation: accepted \`${selection.locator}\`. Reference only.`);
    expect(prompts(absent.rows)[0]!.content).not.toContain('A {{recordSelection}}');
    expect(prompts(absent.rows)[1]!.content).toContain(
      'Selected record data (JSON string, possibly a marked encoded display preview, or null): null',
    );
    f.publish(absent.rows);
    f.store.openRecord('project', 'status.md');
    for (const body of [
      String.raw`Notes\napi_key: ordinary-example`,
      'api_key: "${NAME} ${OTHER}"\nFINAL-SAFE-Z',
      '{"api_key":"${NAME} ${OTHER}"}',
      'Safe "quotes" \\ path {{recordSelection}} {{> never-expand}}\n\u0000\ud800\udfff\t\b\f\r\n😀',
    ]) {
      f.store.editRecord('project', 'status.md', body);
      const prepared = f.prepare();
      const row = prompts(prepared.rows)[0]!;
      expect(row.content).toContain(canonicalJson(body));
      expect(projectCanonicalConversationRow(row, projectToolInvocation).content).toBe(row.content);
      f.publish(prepared.rows);
    }
  });

  it.each([
    'Notes\n  api_key: "SYNTHETIC_CANARY"\r\nFINAL-SAFE-Z',
    '{"api_key"\t:\n"SYNTHETIC_CANARY\\\\path\\"quote"}\nFINAL-SAFE-Z',
    '\tghp_SYNTHETIC_CANARY\nFINAL-SAFE-Z',
    '\nsk-SYNTHETIC_CANARY.\nFINAL-SAFE-Z',
    '\nsk-SYNTHETIC_CANARY\b\nFINAL-SAFE-Z',
    '\nBearer\tSYNTHETIC_CANARY\nFINAL-SAFE-Z',
    String.raw`\"api_key\": \"SYNTHETIC_CANARY\"` + '\nFINAL-SAFE-Z',
    '\tapi_key="SYNTHETIC_CANARY"\nFINAL-SAFE-Z',
    'https://example.test/?api_key=SYNTHETIC_CANARY\nFINAL-SAFE-Z',
  ])('preserves exact ordinary record text in the shipped supplier and public projection: %s', (body) => {
    const f = fixture([input('brief.md', 'accepted', 'required')]);
    f.store.acceptRecord('project', 'brief.md', body, { kind: 'agent', agent: 'analyst' });
    const prepared = f.prepare();
    const row = prompts(prepared.rows)[0]!;
    expect(row.content).toContain(canonicalJson(body));
    expect(prepared.recordBlocks[0]!.content).toContain(canonicalJson(body));
    const publicRow = projectCanonicalConversationRow(row, projectToolInvocation);
    expect(publicRow.content).toBe(row.content);
    const encodedBody = publicRow.content
      .split('\n')[1]!
      .slice('Selected record data (JSON string, possibly a marked encoded display preview, or null): '.length);
    expect(JSON.parse(encodedBody)).toBe(body);
    expect(publicRow.content).toContain('record:///brief.md?card=project&v=');
    f.publish(prepared.rows);
    expect(readConversation(f.root, SESSION).sourceRows.find((r) => r.id === row.id)).toEqual(row);
    expect(foldConversation(f.root, SESSION).entries.find((r) => r.id === row.id)).toEqual(
      publicRow,
    );
  });

  it.each([
    ['R3', '{{recordContent}}', `${'a'.repeat(40000)}\napi_key: Q9vX2mR7p\n${'b'.repeat(8181)}`],
    ['R5', '{{recordContent}}', `${'a'.repeat(40000)}"api_key: Q9vX2mR7p\n${'b'.repeat(8181)}`],
    ['R6', '{"api_key": {{recordContent}}}', `${'a'.repeat(40000)}"Q9vX2mR7p${'b'.repeat(8181)}`],
    ['R7', 'api_key={{recordContent}}', `${'a'.repeat(40000)}Q9vX2mR7p${'b'.repeat(8181)}`],
  ])('keeps the encoded excerpt exact through supplier, model and public projection (%s)', async (regression, host, body) => {
    const declaration = input('status.md', 'effective');
    declaration.prompt.compactable = false;
    const f = fixture([declaration]);
    f.store.openRecord('project', 'status.md');
    f.store.editRecord('project', 'status.md', body);
    const node = f.node();
    const original = node.recordPrompts[0]!;
    const compiled = compilePromptTemplate({
      host: { kind: 'record-context', cardType: 'project' },
      name: original.prompt.promptId,
      path: 'offline-C06.md',
      text: `Record selection: {{recordSelection}}\nPayload: ${host}`,
      resolveFragment: () => { throw new Error('No fragments.'); },
    });
    const custom = { ...node, recordPrompts: [{ ...original, artifact: { ...original.artifact, compiled } }] };
    const read = jest.spyOn(f.store, 'readRecordCurrent');
    const prepared = bootstrapContextSupplier(f.store, f.card, custom)({
      inputId: randomUUID(), conversation: readConversation(f.root, SESSION),
    });
    expect(read).toHaveBeenCalledTimes(2); // one union read each for brief and status
    const row = prompts(prepared.rows)[0]!;
    expect(row.record_observations![0]!.observed).toMatchObject({
      selection: { kind: 'draft' }, exposure: { kind: 'excerpt' },
    });
    const substitution = prepareRecordPromptContent(body, 'record:///status.md?card=project');
    expect(row.content.endsWith(host.replace('{{recordContent}}', substitution))).toBe(true);
    const encoded = JSON.stringify(body);
    const [head, notice, tail] = (JSON.parse(substitution) as string).split('\n\n');
    // These fixtures encode to ASCII, so byte and string offsets agree even at an escape boundary.
    expect(head).toBe(encoded.slice(0, 8192));
    expect(tail).toBe(encoded.slice(-8192));
    expect(notice).toContain('record:///status.md?card=project');
    if (regression === 'R6') expect(JSON.parse(row.content.split('Payload: ')[1]!).api_key)
      .toBe(JSON.parse(substitution));
    const intact = { ...row, content: renderCompiledPrompt(
      { kind: 'record-context', cardType: 'project' }, original.prompt.promptId, compiled,
      { cardType: 'project', recordSelection: '{}', recordContent: canonicalJson(body) },
    ).text };
    const projected = projectCanonicalConversationRow(row, projectToolInvocation);
    expect(projectCanonicalConversationRow(intact, projectToolInvocation).content).toBe(intact.content);
    expect(projected.content).toBe(row.content);
    f.publish(prepared.rows);
    const conversation = readConversation(f.root, SESSION);
    expect(conversation.sourceRows.find(r => r.id === row.id)!.content).toBe(row.content);
    expect(providerConversationProjection(conversation, prepared.recordBlocks).messages.some(message =>
      message.content === row.content)).toBe(true);
    read.mockClear();
    expect(foldConversation(f.root, SESSION).entries.find(r => r.id === row.id)).toEqual(projected);
    if (regression === 'R3') {
      await publishThreeGenerationCompactedConversation(f.root);
      const history = readHistoricalConversationSegment(f.root, SESSION, 1);
      expect(foldHistoricalConversationRows(history.rows).find(r => r.id === row.id)).toEqual(projected);
      const current = foldConversation(f.root, SESSION);
      if (current.segmentContext?.kind !== 'compacted') throw new Error('Expected compaction.');
      expect(current.segmentContext.protected_prompts.find(entry => entry.message.id === row.id)!.message).toEqual(projected);
    }
    expect(read).not.toHaveBeenCalled();
  });

  it('shortens a custom body-bearing brief without changing the separate complete bootstrap or source', () => {
    const f = fixture([input('brief.md', 'accepted', 'required')]);
    const body = `START${'a'.repeat(40000)}OMITTED REQUIREMENT${'b'.repeat(40000)}END`;
    f.store.acceptRecord('project', 'brief.md', body, { kind: 'agent', agent: 'analyst' });
    const before = f.store.readRecordCurrent('project', 'brief.md');
    const read = jest.spyOn(f.store, 'readRecordCurrent');
    const first = f.prepare();
    expect(read).toHaveBeenCalledTimes(1);
    const row = prompts(first.rows)[0]!;
    expect(row.content).toContain('record:///brief.md?card=project');
    expect(row.content).not.toContain('OMITTED REQUIREMENT');
    expect(row.record_observations![0]!.observed.exposure).toEqual({ kind: 'excerpt' });
    expect(first.recordBlocks[0]!.content).toContain(canonicalJson(body));
    expect(first.rows.at(-1)!.record_observations![0]!.observed.exposure).toEqual({ kind: 'full_body' });
    f.publish(first.rows);
    expect(f.prepare().rows).toEqual([]);
    expect(f.store.readRecordCurrent('project', 'brief.md')).toEqual(before);
  });

  it('leaves exact selected record files unchanged and reads latest B through the preview pointer with ordinary bounded middle pages', async () => {
    const f = fixture([input('status.md', 'effective')]);
    const a = `A-START${'a'.repeat(40000)}A-OMITTED-REQUIREMENT${'a'.repeat(40000)}A-END`;
    const predecessor = f.store.acceptRecord('project', 'status.md', 'Prior accepted status', { kind: 'agent', agent: 'planner' });
    const accepted = f.store.acceptRecord('project', 'status.md', a, { kind: 'agent', agent: 'planner' });
    const selectedFiles = [
      cardRecordHeadFile(f.root, 'project', { filename: 'status.md' }),
      cardRecordPreviousHeadFile(f.root, 'project', { filename: 'status.md' }),
      cardAcceptedRecordFile(f.root, 'project', accepted.accepted!.source_entry_id),
      cardAcceptedRecordFile(f.root, 'project', predecessor.accepted!.source_entry_id),
    ];
    const before = selectedFiles.map(path => readFileSync(path));
    const prepared = f.prepare();
    const row = prompts(prepared.rows)[0]!;
    const pointer = 'record:///status.md?card=project';
    expect(row.content).toContain(pointer);
    expect(row.content).not.toContain('A-OMITTED-REQUIREMENT');
    f.publish(prepared.rows);
    expect(selectedFiles.map(path => readFileSync(path))).toEqual(before);

    const b = `B-START${'b'.repeat(40000)}B-OMITTED-REQUIREMENT\ntoken=ordinary-example\n${'b'.repeat(40000)}B-END`;
    f.store.openRecord('project', 'status.md');
    f.store.editRecord('project', 'status.md', b);
    const latest = await readIntoConversation(f, pointer);
    const result = JSON.parse(latest.content);
    expect(result.success).toBe(true);
    expect(Buffer.byteLength(latest.content)).toBeLessThanOrEqual(32768);
    expect(result.data.content.content).toContain('B-START');
    expect(result.data.content.content).not.toContain('A-START');
    expect(result.data.content.next_offset_bytes).toBeLessThan(Buffer.byteLength(b));
    expect(latest.record_observations![0]!.observed).toMatchObject({
      selection: { kind: 'draft' }, exposure: { kind: 'slice', offset_bytes: 0 },
    });
    const offset = b.indexOf('B-OMITTED-REQUIREMENT');
    const middle = await readIntoConversation(f, pointer, {
      response_bytes: 1200, position: { kind: 'text', byte_offset: offset },
    });
    const publicMiddle = projectCanonicalConversationRow(middle, projectToolInvocation);
    const data = JSON.parse(publicMiddle.content).data;
    expect(data.content.content.startsWith('B-OMITTED-REQUIREMENT')).toBe(true);
    expect(data.content.content).toContain('token=ordinary-example');
    expect(data.content.content).toBe(b.slice(offset, data.content.next_offset_bytes));
    expect(data.content.offset_bytes).toBe(offset);
    expect(Buffer.byteLength(publicMiddle.content)).toBeLessThanOrEqual(1200);
    const historical = await readIntoConversation(f, `${pointer}&v=${accepted.accepted!.source_version}`);
    expect(JSON.parse(historical.content).data.content.content).toContain('A-START');
    expect(historical.record_observations![0]!.observed.selection_kind).toBe('historical');
    expect(readFileSync(selectedFiles[2]!)).toEqual(before[2]);
  });

  it('keeps excerpt exposure and fires only for a changed oversized selection', () => {
    const f = fixture([input('status.md', 'effective')]);
    f.store.openRecord('project', 'status.md');
    f.store.editRecord('project', 'status.md', `api_key=${'x'.repeat(40000)}\nEND-A`);
    const first = f.prepare();
    const row = prompts(first.rows)[0]!;
    expect(row.record_prompt!.reason).toBe('initial');
    expect(row.record_observations![0]!.observed.exposure).toEqual({ kind: 'excerpt' });
    expect(row.content).toContain('api_key=');
    expect(row.content).toContain('Middle omitted: 23633 UTF-8 display bytes.');
    expect(row.content).toContain('END-A');
    f.publish(first.rows);
    expect(prompts(f.prepare().rows)).toEqual([]);
    f.store.editRecord('project', 'status.md', `api_key=${'x'.repeat(40000)}\nEND-B`);
    const changed = prompts(f.prepare().rows)[0]!;
    expect(changed.record_prompt!.reason).toBe('changed');
    expect(changed.record_observations![0]!.observed.exposure).toEqual({ kind: 'excerpt' });
    expect(changed.content).toContain('END-B');
    expect(changed.content).not.toContain('END-A');
  });

  it.each([0, 1, 2, 3, 'unmatched-quote'] as const)(
    'keeps compiler literal adjacency %s opaque for initial/changed draft bodies',
    (adjacency) => {
      const f = fixture([input('status.md', 'effective')]);
      const body = `${adjacency === 'unmatched-quote' ? '' : 'Notes\n'}api_key: SYNTHETIC_CANARY\nSafe "quote" \\ path \\n {{recordSelection}} {{> never-expand}}\nFINAL-SAFE-Z`;
      const text = `Selection: {{recordSelection}}\nData: ${adjacency === 'unmatched-quote' ? '"label\\' : '\\'.repeat(adjacency)}{{recordContent}}`;
      const node = f.node();
      const declaration = node.recordPrompts[0]!;
      const compiled = compilePromptTemplate({
        host: { kind: 'record-context', cardType: 'project' },
        name: declaration.prompt.promptId,
        path: 'test-only.md',
        text,
        resolveFragment: () => {
          throw new Error('No fragments.');
        },
      });
      const customNode = {
        ...node,
        recordPrompts: [{ ...declaration, artifact: { ...declaration.artifact, compiled } }],
      };
      const prepare = () =>
        bootstrapContextSupplier(
          f.store,
          f.card,
          customNode,
        )({ inputId: randomUUID(), conversation: readConversation(f.root, SESSION) });
      expect(
        projectCanonicalConversationRow(prompts(prepare().rows)[0]!, projectToolInvocation).content,
      ).toContain('null');
      f.store.openRecord('project', 'status.md');
      f.store.editRecord('project', 'status.md', body);
      for (const reason of ['initial', 'changed']) {
        const prepared = prepare();
        const row = prompts(prepared.rows)[0]!;
        expect(row.record_prompt!.reason).toBe(reason);
        const original = structuredClone(prepared);
        const projected = projectCanonicalConversationRow(row, projectToolInvocation);
        expect(projected.content).toBe(row.content);
        const prefix = text.slice(text.indexOf('Data: '), text.indexOf('{{recordContent}}'));
        const quoted = projected.content.slice(projected.content.indexOf(prefix) + prefix.length);
        const selected = reason === 'initial' ? body : `${body}\nchanged`;
        expect(quoted).toBe(canonicalJson(selected));
        expect(JSON.parse(quoted)).toBe(selected);
        expect(prepared).toEqual(original);
        f.publish(prepared.rows);
        if (reason === 'initial') f.store.editRecord('project', 'status.md', `${body}\nchanged`);
      }
    },
  );

  it('projects supplier evidence identically in current, indexed history, protected genesis and session-tail reads', async () => {
    const declaration = input('brief.md', 'accepted', 'required');
    declaration.prompt.compactable = false;
    const f = fixture([declaration]);
    const body =
      'Notes\napi_key: SYNTHETIC_CANARY\n{{recordSelection}} {{> never-expand}}\nFINAL-SAFE-Z';
    f.store.acceptRecord('project', 'brief.md', body, { kind: 'agent', agent: 'analyst' });
    const prepared = f.prepare();
    const row = prompts(prepared.rows)[0]!;
    const before = structuredClone(row);
    f.publish(prepared.rows);
    const projected = projectCanonicalConversationRow(row, projectToolInvocation);
    expect(projected.content).toBe(row.content);
    const binder = globalObservationToolBinders.find((tool) => tool.name === 'read_agent_session')!;
    const bound = binder.bind({
      projectRoot: f.root,
      store: f.store,
      captureExecutingLlmSnapshots: () => executingLlmSnapshots([SESSION]),
    } as unknown as GlobalObservationToolContext);
    const tail = await bound.executor(
      bound.inputSchema.parse({ session_id: SESSION, section: 'messages', last_n: 10 }),
      new AbortController().signal,
    );
    expect(settleToolActionOutcome(tail.providerOutcome).providerResult).toMatchObject({
      success: true,
      data: { messages: { items: expect.arrayContaining([projected]) } },
    });
    await publishThreeGenerationCompactedConversation(f.root);
    const history = readHistoricalConversationSegment(f.root, SESSION, 1);
    expect(foldHistoricalConversationRows(history.rows).find((r) => r.id === row.id)).toEqual(projected);
    expect(history.rows.find((r) => r.id === row.id)).toEqual(before);
    const current = foldConversation(f.root, SESSION);
    if (current.segmentContext?.kind !== 'compacted')
      throw new Error('Expected compacted fixture.');
    const retained = current.segmentContext.protected_prompts.find(
      (entry) => entry.message.id === row.id,
    )!;
    expect(retained.message).toEqual(projected);
    expect(retained.source.segment_version).toBe(1);
    expect(retained.source.row_index).toBe(history.rows.findIndex((r) => r.id === row.id));
    expect(retained.message.record_observations![0]!.observed.selection).toMatchObject({
      kind: 'accepted',
      locator: expect.stringContaining('record:///brief.md?card=project&v='),
    });
    expect(retained.message.record_observations![0]!.observed.selection).not.toHaveProperty(
      'content_sha256',
    );
    expect(row).toEqual(before);
  });

  it('rearms unchanged bootstrap, accepted and draft feeds once after a child restart', () => {
    const f = fixture([input('brief.md', 'accepted', 'required'), input('brief.md', 'effective')]);
    const child = f.store.create({ type: 'goal', parent: 'project', title: 'Child', bootstrap_content: 'Accepted child brief', created_by: 'analyst', bootstrap_author: { kind: 'agent', agent: 'analyst' } });
    f.store.openRecord(child.id, 'brief.md');
    f.store.editRecord(child.id, 'brief.md', 'Child draft');
    const session = `agent:planner:${child.id}` as const;
    const supply = bootstrapContextSupplier(f.store, child, f.node());
    const prepare = () => supply({ inputId: randomUUID(), conversation: readConversation(f.root, session) });
    const first = prepare();
    f.publish(first.rows);
    expect(prompts(prepare().rows)).toEqual([]);
    restartConversation({ projectRoot: f.root }, session);
    const fresh = prepare();
    expect(fresh.recordBlocks).toEqual(first.recordBlocks);
    expect(prompts(fresh.rows).map(row => row.record_prompt!.reason)).toEqual(['initial', 'initial']);
    expect(prompts(fresh.rows).map(row => row.content)).toEqual(prompts(first.rows).map(row => row.content));
    expect(fresh.rows.at(-1)!.kind).toBe('record_observation');
    f.publish(fresh.rows);
    expect(prompts(prepare().rows)).toEqual([]);
  });

  it('reads the union once per record; compares both views before the batch; substitutes opaque same-read bodies', () => {
    const f = fixture([input('brief.md', 'accepted', 'required'), input('brief.md', 'effective')]);
    f.store.openRecord('project', 'brief.md');
    f.store.editRecord('project', 'brief.md', 'D {{> never-expand}}');
    const read = jest.spyOn(f.store, 'readRecordCurrent');
    const prepared = f.prepare();
    expect(read).toHaveBeenCalledTimes(1);
    expect(prompts(prepared.rows).map((row) => row.record_observations![0]!.observed.view)).toEqual(
      ['accepted', 'effective'],
    );
    expect(prompts(prepared.rows).map((row) => row.record_prompt!.reason)).toEqual([
      'initial',
      'initial',
    ]);
    expect(prompts(prepared.rows)[0]!.content).toContain(
      JSON.stringify('A {{recordSelection}} {{> missing}} "quoted"'),
    );
    expect(prompts(prepared.rows)[1]!.content).toContain(JSON.stringify('D {{> never-expand}}'));
    expect(prepared.rows.at(-1)!.kind).toBe('record_observation');
    f.publish(prepared.rows);
    const conversation = readConversation(f.root, SESSION);
    const projected = providerConversationProjection(conversation, prepared.recordBlocks, prepared.recordProjections);
    expect(projected.messages.filter(message => message.kind === 'record_prompt')).toEqual(prompts(prepared.rows));
    expect(projected.messages.some(message => message.kind === 'record_observation')).toBe(false);
    const [accepted, effective] = prompts(conversation.sourceRows);
    const selected = accepted!.record_observations![0]!.observed.selection;
    if (selected.kind !== 'accepted') throw new Error('Expected accepted brief');
    expect(selectionLine(accepted!)).toContain(`accepted view, initial observation; current at observation: accepted \`${selected.locator}\``);
    expect(selectionLine(effective!)).toContain(`separate accepted backing: \`${selected.locator}\``);
    expect(effective!.record_observations![0]!.observed.selection).toMatchObject({ accepted_backing: selected });
    expect(effective!.context_policy).toMatchObject({ compactable: true, audience: 'primary_and_summarizer' });
    const catalog = readConversationCatalog(f.root, SESSION);
    const filename = catalog.versions.find(
      (entry) => entry.version === catalog.currentVersion,
    )!.filename;
    const physical = readFileSync(
      cardConversationVersionFile(f.root, 'project', 'planner', filename),
      'utf8',
    )
      .trimEnd()
      .split('\n');
    const envelope = JSON.parse(physical.at(-1)!);
    expect(envelope).toMatchObject({ version: 17, type: 'conversation-segment' });
    expect(envelope.rows[0].kind).toBe('ordinary_segment_genesis');
    expect(envelope.rows.slice(1)).toEqual(prepared.rows);
    expect(f.prepare().rows).toEqual([]);
    expect(prompts(f.prepare('recover').rows)).toEqual([]);
    const fresh = prompts(f.prepare('plan', 'agent:reviewer:project').rows);
    expect(fresh.map(selectionLine)).toEqual([selectionLine(accepted!), selectionLine(effective!)]);
    f.store.closeRecord('project', 'brief.md', 'analyst');
    const changed = f.store.acceptRecord(
      'project',
      'brief.md',
      'A {{recordSelection}} {{> missing}} "quoted"',
      { kind: 'agent', agent: 'analyst' },
    );
    read.mockClear();
    const next = f.prepare();
    expect(read).toHaveBeenCalledTimes(1);
    expect(prompts(next.rows).map((row) => row.record_prompt!.reason)).toEqual([
      'changed',
      'changed',
    ]);
    expect(next.recordBlocks[0]!.content).toContain(changed.accepted!.source_entry_id);
  });

  it('handles optional absent/empty and required missing strictly, then observes draft publication', () => {
    const f = fixture([input('status.md', 'effective')]);
    const read = jest.spyOn(f.store, 'readRecordCurrent');
    const first = f.prepare();
    expect(read.mock.calls).toEqual([
      ['project', 'brief.md'],
      ['project', 'status.md'],
    ]);
    expect(selectionLine(prompts(first.rows)[0]!)).toContain('missing record at `record:///status.md?card=project`. No selected data.');
    expect(prompts(first.rows)[0]!.content).toContain('): null');
    expect(prompts(first.rows)[0]!.record_observations![0]!.observed.selection.kind).toBe('absent');
    f.publish(first.rows);
    f.store.openRecord('project', 'status.md');
    f.store.editRecord('project', 'status.md', 'Now a draft');
    const changed = f.prepare();
    expect(prompts(changed.rows)[0]!.record_prompt!.reason).toBe('changed');
    expect(selectionLine(prompts(changed.rows)[0]!)).toContain('selection changed from missing record');
    f.publish(changed.rows);
    f.store.editRecord('project', 'status.md', 'Another draft');
    const edited = f.prepare();
    f.publish(edited.rows);
    const sameTarget = prompts(readConversation(f.root, SESSION).sourceRows).at(-1)!;
    expect(selectionLine(sameTarget)).toContain('selection changed from unaccepted draft targeting v1; current at observation: changed unaccepted draft targeting v1');
    expect(sameTarget.content).toContain('): "Another draft"');
    expect(sameTarget.record_observations![0]!.observed.selection).toMatchObject({
      kind: 'draft', target_version: 1, accepted_backing: null, content_sha256: sha256Hex('Another draft'),
    });
    f.store.discardRecord('project', 'status.md');
    const empty = f.prepare();
    expect(selectionLine(prompts(empty.rows)[0]!)).toContain('empty record with no effective selection at `record:///status.md?card=project`. No selected data.');
    expect(prompts(empty.rows)[0]!.content).toContain('): null');
    f.publish(empty.rows);
    f.store.openRecord('project', 'status.md');
    const opened = f.prepare();
    expect(selectionLine(prompts(opened.rows)[0]!)).toContain('selection changed from empty record with no effective selection');
    expect(prompts(opened.rows)[0]!.content).toContain('): ""');
    const existing = fixture([input('status.md', 'accepted')]);
    existing.store.openRecord('project', 'status.md');
    const noAcceptance = prompts(existing.prepare().rows)[0]!;
    expect(selectionLine(noAcceptance)).toContain('existing record with no accepted selection at `record:///status.md?card=project`. No selected data.');
    expect(noAcceptance.content).toContain('): null');
    const missing = fixture([input('status.md', 'accepted', 'required')]);
    expect(() => missing.prepare()).toThrow(/Required accepted/);
    expect(readConversation(missing.root, SESSION).sourceRows).toEqual([]);
  });

  it('records exact head provenance without firing on a head-only accepted-view change', () => {
    const f = fixture([input('brief.md', 'accepted', 'required', false)]);
    const first = f.prepare();
    f.publish(first.rows);
    f.store.openRecord('project', 'brief.md');
    const next = f.prepare();
    expect(prompts(next.rows)).toEqual([]);
    expect(next.rows).toHaveLength(1);
    expect(next.rows[0]!.record_observations![0]!.observed.selection).toEqual(
      first.rows.at(-1)!.record_observations![0]!.observed.selection,
    );
    expect(next.rows[0]!.record_observations![0]!.observed.head).not.toEqual(
      first.rows.at(-1)!.record_observations![0]!.observed.head,
    );
  });

  it.each(['metadata', 'slice'] as const)(
    'uses actual %s B knowledge to suppress prompts, even after historical A; upgrades bootstrap exposure only',
    async (kind) => {
      const f = fixture([input('brief.md', 'accepted', 'required', false)]);
      const a = f.prepare();
      f.publish(a.rows);
      const aVersion = a.rows.at(-1)!.record_observations![0]!.observed.selection;
      if (aVersion.kind !== 'accepted') throw new Error('Expected accepted fixture.');
      f.store.acceptRecord('project', 'brief.md', 'B'.repeat(6000), { kind: 'agent', agent: 'analyst' });
      const result = await readIntoConversation(
        f,
        'record:///brief.md?card=project',
        kind === 'metadata' ? { metadata_only: true } : { response_bytes: 1200 },
      );
      expect(
        result.record_observations!.find((o) => o.observed.view === 'accepted')!.observed.exposure
          .kind,
      ).toBe(kind);
      await readIntoConversation(f, `record:///brief.md?card=project&v=${aVersion.version}`);
      const read = jest.spyOn(f.store, 'readRecordCurrent');
      const b = f.prepare();
      expect(read).toHaveBeenCalledTimes(1);
      expect(prompts(b.rows)).toEqual([]);
      expect(b.rows).toHaveLength(1);
      expect(b.rows[0]!.record_observations![0]!.observed.exposure.kind).toBe('full_body');
      expect(b.recordBlocks[0]!.content).toContain('B'.repeat(6000));
      const projected = providerConversationProjection(
        readConversation(f.root, SESSION),
        b.recordBlocks,
      );
      const facts = projected.messages.find(
        (message) =>
          'block_identity' in message && message.block_identity === 'latest-record-observations',
      );
      expect(facts).toBeUndefined();
      expect(projected.messages).toContainEqual(result);
      expect(projected.messages[0]!.content).toContain('B'.repeat(6000));
    },
  );

  it('keeps declaration policy independent of factual supersession and projects tokens, not record bodies', () => {
    const inputs = [
      input('brief.md', 'accepted', 'required', false),
      input('status.md', 'effective'),
    ];
    inputs[0]!.prompt = {
      reference: 'changed-record',
      compactable: false,
      compaction_key: '${POLICY_KEY}',
    };
    inputs[1]!.prompt = { reference: 'changed-record-with-body', compactable: false };
    const f = fixture(inputs);
    const a = f.prepare();
    f.publish(a.rows);
    f.store.acceptRecord('project', 'brief.md', 'new B', { kind: 'agent', agent: 'analyst' });
    f.store.openRecord('project', 'status.md');
    f.store.editRecord('project', 'status.md', 'status B');
    const b = f.prepare();
    f.publish(b.rows);
    const source = readConversation(f.root, SESSION);
    expect(prompts(a.rows)[0]!.context_policy).toMatchObject({ compactable: false, compaction_key: '${POLICY_KEY}' });
    expect(source.sourceRows.find(row => row.id === prompts(a.rows)[0]!.id)!.context_policy).toEqual(prompts(a.rows)[0]!.context_policy);
    const protection = selectConversationProtection({
      inherited: [],
      rows: source.sourceRows,
      sourceVersion: 1,
      cutoffCount: source.sourceRows.length,
    });
    expect(protection.protectedPrompts.map((entry) => entry.message.id)).toEqual([
      prompts(a.rows)[1]!.id,
      ...prompts(b.rows).map((row) => row.id),
    ]);
    const graph = projectCompiledGraphs({
      ...TEST_RUNTIME_WORKFLOWS,
      cardTypes: f.workflows.cardTypes,
    });
    const declared = graph.graphs
      .find((g) => g.card_type === 'project')!
      .nodes.find((n) => n.node_id === 'plan')!.record_prompts;
    expect(declared[1]!.placeholders).toEqual(['recordSelection', 'recordDataOrWrite']);
    expect(b.recordProjections).toEqual([]);
    expect(JSON.stringify(declared)).not.toContain('status B');
  });

  it('rejects foreign, duplicate and missing template declarations; enforces placeholders after fragments and preserves override closure', () => {
    const f = fixture([]);
    const plan = f.config.card_types.project!.workflow.nodes.plan!;
    for (const declarations of [
      [input('foreign.md', 'accepted')],
      [input('brief.md', 'accepted'), input('brief.md', 'accepted')],
    ]) {
      plan.record_prompts = declarations;
      expect(() => compileProjectWorkflows(f.config, { defaultPromptRoot: typedPromptRoot })).toThrow(/unknown record|duplicates/);
    }
    plan.record_prompts = [
      {
        ...input('brief.md', 'accepted'),
        prompt: { reference: 'missing-record-prompt', compactable: true },
      },
    ];
    expect(() => compileProjectWorkflows(f.config, { defaultPromptRoot: typedPromptRoot })).toThrow(/missing-record-prompt/);
    const compile = (text: string) =>
      compilePromptTemplate({
        host: { kind: 'record-context', cardType: 'project' },
        name: 'x',
        path: 'x.md',
        text,
        resolveFragment: () => ({ path: 'fragment.md', text: '{{recordSelection}}' }),
      });
    expect(() => compile('{{cardType}}')).toThrow(/found 0/);
    expect(() => compile('{{> fragment}} {{recordSelection}}')).toThrow(/found 2/);
    expect(() => compile('{{recordSelection}} {{recordContent}} {{recordContent}}')).toThrow(
      /found 2/,
    );
    expect(() => compile('{{recordSelection}} {{cardId}}')).toThrow(/inapplicable/);
    const dir = join(f.root, '.saivage/config/prompts/process/project');
    mkdirSync(dir, { recursive: true });
    const fragments = join(f.root, '.saivage/config/prompts/fragments/project');
    mkdirSync(fragments, { recursive: true });
    writeFileSync(join(dir, 'changed-record.md'), '{{cardType}} {{> selected}}');
    writeFileSync(join(fragments, 'selected.md'), '{{recordSelection}}');
    plan.record_prompts = [input('brief.md', 'accepted', 'required', false)];
    const workflows = compileProjectWorkflows(f.config, { defaultPromptRoot: typedPromptRoot, projectRoot: f.root });
    const node = workflows.cardTypes
      .get('project')!
      .states.get('node:plan') as CompiledNodeContract;
    expect(node.recordPrompts[0]!.artifact.source).toBe('override-card');
    expect(
      node.recordPrompts[0]!.artifact.compiled.tokens.filter((t) => t.kind === 'placeholder').map(
        (t) => t.key,
      ),
    ).toEqual(['cardType', 'recordSelection']);
    const supplied = bootstrapContextSupplier(f.store, f.card, node)({
      inputId: randomUUID(), conversation: readConversation(f.root, SESSION),
    });
    f.publish(supplied.rows);
    const occurrence = prompts(readConversation(f.root, SESSION).sourceRows)[0]!;
    expect(selectionLine(occurrence)).toMatch(/^project accepted view, initial observation; .*`record:\/\/\/brief.md\?card=project&v=\d+`\. Reference only\.$/);
  });
});
