import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { CandidateRequestPlanIntegrityError } from '../../src/agents/candidate-request.js';
import { AdmissionIntegrityError, ProviderTurnFailure, type CandidateRequestPlan } from '../../src/contracts/index.js';
import { executeLlmProviderAttempt } from '../../src/agents/llm-provider-attempt.js';
import type { LlmCompleteOptions } from '../../src/contracts/index.js';
import type { LlmProtocolAdapter } from '../../src/contracts/index.js';
import { selectLlmProtocolAdapter } from '../../src/agents/llm-protocol-adapter.js';
import { providerOutcomePresentation } from '../../src/agents/provider-outcome-presentation.js';
import { LlmRequestError } from '../../src/contracts/llm-failure.js';
import { controlledResponse, pendingHeaders } from '../helpers/provider-inactivity.js';
import { ProviderInactivityTimeoutError } from '../../src/agents/llm-request-inactivity.js';
import { capturedHttp } from '../helpers/http-lifecycle.js';

const candidate = { provider: 'test', account: null, model: 'model' } as const;
const options = (signal?: AbortSignal): LlmCompleteOptions => ({ providerSessionId: 'synthetic-provider-session', inputId: 'input', temperature: 0.2, max_tokens: 321, contract_id: 'planner.v1', contractName: 'planner', terminalToolOffered: ['done'], tools: [], tool_choice: 'auto', signal });
const capabilities = { transportProtocol: 'openai-chat-completions' as const, imageInput: false, toolsMode: 'native' as const, exclusiveToolChoiceSupport: 'native' as const, quirks: [] };
const capabilityRequest = { requiresTools: false, requiresExclusiveToolChoice: true } as const;

const attemptContext = { sourceSessionId: null, invocationSessionId: 'internal:provider-attempt-test', inputId: 'input', purpose: 'primary' as const, attemptIndex: 0 };

const inertUserinfo = 'fixture-user:fixture-password';
const overrideBaseUrl = `https://${inertUserinfo}@provider.test`;
const dispatchMessage = 'Provider request dispatch failed.';

function fixture(
  overrides: Partial<LlmProtocolAdapter> = {},
  credentials: { baseUrl: string; apiKey?: string } = { baseUrl: 'https://provider.test', apiKey: 'key' },
): { plan: CandidateRequestPlan; registry: never; trace: string[] } {
  const trace: string[] = [];
  const adapter: LlmProtocolAdapter = {
    credentialRequirement: 'standard',
    buildRequestBody: () => ({ value: 1 }),
    deriveWire: () => { trace.push('wire'); return { endpoint: 'https://provider.test/v1/chat/completions', headers: {}, requestParams: {}, transport: 'generic' }; },
    classifyHttpFailure: (_candidate, response) => new LlmRequestError({ kind: 'server_transient', provider: 'test', status: response.status, message: 'http failed' }),
    parseSuccess: async () => ({ result: { kind: 'message', content: 'ok', usage: { total_tokens: 2 } }, finishReason: 'stop' }),
    ...overrides,
  };
  const serializedBody = '{"value":1}';
  const plan: CandidateRequestPlan = { candidate, capabilities, adapter, request: { body: { value: 1 }, serializedBody, imageCount: 0, estimatedWireInputTokens: 3, requestHash: createHash('sha256').update(serializedBody).digest('hex') } };
  const account = { name: '_implicit', models: ['model'] };
  const provider = { name: 'test', models: ['model'], ...credentials, implicitAccount: account, getAllAccounts: () => [] };
  const registry = { get: () => { trace.push('credentials'); return provider; }, getEffectiveCapabilities: () => { throw new Error('must not rediscover capabilities'); } } as never;
  return { plan, registry, trace };
}

function realFixture(protocol: typeof capabilities['transportProtocol'] | 'openai-responses' | 'openai-codex-backend', apiKey?: string) {
  const adapter = selectLlmProtocolAdapter(protocol);
  const value = fixture(adapter, { baseUrl: 'https://provider.test', apiKey });
  value.plan.capabilities = { ...value.plan.capabilities, transportProtocol: protocol };
  if (protocol === 'openai-codex-backend') {
    value.plan.adapter = {
      ...adapter,
      deriveWire: (candidate, config, body, options) => adapter.deriveWire(
        candidate, { ...config, openAICodexAccountId: 'fixture-account' },
        { ...body, prompt_cache_key: 'fixture-session' }, options,
      ),
    };
  }
  return value;
}

afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

