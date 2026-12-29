import { afterEach, describe, expect, it } from '@jest/globals';
import { TEST_SELECTED_CONFIG_PATH } from '../helpers/workspace-selected-config.js';
import { createObservedCollections } from '../../src/retrieval/index.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { EventQueryService } from '../../src/application/event-query-service.js';
import { createApplicationFatalPort } from '../../src/contracts/index.js';
import { SYSTEM_TEMPLATES, resolveSystemTemplate } from '../../src/config/system-templates/registry.js';
import { effectiveSaivageConfigSchema } from '../../src/schemas/saivage-config.js';
import { ManagedProcessGroupRegistry } from '../../src/runtime/managed-process-group-registry.js';
import { ProcessRunner } from '../../src/runtime/process-runner.js';
import {
  compileProjectWorkflows,
  nodeResultToolDefinition,
  processNodeOutcomes,
  type CompiledCardTypeWorkflow,
} from '../../src/runtime/card-process/card-process-config.js';
import {
  buildRuntimeToolCatalog,
  type CardToolBindingContext,
  type GlobalToolBindingContext,
  type RuntimeToolBindingContext,
} from '../../src/tools/runtime-tool-catalog.js';
import { llmToolDefinition } from '../../src/tools/invocation.js';
import type { ToolContext } from '../../src/tools/analyst-tool-types.js';
import { CardService, initProjectTree, testConfigAuthority } from '../helpers/canonical-project.js';
import { queue_notification } from '../../src/tools/analyst-misc-tools.js';
import { createTestRestartPort } from '../helpers/restart-port.js';
import type { McpToolInvocationPort } from '../../src/mcp/manager-api.js';

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true });
});

function isObjectSchema(schema: unknown): boolean {
  if (schema === null || typeof schema !== 'object' || Array.isArray(schema)) return false;
  const root = schema as Readonly<Record<string, unknown>>;
  if (root.type === 'object') return true;
  return Array.isArray(root.anyOf) && root.anyOf.length > 0 && root.anyOf.every(isObjectSchema);
}

function expectObjectSchema(schema: Readonly<Record<string, unknown>>, surface: string): void {
  if (!isObjectSchema(schema)) throw new Error(`Converted schema root for '${surface}' is not an object schema.`);
}

function reachableNodeStateIds(workflow: CompiledCardTypeWorkflow): string[] {
  const pending = [workflow.initialStateId as string];
  const visited = new Set<string>();
  const nodes: string[] = [];

  while (pending.length > 0) {
    const stateId = pending.pop()!;
    if (visited.has(stateId)) continue;
    visited.add(stateId);
    const state = workflow.states.get(stateId);
    if (!state) throw new Error(`Workflow '${workflow.cardType}' references missing state '${stateId}'.`);
    if (state.kind === 'node') nodes.push(stateId);
    for (const transition of state.on.values()) pending.push(transition.targetStateId);
  }

  return nodes;
}

