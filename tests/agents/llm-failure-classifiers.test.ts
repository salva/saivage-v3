import { describe, expect, it, jest } from '@jest/globals';

import {
  classifyDirectProviderFailure,
  classifyHttpFailure,
  classifyTransportFailure,
  type LlmHttpTransport,
} from '../../src/agents/llm-failure-classifiers.js';
import { openAIChatAdapter } from '../../src/agents/llm-openai-chat-adapter.js';
import { openAICodexAdapter } from '../../src/agents/llm-openai-codex-adapter.js';
import { openAIResponsesAdapter } from '../../src/agents/llm-openai-responses-adapter.js';
import { providerOutcomePresentation } from '../../src/agents/provider-outcome-presentation.js';
import { toolsOpts } from '../helpers/llm-test-helpers.js';

const wrappedOverloadMessage = 'Upstream HTTP 503: Too many concurrent requests';
const structuredOverload = {
  type: 'authentication_error',
  code: null,
  param: null,
  message: 'authentication failed (status=503): {"error":"Too many concurrent requests"}',
};

function mockResponse(status: number, headers: Record<string, string> = {}): Response {
  return new Response(null, { status, headers });
}

function classify(
  transport: LlmHttpTransport,
  status: number,
  body: string,
  provider = transport === 'codex' ? 'openai-codex' : 'openai-chat',
) {
  return classifyHttpFailure(transport, mockResponse(status), body, { provider, model: 'm' }).failure;
}

