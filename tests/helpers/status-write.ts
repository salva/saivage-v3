import { randomUUID } from 'node:crypto';
import { admitRecordMutation, mutateRecord } from '../../src/application/record-mutation-service.js';
import type { CardService } from '../../src/cards/card-service.js';
import { compileInvocationToolContract } from '../../src/runtime/actors/context/context-blocks.js';
import { appendLlmTurnToolCallBatch, appendToolResults } from '../../src/runtime/actors/llm-delivery-log.js';
import type { CanonicalLlmInvocationInput } from '../../src/runtime/actors/llm-invocation.js';
import { llmToolDefinition } from '../../src/tools/invocation.js';
import { workspaceToolBinders } from '../../src/tools/workspace-provider.js';
import { TEST_SELECTED_CONFIG_PATH } from './workspace-selected-config.js';

export function plannerStatusWriter(projectRoot: string, store: CardService) {
  const tool = workspaceToolBinders.find(t => t.name === 'write')!.bind({
    projectRoot, selectedConfigPath: TEST_SELECTED_CONFIG_PATH, store, cardId: 'project', agentName: 'planner',
    authority: { anchorCardId: 'project', tools: store.workflows.agents.get('planner')!.tools },
    recordMutations: {
      admit: request => admitRecordMutation(store, request),
      mutate: request => mutateRecord(store, request),
    },
  });
  const definition = llmToolDefinition(tool);
  const resultPolicy = compileInvocationToolContract(definition, tool.resultPolicyTemplate);
  async function write({ inputId, sessionId }: Pick<CanonicalLlmInvocationInput, 'inputId' | 'sessionId'>, content: string) {
    const input: CanonicalLlmInvocationInput = {
      inputId, sessionId, agentName: 'planner', agentId: sessionId, systemPrompt: 'system',
      providerConversation: { sourceSessionId: sessionId, messages: [] },
      compiledToolContracts: [resultPolicy], tools: [definition], terminalToolNames: [],
      modelParams: { temperature: 0, maxTokens: 2000 }, capabilityRequest: {},
      routePass: { kind: 'ordinary', candidateChain: [] },
    };
    const args = { path: 'record:///status.md?card=project', content };
    const id = randomUUID();
    appendLlmTurnToolCallBatch({ projectRoot }, input, [{ toolCall: {
      id, type: 'function', function: { name: 'write', arguments: JSON.stringify(args) },
    }, resultPolicy: resultPolicy }]);
    const execution = await tool.executor(args, new AbortController().signal);
    const result = appendToolResults({ projectRoot }, [{ block_index: 0,
      session_id: input.sessionId, source_input_id: input.inputId, tool_call_id: id, tool_name: 'write',
      resultPolicy, settlement: { kind: 'executed', execution },
    }])[0]!;
    if (!result.providerResult.success) throw new Error('Expected successful status write');
  }
  return { definition, resultPolicy, write };
}