describe('zodToJsonSchemaMini production surface canary', () => {
  it('materializes every runtime tool and every reachable shipped-template node as an object schema', () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-schema-canary-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);

    const store = new CardService(projectRoot);
    const processRegistry = new ManagedProcessGroupRegistry();
    const cardProcessScope = processRegistry.createDirectScope(processRegistry.rootScope, 'schema-canary-card', 'runtime_card');
    const globalProcessScope = processRegistry.createDirectScope(processRegistry.rootScope, 'schema-canary-global', 'operator_session');
    const processRunner = new ProcessRunner(projectRoot, processRegistry, createApplicationFatalPort());
    const cardTypeVocabulary = effectiveSaivageConfigSchema.parse(structuredClone(resolveSystemTemplate('classic-typed').config)).card_types;
    const vocabulary = Object.keys(cardTypeVocabulary) as Array<keyof typeof cardTypeVocabulary>;
    const mcpToolInvocation: McpToolInvocationPort = {
      registerServer() { throw new Error('Unexpected MCP register'); },
      replaceServer() { throw new Error('Unexpected MCP replace'); },
      async unregisterServer() { throw new Error('Unexpected MCP unregister'); },
      getStatus() { throw new Error('Unexpected MCP status'); },
      getServerStatus() { throw new Error('Unexpected MCP status'); },
      async startServer() { throw new Error('Unexpected MCP start'); },
      async stopServer() { throw new Error('Unexpected MCP stop'); },
      async restartServer() { throw new Error('Unexpected MCP restart'); },
      getServerCatalog() { throw new Error('Unexpected MCP catalog read'); },
      async refreshServerCatalog() { throw new Error('Unexpected MCP catalog refresh'); },
      setServerScope() { throw new Error('Unexpected MCP scope'); },
      invokeTool: async () => { throw new Error('Unexpected MCP invocation in test.'); },
    };
    const analystToolContext: ToolContext = {
      cardTypeVocabulary: vocabulary,
      projectRoot,
      configAuthority: testConfigAuthority(projectRoot),
      interventionReadiness: { assertInterventionReady() {} },
      processRunner,
      processScope: globalProcessScope,
      store,
      sessionId: 'agent:analyst:global',
      runtime: {
        startProject: async () => ({ runtime: null, status: 'stopped', started: false, stopped: true, error: 'Application is closing.', refusal: { reason: 'application_closing' } }),
        pause() {},
        hasWorkGcMaintenanceHold: () => false,
        resume() {},
        stopProject: async () => ({ status: 'stopped', contained: false }),
        notifyCard: (cardId) => ({ ok: false, reason: 'missing_card', cardId }),
        getStatus: () => ({ status: 'stopped', currentCardId: null, pid: process.pid, startedAt: new Date(0).toISOString() }),
      },
      mcpToolInvocation,
      restartCapability: { available: true, port: createTestRestartPort() },
      actor: 'analyst',
      policyAgentName: 'analyst',
      surface: 'web-chat',
      eventQueries: new EventQueryService(projectRoot),
      captureExecutingLlmSnapshots: () => new Map(),
    };
    const retrieval = createObservedCollections(projectRoot);
    const quality = { async invoke(): Promise<never> { throw new Error('Schema canary must not execute quality analysis.'); } };
    const globalContext: GlobalToolBindingContext = {
      selectedConfigPath: TEST_SELECTED_CONFIG_PATH,
      quality,
      retrieval,
      scope: 'global',
      agentName: 'analyst',
      projectRoot,
      store,
      processRunner,
      processScope: globalProcessScope,
      processOwnerId: 'agent:analyst:global',
      mcpToolInvocation,
      analystToolContext,
      observationToolContext: {
        agentName:'analyst',projectRoot,store,processRunner,eventQueries:analystToolContext.eventQueries!,runtime:analystToolContext.runtime,
        queueNotification:(input,signal)=>queue_notification(analystToolContext,input,signal),captureExecutingLlmSnapshots:()=>new Map(),
      },
      cardTypeVocabulary: vocabulary,
    };
    const cardContext: CardToolBindingContext = {
      selectedConfigPath: TEST_SELECTED_CONFIG_PATH,
      recordMutations: UNUSED_CARD_RECORD_MUTATIONS,
      quality,
      retrieval,
      scope: 'card',
      checkpointSource: async () => { throw new Error('Schema inspection must not checkpoint source.'); },
      agentName: 'planner',
      projectRoot,
      store,
      cardId: 'project',
      sessionId: 'agent:planner:project',
      parentControl: {
        activateChild: async () => ({ status: 'cancelled', summary: 'schema canary does not execute tools' }),
        cancelChild: async ({ childCardId, reason }) => ({ card_id: childCardId, status: 'cancelled', cancelled_card_ids: [childCardId], reason }),
        reopenChild: ({ childCardId }) => ({ card_id: childCardId, status: 'changed' }),
        restartChildConversation() { throw new Error('unused parent control'); },
      },
      childCreationTypes: new Set(vocabulary.filter((type) => type !== 'project')),
      childActivationTypes: new Set(vocabulary.filter((type) => type !== 'project')),
      cardTypeVocabulary: vocabulary,
      notifyCard: (cardId) => ({ ok: false, reason: 'missing_card', cardId }),
      processRunner,
      processScope: cardProcessScope,
      processOwnerId: 'activation-schema-canary',
      mcpToolInvocation,
    };

    const catalog = buildRuntimeToolCatalog();
    const coveredTools = new Set<string>();
    for (const entry of catalog.values()) {
      const key = `${entry.group.scope}/${entry.binder.name}`;
      expect(coveredTools.has(key)).toBe(false);
      coveredTools.add(key);
      const runtimeContext: RuntimeToolBindingContext = entry.group.scope === 'global' ? globalContext : cardContext;
      const definition = entry.binder.bind(entry.group.context({ ...runtimeContext, authority: { anchorCardId: runtimeContext.scope === 'card' ? runtimeContext.cardId : null, tools: [] } }));
      expect(definition.name).toBe(entry.binder.name);
      const parameters = llmToolDefinition(definition).function.parameters;
      expectObjectSchema(parameters, key);
      if (entry.binder.name === 'create_card') {
        const types = entry.group.scope === 'global' ? vocabulary : [...cardContext.childCreationTypes];
        expect(parameters.properties).toMatchObject({ type: { type: 'string', enum: types } });
        const alternate = [types.at(-1)!];
        const context = runtimeContext.scope === 'card'
          ? { ...runtimeContext, childCreationTypes: new Set(alternate) }
          : { ...runtimeContext, cardTypeVocabulary: alternate,
              analystToolContext: { ...analystToolContext, cardTypeVocabulary: alternate } };
        const rebound = entry.binder.bind(entry.group.context({ ...context, authority: {
          anchorCardId: context.scope === 'card' ? context.cardId : null, tools: [],
        } }));
        expect(llmToolDefinition(rebound).function.parameters.properties).toMatchObject({
          type: { type: 'string', enum: alternate },
        });
      }
      if (entry.binder.name === 'reconfigure') {
        expect(parameters.anyOf).toEqual(expect.arrayContaining([
          expect.objectContaining({ properties: {
            action: { const: 'set_server_setting' }, key: { const: 'port' }, value: { type: 'integer' },
          } }),
        ]));
      }
      if (entry.binder.name === 'mcp_tool_call') {
        expect(parameters.required).toEqual(['serverName', 'bindingId', 'catalogId', 'toolName']);
        expect(parameters.properties).toEqual(expect.objectContaining({
          bindingId: { type: 'string' }, catalogId: { type: 'string' },
          args: { type: 'object', additionalProperties: {} },
        }));
      }
      if (entry.binder.name === 'read_agent_session') {
        expect(parameters.anyOf).toEqual(expect.arrayContaining([
          expect.objectContaining({ required: ['session_id'], properties: expect.objectContaining({ session_id: {} }) }),
        ]));
        expect(definition.inputSchema.safeParse({ session_id: 'invalid' }).success).toBe(false);
      }
      if (entry.binder.name === 'read') {
        expect(parameters).toMatchObject({
          required: ['path'],
          additionalProperties: false,
          properties: { position: { anyOf: [
            { properties: { kind: { const: 'collection' } } },
            { properties: { kind: { const: 'text' } } },
            { type: 'object', additionalProperties: false, required: ['kind', 'start_line', 'end_line'], properties: {
              kind: { const: 'lines' }, start_line: { type: 'integer' }, end_line: { type: 'integer' },
              page: { type: 'object', additionalProperties: false, required: ['item_index', 'item_byte_offset'],
                description: 'Stateless continuation position for a byte-packed collection page. Copy the complete page next position; do not use a slice end as a position independently.',
                properties: {
                item_index: { type: 'integer' }, item_byte_offset: { type: 'integer' },
              } },
            } },
          ] } },
        });
      }
    }
    expect(coveredTools.size).toBe(catalog.size);
    expect(coveredTools).toEqual(new Set([...catalog.values()].map((entry) => `${entry.group.scope}/${entry.binder.name}`)));

    expect(SYSTEM_TEMPLATES.map((template) => template.name)).toEqual(['lean', 'classic-typed', 'classic-git']);
    const coveredNodes = new Set<string>();
    let expectedNodeCount = 0;
    for (const registeredTemplate of SYSTEM_TEMPLATES) {
      const template = resolveSystemTemplate(registeredTemplate.name);
      expect(template).toBe(registeredTemplate);
      const config = effectiveSaivageConfigSchema.parse(templateConfig(template));
      const workflows = compileProjectWorkflows(config, { defaultPromptRoot: template.promptRoot });
      for (const [cardType, workflow] of workflows.cardTypes) {
        const allNodeStateIds = [...workflow.states]
          .filter(([, state]) => state.kind === 'node')
          .map(([stateId]) => stateId);
        const reachableNodeIds = reachableNodeStateIds(workflow);
        expect(new Set(reachableNodeIds)).toEqual(new Set(allNodeStateIds));
        expectedNodeCount += allNodeStateIds.length;
        for (const stateId of reachableNodeIds) {
          const state = workflow.states.get(stateId)!;
          if (state.kind !== 'node') throw new Error(`Reachability walk returned non-node state '${stateId}'.`);
          const key = `${template.name}/${cardType}/${state.nodeId}`;
          expect(coveredNodes.has(key)).toBe(false);
          coveredNodes.add(key);
          const parameters = nodeResultToolDefinition(workflow, stateId).function.parameters;
          expectObjectSchema(parameters, key);
          expect(parameters).toEqual({
            type: 'object',
            required: ['outcome', 'summary'],
            additionalProperties: false,
            properties: {
              outcome: { type: 'string', enum: processNodeOutcomes(workflow, stateId) },
              summary: { type: 'string', minLength: 1, description: 'After trimming leading and trailing whitespace, the summary must be a nonempty string of at most 2000 UTF-16 code units.' },
            },
          });
        }
      }
    }
    expect(coveredNodes.size).toBe(expectedNodeCount);
  });
});
import { templateConfig } from '../helpers/system-template-config.js';
import { UNUSED_CARD_RECORD_MUTATIONS } from '../helpers/capability-grants.js';