describe('shared LLM provider attempt', () => {
  it.each([undefined, null, {}, { prompt_tokens: null }, { completion_tokens: 0 }, { prompt_tokens_details: { cached_tokens: 0 } }])('retains Chat tool-result omission/zero semantics %#', async usage => {
    const value = fixture(); value.plan.adapter = selectLlmProtocolAdapter('openai-chat-completions');
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { tool_calls: [{ id: 'call-usage', type: 'function', function: { name: 'done', arguments: '{}' } }] } }], usage })));
    const completion = await executeLlmProviderAttempt({ projectRoot: '.', registry: value.registry, plan: value.plan, capabilityRequest, options: options(), attemptContext });
    const expected = usage && 'completion_tokens' in usage ? { completion_tokens: 0 }
      : usage && 'prompt_tokens_details' in usage ? { cached_input_tokens: 0 } : undefined;
    expect(completion.result.kind).toBe('tool_calls');
    expect(completion.result.usage).toEqual(expected);
    expect(completion.provider_exchanges).toMatchObject([{ status: 'ok', source_input_id: options().inputId }]);
    expect(completion.provider_exchanges[0]).not.toHaveProperty('attempt_index');
    const evidence = completion.provider_exchanges[0]!;
    if (evidence.status !== 'ok') throw new Error('Expected successful exchange');
    expect(evidence.token_usage).toEqual(expected);
  });
  it.each(['openai-chat-completions', 'openai-responses'] as const)('projects real %s success usage without changing request bytes', async protocol => {
    const value = fixture(); value.plan.adapter = selectLlmProtocolAdapter(protocol);
    const usage = protocol === 'openai-responses'
      ? { input_tokens: 100, output_tokens: 10, total_tokens: 110, input_tokens_details: { cached_tokens: 40 }, output_tokens_details: { reasoning_tokens: 5 } }
      : { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110, prompt_tokens_details: { cached_tokens: 40 }, completion_tokens_details: { reasoning_tokens: 5 } };
    const payload = protocol === 'openai-responses'
      ? { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'ok' }] }], usage }
      : { choices: [{ message: { content: 'ok' } }], usage };
    const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify(payload)));
    const result = await executeLlmProviderAttempt({ projectRoot: '.', registry: value.registry, plan: value.plan, capabilityRequest, options: options(), attemptContext });
    const expected = { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110, cached_input_tokens: 40, reasoning_output_tokens: 5 };
    expect(result.result.usage).toEqual(expected);
    expect(result.provider_exchanges[0]).toMatchObject({ status: 'ok', token_usage: expected });
    expect(fetch.mock.calls[0]![1]!.body).toBe(value.plan.request.serializedBody);
  });
  it('keeps malformed Chat usage as safe existing parse failure, not successful evidence', async () => {
    const value = fixture(); value.plan.adapter = selectLlmProtocolAdapter('openai-chat-completions');
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }], usage: { prompt_tokens: 'private-secret' } })));
    const failure = await executeLlmProviderAttempt({ projectRoot: '.', registry: value.registry, plan: value.plan, capabilityRequest, options: options(), attemptContext }).catch(error => error);
    expect(failure.originalFailure.failure).toEqual({ kind: 'parse_error', provider: 'test', message: 'Invalid provider token usage at usage.prompt_tokens.' });
    expect(failure.provider_exchanges).toMatchObject([{ status: 'error', terminal_tool_fired: null }]);
    expect(failure.provider_exchanges[0]).not.toHaveProperty('attempt_index');
    expect(failure.provider_exchanges[0]).not.toHaveProperty('token_usage');
    expect(JSON.stringify(failure.provider_exchanges)).not.toContain('private-secret');
  });

  it.each([
    ['openai-chat-completions', 'fixture-malformed-body{', 'Failed to parse chat completions response.'],
    ['openai-chat-completions', '{"choices":[]}', 'Chat completions response contains no choices'],
    ['openai-responses', 'fixture-malformed-body{', 'Failed to parse OpenAI Responses payload.'],
    ['openai-responses', '{"status":"unknown"}', 'OpenAI Responses payload has missing or unknown status.'],
    ['openai-responses', '{"status":"completed"}', 'OpenAI Responses completed payload is missing output array.'],
  ] as const)('keeps fixed %s parse errors without presenting the body %#', async (protocol, body, message) => {
    const adapter = selectLlmProtocolAdapter(protocol);
    const response = new Response(body);
    const presentation = providerOutcomePresentation('fixture-malformed-body');
    const json = jest.spyOn(presentation, 'json');
    const readText = jest.fn((response: Response) => response.text());
    await expect(adapter.parseSuccess(candidate, response, options(), {
      signal: new AbortController().signal,
      onBodyDisposition: () => {},
      onData: () => {},
      readText,
    }, false, presentation)).rejects.toHaveProperty('failure', {
      kind: 'parse_error', provider: candidate.provider, message,
    });
    expect(readText).toHaveBeenCalledWith(response);
    expect(json).not.toHaveBeenCalled();
  });

  it.each([
    ['sample-alpha', 'sample-alpha and sample-beta', 'stop', '[REDACTED] and sample-beta', 'stop', 'normal_stop'],
    ['content_filter', 'content_filter and content_notice', 'content_filter', '[REDACTED] and content_notice', null, 'policy_stop'],
    ['REDACTED', 'a REDACTED echo', 'REDACTED', '', null, 'other'],
    ['D]x', 'D]xx', 'stop', '', 'stop', 'normal_stop'],
  ] as const)('admits only safe Chat content and finish presentation %#', async (apiKey, content, finish_reason, safe, displayedFinish, control) => {
    const value = realFixture('openai-chat-completions', apiKey);
    const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason }], usage: { total_tokens: 9 } })));
    const completion = await executeLlmProviderAttempt({ projectRoot: '.', ...value, capabilityRequest, options: options(), attemptContext });
    expect(new Headers(fetch.mock.calls[0]![1]!.headers).get('authorization')).toBe(`Bearer ${apiKey}`);
    expect(completion).toMatchObject({
      result: { kind: 'message', content: safe },
      chatFinishControl: control,
      provider_exchanges: [{ status: 'ok', response_status: 200, finish_reason: displayedFinish, token_usage: { total_tokens: 9 } }],
    });
  });

  it.each([
    [String.raw`{"fixture-\u0061lpha":1, "fixture-\u0061lpha":2}`, true, 'fixture-alpha'],
    [String.raw`{"value":"fixture-\u0061lpha",`, true, 'fixture-alpha'],
    [String.raw`{"value":"fixture-\u0062eta",`, false, 'fixture-alpha'],
    [String.raw`{"value":"fixture-\\u0061lpha",`, false, 'fixture-alpha'],
    ['{', false, 'fixture-alpha'],
    ['fixture-alpha{', true, 'fixture-alpha'],
    [String.raw`{"value":"fixture-\u0061lpha",`, false, undefined],
  ] as const)('uses only concrete encoded Chat argument evidence before acceptance %#', async (argumentsJson, refused, apiKey) => {
    const value = realFixture('openai-chat-completions', apiKey);
    const call = { id: 'example-call', type: 'function', function: { name: 'done', arguments: argumentsJson } };
    const http = capturedHttp();
    const first = { id: 'first', type: 'function', function: { name: 'probe', arguments: '{}' } };
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { tool_calls: [first, call] }, finish_reason: 'content_filter' }] })));
    const pending = executeLlmProviderAttempt({ projectRoot: '.', ...value, capabilityRequest, options: options(), attemptContext, outboundHttp: http.sink });
    if (refused) {
      const failure = await pending.catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(ProviderTurnFailure);
      expect(failure).toMatchObject({
        originalFailure: { failure: { kind: 'provider_protocol_error', status: 200 } },
        provider_exchanges: [{ status: 'error', response_status: 200, terminal_tool_fired: null }],
      });
      expect(JSON.stringify((failure as ProviderTurnFailure).provider_exchanges)).not.toContain(apiKey);
      expect(http.records.at(-1)).toMatchObject({ outcome: 'failed', error_code: 'provider_failure', status: 200 });
    } else {
      expect((await pending).result).toMatchObject({ kind: 'tool_calls', tool_calls: [first, call] });
    }
  });

  it.each([[42, '{}'], ['length', null], ['tool_calls', 5], ['tool_calls', {}]] as const)(
    'rejects invalid Chat wire types before parsed admission %#', async (finish_reason, args) => {
      const value = realFixture('openai-chat-completions');
      const first = { id: 'one', type: 'function', function: { name: 'write', arguments: '{}' } };
      const second = { id: 'two', type: 'function', function: { name: 'read', arguments: args } };
      jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
        choices: [{ finish_reason, message: { tool_calls: [first, second] } }],
      })));
      await expect(executeLlmProviderAttempt({ projectRoot: '.', ...value, capabilityRequest, options: options(), attemptContext }))
        .rejects.toMatchObject({ originalFailure: { failure: { kind: 'parse_error' } }, provider_exchanges: [{ status: 'error' }] });
    });

  it('rejects active credential content in a later finalized Codex call', async () => {
    const value = realFixture('openai-codex-backend', 'example-alpha');
    const events = ['{}', '{"value":"example-alpha"}'].map((args, index) => ({
      type: 'response.output_item.done', item: { type: 'function_call', id: `item-${index}`, name: 'probe', arguments: args },
    }));
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(
      [...events, { type: 'response.completed', response: { id: 'done' } }].map(event => `data: ${JSON.stringify(event)}\n\n`).join('')));
    await expect(executeLlmProviderAttempt({ projectRoot: '.', ...value, capabilityRequest, options: options(), attemptContext }))
      .rejects.toMatchObject({ originalFailure: { failure: { kind: 'provider_protocol_error' } }, provider_exchanges: [{ status: 'error' }] });
  });

  it('admits only safe completed Codex text, not its streamed provisional delta', async () => {
    const value = realFixture('openai-codex-backend', 'example-alpha');
    const event = (payload: unknown) => `data: ${JSON.stringify(payload)}\n\n`;
    const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(
      event({ type: 'response.output_text.delta', delta: 'provisional' }) +
      event({ type: 'response.output_item.done', item: { type: 'message', role: 'assistant', content: [
        { type: 'output_text', text: 'example-al' }, { type: 'output_text', text: 'pha and example-beta' },
      ] } }) +
      event({ type: 'response.completed', response: { id: 'fixture-response' } }),
    ));
    const completion = await executeLlmProviderAttempt({ projectRoot: '.', ...value, capabilityRequest, options: options(), attemptContext });
    expect(new Headers(fetch.mock.calls[0]![1]!.headers).get('authorization')).toBe('Bearer example-alpha');
    expect(completion).toMatchObject({
      result: { kind: 'message', content: '[REDACTED] and example-beta' },
      provider_exchanges: [{ status: 'ok', response_status: 200 }],
      chatFinishControl: 'absent',
    });
  });

  it.each([
    ['native member name', String.raw`{"type":"reasoning","example-\u0061lpha":"trace"},`],
    ['assembled text', '{"type":"message","content":[{"type":"output_text","text":"example-al"},{"type":"output_text","text":"pha"}]},'],
    ['native argument', String.raw`{"type":"function_call","name":"read","call_id":"second","arguments":"{\"key\":\"example-\\u0061lpha\","},`],
    ['safe control', String.raw`{"type":"reasoning","example-\u0062eta":"trace"},`],
  ] as const)('evaluates exact replay eligibility for %s alongside a safe executable call', async (witness, native) => {
    const value = realFixture('openai-responses', 'example-alpha');
    const serialized = `{ "status":"completed","output":[{"type":"function_call","id":"item","call_id":"next","name":"done","arguments":"{}"},${native.slice(0, -1)}] }`;
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(serialized, { status: 200 }));
    const pending = executeLlmProviderAttempt({ projectRoot: '.', ...value, capabilityRequest, options: options(), attemptContext });
    if (witness === 'safe control') {
      const success = await pending;
      expect(success.provider_private_context?.output).toEqual(JSON.parse(serialized).output);
      expect(success).toMatchObject({
        chatFinishControl: 'absent',
        result: { kind: 'tool_calls', tool_calls: [{ id: 'next', function: { name: 'done', arguments: '{}' } }] },
        provider_exchanges: [{ status: 'ok', response_status: 200, terminal_tool_fired: 'done' }],
      });
    } else {
      await expect(pending).rejects.toMatchObject({
        originalFailure: { failure: { kind: 'provider_protocol_error', status: 200 } },
        provider_exchanges: [{ status: 'error', response_status: 200, terminal_tool_fired: null }],
      });
    }
  });

  it.each(['http', 'responses', 'codex'] as const)('preserves exact %s refusal evidence with only direct safe diagnostics', async (transport) => {
    const apiKey = 'example-alpha';
    const escaped = String.raw`example-\u0061lpha`;
    const lookalike = String.raw`example-\u0062eta`;
    const privateOnly = 'unrelated-private-fixture-value';
    const fields = `"error": { "code":"content_filter", "message":"keep:${escaped}/${lookalike}" }, "${escaped}":"raw ${apiKey}", "duplicate":"${escaped}", "duplicate":"${lookalike}", "private_only":"${privateOnly}"`;
    const exact = transport === 'http' ? `{ ${fields} }`
      : transport === 'responses' ? `{ "status":"failed", ${fields} }`
        : `{ "type":"error", ${fields} }`;
    const protocol = transport === 'http' ? 'openai-chat-completions'
      : transport === 'responses' ? 'openai-responses' : 'openai-codex-backend';
    const value = realFixture(protocol, apiKey);
    const status = transport === 'http' ? 403 : 200;
    const observed = capturedHttp();
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(transport === 'codex' ? `data: ${exact}\n\n` : exact, { status }));
    const error = await executeLlmProviderAttempt({ projectRoot: '.', ...value, capabilityRequest, options: options(), attemptContext, outboundHttp: observed.sink }).catch((error: unknown) => error);
    if (!(error instanceof ProviderTurnFailure) || !(error.originalFailure instanceof LlmRequestError))
      throw new Error('Expected classified refusal');
    const failure = error.originalFailure.failure;
    if (failure.kind !== 'content_policy') throw new Error('Expected content policy refusal');
    expect(failure.status).toBe(status);
    expect(failure.providerResponse).toBe(exact);
    const prefix = transport === 'http' ? 'LLM request failed (HTTP 403)'
      : transport === 'responses' ? 'OpenAI Responses provider failed response before completion'
        : 'OpenAI Codex stream error: content_filter';
    expect(failure.message).toBe(`${prefix}: keep:[REDACTED]/example-beta`);
    expect(error.provider_exchanges).toMatchObject([{ status: 'error', response_status: status, error: { message: failure.message } }]);
    for (const value of [apiKey, privateOnly])
      expect(JSON.stringify(error.provider_exchanges)).not.toContain(value);
    expect(JSON.stringify(observed.records)).not.toContain(apiKey);
  });

  it('omits a Codex formatted error whose separator recreates a matched code', async () => {
    const value = realFixture('openai-codex-backend', ': Q');
    const data = String.raw`{ "type":"error", "error":{ "code":"\u003a Q", "message":"Q ordinary message" } }`;
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(`data: ${data}\n\n`));
    const error = await executeLlmProviderAttempt({ projectRoot: '.', ...value, capabilityRequest, options: options(), attemptContext }).catch((error: unknown) => error);
    expect(error).toMatchObject({
      message: '',
      originalFailure: { message: '', diagnostics: { providerCode: '[REDACTED]' } },
      provider_exchanges: [{ status: 'error', response_status: 200, error: { message: '' } }],
    });
    expect(error).toHaveProperty('originalFailure.failure', {
      kind: 'provider_protocol_error', provider: 'openai-codex', status: 200, message: '',
    });
  });

  it('retains the full presented Codex ordinary fallback when there is no direct message', async () => {
    const value = realFixture('openai-codex-backend', 'example-alpha');
    const prefix = `{"type":"error","detail":"${'x'.repeat(510)}`;
    const data = `${prefix} example-alpha useful-tail"}`;
    const message = `OpenAI Codex stream error: ${prefix} [REDACTED] useful-tail"}`;
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(`data: ${data}\n\n`));
    const error = await executeLlmProviderAttempt({ projectRoot: '.', ...value, capabilityRequest, options: options(), attemptContext }).catch((error: unknown) => error);
    expect(error).toHaveProperty('originalFailure.failure', {
      kind: 'provider_protocol_error', provider: 'openai-codex', status: 200, message,
    });
    expect(error).toMatchObject({
      provider_exchanges: [{ status: 'error', response_status: 200, error: { message } }],
    });
  });

  it('checks composed refusal messages even when separately presented pieces contain no match', async () => {
    const value = realFixture('openai-codex-backend', 'content_filter: Q');
    const exact = '{"type":"error","error":{"code":"content_filter","message":"Q explanation"}}';
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(`data: ${exact}\n\n`));
    const error = await executeLlmProviderAttempt({ projectRoot: '.', ...value, capabilityRequest, options: options(), attemptContext }).catch((error: unknown) => error);
    expect(error).toMatchObject({
      originalFailure: { failure: { kind: 'content_policy', status: 200, providerResponse: exact, message: '' } },
      provider_exchanges: [{ status: 'error', error: { message: '' } }],
    });
  });

  it.each([
    ['plain output example-alpha and example-beta', 'text/plain', 'plain output [REDACTED] and example-beta'],
    [String.raw`{ "lost":"example-\u0061lpha"`, 'application/json', '[OMITTED_PROVIDER_RESPONSE]'],
    [String.raw`{ "note":"example-\u0061lpha and example-\u0062eta" }`, 'application/json', String.raw`{ "note":"[REDACTED] and example-beta" }`],
  ] as const)('uses projected body detail in the HTTP failure message %#', async (body, contentType, safeBody) => {
    const value = fixture(selectLlmProtocolAdapter('openai-chat-completions'), { baseUrl: 'https://provider.test', apiKey: 'example-alpha' });
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(body, { status: 400, headers: { 'content-type': contentType } }));
    const error = await executeLlmProviderAttempt({ projectRoot: '.', ...value, capabilityRequest, options: options(), attemptContext }).catch((error: unknown) => error);
    expect(error).toMatchObject({
      originalFailure: { failure: { kind: 'provider_protocol_error', status: 400, message: `LLM provider protocol error (HTTP 400): ${safeBody}` } },
      provider_exchanges: [{ status: 'error', response_status: 400, error: { message: `LLM provider protocol error (HTTP 400): ${safeBody}` } }],
    });
  });

  it('projects the complete HTTP JSON before bounding message detail and diagnostic code', async () => {
    const value = realFixture('openai-chat-completions', 'example-alpha');
    const prefix = `{ "note":"${'n'.repeat(480)}`;
    const raw = `${prefix}example-\\u0061lpha", "error":{"code":"${'c'.repeat(504)}example-\\u0061lpha"}}`;
    const display = `${prefix}[REDACTED]", "error":{"code":"${'c'.repeat(504)}[REDACTED]"}}`.slice(0, 500);
    const message = `LLM provider protocol error (HTTP 400): ${display}`;
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(raw, { status: 400 }));
    const error = await executeLlmProviderAttempt({ projectRoot: '.', ...value, capabilityRequest, options: options(), attemptContext }).catch((error: unknown) => error);
    expect(error).toHaveProperty('originalFailure.failure', {
      kind: 'provider_protocol_error', provider: candidate.provider, status: 400, message,
    });
    expect(error).toMatchObject({
      originalFailure: {
        diagnostics: { providerCode: '[OMITTED_OVERSIZE_PROVIDER_CODE]', providerCodeTruncated: true },
      },
      provider_exchanges: [{ status: 'error', response_status: 400, error: { message } }],
    });
  });

  it('projects escaped Responses failure message and code without changing the HTTP 200 classification', async () => {
    const value = realFixture('openai-responses', 'example-alpha');
    const raw = String.raw`{"status":"failed","error":{"code":"example-\u0061lpha","message":"example-\u0061lpha and example-\u0062eta"}}`;
    const message = 'OpenAI Responses provider failed response before completion: [REDACTED] and example-beta';
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(raw));
    const error = await executeLlmProviderAttempt({ projectRoot: '.', ...value, capabilityRequest, options: options(), attemptContext }).catch((error: unknown) => error);
    expect(error).toMatchObject({
      originalFailure: {
        message,
        failure: { kind: 'server_transient', status: 200, message },
        diagnostics: { providerCode: '[REDACTED]', providerCodeTruncated: false },
      },
      provider_exchanges: [{ status: 'error', response_status: 200, error: { message } }],
    });
  });

  it.each(['openai-chat-completions', 'openai-responses', 'openai-codex-backend', 'error-body'] as const)('keeps exact owner body abort evidence for %s', async protocol => {
    jest.useFakeTimers();
    const owner = new AbortController(); const reason = new Error('body owner stopped');
    const value = fixture();
    if (protocol !== 'error-body') value.plan.adapter = { ...selectLlmProtocolAdapter(protocol), deriveWire: value.plan.adapter.deriveWire };
    let stream!: ReturnType<typeof controlledResponse>;
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => { stream = controlledResponse(init!.signal!, protocol === 'error-body' ? 503 : 200); return stream.response; });
    const pending = executeLlmProviderAttempt({ projectRoot: '.', registry: value.registry, plan: value.plan, capabilityRequest, options: options(owner.signal), attemptContext }).catch(error => error);
    try {
      await jest.advanceTimersByTimeAsync(0);
      owner.abort(reason);
      const failure = await pending;
      expect(failure.originalFailure).toBe(reason);
      expect(failure.provider_exchanges).toMatchObject([{ status: 'error', error: { name: 'Error', message: 'body owner stopped' } }]);
      expect(stream.response.body!.locked).toBe(false);
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      owner.abort(new Error('test cleanup'));
      stream?.close();
      await pending;
    }
  });
  it.each(['openai-chat-completions', 'openai-responses', 'error-body'] as const)('times out partial silent %s bodies without swallowing raw timeout evidence', async protocol => {
    jest.useFakeTimers();
    const owner = new AbortController();
    const value = realFixture(protocol === 'error-body' ? 'openai-chat-completions' : protocol, 'synthetic');
    let stream!: ReturnType<typeof controlledResponse>;
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      stream = controlledResponse(init!.signal!, protocol === 'error-body' ? 503 : 200);
      stream.send('{'); return stream.response;
    });
    const pending = executeLlmProviderAttempt({ projectRoot: '.', registry: value.registry, plan: value.plan, capabilityRequest, options: options(owner.signal), attemptContext }).catch(error => error);
    try {
      await jest.advanceTimersByTimeAsync(120000);
      expect(await pending).toMatchObject({
        provider_exchanges: [{ status: 'error', error: { name: 'ProviderInactivityTimeoutError', message: 'Provider request inactive for 120000 ms.' } }],
        originalFailure: { failure: protocol === 'error-body'
          ? { kind: 'server_transient', status: 503, outage: 'temporary_service' }
          : { kind: 'timeout', outage: 'inactivity' } },
      });
      expect((await pending).provider_exchanges).toHaveLength(1);
      expect(stream.response.body!.locked).toBe(false);
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      owner.abort(new Error('test cleanup'));
      stream?.close();
      await pending;
    }
  });

  const timing = { 'retry-after': '3600' };
  const reset = '2030-10-01T10:00:00Z';
  const wrapper = JSON.stringify({ error: { message: 'Upstream HTTP 503: Too many concurrent requests' } });
  it.each(['openai-responses', 'openai-codex-backend'] as const)('rejects challenged %s service proof even on an opened response', async protocol => {
    const body = protocol === 'openai-responses'
      ? '{"status":"failed","error":{"code":"service_unavailable"}}'
      : 'data: {"type":"error","status":503}\n\n';
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(body, { headers: { 'www-authenticate': '' } }));
    const result = await executeLlmProviderAttempt({
      projectRoot: '.', ...realFixture(protocol, 'synthetic'), capabilityRequest, options: options(), attemptContext,
    }).catch(error => error);
    expect(result.originalFailure.failure).toMatchObject({ kind: 'server_transient', status: 200 });
    expect(result.originalFailure.failure).not.toHaveProperty('outage');
  });
  it.each<[number, Record<string, string>, string, string, string?]>([
    [503, timing, 'inactivity', 'server_transient', 'temporary_service'],
    [503, timing, 'deadline', 'timeout'],
    [500, {}, 'inactivity', 'server_transient'],
    [408, {}, 'inactivity', 'server_transient'],
    [408, timing, 'inactivity', 'rate_limit'],
    [429, timing, 'deadline', 'rate_limit'],
    [429, { 'x-ratelimit-reset': reset }, 'inactivity', 'rate_limit'],
    [403, timing, 'inactivity', 'auth_permanent'],
    [400, {}, 'deadline', 'provider_protocol_error'],
    [401, {}, 'inactivity', 'auth_permanent'],
    [401, { ...timing, 'www-authenticate': 'challenge' }, 'deadline', 'auth_permanent'],
    [200, {}, 'deadline', 'timeout'],
  ])('retains only header evidence on %i %j %s', async (status, headers, clock, kind, outage = undefined) => {
    jest.useFakeTimers();
    const owner = new AbortController();
    const http = capturedHttp();
    const capture = jest.fn();
    let stream!: ReturnType<typeof controlledResponse>;
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      stream = controlledResponse(init!.signal!, status);
      for (const [key, value] of Object.entries(headers)) stream.response.headers.set(key, value);
      stream.send(status === 401 ? wrapper : '{"error":{"code":"server_is_overloaded","message":"partial-marker"}}');
      return stream.response;
    });
    const pending = executeLlmProviderAttempt({
      projectRoot: '.', ...realFixture('openai-chat-completions'), capabilityRequest, options: options(owner.signal),
      attemptContext, outboundHttp: http.sink, diagnostics: { capture } as never,
    }).catch(error => error);
    try {
      if (clock === 'deadline') {
        for (let i = 0; i < 8; i++) {
          await jest.advanceTimersByTimeAsync(100_000);
          stream.send(' ');
        }
        await jest.advanceTimersByTimeAsync(100_000);
      } else await jest.advanceTimersByTimeAsync(120_000);
      const failure = await pending;
      const effective = failure.originalFailure.failure;
      expect(effective.kind).toBe(kind);
      expect(effective.outage).toBe(outage);
      expect(effective.status).toBe(kind === 'timeout' ? undefined : status);
      if (kind === 'rate_limit')
        expect(effective).toMatchObject(headers['retry-after'] ? { retryAfterMs: 3600000 } : { resetsAt: reset });
      expect(failure.provider_exchanges).toMatchObject([{ status: 'error', error: {
        name: clock === 'deadline' ? 'ProviderRequestDeadlineError' : 'ProviderInactivityTimeoutError',
      } }]);
      expect(failure.provider_exchanges[0].response_status).toBeUndefined();
      expect(failure.provider_exchanges[0].error).not.toHaveProperty('status');
      expect(capture).toHaveBeenCalledTimes(1);
      expect(capture.mock.calls[0]![0]).toMatchObject({ failureKind: 'timeout', httpStatus: status, providerCode: null, embeddedStatus: null });
      expect(http.records.filter(event => event.event === 'outbound_http_terminal')).toMatchObject([
        { outcome: 'timeout', status, error_code: clock, body_disposition: 'incomplete' },
      ]);
      expect(JSON.stringify([effective, failure.provider_exchanges, http.records])).not.toContain('partial-marker');
      expect(stream.response.body!.locked).toBe(false);
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      owner.abort();
      stream?.close();
      await pending;
    }
  });

  it('uses a completed wrapper but keeps an owner racing the silent 401 timer authoritative', async () => {
    jest.useFakeTimers();
    const owner = new AbortController();
    const reason = new Error('owner stopped');
    let stream!: ReturnType<typeof controlledResponse>;
    const http = capturedHttp();
    jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(wrapper, { status: 401 }))
      .mockImplementationOnce(async (_url, init) => {
        const signal = init!.signal!;
        stream = controlledResponse(signal, 401);
        stream.send(wrapper);
        signal.addEventListener('abort', () => owner.abort(reason), { once: true });
        return stream.response;
      });
    const run = () => executeLlmProviderAttempt({
      projectRoot: '.', ...realFixture('openai-chat-completions'), capabilityRequest, options: options(owner.signal),
      attemptContext, outboundHttp: http.sink,
    }).catch(error => error);
    expect((await run()).originalFailure.failure.kind).toBe('server_overloaded');
    const pending = run();
    await jest.advanceTimersByTimeAsync(120_000);
    expect((await pending).originalFailure).toBe(reason);
    expect(http.records.at(-1)).toMatchObject({ outcome: 'cancelled', error_code: 'owner_abort', status: 401 });
    expect(stream.response.body!.locked).toBe(false);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('allows dispatched Codex data over several windows but never re-arms after valid completion', async () => {
    jest.useFakeTimers();
    const owner = new AbortController();
    const value = fixture(); value.plan.adapter = { ...selectLlmProtocolAdapter('openai-codex-backend'), deriveWire: value.plan.adapter.deriveWire };
    let stream!: ReturnType<typeof controlledResponse>;
    let effective!: AbortSignal;
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      effective = init!.signal!; stream = controlledResponse(effective); return stream.response;
    });
    const pending = executeLlmProviderAttempt({ projectRoot: '.', registry: value.registry, plan: value.plan, capabilityRequest, options: options(owner.signal), attemptContext });
    try {
      await jest.advanceTimersByTimeAsync(0);
      for (let i = 0; i < 3; i++) {
        await jest.advanceTimersByTimeAsync(119000);
        stream.send('data: {"type":"response.output_text.delta","delta":"provisional"}\n\n');
        await jest.advanceTimersByTimeAsync(0);
      }
      await jest.advanceTimersByTimeAsync(119999);
      stream.send('data: {"type":"response.output_item.done","item":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"known success"}]}}\n\ndata: {"type":"response.completed","response":{"id":"r"}}\n\n');
      const completion = await pending;
      expect(completion).toMatchObject({ result: { kind: 'message', content: 'known success' }, provider_exchanges: [{ status: 'ok' }] });
      expect(stream.response.body!.locked).toBe(false);
      stream.close();
      await jest.advanceTimersByTimeAsync(240000);
      expect(effective.aborted).toBe(false);
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      owner.abort(new Error('test cleanup'));
      stream?.close();
      await pending.catch(() => {});
    }
  });

  it.each([': keepalive\n\n', 'event: heartbeat\nunknown: field\n\n', 'data: {"type":'])( 'does not treat Codex framing traffic %p as activity', async traffic => {
    jest.useFakeTimers();
    const owner = new AbortController();
    const value = fixture(); value.plan.adapter = { ...selectLlmProtocolAdapter('openai-codex-backend'), deriveWire: value.plan.adapter.deriveWire };
    let stream!: ReturnType<typeof controlledResponse>;
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => { stream = controlledResponse(init!.signal!); return stream.response; });
    const pending = executeLlmProviderAttempt({ projectRoot: '.', registry: value.registry, plan: value.plan, capabilityRequest, options: options(owner.signal), attemptContext }).catch(error => error);
    try {
      await jest.advanceTimersByTimeAsync(0);
      for (let i = 0; i < 3; i++) { await jest.advanceTimersByTimeAsync(30000); stream.send(traffic); await jest.advanceTimersByTimeAsync(0); }
      await jest.advanceTimersByTimeAsync(30000);
      expect(await pending).toMatchObject({ originalFailure: { failure: { kind: 'timeout', outage: 'inactivity' } }, provider_exchanges: [{ status: 'error', error: { name: 'ProviderInactivityTimeoutError' } }] });
      expect(stream.response.body!.locked).toBe(false);
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      owner.abort(new Error('test cleanup'));
      stream?.close();
      await pending;
    }
  });

  it.each(['openai-chat-completions', 'openai-responses'] as const)('permits slowly arriving nonempty %s JSON bytes', async protocol => {
    jest.useFakeTimers();
    const owner = new AbortController();
    const value = fixture(); value.plan.adapter = selectLlmProtocolAdapter(protocol);
    let stream!: ReturnType<typeof controlledResponse>;
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => { stream = controlledResponse(init!.signal!); return stream.response; });
    const body = protocol === 'openai-responses'
      ? '{"id":"r","status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"ok"}]}]}'
      : '{"choices":[{"message":{"content":"ok"},"finish_reason":"stop"}]}';
    const pending = executeLlmProviderAttempt({ projectRoot: '.', registry: value.registry, plan: value.plan, capabilityRequest, options: options(owner.signal), attemptContext });
    try {
      await jest.advanceTimersByTimeAsync(0);
      for (const chunk of [body.slice(0, 10), body.slice(10, 20), body.slice(20)]) {
        await jest.advanceTimersByTimeAsync(119000); stream.send(chunk); await jest.advanceTimersByTimeAsync(0);
      }
      stream.close();
      expect(await pending).toMatchObject({ result: { kind: 'message', content: 'ok' }, provider_exchanges: [{ status: 'ok' }] });
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      owner.abort(new Error('test cleanup'));
      stream?.close();
      await pending.catch(() => {});
    }
  });
  it('fails fast for an impossible transport protocol', () => {
    expect(() => selectLlmProtocolAdapter('unexpected' as never)).toThrow("Unsupported LLM transport protocol 'unexpected'.");
  });

  it('fails an already cancelled attempt before credentials, wire derivation, or fetch', async () => {
    const reason = new Error('already stopped'); const controller = new AbortController(); controller.abort(reason); const value = fixture(); const fetchSpy = jest.spyOn(globalThis, 'fetch');
    await expect(executeLlmProviderAttempt({ projectRoot: '.', registry: value.registry, plan: value.plan, capabilityRequest, options: options(controller.signal), attemptContext })).rejects.toBe(reason);
    expect(value.trace).toEqual([]); expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('throws the singular integrity error before capability, credentials, wire, recorder, or fetch', async () => {
    const value = fixture(); value.plan.request.serializedBody = '{"corrupt":true}'; const fetchSpy = jest.spyOn(globalThis, 'fetch');
    const pending = executeLlmProviderAttempt({ projectRoot: '.', registry: value.registry, plan: value.plan, capabilityRequest, options: options(), attemptContext });
    await expect(pending).rejects.toBeInstanceOf(CandidateRequestPlanIntegrityError); expect(value.trace).toEqual([]); expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('throws the internal admission-integrity error before credentials, wire, recorder, or fetch when the admitted binding no longer supports its request', async () => {
    const value = fixture(); value.plan.capabilities = { ...capabilities, toolsMode: 'unsupported' }; const opts = options(); opts.tools = [{ type: 'function', function: { name: 'x', description: 'x', parameters: {} } }]; const fetchSpy = jest.spyOn(globalThis, 'fetch');
    let rejection: unknown;
    try {
      await executeLlmProviderAttempt({ projectRoot: '.', registry: value.registry, plan: value.plan, capabilityRequest: { ...capabilityRequest, requiresTools: true }, options: opts, attemptContext });
      throw new Error('Expected admission integrity failure.');
    } catch (error) { rejection = error; }
    expect(rejection).toBeInstanceOf(AdmissionIntegrityError);
    expect(rejection).not.toBeInstanceOf(LlmRequestError);
    expect((rejection as LlmRequestError).failure).toBeUndefined();
    expect((rejection as AdmissionIntegrityError).message).toContain('no longer supports its bound capability request');
    expect(value.trace).toEqual([]); expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('admits with the explicit retained request instead of recomputing from transport options', async () => {
    const value = fixture();
    value.plan.capabilities = { ...capabilities, toolsMode: 'unsupported' };
    const opts = options();
    opts.tools = [{ type: 'function', function: { name: 'x', description: 'x', parameters: {} } }];
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));

    await expect(executeLlmProviderAttempt({ projectRoot: '.', registry: value.registry, plan: value.plan, capabilityRequest, options: opts, attemptContext }))
      .resolves.toMatchObject({ result: { kind: 'message', content: 'ok' } });
    expect(value.trace).toEqual(['credentials', 'wire']);
  });

  it('resolves credentials before wire derivation and settles one success with terminal evidence', async () => {
    const value = fixture({ parseSuccess: async () => ({ result: { kind: 'tool_calls', tool_calls: [{ id: '1', type: 'function', function: { name: 'done', arguments: '{}' } }], usage: { total_tokens: 2 } }, finishReason: 'tool_calls' }) });
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => { value.trace.push('fetch'); return new Response('{}', { status: 200 }); });
    const result = await executeLlmProviderAttempt({ projectRoot: '.', registry: value.registry, plan: value.plan, capabilityRequest, options: options(), attemptContext });
    expect(value.trace).toEqual(['credentials', 'wire', 'fetch']); expect(result.provider_exchanges).toHaveLength(1); expect(result.provider_exchanges[0]).toMatchObject({ status: 'ok', response_status: 200, terminal_tool_fired: 'done' });
  });

  it('retains exact wire bytes and known successful evidence when abort arrives during successful parsing', async () => {
    const controller = new AbortController(); const reason = new Error('stopped after provider success');
    const value = fixture({ parseSuccess: async () => { controller.abort(reason); return { result: { kind: 'message', content: 'known success' }, finishReason: 'stop' }; } });
    const wire = ' {"é":1,"A":2} \n';
    value.plan.request.serializedBody = wire;
    value.plan.request.requestHash = createHash('sha256').update(wire, 'utf8').digest('hex');
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));
    const result = await executeLlmProviderAttempt({ projectRoot: '.', registry: value.registry, plan: value.plan, capabilityRequest, options: options(controller.signal), attemptContext });
    expect(fetchSpy.mock.calls[0]![1]!.body).toBe(wire);
    expect(result).toMatchObject({ result: { kind: 'message', content: 'known success' }, provider_exchanges: [{ status: 'ok', response_status: 200 }] });
    expect(result.provider_exchanges).toHaveLength(1);
    expect(controller.signal.aborted).toBe(true);
  });

  it('evaluates generic capabilities once before credentials, wire derivation, and fetch', async () => {
    const value = fixture();
    let capabilityReads = 0;
    value.plan.capabilities = {
      ...capabilities,
      get exclusiveToolChoiceSupport() {
        capabilityReads += 1;
        return 'native' as const;
      },
    };
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      value.trace.push('fetch');
      return new Response('{}', { status: 200 });
    });
    await executeLlmProviderAttempt({ projectRoot: '.', registry: value.registry, plan: value.plan, capabilityRequest, options: options(), attemptContext });
    expect(capabilityReads).toBe(1);
    expect(value.trace).toEqual(['credentials', 'wire', 'fetch']);
  });

  it.each([undefined, 'fixture-distinct-bearer'])('bounds native Chat dispatch failure with bearer %p', async apiKey => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-chat-dispatch-'));
    try {
      const { plan, registry } = fixture(selectLlmProtocolAdapter('openai-chat-completions'), {
        baseUrl: overrideBaseUrl, apiKey,
      });
      let nativeRejection: unknown;
      const fetchStub = jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        try {
          new Request(input, init);
        } catch (error) {
          nativeRejection = error;
          throw error;
        }
        throw new Error('Expected Request construction to reject');
      });
      const { records: observed, sink } = capturedHttp();
      const failure: unknown = await executeLlmProviderAttempt({
        projectRoot, registry, plan, capabilityRequest, options: options(), attemptContext,
        outboundHttp: sink,
      }).catch(error => error);
      expect(fetchStub).toHaveBeenCalledTimes(1);
      const [input, init] = fetchStub.mock.calls[0]!;
      expect(input).toBe(`${overrideBaseUrl}/v1/chat/completions`);
      expect(new Headers(init?.headers).get('authorization')).toBe(apiKey ? `Bearer ${apiKey}` : null);
      expect(String(nativeRejection)).toContain(inertUserinfo);
      expect(observed.map(event => event.event)).toEqual(['outbound_http_dispatch', 'outbound_http_terminal']);
      expect(observed[1]).toMatchObject({ outcome: 'failed', error_code: 'network' });
      expect(observed[1]).not.toHaveProperty('status');
      if (!(failure instanceof ProviderTurnFailure) || !(failure.originalFailure instanceof LlmRequestError))
        throw new Error('Expected a classified provider attempt failure');
      const safe = failure.originalFailure;
      expect(failure.message).toBe(dispatchMessage);
      expect(failure.cause).toBe(safe);
      expect(safe).not.toBe(nativeRejection);
      expect(safe).not.toHaveProperty('cause');
      expect(safe.failure).toEqual({ kind: 'unknown', provider: candidate.provider, message: dispatchMessage });
      const [exchange] = failure.provider_exchanges;
      expect(failure.provider_exchanges).toHaveLength(1);
      expect(exchange?.response_status).toBeUndefined();
      expect(exchange).toMatchObject({ status: 'error', error: { name: 'LlmRequestError', message: dispatchMessage } });
      expect(exchange).not.toHaveProperty('error.status');
      const diagnostics = JSON.stringify([observed, failure.message, failure.stack, safe.stack, safe.failure, exchange?.status === 'error' && exchange.error]);
      for (const privateSpelling of ['fixture-user', 'fixture-password', 'fixture-distinct-bearer'])
        expect(diagnostics).not.toContain(privateSpelling);
    } finally {
      rmSync(projectRoot, { recursive: true });
    }
  });

  it('does not apply dispatch mapping to separately received Chat prose', async () => {
    const { plan, registry } = fixture(selectLlmProtocolAdapter('openai-chat-completions'), {
      baseUrl: overrideBaseUrl, apiKey: 'fixture-distinct-bearer',
    });
    const content = `The example is ${overrideBaseUrl}.`;
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content }, finish_reason: 'stop' }],
    })));
    await expect(executeLlmProviderAttempt({
      projectRoot: '.', registry, plan, capabilityRequest, options: options(), attemptContext,
    })).resolves.toMatchObject({ result: { kind: 'message', content }, provider_exchanges: [{ status: 'ok' }] });
  });

  it.each([
    { error: 'socket closed', classification: { kind: 'unknown' } },
    {
      error: Object.assign(new Error('native detail', { cause: new Error('nested detail') }), { code: 'ECONNRESET' }),
      classification: { kind: 'timeout', outage: 'transient_network' },
    },
    {
      error: Object.assign(new Error('native abort detail'), { name: 'AbortError' }),
      classification: { kind: 'cancelled', reason: 'abort' },
    },
  ])('classifies original dispatch evidence as $classification.kind before replacing its message', async ({ error, classification }) => {
    const value = fixture();
    jest.spyOn(globalThis, 'fetch').mockRejectedValue(error);
    const failure: unknown = await executeLlmProviderAttempt({
      projectRoot: '.', registry: value.registry, plan: value.plan, capabilityRequest, options: options(), attemptContext,
    }).catch(caught => caught);
    if (!(failure instanceof ProviderTurnFailure) || !(failure.originalFailure instanceof LlmRequestError))
      throw new Error('Expected a classified provider attempt failure');
    expect(failure.provider_exchanges).toMatchObject([{ status: 'error', error: { name: 'LlmRequestError', message: dispatchMessage } }]);
    expect(failure.originalFailure.failure).toEqual({ ...classification, provider: candidate.provider, message: dispatchMessage });
    expect(failure.originalFailure).not.toHaveProperty('cause');
  });

  it('recognizes only its actual pre-header inactivity reason', async () => {
    jest.useFakeTimers();
    jest.spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new ProviderInactivityTimeoutError())
      .mockImplementationOnce((_url, init) => pendingHeaders(init!.signal!));
    const run = () => executeLlmProviderAttempt({
      projectRoot: '.', ...fixture(), capabilityRequest, options: options(), attemptContext,
    }).catch(error => error);
    expect((await run()).originalFailure.failure).not.toHaveProperty('outage');
    const pending = run();
    await jest.advanceTimersByTimeAsync(120_000);
    expect((await pending).originalFailure.failure).toMatchObject({ kind: 'timeout', outage: 'inactivity' });
    expect(jest.getTimerCount()).toBe(0);
  });

  it.each(['openai-chat-completions', 'openai-responses'] as const)('uses only rejected OK %s reads for safe network refinement', async protocol => {
    const error = new TypeError('private-native-text', { cause: { code: 'UND_ERR_SOCKET' } });
    const fetch = jest.spyOn(globalThis, 'fetch');
    fetch.mockImplementation(async (_url, init) => {
      const stream = controlledResponse(init!.signal!, fetch.mock.calls.length === 1 ? 200 : 429);
      stream.error(error);
      return stream.response;
    });
    const run = (value = realFixture(protocol, 'synthetic')) => executeLlmProviderAttempt({
      projectRoot: '.', ...value, capabilityRequest, options: options(), attemptContext,
    }).catch(error => error);
    const failed = await run();
    expect(failed.originalFailure.failure).toMatchObject({ kind: 'unknown', outage: 'transient_network', message: 'Provider response read failed.' });
    expect(failed.originalFailure).not.toHaveProperty('cause');
    expect(JSON.stringify(failed.provider_exchanges)).not.toContain('private-native-text');
    expect((await run()).originalFailure.failure.kind).toBe('rate_limit');
    fetch.mockResolvedValueOnce(new Response(''));
    expect((await run(fixture({ parseSuccess: async () => { throw error; } }))).originalFailure.failure).not.toHaveProperty('outage');
  });

  it('bounds native evidence to exact own data codes on dispatch or its immediate cause', async () => {
    const fetch = jest.spyOn(globalThis, 'fetch');
    const run = async (error: unknown) => {
      fetch.mockRejectedValueOnce(error);
      const result = await executeLlmProviderAttempt({
        projectRoot: '.', ...fixture(), capabilityRequest, options: options(), attemptContext,
      }).catch(error => error);
      return result.originalFailure.failure;
    };
    for (const code of ['ECONNRESET', 'ETIMEDOUT', 'ESOCKETTIMEDOUT', 'EPIPE', 'EAI_AGAIN', 'UND_ERR_SOCKET',
      'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT']) {
      expect(await run(new TypeError('private', { cause: { code } }))).toMatchObject({ outage: 'transient_network', message: dispatchMessage });
    }
    const getter = jest.fn(() => 'EPIPE');
    for (const error of [
      new Error('timeout ECONNRESET'), new TypeError('fetch failed'),
      ...['epipe', 'ENOTFOUND', 'ECONNREFUSED', 'ERR_TLS_CERT_ALTNAME_INVALID'].map(code => Object.assign(new Error(), { code })),
      Object.defineProperty(new Error(), 'code', { get: getter }),
      Object.defineProperty(new Error(), 'cause', { get: getter }),
      new Error('', { cause: { cause: { code: 'EPIPE' } } }),
      new Error('', { cause: new Proxy({ code: 'EPIPE' }, { getOwnPropertyDescriptor: () => { throw new Error('proxy inspected'); } }) }),
      Object.assign(new Error(), { name: 'AbortError', code: 'EPIPE' }),
    ]) expect(await run(error)).not.toHaveProperty('outage');
    expect(getter).not.toHaveBeenCalled();
  });

  it('records and retains an identity-equal custom owner reason without generic classification', async () => {
    const value = fixture(); const controller = new AbortController(); const reason = new Error('owner stopped'); jest.spyOn(globalThis, 'fetch').mockImplementation(async () => { controller.abort(reason); throw reason; });
    const failure = await executeLlmProviderAttempt({ projectRoot: '.', registry: value.registry, plan: value.plan, capabilityRequest, options: options(controller.signal), attemptContext }).catch(error => error);
    expect(failure.originalFailure).toBe(reason);
    expect(failure.provider_exchanges).toMatchObject([{ status: 'error', error: { name: 'Error', message: 'owner stopped' } }]);
  });

  it('does not relabel a distinct error merely because the signal is aborted', async () => {
    const value = fixture(); const controller = new AbortController(); const reason = new Error('same'); const distinct = new Error('same'); jest.spyOn(globalThis, 'fetch').mockImplementation(async () => { controller.abort(reason); throw distinct; });
    await expect(executeLlmProviderAttempt({ projectRoot: '.', registry: value.registry, plan: value.plan, capabilityRequest, options: options(controller.signal), attemptContext })).rejects.toMatchObject({ originalFailure: { failure: { kind: 'unknown' } } });
  });

  it('records typed HTTP status before exposing the same typed recovery failure', async () => {
    const value = fixture(); jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('bad', { status: 503 }));
    await expect(executeLlmProviderAttempt({ projectRoot: '.', registry: value.registry, plan: value.plan, capabilityRequest, options: options(), attemptContext })).rejects.toMatchObject({ provider_exchanges: [{ status: 'error', response_status: 503, error: { name: 'LlmRequestError', status: 503 } }], originalFailure: { failure: { kind: 'server_transient', status: 503 } } });
  });

  it('records a parser-produced typed failure exactly once before exposing it unchanged to recovery', async () => {
    const parseFailure = new LlmRequestError({ kind: 'server_transient', provider: 'test', status: 200, message: 'malformed provider payload' });
    const value = fixture({ parseSuccess: async () => { throw parseFailure; } });
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));
    await expect(executeLlmProviderAttempt({ projectRoot: '.', registry: value.registry, plan: value.plan, capabilityRequest, options: options(), attemptContext })).rejects.toMatchObject({
      provider_exchanges: [{ status: 'error', response_status: 200, error: { name: 'LlmRequestError', message: 'malformed provider payload', status: 200 } }],
      originalFailure: parseFailure,
    });
  });

  it('records a Codex-style typed SSE failure after HTTP 200 with no ok envelope', async () => {
    const streamFailure = new LlmRequestError({ kind: 'input_context_exhausted', provider: 'openai-codex', status: 200, message: 'context exhausted in stream' });
    const value = fixture({
      deriveWire: () => { value.trace.push('wire'); return { endpoint: 'https://provider.test/codex/responses', headers: {}, requestParams: {}, transport: 'codex' }; },
      parseSuccess: async () => { throw streamFailure; },
    });
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('data: failure\n\n', { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    try {
      await executeLlmProviderAttempt({ projectRoot: '.', registry: value.registry, plan: value.plan, capabilityRequest, options: options(), attemptContext });
      throw new Error('Expected provider attempt to fail.');
    } catch (error) {
      expect(error).toMatchObject({
        provider_exchanges: [{ status: 'error', response_status: 200, error: { name: 'LlmRequestError', message: 'context exhausted in stream', status: 200 } }],
        originalFailure: streamFailure,
      });
      expect((error as { provider_exchanges: Array<{ status: string }> }).provider_exchanges).toHaveLength(1);
      expect((error as { provider_exchanges: Array<{ status: string }> }).provider_exchanges).not.toContainEqual(expect.objectContaining({ status: 'ok' }));
    }
  });

  it('passes the original streaming response and body directly to the parser', async () => {
    const fetchedResponse = new Response('data: original\n\n', {
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
    });
    let parserResponse: Response | undefined;
    let parserBody: string | undefined;
    const value = fixture({
      deriveWire: () => {
        value.trace.push('wire');
        return {
          endpoint: 'https://provider.test/codex/responses',
          headers: {},
          requestParams: {},
          transport: 'codex',
        };
      },
      parseSuccess: async (_candidate, response, _options, consumption) => {
        parserResponse = response;
        parserBody = await consumption.readText(response);
        return { result: { kind: 'message', content: 'ok' }, finishReason: 'stop' };
      },
    });
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(fetchedResponse);

    await executeLlmProviderAttempt({
      attemptContext,
      projectRoot: '.',
      registry: value.registry,
      plan: value.plan,
      capabilityRequest,
      options: options(),
    });

    expect(parserResponse).toBe(fetchedResponse);
    expect(parserBody).toBe('data: original\n\n');
  });

  it('keeps credential/setup failure pre-attempt with no fetch or adapter wire work', async () => {
    const value = fixture();
    value.registry = { get: () => undefined } as never;
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    await expect(executeLlmProviderAttempt({ projectRoot: '.', registry: value.registry, plan: value.plan, capabilityRequest, options: options(), attemptContext })).rejects.toMatchObject({ failure: { kind: 'local_setup_error', reason: 'missing_provider' } });
    expect(value.trace).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('settles exactly one error envelope when HTTP classification throws', async () => {
    let classifications = 0;
    const value = fixture({
      classifyHttpFailure: (_candidate, response) => {
        classifications += 1;
        return new LlmRequestError({ kind: 'server_transient', provider: 'test', status: response.status, message: 'once' });
      },
    });
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('bad', { status: 503 }));
    try {
      await executeLlmProviderAttempt({ projectRoot: '.', registry: value.registry, plan: value.plan, capabilityRequest, options: options(), attemptContext });
      throw new Error('Expected provider attempt to fail.');
    } catch (error) {
      expect(classifications).toBe(1);
      expect((error as { provider_exchanges: unknown[] }).provider_exchanges).toHaveLength(1);
    }
  });
});