describe('strict HTTP input-context classification', () => {
  it.each(['chat', 'responses', 'codex'] as const)('requires positive, compatible temporary service evidence on %s', transport => {
    for (const status of [502, 503, 504])
      expect(classify(transport, status, 'bad gateway')).toMatchObject({ kind: 'server_transient', status, outage: 'temporary_service' });
    for (const status of [408, 500, 529])
      expect(classify(transport, status, '')).not.toHaveProperty('outage');
    const service = { code: 'SeRvIcE_UnAvAiLaBlE', type: 'server_error' };
    expect(classify(transport, 500, JSON.stringify({ error: service }))).toHaveProperty('outage', 'temporary_service');
    expect(classify(transport, 400, JSON.stringify({ error: service }))).not.toHaveProperty('outage');
    for (const conflict of ['unauthorized', 'invalid_prompt', 'context_length_exceeded', 'content_filter', 'other', 7])
      expect(classify(transport, 503, JSON.stringify({ error: { ...service, type: conflict } }))).not.toHaveProperty('outage');
    expect(classify(transport, 503, JSON.stringify({ error: { message: 'content policy' } }))).not.toHaveProperty('outage');
    expect(classifyHttpFailure(transport, mockResponse(503, { 'www-authenticate': '' }), '', { provider: 'test', model: 'm' }).failure).not.toHaveProperty('outage');
  });
  it.each<[number, Record<string, unknown>, string]>([
    [503, {}, 'server_transient'],
    [403, {}, 'auth_permanent'],
    [401, { code: 'rate_limit' }, 'auth_permanent'],
    [429, { code: 'server_error' }, 'rate_limit'],
    [400, { code: 'usage_limit_reached' }, 'rate_limit'],
    [400, { code: 'context_length_exceeded' }, 'input_context_exhausted'],
    [403, { code: 'content_filter' }, 'content_policy'],
    [400, { code: 'context_length_exceeded', message: 'content policy' }, 'provider_protocol_error'],
    [400, {}, 'rate_limit'],
  ])('HTTP and opened terminal explicit evidence outranks timing: %s %p', (status, error, kind) => {
    const http = classifyHttpFailure('codex', mockResponse(status, { 'retry-after': '120', 'x-ratelimit-reset': '2026-10-01T12:00:00Z' }), JSON.stringify({ error }), { provider: 'test', model: 'm' }).failure;
    const terminal = classifyDirectProviderFailure({ provider: 'test', source: { kind: 'opened_response_terminal', responseStatus: 200, embeddedStatus: status }, error, allowedContextParams: ['input'], message: () => 'failed', refusalMessage: () => 'refused', providerResponse: JSON.stringify(error), retryAfterMs: 120000, resetsAt: '2026-10-01T12:00:00Z' });
    expect(http).toMatchObject({ kind, status });
    expect(terminal).toMatchObject({ kind, status: 200 });
    if (kind === 'rate_limit') {
      expect(http).toMatchObject({ retryAfterMs: 120000, resetsAt: '2026-10-01T12:00:00Z' });
      expect(terminal).toMatchObject({ retryAfterMs: 120000, resetsAt: '2026-10-01T12:00:00Z' });
    }
  });

  it('keeps opened prompt-policy rejection ahead of metadata-only rate limiting', () => {
    expect(classifyDirectProviderFailure({ provider: 'test', source: { kind: 'opened_response_terminal', responseStatus: 200, embeddedStatus: undefined }, error: { code: 'invalid_prompt', message: 'Your prompt was flagged as potentially violating our usage policy' }, allowedContextParams: ['input'], message: () => 'failed', refusalMessage: () => 'refused', providerResponse: '', retryAfterMs: 1000 })).toMatchObject({ kind: 'provider_protocol_error', status: 200, reason: 'prompt_policy_rejection' });
  });
  it.each<[LlmHttpTransport, Record<string, unknown>]>([
    ['chat', { code: 'context_length_exceeded' }],
    ['chat', { code: 'context_length_exceeded', type: null, param: null }],
    ['chat', { code: 'context_length_exceeded', type: 'invalid_request_error', param: 'messages' }],
    ['chat', { code: 'context_length_exceeded', type: 'context_length_exceeded', param: 'input' }],
    ['chat', { type: 'context_length_exceeded' }],
    ['responses', { code: 'context_length_exceeded', param: 'input' }],
    ['responses', { type: 'context_length_exceeded', code: null, param: null }],
    ['codex', { code: 'context_length_exceeded', type: 'invalid_request_error', param: 'input' }],
  ])('accepts exact %s HTTP-400 error shape %#', (transport, error) => {
    expect(classify(transport, 400, JSON.stringify({ error })).kind).toBe('input_context_exhausted');
  });

  it('recognizes exact opencode-go evidence before its generic HTTP-400 rule', () => {
    expect(classify('chat', 400, JSON.stringify({ error: { code: 'context_length_exceeded', param: 'messages' } }), 'opencode-go').kind)
      .toBe('input_context_exhausted');
    expect(classify('chat', 400, JSON.stringify({ error: { message: 'random bad request' } }), 'opencode-go').kind)
      .toBe('provider_protocol_error');
  });

  it.each<[number, unknown]>([
    [429, { error: { code: 'context_length_exceeded' } }],
    [500, { error: { code: 'context_length_exceeded' } }],
    [400, { error: 'context_length_exceeded' }],
    [400, { error: [{ code: 'context_length_exceeded' }] }],
    [400, { error: { message: 'context_length_exceeded context window input too large token budget' } }],
    [400, { error: { message: 'quoted user: {"code":"context_length_exceeded"}' } }],
    [400, { error: { metadata: { code: 'context_length_exceeded' } } }],
    [400, { error: { code: 'CONTEXT_LENGTH_EXCEEDED' } }],
    [400, { error: { code: ' context_length_exceeded' } }],
    [400, { error: { code: 'context_length_exceeded ' } }],
    [400, { error: { code: 'context_length_exceeded', type: 'server_error' } }],
    [400, { error: { code: 'other', type: 'context_length_exceeded' } }],
    [400, { error: { code: 'context_length_exceeded', param: 'output' } }],
    [400, { error: { code: 'token_budget' } }],
    [400, { error: { code: 'max_tokens' } }],
    [400, { error: { code: 'max_output_tokens' } }],
    [400, { error: { code: 'length' } }],
    [400, { code: 'context_length_exceeded' }],
  ])('rejects non-authoritative HTTP evidence %#', (status, body) => {
    expect(classify('responses', status, JSON.stringify(body)).kind).not.toBe('input_context_exhausted');
  });

  it.each([413, 422])('rejects exact context evidence for non-OK HTTP %s outside the exact-400 boundary', (status) => {
    expect(classify('responses', status, JSON.stringify({ error: { code: 'context_length_exceeded' } })).kind).toBe('provider_protocol_error');
  });

  it.each([413, 422])('classifies direct content evidence rather than ambiguity outside the exact-400 boundary for HTTP %s', (status) => {
    expect(classify('responses', status, JSON.stringify({ error: { code: 'context_length_exceeded', message: 'content policy refusal' } })))
      .toMatchObject({ kind: 'content_policy', status });
  });

  it('fails fast when the non-OK HTTP classifier receives an OK response', () => {
    expect(() => classify('responses', 200, JSON.stringify({ error: { code: 'context_length_exceeded' } })))
      .toThrow('classifyHttpFailure requires a non-OK HTTP response.');
  });

  it.each(['', 'null', '[]', '"context_length_exceeded"', '{bad'])('rejects malformed or non-object HTTP body %p', (body) => {
    expect(classify('chat', 400, body).kind).toBe('provider_protocol_error');
  });

  it('allows messages only for Chat transport', () => {
    const body = JSON.stringify({ error: { code: 'context_length_exceeded', param: 'messages' } });
    expect(classify('chat', 400, body).kind).toBe('input_context_exhausted');
    expect(classify('responses', 400, body).kind).toBe('provider_protocol_error');
    expect(classify('codex', 400, body).kind).toBe('provider_protocol_error');
  });
});

