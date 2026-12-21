import { typedPromptRoot } from '../helpers/system-template-config.js';
import { afterEach, describe, expect, it } from '@jest/globals';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createObservedCollections } from '../../src/retrieval/observed-collections.js';
import { BoundAgentToolSet, effectiveCardNodeToolReferences, resolveRuntimeTool, surfaceToolContracts, type RuntimeToolBindingContext } from '../../src/tools/runtime-tool-catalog.js';
import { invokeTool, invokeToolForLlm, surfaceToolDefinitions } from '../../src/tools/invocation.js';
import { settleToolResultForConversation } from '../../src/runtime/actors/llm-delivery-log.js';
import { testLlmToolInvocationContext } from '../helpers/llm-test-helpers.js';
import { compileProjectWorkflows } from '../../src/runtime/card-process/card-process-config.js';
import { TEST_SAIVAGE_CONFIG } from '../helpers/test-saivage-config.js';
import { queryObservedCollectionsInputSchema, ToolResultSchema } from '../../src/contracts/index.js';
import type { ObservedQuery, RetrievalCaller, RetrievalPort } from '../../src/contracts/index.js';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
const queryName = 'query_observed_collections';
const byteLimit = 'é'.repeat(2048);
const eightNames = Array.from({ length: 8 }, (_, i) => `docs-${i}`);

function boundQuery() {
  const projectRoot = mkdtempSync(join(tmpdir(), 'observed-query-'));
  roots.push(projectRoot);
  const port = createObservedCollections(projectRoot);
  const delivered: ObservedQuery[] = [];
  const retrieval: RetrievalPort = {
    list: port.list.bind(port),
    query(input, caller, signal) {
      delivered.push(input);
      return port.list(caller, signal);
    },
  };
  const surface = new BoundAgentToolSet([resolveRuntimeTool('global', queryName)]).bind({
    scope: 'global', agentName: 'analyst', projectRoot,
    selectedConfigPath: join(projectRoot, 'selected.yaml'), retrieval, store: {},
  } as RuntimeToolBindingContext);
  const invoke = (args: unknown) => invokeToolForLlm(surface, queryName, args,
    testLlmToolInvocationContext({ sessionId: 'agent:analyst:global', toolName: queryName }));
  return { surface, delivered, invoke };
}

