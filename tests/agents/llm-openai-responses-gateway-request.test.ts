import { typedPromptRoot } from '../helpers/system-template-config.js';
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { selectLlmProtocolAdapter } from '../../src/agents/llm-protocol-adapter.js';
import { responsesProducerAccountId } from '../../src/agents/llm-openai-responses-account.js';
import type { LlmCompleteOptions } from '../../src/contracts/index.js';
import type { ToolDefinition } from '../../src/contracts/index.js';
import type { Candidate } from '../../src/contracts/provider-candidate.js';
import type { AgentMessage } from '../../src/schemas/index.js';
import { LlmPipelineTestClient } from '../helpers/llm-pipeline-test-client.js';
import { LlmRequestError } from '../../src/contracts/llm-failure.js';
import { RESPONSES_A, RESPONSES_B, responsesBundle } from '../helpers/responses-producer-fixture.js';
import { compileProjectWorkflows, nodeResultToolDefinition, processNodeOutcomes } from '../../src/runtime/card-process/card-process-config.js';
import { TEST_SAIVAGE_CONFIG } from '../helpers/test-saivage-config.js';

const CANDIDATE: Candidate = { provider: 'openai', account: null, model: 'gpt-5.6' };
const ADAPTER = selectLlmProtocolAdapter('openai-responses');
const CAPABILITIES = { transportProtocol: 'openai-responses' as const, imageInput: false, toolsMode: 'native' as const, exclusiveToolChoiceSupport: 'native' as const, responsesReasoning: { effort: 'medium' as const }, quirks: [] };
const MSG: AgentMessage = { id: 'm1', session_id: 'agent:analyst:global', role: 'user', kind: 'text', content: 'hi', context_policy: { kind: 'content', storage: 'durable', replacement: { kind: 'retain' }, audience: 'primary_and_summarizer', evidence: { kind: 'none' }, compactable: true }, round_id: 'r-user-00000000000000000000000000000000', message_index: 0, block_index: 0, timestamp: '2026-01-01T00:00:00.000Z' };
const TOOL: ToolDefinition = { type: 'function', function: { name: 'read_file', description: 'read', parameters: { type: 'object', properties: { path: { type: 'string' } } } } };
const PROCESS = compileProjectWorkflows(structuredClone(TEST_SAIVAGE_CONFIG), { defaultPromptRoot: typedPromptRoot }).cardTypes.get('project')!;
const TERMINAL_TOOL = nodeResultToolDefinition(PROCESS, 'node:plan');

afterEach(() => { jest.restoreAllMocks(); });

