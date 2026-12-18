import { describe, expect, it } from '@jest/globals';
import { CodexCalls, handleOpenAICodexEvent } from '../../src/agents/llm-codex-parser.js';
import { LlmRequestError } from '../../src/contracts/llm-failure.js';

describe('OpenAI Codex SSE error classification', () => {
  it('requires an unambiguous owning slot for temporary service without replacing the opened status', () => {
    for (const event of [
      { type: 'error', status: 502 },
      { type: 'error', code: 'SERVICE_UNAVAILABLE' },
      { type: 'error', error: { response_status: '504', code: 'server_error' } },
      { type: 'response.failed', http_status: 503, response: { status: 'failed', error: { status: '503' } } },
      { type: 'response.failed', response: { status: 'failed', error: { type: 'temporarily_unavailable' } } },
    ]) expect(failureFor(event)).toMatchObject({ kind: 'server_transient', outage: 'temporary_service', status: 200 });
    for (const event of [
      { type: 'error', response: { status: 503 } },
      { type: 'error', status: 503, response: { http_status: 401 } },
      { type: 'error', error: { response: { status: 503 } } },
      { type: 'error', status: 503, error: { http_status: 400 } },
      { type: 'error', status: 503, response_status: 502 },
      { type: 'error', status: 408, error: { code: 'service_unavailable' } },
      { type: 'error', status: 503, error: { type: 'error' } },
      { type: 'response.failed', code: 'service_unavailable' },
      { type: 'response.failed', response: { status: 503, error: {} } },
      { type: 'response.failed', status: 503, response: { status: 'failed', response_status: 500, error: {} } },
    ]) expect(failureFor(event)).not.toHaveProperty('outage');
  });
  function failureFor(event: Record<string, unknown>, responseStatus = 200) {
    const dataText = JSON.stringify(event);
    try {
      handleOpenAICodexEvent(dataText, responseStatus, new CodexCalls(), [], () => { throw new Error('Unexpected completed message.'); }, () => { throw new Error('Unexpected terminal usage.'); });
    } catch (error) {
      expect(error).toBeInstanceOf(LlmRequestError);
      return (error as LlmRequestError).failure;
    }
    throw new Error('Expected Codex SSE event to fail');
  }

  it.each([
    { type: 'error', error: { code: 'context_length_exceeded' } },
    { type: 'error', error: { type: 'context_length_exceeded', code: null, param: 'input' } },
    { type: 'response.failed', response: { status: 'failed', error: { code: 'context_length_exceeded', type: 'invalid_request_error', param: 'input' } } },
  ])('accepts exact context event and retains opened HTTP 200 status: %#', (event) => {
    expect(failureFor(event)).toMatchObject({ kind: 'input_context_exhausted', provider: 'openai-codex', status: 200 });
  });

  it.each([
    { type: 'error', error: { message: 'context_length_exceeded context window input too large token budget' } },
    { type: 'error', error: { metadata: { code: 'context_length_exceeded' } } },
    { type: 'error', error: [{ code: 'context_length_exceeded' }] },
    { type: 'error', error: { code: 'CONTEXT_LENGTH_EXCEEDED' } },
    { type: 'error', error: { code: 'context_length_exceeded', type: 'other' } },
    { type: 'error', error: { code: 'context_length_exceeded', param: 'messages' } },
    { type: 'response.failed', response: { status: 400, error: { code: 'context_length_exceeded' } } },
    { type: 'response.failed', response: { status: 'failed', error: { code: 'max_output_tokens' } } },
    { type: 'response.failed', error: { code: 'context_length_exceeded' } },
  ])('does not classify non-authoritative event as input context: %#', (event) => {
    expect(failureFor(event).kind).not.toBe('input_context_exhausted');
  });

  it('preserves other structured SSE failure classes while retaining opened response status', () => {
    expect(failureFor({ type: 'error', error: { code: 'server_error', message: 'server failed' } })).toMatchObject({ kind: 'server_transient', status: 200 });
    expect(failureFor({ type: 'response.failed', response: { status: 503, error: { message: 'unavailable' } } })).toMatchObject({ kind: 'server_transient', status: 200 });
    expect(failureFor({ type: 'error', status: 429, error: { message: 'slow down' } })).toMatchObject({ kind: 'rate_limit', status: 200 });
    expect(failureFor({ type: 'error', retry_after: 2, error: { code: 'rate_limit_exceeded', message: 'slow down' } }, 201)).toMatchObject({ kind: 'rate_limit', status: 201, retryAfterMs: 2000 });
    expect(failureFor({ type: 'error', retry_after_ms: 1250.4, error: { code: 'rate_limit_exceeded', message: 'slow down' } }, 201)).toMatchObject({ kind: 'rate_limit', status: 201, retryAfterMs: 1250 });
    expect(failureFor({ type: 'error', status: 401, error: { code: 'unauthorized', message: 'bad auth' } })).toMatchObject({ kind: 'auth_permanent', status: 200 });
    expect(failureFor({ type: 'error', error: { code: 'mystery', message: 'unknown' } })).toMatchObject({ kind: 'provider_protocol_error', status: 200 });
  });

  it.each([
    { type: 'error', error: { code: 'invalid_prompt', message: 'Your prompt was flagged as potentially violating our usage policy.' } },
    { type: 'response.failed', response: { status: 'failed', error: { type: 'INVALID_PROMPT', message: 'YOUR PROMPT WAS FLAGGED AS POTENTIALLY VIOLATING OUR USAGE POLICY. Please revise it.' } } },
  ])('retains typed prompt-policy evidence from the exact HTTP-200 incident signature: %#', (event) => {
    expect(failureFor(event)).toMatchObject({
      kind: 'provider_protocol_error',
      provider: 'openai-codex',
      status: 200,
      reason: 'prompt_policy_rejection',
    });
  });

  it.each([
    { type: 'error', error: { code: 'invalid_prompt', message: 'plain invalid prompt' } },
    { type: 'error', error: { message: 'Your prompt was flagged as potentially violating our usage policy.' } },
    { type: 'error', error: { code: 'invalid_prompt', metadata: { message: 'Your prompt was flagged as potentially violating our usage policy.' } } },
    { type: 'error', error: { code: 'invalid_prompt', message: 'Content policy: Your prompt was flagged as potentially violating our usage policy.' } },
  ])('does not add prompt-policy evidence for incomplete, nested, or ambiguous signatures: %#', (event) => {
    expect(failureFor(event)).not.toHaveProperty('reason');
  });

  it('declines overflowing retry_after seconds without discarding explicit rate-limit evidence', () => {
    const failure = failureFor({ type: 'error', retry_after: Number.MAX_VALUE, error: { code: 'rate_limit_exceeded', message: 'slow down' } }, 201);
    expect(failure).toMatchObject({ kind: 'rate_limit', status: 201 });
    expect(failure).not.toHaveProperty('retryAfterMs');
  });

  it.each([
    { type: 'error', error: { code: 'server_is_overloaded', message: 'busy' } },
    { type: 'response.failed', response: { status: 'failed', error: { code: 'server_is_overloaded', message: 'busy' } } },
  ])('classifies exact direct server overload evidence at opened HTTP 200: %#', (event) => {
    expect(failureFor(event)).toMatchObject({
      kind: 'server_overloaded',
      provider: 'openai-codex',
      status: 200,
    });
  });

  it.each([
    [undefined, undefined, 'provider_protocol_error'],
    [undefined, 120_000, 'rate_limit'],
    [401, undefined, 'auth_permanent'],
    [401, 120_000, 'auth_permanent'],
    [503, undefined, 'server_transient'],
    [503, 120_000, 'server_transient'],
  ] as const)('does not grant overload on opened HTTP 200 with embedded status %s and timing %s', (status, retry_after_ms, kind) => {
    expect(failureFor({
      type: 'error',
      status,
      retry_after_ms,
      error: { message: 'Upstream HTTP 503: Too many concurrent requests' },
    })).toMatchObject({ kind, status: 200 });
  });

  it.each([undefined, 401])('keeps structured overload prose auth-permanent at opened HTTP 200 with embedded status %s', status => {
    expect(failureFor({
      type: 'error',
      status,
      error: {
        type: 'authentication_error',
        code: null,
        param: null,
        message: 'authentication failed (status=503): {"error":"Too many concurrent requests"}',
      },
    })).toMatchObject({ kind: 'auth_permanent', status: 200 });
  });

  it.each([
    { type: 'error', error: { message: 'server_is_overloaded' } },
    { type: 'error', error: { metadata: { code: 'server_is_overloaded' } } },
    { type: 'error', error: { code: 'server_is_overload' } },
    { type: 'error', error: { code: 'server_is_overloaded_extra' } },
  ])('does not infer overload from prose, nesting, or near matches: %#', (event) => {
    expect(failureFor(event)).toMatchObject({ kind: 'provider_protocol_error', status: 200 });
  });

  it('classifies content before embedded 403 auth with actual status and exact normalized event data', () => {
    const event = { type: 'error', status: 403, error: { code: 'content_filter', message: 'content policy refusal' } };
    const dataText = JSON.stringify(event);
    const failure = failureFor(event);
    expect(failure).toMatchObject({ kind: 'content_policy', status: 200, providerResponse: dataText });
    expect(failure).toHaveProperty('providerResponse', dataText);
  });
});