describe('configured observed source tool surfaces', () => {
  it('offers only the strict query structure and its field guidance', () => {
    const { surface } = boundQuery();
    const fields = queryObservedCollectionsInputSchema.shape;
    for (const field of Object.values(fields)) expect(field.description?.trim()).toBeTruthy();
    expect(surfaceToolDefinitions(surface)[0]!.function.parameters).toStrictEqual({
      type: 'object',
      additionalProperties: false,
      required: ['collections', 'query'],
      properties: {
        collections: {
          type: 'array', items: { type: 'string', pattern: '^[a-z][a-z0-9-]{0,63}$' },
          description: fields.collections.description,
        },
        query: { type: 'string', minLength: 1, description: fields.query.description },
        intent: { type: 'string', enum: ['balanced', 'conceptual', 'identifier'], description: fields.intent.description },
        limit: { type: 'integer', description: fields.limit.description },
      },
    });
  });

  it('delivers defaults and explicit inclusive boundaries to retrieval without rewriting input', async () => {
    const { invoke, delivered } = boundQuery();
    const omitted = { collections: ['docs'], query: ' ' };
    const low = { collections: ['docs'], query: 'reference', intent: 'identifier', limit: 1 };
    const high = { collections: eightNames, query: byteLimit, intent: 'conceptual', limit: 50 };
    for (const args of [omitted, low, high]) {
      await expect(invoke(args)).resolves.toMatchObject({
        kind: 'executed', execution: { providerOutcome: { kind: 'succeeded' } },
      });
    }
    expect(delivered).toEqual([{ ...omitted, intent: 'balanced', limit: 20 }, low, high]);
  });

  it.each([
    { collections: [] }, { collections: [...eightNames, 'extra'] }, { collections: ['Bad'] },
    { limit: 0 }, { limit: 51 }, { limit: 1.5 }, { query: '' }, { intent: 'unknown' }, { extra: true },
  ])('rejects invalid query fields before retrieval: %j', async (override) => {
    const { invoke, delivered } = boundQuery();
    await expect(invoke({ collections: ['docs'], query: 'reference', ...override }))
      .resolves.toMatchObject({ kind: 'rejected_before_execution' });
    expect(delivered).toEqual([]);
  });

  it.each([
    { field: 'collections', collections: ['private-docs', 'private-docs'], query: 'private-query', detail: 'duplicate' },
    { field: 'query', collections: ['private-docs'], query: `${byteLimit}x`, detail: '4096' },
  ])('settles $field refinement feedback internally but rejects generically externally', async ({ field, collections, query, detail }) => {
    const { surface, invoke, delivered } = boundQuery();
    const args = { collections, query };
    const settlement = await invoke(args);
    expect(settlement.kind).toBe('rejected_before_execution');
    const facts = settleToolResultForConversation(queryName, surfaceToolContracts(surface)[0]!, settlement);
    expect(facts).toMatchObject({
      settlementOrigin: 'rejected_before_execution', providerResult: { success: false }, evidence: { kind: 'none' },
    });
    expect(facts.recordObservations).toBeUndefined();
    if (facts.providerResult.success) throw new Error('Expected query rejection');
    const { error } = facts.providerResult;
    expect(error).not.toContain('private-');
    expect(error).not.toContain('é');
    const issues = JSON.parse(error);
    expect(error).toBe(JSON.stringify(issues));
    expect(issues).toMatchObject([{ code: 'custom', path: [field], message: expect.any(String) }]);
    expect(issues[0].message.toLowerCase()).toContain(detail);
    if (field === 'query') {
      expect(issues[0].message).toContain('UTF-8');
      expect(issues[0].message).toContain('bytes');
    }

    await expect(invokeTool(surface, queryName, args, {
      kind: 'external', invocationId: '34d58cb4-b7dc-43f1-bb39-8acdc1a54fde',
      principal: 'fixture', signal: new AbortController().signal,
    })).resolves.toMatchObject({
      kind: 'rejected_before_execution',
      providerOutcome: { kind: 'failed', error: 'Tool arguments do not match the selected tool schema.' },
    });
    expect(delivered).toEqual([]);
  });
  it('preserves a narrowed executor grant through actual compiled card nodes and leaves Oversight unchanged', () => {
    const config=structuredClone(TEST_SAIVAGE_CONFIG);
    config.agents.executor!.capabilities.grants = config.agents.executor!.capabilities.grants.map((grant) => ({ ...grant, tools: grant.tools.filter(name=>name!=='query_observed_collections') })).filter((grant) => grant.tools.length > 0);
    const compiled=compileProjectWorkflows(config, { defaultPromptRoot: typedPromptRoot });
    let nodes=0;
    for(const workflow of compiled.cardTypes.values()) for(const state of workflow.states.values()) {
      if(state.kind!=='node'||state.execution.kind!=='agent'||state.execution.agent.name!=='executor')continue;
      const refs=effectiveCardNodeToolReferences(state.execution.agent.tools,state.childCreationTypes);
      expect(refs.some(ref=>ref.name==='list_observed_collections')).toBe(true);
      expect(refs.some(ref=>ref.name==='query_observed_collections')).toBe(false);
      nodes++;
    }
    expect(nodes).toBeGreaterThan(0);
    expect(compiled.oversight.tools.some(ref=>ref.name==='list_observed_collections'||ref.name==='query_observed_collections')).toBe(false);
  });
  it.each(['global', 'card'] as const)('binds actual %s policy without adding a conversation or canonical record observations', async (scope) => {
    const root = mkdtempSync(join(tmpdir(), 'retrieval-surface-')); roots.push(root);
    // Only the selected provider group is constructed; absent definitions exercise
    // the real disabled owner without a native server or synthetic data port.
    const selectedConfigPath = join(root, 'nondefault-selected.yaml');
    const port = createObservedCollections(root);
    const observedCallers: RetrievalCaller[] = [];
    const retrieval: RetrievalPort = {
      list(caller, signal) {
        observedCallers.push(caller);
        return port.list(caller, signal);
      },
      query: port.query.bind(port),
    };
    const runtime = { scope, agentName: scope === 'global' ? 'analyst' : 'executor', projectRoot: root,
      selectedConfigPath, retrieval, store: {} } as RuntimeToolBindingContext;
    const surface = new BoundAgentToolSet([resolveRuntimeTool(scope, 'list_observed_collections')]).bind(runtime);
    expect(new BoundAgentToolSet([]).bind(runtime).tools.has('list_observed_collections')).toBe(false);
    const tool = surface.tools.get('list_observed_collections')!;
    expect(tool.resultPolicyTemplate.evidenceMode).toBe('observational_query');
    const signal = new AbortController().signal;
    const result = await tool.executor(tool.inputSchema.parse({}), signal,
      { kind: 'external', invocationId: '34d58cb4-b7dc-43f1-bb39-8acdc1a54fde', principal: 'fixture', signal });
    expect(result.providerOutcome.kind).toBe('succeeded');
    expect(result.providerOutcome).not.toHaveProperty('record_observations');
    expect(result.evidence.kind).toBe('observational_result_bytes');
    expect(observedCallers.map(caller => caller.selectedConfigPath)).toEqual([selectedConfigPath]);
    const retained = ToolResultSchema.parse({ success: true, data: result.providerOutcome.data });
    expect(retained.data).toMatchObject({ collections: [], hits: [], coverage: { exhaustive: false } });
  });
});