describe('OpenAI Responses request shape', () => {
  it('preserves native item values for the producing account across models and filters only encrypted reasoning for another account', () => {
    const rows = responsesBundle(MSG.session_id, '11111111-1111-4111-8111-111111111111', RESPONSES_A, '{"success":true,"data":"exact-result"}');
    const original = JSON.stringify(rows);
    const output = JSON.parse(rows[0]!.content).output;
    const options: LlmCompleteOptions = { providerSessionId: 'synthetic-provider-session', inputId: 'next', temperature: 0, max_tokens: 100, contract_id: 'c', contractName: 'contract', terminalToolOffered: [], tools: [], tool_choice: 'auto' };
    for (const candidate of [RESPONSES_A, { ...RESPONSES_A, model: 'other-model' }, RESPONSES_B]) {
      const body = ADAPTER.buildRequestBody({ candidate, capabilities: CAPABILITIES, systemPrompt: 'sys', providerConversation: { sourceSessionId: MSG.session_id, messages: rows }, options });
      const overridden = ADAPTER.buildRequestBody({ candidate, capabilities: CAPABILITIES, systemPrompt: 'sys', providerConversation: { sourceSessionId: MSG.session_id, messages: rows }, options: { ...options, reasoningEffort: 'xhigh' } });
      expect(overridden.input).toEqual(body.input);
      expect(overridden.reasoning).toEqual({ effort: 'xhigh' });
      expect(body.input).toEqual([...(candidate.account === 'a' ? output : output.slice(1)), { type: 'function_call_output', call_id: rows[2]!.tool_call_id, output: rows[2]!.content }]);
      expect(JSON.stringify(body)).not.toContain('producer_account_id');
      expect(JSON.stringify(rows)).toBe(original);
    }
  });
  it('keeps non-OK HTTP failure classification owned by the Responses adapter', () => {
    const bodyText = JSON.stringify({ error: { code: 'context_length_exceeded', param: 'input', message: 'request too large' } });
    const options: LlmCompleteOptions = { providerSessionId: 'synthetic-provider-session', inputId: 'input-http-failure', temperature: 0, max_tokens: 100, contract_id: 'c', contractName: 'contract', terminalToolOffered: [], tools: [], tool_choice: 'auto' };
    const error = ADAPTER.classifyHttpFailure(CANDIDATE, new Response(bodyText, { status: 400 }), bodyText, {}, options, false, providerOutcomePresentation());

    expect(error).toBeInstanceOf(LlmRequestError);
    expect(error.failure).toMatchObject({
      kind: 'input_context_exhausted',
      provider: 'openai',
      status: 400,
      message: `LLM request failed (HTTP 400): ${bodyText}`,
    });
  });

  it('sends stateless fields and preserves the ordered operational and terminal tool surface', () => {
    const opts: LlmCompleteOptions = { providerSessionId: 'synthetic-provider-session', inputId: 'input-1', temperature: 0.2, contract_id: 'c', contractName: 'contract', terminalToolOffered: ['emit_result'], tools: [TOOL, TERMINAL_TOOL], tool_choice: 'auto', max_tokens: 1234 };
    const body = ADAPTER.buildRequestBody({ candidate: CANDIDATE, systemPrompt: 'sys', providerConversation: { sourceSessionId: 'agent:analyst:global', messages: [MSG] }, options: opts, capabilities: CAPABILITIES });

    expect(body.model).toBe('gpt-5.6');
    expect(body.instructions).toBe('sys');
    expect(body.store).toBe(false);
    expect(body.stream).toBe(false);
    expect(body.include).toEqual(['reasoning.encrypted_content']);
    expect(body.max_output_tokens).toBe(1234);
    expect(body).not.toHaveProperty('max_tokens');
    expect(body).not.toHaveProperty('previous_response_id');
    expect(body.parallel_tool_calls).toBe(true);
    expect(body.tool_choice).toBe('auto');
    expect(body.tools).toEqual([
      { type: 'function', name: 'read_file', description: 'read', parameters: { type: 'object', properties: { path: { type: 'string' } } } },
      { type: 'function', ...TERMINAL_TOOL.function },
    ]);
    expect(JSON.parse(JSON.stringify(body)).tools[1].parameters).toEqual({
      type: 'object',
      properties: {
        outcome: { type: 'string', enum: processNodeOutcomes(PROCESS, 'node:plan') },
        summary: { type: 'string', minLength: 1, description: 'After trimming leading and trailing whitespace, the summary must be a nonempty string of at most 2000 UTF-16 code units.' },
      },
      required: ['outcome', 'summary'],
      additionalProperties: false,
    });
    expect(JSON.stringify(body)).not.toContain('strict');
    expect(body.reasoning).toEqual({ effort: 'medium' });
  });

  it('keeps static instructions singular and sends latest context plus suffix as ordered input without compaction metadata', () => {
    const opts: LlmCompleteOptions = { providerSessionId: 'synthetic-provider-session', inputId: 'input-2', temperature: 0.3, max_tokens: 2345, contract_id: 'c', contractName: 'contract', terminalToolOffered: [], tools: [], tool_choice: 'auto' };
    const latest: AgentMessage = { ...MSG, id: 'c2:rendered', role: 'system', content: 'latest C2 rendered context' };
    const suffix: AgentMessage = { ...MSG, id: 'suffix', content: 'uncovered suffix' };
    const body = ADAPTER.buildRequestBody({ candidate: CANDIDATE, systemPrompt: 'role prompt', providerConversation: { sourceSessionId: 'agent:analyst:global', messages: [latest, suffix] }, options: opts, capabilities: CAPABILITIES }) as unknown as { instructions: string; input: unknown[] };

    expect(body.instructions).toBe('role prompt');
    expect(body.input).toEqual([
      { role: 'system', content: [{ type: 'input_text', text: 'latest C2 rendered context' }] },
      { role: 'user', content: [{ type: 'input_text', text: 'uncovered suffix' }] },
    ]);
    expect(JSON.stringify(body)).not.toContain('older C1 rendered context');
    expect(JSON.stringify(body)).not.toContain('context_compaction');
    expect(JSON.stringify(body).match(/role prompt/g)).toHaveLength(1);
    expect(JSON.stringify(body)).not.toContain('sourceSessionId');
    expect(JSON.stringify(body)).not.toContain('session_id');
    expect(JSON.stringify(body)).not.toContain('context_policy');
    expect(body).not.toHaveProperty('tools');
    expect(body).not.toHaveProperty('tool_choice');
    expect(body).not.toHaveProperty('parallel_tool_calls');
  });

  it('uses complete JSON without requesting SSE and records the fixed wire mode', async () => {
    let sentBody: Record<string, unknown> | undefined;
    let sentHeaders: Headers | undefined;
    const output = [
      { type: 'reasoning', id: 'rs_1', encrypted_content: 'opaque' },
      { type: 'message', id: 'msg_1', content: [{ type: 'output_text', text: 'done' }] },
    ];
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      sentHeaders = new Headers(init?.headers);
      return new Response(JSON.stringify({ status: 'completed', output, usage: { input_tokens: 1, output_tokens: 2, total_tokens: 3 } }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    const client = new LlmPipelineTestClient({
      baseUrl: 'https://api.openai.test/v1',
      apiKey: 'key',
      capabilities: {
        transportProtocol: 'openai-responses',
        imageInput: false,
        toolsMode: 'native',
        exclusiveToolChoiceSupport: 'native',
        quirks: [],
      },
    });
    const completion = await client.complete(
      CANDIDATE,
      'sys',
      { sourceSessionId: 'agent:analyst:global', messages: [MSG] },
      { providerSessionId: 'synthetic-provider-session', inputId: 'input-json', temperature: 0.2, contract_id: 'c', contractName: 'contract', terminalToolOffered: [], tools: [], tool_choice: 'auto', max_tokens: 1234 },
    );

    expect(sentBody?.stream).toBe(false);
    expect(sentBody?.reasoning).toBeUndefined();
    expect(completion.provider_exchanges[0]!.request_params.reasoning_keys).toEqual([]);
    expect(sentHeaders?.has('Accept')).toBe(false);
    expect(completion.result).toEqual({ kind: 'message', content: 'done', usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 } });
    expect(completion.provider_private_context).toEqual({ kind: 'openai_responses', producer_account_id: responsesProducerAccountId(CANDIDATE), source_input_id: 'input-json', provider: 'openai', model: 'gpt-5.6', output });
    expect(completion.provider_exchanges[0]!.request_params).toMatchObject({ method: 'POST', stream: false, store: false, include: ['reasoning.encrypted_content'] });
  });

});
import { providerOutcomePresentation } from '../../src/agents/provider-outcome-presentation.js';