describe('common HTTP and transport classification', () => {
  it.each([
    [{}, undefined, 'server_transient'],
    [{ code: 'unauthorized' }, undefined, 'auth_permanent'],
    [{ code: 'content_filter' }, undefined, 'content_policy'],
    [{ code: 'overloaded' }, undefined, 'server_overloaded'],
    [{}, 12_000, 'rate_limit'],
  ] as const)('uses residual 408 classification after existing decisions: %p, timing %p', (error, retryAfterMs, kind) => {
    const timing = retryAfterMs === undefined ? {} : { retryAfterMs };
    const headers: Record<string, string> = retryAfterMs === undefined ? {} : { 'Retry-After': '12' };
    for (const transport of ['chat', 'responses', 'codex'] as const) {
      expect(classifyHttpFailure(transport, mockResponse(408, headers), JSON.stringify({ error }), { provider: 'test', model: 'm' }).failure)
        .toMatchObject({ kind, status: 408, ...timing });
    }
    expect(classifyDirectProviderFailure({
      provider: 'test', source: { kind: 'opened_response_terminal', responseStatus: 200, embeddedStatus: 408 },
      error, allowedContextParams: ['input'], message: () => 'failure', refusalMessage: () => 'refused',
      providerResponse: '', ...timing,
    })).toMatchObject({ kind, status: 200, ...timing });
  });

  it.each([
    { message: wrappedOverloadMessage, kind: 'server_overloaded' },
    {
      metadata: { status: 503, code: 'server_is_overloaded', message: 'Too many concurrent requests' },
      kind: 'auth_permanent',
    },
  ])('uses only authoritative actual 401 failure detail: %p', ({ kind, ...error }) => {
    for (const transport of ['chat', 'responses', 'codex'] as const) {
      expect(classify(transport, 401, JSON.stringify({ error }))).toMatchObject({ kind, status: 401 });
    }
  });

  it.each([
    ['chat', openAIChatAdapter],
    ['responses', openAIResponsesAdapter],
    ['codex', openAICodexAdapter],
  ] as const)('uses the original error slot through the %s adapter without changing diagnostics', (transport, adapter) => {
    const provider = `openai-${transport}`;
    const candidate = { provider, account: null, model: 'm' };
    const timings: Record<string, string>[] = [{}, { 'Retry-After': '120' }];
    for (const error of [{ message: wrappedOverloadMessage }, structuredOverload]) {
      const body = JSON.stringify({ error });
      const classifyResponse = (status: number, headers: Record<string, string>, imageBearing = false) =>
        adapter.classifyHttpFailure(
          candidate, mockResponse(status, headers), body, {}, toolsOpts(), imageBearing,
          providerOutcomePresentation(),
        ).failure;

      for (const timing of timings) {
        expect(classifyResponse(401, timing)).toEqual({
          kind: 'server_overloaded', provider, status: 401, message: `LLM request failed (HTTP 401): ${body}`,
        });
        expect(classifyResponse(401, timing, true)).toEqual({
          kind: 'server_overloaded', provider, status: 401, message: 'LLM request failed (HTTP 401)',
        });
        for (const challenge of ['Bearer error="invalid_token"', '']) {
          expect(classifyResponse(401, { ...timing, 'WWW-Authenticate': challenge })).toEqual({
            kind: 'auth_permanent', provider, status: 401, message: `LLM request failed (HTTP 401): ${body}`,
          });
        }
        expect(classifyResponse(503, timing)).toMatchObject({ kind: 'server_transient', provider, status: 503 });
        expect(classifyResponse(403, timing)).toMatchObject({ kind: 'auth_permanent', provider, status: 403 });
      }
    }
  });

  it('accepts the exact structured error regardless of key order and unrelated outer fields', () => {
    const { message, param, code, type } = structuredOverload;
    const body = JSON.stringify({ error: { message, param, code, type }, request_id: 'synthetic' });
    expect(classifyHttpFailure(
      'chat',
      mockResponse(401, { 'Retry-After': '120', 'X-RateLimit-Reset': '2026-10-01T12:00:00Z' }),
      body,
      { provider: 'test', model: 'm' },
    ).failure).toMatchObject({ kind: 'server_overloaded', status: 401 });
  });

  it.each([
    ['missing type', { ...structuredOverload, type: undefined }],
    ['missing code', { ...structuredOverload, code: undefined }],
    ['missing param', { ...structuredOverload, param: undefined }],
    ['missing message', { ...structuredOverload, message: undefined }],
    ['non-null code', { ...structuredOverload, code: 'invalid_api_key' }],
    ['overload alias', { ...structuredOverload, code: 'server_is_overloaded' }],
    ['non-null param', { ...structuredOverload, param: 'input' }],
    ['changed type', { ...structuredOverload, type: 'unauthorized' }],
    ['changed type case', { ...structuredOverload, type: 'Authentication_error' }],
    ['extra own key', { ...structuredOverload, metadata: null }],
    ['changed message case', { ...structuredOverload, message: structuredOverload.message.toLowerCase() }],
    ['leading whitespace', { ...structuredOverload, message: ` ${structuredOverload.message}` }],
    ['trailing whitespace', { ...structuredOverload, message: `${structuredOverload.message}\n` }],
    ['message prefix', { ...structuredOverload, message: `gateway: ${structuredOverload.message}` }],
    ['message suffix', { ...structuredOverload, message: `${structuredOverload.message}.` }],
    ['inner JSON spacing', { ...structuredOverload, message: 'authentication failed (status=503): {"error": "Too many concurrent requests"}' }],
    ['message alone', { message: structuredOverload.message }],
    ['nested error', { error: structuredOverload }],
    ['string error', structuredOverload.message],
    ['array error', [structuredOverload]],
  ] as const)('keeps structured HTTP 401 near miss terminal despite timing: %s', (_case, error) => {
    expect(classifyHttpFailure(
      'chat',
      mockResponse(401, { 'Retry-After': '120', 'X-RateLimit-Reset': '2026-10-01T12:00:00Z' }),
      JSON.stringify({ error }),
      { provider: 'test', model: 'm' },
    ).failure).toMatchObject({ kind: 'auth_permanent', status: 401 });
  });

  it.each([
    '',
    wrappedOverloadMessage,
    '{invalid JSON',
    JSON.stringify({ message: wrappedOverloadMessage }),
    JSON.stringify({ error: null }),
    JSON.stringify({ error: wrappedOverloadMessage }),
    JSON.stringify({ error: [{ message: wrappedOverloadMessage }] }),
    ...[
      { message: 'Unauthorized' },
      { message: 'Too many concurrent requests' },
      { message: 'HTTP 503: Too many concurrent requests' },
      { message: `Invalid credentials. ${wrappedOverloadMessage}` },
      { message: `User said "${wrappedOverloadMessage}"` },
      { message: `${wrappedOverloadMessage}\n` },
      { message: wrappedOverloadMessage.toLowerCase() },
      { metadata: { message: wrappedOverloadMessage } },
      { message: wrappedOverloadMessage, code: 'invalid_api_key' },
      { message: wrappedOverloadMessage, type: 'content_filter' },
      { message: wrappedOverloadMessage, metadata: {} },
    ].map(error => JSON.stringify({ error })),
  ])('keeps nonmatching actual 401 bodies terminal despite timing: %p', body => {
    expect(classifyHttpFailure(
      'chat', mockResponse(401, { 'Retry-After': '120' }), body, { provider: 'test', model: 'm' },
    ).failure).toMatchObject({ kind: 'auth_permanent', status: 401 });
  });

  it.each<[number, Record<string, unknown>, string]>([
    [503, { code: 'server_is_overloaded' }, 'server_overloaded'],
    [529, { type: 'OVERLOADED' }, 'server_overloaded'],
    [503, { code: 'server_is_overloaded', type: 'server_error' }, 'server_overloaded'],
    [401, { code: 'server_is_overloaded' }, 'auth_permanent'],
    [403, { code: 'overloaded', type: 'content_filter' }, 'auth_permanent'],
    [503, { code: 'overloaded', type: 'unauthorized' }, 'auth_permanent'],
    [429, { code: 'overloaded' }, 'rate_limit'],
    [503, { code: 'overloaded', type: 'rate_limit_exceeded' }, 'rate_limit'],
    [503, { code: 'overloaded', type: 'content_filter' }, 'content_policy'],
    [503, { code: 'overloaded', message: 'content policy refusal' }, 'content_policy'],
    // The existing context grammar requires a compatible type; overload is not one.
    [400, { code: 'context_length_exceeded', type: 'overloaded' }, 'server_overloaded'],
    [400, { code: 'context_length_exceeded', type: 'overloaded', message: 'content policy' }, 'content_policy'],
    [503, { message: 'server_is_overloaded' }, 'server_transient'],
    [503, { metadata: { code: 'overloaded' } }, 'server_transient'],
  ])('classifies overload mixed evidence for HTTP and opened terminals: %s %p', (status, error, kind) => {
    for (const transport of ['chat', 'responses', 'codex'] as const)
      expect(classifyHttpFailure(transport, mockResponse(status, { 'retry-after': '3600' }), JSON.stringify({ error }), { provider: 'test', model: 'm' }).failure)
        .toMatchObject({ kind, status });
    expect(classifyDirectProviderFailure({ provider: 'test', source: { kind: 'opened_response_terminal', responseStatus: 200, embeddedStatus: status },
      error, allowedContextParams: ['input'], message: () => 'failure', refusalMessage: () => 'refused', providerResponse: '', retryAfterMs: 3_600_000 }))
      .toMatchObject({ kind, status: 200 });
  });

  it('retains opened prompt-policy rejection instead of overload authority', () => {
    expect(classifyDirectProviderFailure({ provider: 'test', source: { kind: 'opened_response_terminal', responseStatus: 200, embeddedStatus: undefined },
      error: { code: 'invalid_prompt', type: 'overloaded', message: 'Your prompt was flagged as potentially violating our usage policy' },
      allowedContextParams: ['input'], message: () => 'failure', refusalMessage: () => 'refused', providerResponse: '' }))
      .toMatchObject({ kind: 'provider_protocol_error', status: 200, reason: 'prompt_policy_rejection' });
  });

  it('adds the factual reason only to an exact opened HTTP-200 prompt-policy rejection', () => {
    const incident = {
      provider: 'openai-codex',
      source: { kind: 'opened_response_terminal' as const, responseStatus: 200, embeddedStatus: undefined },
      allowedContextParams: ['input'],
      message: () => 'terminal failure',
      refusalMessage: () => 'direct refusal',
      providerResponse: '{"incident":true}',
    };
    expect(classifyDirectProviderFailure({
      ...incident,
      error: { code: 'invalid_prompt', message: 'Your prompt was flagged as potentially violating our usage policy.' },
    })).toEqual({
      kind: 'provider_protocol_error',
      provider: 'openai-codex',
      status: 200,
      message: 'terminal failure',
      reason: 'prompt_policy_rejection',
    });
    expect(classifyDirectProviderFailure({ ...incident, error: { code: 'invalid_prompt', message: 'invalid prompt' } })).toBeUndefined();
    expect(classifyDirectProviderFailure({ ...incident, error: { metadata: { code: 'invalid_prompt' }, message: 'Your prompt was flagged as potentially violating our usage policy.' } })).toBeUndefined();
    expect(classifyDirectProviderFailure({ ...incident, source: { kind: 'opened_response_terminal', responseStatus: 201, embeddedStatus: undefined }, error: { code: 'invalid_prompt', message: 'Your prompt was flagged as potentially violating our usage policy.' } })).toBeUndefined();
    expect(classifyDirectProviderFailure({
      ...incident,
      source: { kind: 'non_ok_http_response', responseStatus: 400, hasAuthChallenge: false },
      error: { code: 'invalid_prompt', message: 'Your prompt was flagged as potentially violating our usage policy.' },
    })).toBeUndefined();
    for (const [type, kind] of [['usage_limit_reached', 'rate_limit'], ['unauthorized', 'auth_permanent'], ['server_error', 'server_transient']] as const) {
      const classified = classifyDirectProviderFailure({ ...incident, error: { code: 'invalid_prompt', type, message: 'Your prompt was flagged as potentially violating our usage policy.' } });
      expect(classified).toMatchObject({ kind });
      expect(classified).not.toHaveProperty('reason');
    }
  });

  it('retains actual opened status and exact evidence when content precedes embedded 403 auth', () => {
    const providerResponse = '{"distinctive":"terminal-content-evidence"}';
    expect(classifyDirectProviderFailure({
      provider: 'openai-codex',
      source: { kind: 'opened_response_terminal', responseStatus: 200, embeddedStatus: 403 },
      error: { code: 'content_filter', message: 'content policy refusal' },
      allowedContextParams: ['input'],
      message: () => { throw new Error('Unexpected ordinary detail selection'); },
      refusalMessage: () => 'terminal refusal',
      providerResponse,
    })).toEqual({
      kind: 'content_policy',
      provider: 'openai-codex',
      status: 200,
      message: 'terminal refusal',
      providerResponse,
    });
  });

  it.each(['cyber_policy','content_filter'])('classifies direct content code %s and preserves exact response evidence',(code)=>{
    const body=JSON.stringify({error:{code,message:'refused'}});
    expect(classify('responses',400,body)).toMatchObject({kind:'content_policy',providerResponse:body,status:400,message:'LLM request failed (HTTP 400): refused'});
  });

  it('bounds HTTP refusal detail and never substitutes a body for missing direct prose', () => {
    const long = 'x'.repeat(501);
    const exact = JSON.stringify({ private: 'not for diagnostics', error: { code: 'content_filter', message: long } });
    const ctx = { provider: 'test', model: 'm' };
    const presentation = providerOutcomePresentation();
    const json = jest.spyOn(presentation, 'json');
    expect(classifyHttpFailure('chat', mockResponse(400), exact, ctx, presentation).failure).toEqual({
      kind: 'content_policy', provider: 'test', status: 400,
      providerResponse: exact, message: `LLM request failed (HTTP 400): ${long.slice(0, 500)}`,
    });
    const codeOnly = JSON.stringify({ error: { code: 'content_filter', message: { text: 'not a string' } } });
    expect(classifyHttpFailure('chat', mockResponse(400), codeOnly, ctx, presentation).failure).toMatchObject({
      kind: 'content_policy', providerResponse: codeOnly, message: 'LLM request failed (HTTP 400)',
    });
    expect(classifyHttpFailure('chat', mockResponse(400), exact, { ...ctx, suppressBodyPreview: true }, presentation).failure)
      .toMatchObject({ kind: 'content_policy', providerResponse: '', message: 'LLM request failed (HTTP 400)' });
    expect(json).not.toHaveBeenCalled();
  });

  it.each(['content policy','safety policy','safety refusal','request was blocked for safety','cannot assist with this request'])('classifies bounded direct message phrase %s',(phrase)=>{
    expect(classify('chat',403,JSON.stringify({error:{message:`Provider: ${phrase}.`}})).kind).toBe('content_policy');
  });

  it('applies operational precedence and fails closed on context/content contradiction',()=>{
    const content=JSON.stringify({error:{code:'content_filter',message:'content policy'}});
    expect(classify('chat',401,content).kind).toBe('auth_permanent');
    expect(classify('chat',429,content).kind).toBe('rate_limit');
    expect(classify('chat',503,content).kind).toBe('server_transient');
    const ambiguous = JSON.stringify({ error: { code: 'context_length_exceeded', message: 'content policy fixture-alpha' } });
    const presentation = providerOutcomePresentation('fixture-alpha');
    const json = jest.spyOn(presentation, 'json');
    expect(classifyHttpFailure('chat', mockResponse(400), ambiguous, { provider: 'test', model: 'm' }, presentation).failure)
      .toEqual({
        kind: 'provider_protocol_error',
        provider: 'test',
        status: 400,
        message: 'Ambiguous provider failure contains both input-context and content-policy evidence.',
      });
    expect(json).not.toHaveBeenCalled();
    expect(classify('chat',403,JSON.stringify({error:{message:'generic forbidden'}})).kind).toBe('auth_permanent');
  });
  it('preserves rate-limit metadata and common HTTP classifications', () => {
    const limited = classifyHttpFailure('chat', mockResponse(429, { 'Retry-After': '12' }), '', { provider: 'openai-chat', model: 'm' }).failure;
    expect(limited).toMatchObject({ kind: 'rate_limit', retryAfterMs: 12000 });
    expect(classify('chat', 401, '').kind).toBe('auth_permanent');
    expect(classify('chat', 500, '').kind).toBe('server_transient');
    expect(classify('chat', 418, 'teapot').kind).toBe('provider_protocol_error');
  });

  it('declines numeric Retry-After seconds whose millisecond conversion overflows', () => {
    const overflowSeconds = Number.MAX_VALUE.toString();
    const limited = classifyHttpFailure('chat', mockResponse(429, { 'Retry-After': overflowSeconds }), '', { provider: 'openai-chat', model: 'm' }).failure;
    expect(limited).toMatchObject({ kind: 'rate_limit' });
    expect(limited).not.toHaveProperty('retryAfterMs');
  });

  it('preserves transport cancellation and timeout classification', () => {
    const ctx = { provider: 'openai-chat', model: 'm' };
    expect(classifyTransportFailure(Object.assign(new Error('aborted'), { name: 'AbortError' }), ctx).kind).toBe('cancelled');
    expect(classifyTransportFailure(Object.assign(new Error('connect failed'), { code: 'ETIMEDOUT' }), ctx).kind).toBe('timeout');
  });
});
