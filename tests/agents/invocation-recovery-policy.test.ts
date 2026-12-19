import { describe, expect, it, jest } from '@jest/globals';
import { z } from 'zod';

import { defaultInvocationRecoveryPolicy } from '../../src/agents/invocation-recovery-policy.js';
import { LlmRequestError } from '../../src/contracts/llm-failure.js';
import type { Candidate } from '../../src/contracts/provider-candidate.js';
import { parseOpenAIResponsesJson } from '../../src/agents/llm-openai-responses-parser.js';
import { classifyHttpFailure, classifyDirectProviderFailure } from '../../src/agents/llm-failure-classifiers.js';

const candidate: Candidate = { provider: 'openai-compatible', account: 'primary', model: 'gpt-test' };
const policy = defaultInvocationRecoveryPolicy;
const baseContext = { now: 1_000, modelOutageCount: 0, recoveryDelayMs: 25 };

describe('InvocationRecoveryPolicy', () => {
  it.each([503, 403, 429])('applies actual recovery effects for HTTP/opened %s plus timing', (status) => {
    jest.useFakeTimers({ now: 1_000 });
    try {
      const http = classifyHttpFailure('chat', new Response('', { status, headers: { 'retry-after': '120' } }), '{}', { provider: candidate.provider, model: candidate.model });
      const terminal = classifyDirectProviderFailure({ provider: candidate.provider, source: { kind: 'opened_response_terminal', responseStatus: 200, embeddedStatus: status, serviceTerminal: 'error_object' }, error: {}, allowedContextParams: ['input'], message: () => 'failed', refusalMessage: () => 'refused', providerResponse: '{}', retryAfterMs: 120_000 })!;
      for (const failure of [http, new LlmRequestError(terminal)]) {
        const effect = policy.decideFailure(failure, baseContext);
        expect(effect).toEqual(status === 503
          ? { kind: 'retry', wait: 'outage', cause: 'temporary_service', availability: { state: 'COOLING', untilMs: 31_000, reason: 'temporary_service' } }
          : status === 403
            ? { kind: 'terminal', availability: { state: 'BLOCKED_UNTIL', untilMs: 3_601_000, reason: 'auth_permanent' } }
            : { kind: 'retry', wait: 'rate-limit', availability: { state: 'BLOCKED_UNTIL', untilMs: 121_000, reason: 'rate_limit' } });
      }
    } finally { jest.useRealTimers(); }
  });
  it('returns only terminal/retry control and consumed availability state', () => {
    jest.useFakeTimers({ now: 1_000 });
    try {
      expect(policy.decideFailure(new LlmRequestError({ kind: 'auth_permanent', provider: 'openai-compatible', status: 401, message: 'bad token' }), baseContext)).toEqual({
        kind: 'terminal',
        availability: { state: 'BLOCKED_UNTIL', untilMs: 3_601_000, reason: 'auth_permanent' },
      });
      expect(policy.decideFailure(new LlmRequestError({ kind: 'rate_limit', provider: 'openai-compatible', status: 429, message: 'too many requests' }), baseContext)).toEqual({
        kind: 'retry',
        wait: 'rate-limit',
        availability: { state: 'BLOCKED_UNTIL', untilMs: 61_000, reason: 'rate_limit' },
      });
      expect(policy.decideFailure(new LlmRequestError({ kind: 'server_transient', provider: 'openai-compatible', status: 500, message: 'upstream 500' }), baseContext)).toEqual({
        kind: 'retry',
        wait: 'standard',
        retryDelayMs: 25,
        availability: { state: 'COOLING', untilMs: 6_000, reason: 'server_transient' },
      });
      expect(policy.decideFailure(new LlmRequestError({ kind: 'timeout', provider: 'openai-compatible', message: 'timed out' }), baseContext)).toEqual({
        kind: 'retry',
        wait: 'standard',
        retryDelayMs: 25,
        availability: { state: 'COOLING', untilMs: 6_000, reason: 'timeout' },
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps capability mismatch and cancellation terminal without health mutation', () => {
    expect(policy.decideFailure(new LlmRequestError({kind:'content_policy',provider:'openai-compatible',message:'refused',providerResponse:'raw'}),baseContext)).toEqual({kind:'terminal'});
    expect(policy.decideFailure(new LlmRequestError({
      kind: 'capability_mismatch',
      provider: 'openai-compatible',
      model: 'gpt-test',
      requested: ['unsupported_tools_mode'],
      supported: [],
      message: 'unsupported',
    }), baseContext)).toEqual({ kind: 'terminal' });
    expect(policy.decideFailure(new LlmRequestError({
      kind: 'cancelled',
      provider: 'openai-compatible',
      reason: 'abort',
      message: 'cancelled',
    }), baseContext)).toEqual({ kind: 'terminal' });
  });

  it('uses standard retry control for parse errors without provider-health mutation', () => {
    const invalid = z.string().safeParse(42);
    if (invalid.success) throw new Error('Expected schema rejection');
    expect(policy.decideFailure(invalid.error, baseContext)).toEqual({ kind: 'retry', wait: 'standard', retryDelayMs: 25 });
    const parse = policy.decideFailure(
      new LlmRequestError({ kind: 'parse_error', provider: 'openai-compatible', message: 'invalid json' }),
      baseContext,
    );
    expect(parse).toEqual({ kind: 'retry', wait: 'standard', retryDelayMs: 25 });
    expect(policy.decideFailure(new LlmRequestError({
      kind: 'body_read_error', provider: 'openai-codex', status: 200, message: 'read interrupted',
    }), baseContext)).toEqual({ kind: 'retry', wait: 'outage', cause: 'body_read_error', availability: { state: 'COOLING', untilMs: 31_000, reason: 'body_read_error' } });
  });

  it('requires settled model authority and positive evidence, not just status', () => {
    const failure = new LlmRequestError({ kind: 'server_transient', provider: 'p', status: 503, outage: 'temporary_service', message: 'down' });
    expect(policy.decideFailure(failure, { ...baseContext, modelOutageCount: null })).toMatchObject({ wait: 'standard' });
    expect(policy.decideFailure(new LlmRequestError({ kind: 'server_transient', provider: 'p', status: 503, message: 'down' }), baseContext)).toMatchObject({ wait: 'standard' });
    expect(policy.decideFailure(failure, { ...baseContext, modelOutageCount: 50 })).toMatchObject({ wait: 'outage', availability: { untilMs: 301_000 } });
    expect(policy.decideFailure(new LlmRequestError({kind: 'rate_limit', provider: 'p', status: 429, message: 'later', resetsAt: new Date(901_000).toISOString()}), baseContext)).toMatchObject({ wait: 'rate-limit', availability: { untilMs: 901_000 } });
  });

  it('terminates typed prompt-policy rejection without identical retry', () => {
    const failure = new LlmRequestError({
      kind: 'provider_protocol_error',
      provider: 'openai-compatible',
      status: 200,
      message: 'flagged',
      reason: 'prompt_policy_rejection',
    });
    expect(policy.decideFailure(failure, baseContext)).toEqual({ kind: 'terminal' });
  });

  it('keeps unknown errors transient with cooling availability', () => {
    jest.useFakeTimers({ now: 1_000 });
    try {
      expect(policy.decideFailure(new Error('mystery outage'), baseContext)).toEqual({
        kind: 'retry',
        wait: 'standard',
        retryDelayMs: 25,
        availability: { state: 'COOLING', untilMs: 6_000, reason: 'unknown' },
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps OpenAI Responses provider-cancelled noncompletion on the standard retry path', () => {
    const failure = responsesFailure({ status: 'cancelled', output: [] });
    expect(failure.failure.kind).toBe('server_transient');
    expect(policy.decideFailure(failure, baseContext)).toMatchObject({ kind: 'retry', wait: 'standard' });
  });

  it('maps OpenAI Responses noncompleted statuses to the minimal recovery decisions', () => {
    expect(policy.decideFailure(responsesFailure({ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [] }), baseContext)).toEqual({ kind: 'terminal' });
    expect(policy.decideFailure(responsesFailure({ status: 'failed', error: { message: 'provider failed' }, output: [] }), baseContext)).toMatchObject({ kind: 'retry', wait: 'standard', availability: { reason: 'server_transient' } });
    expect(policy.decideFailure(responsesFailure({ status: 'in_progress', output: [] }), baseContext)).toEqual({ kind: 'terminal' });
    expect(policy.decideFailure(responsesFailure({ status: 'mystery', output: [] }), baseContext)).toEqual({ kind: 'retry', wait: 'standard', retryDelayMs: 25 });
  });

  it.each(['input_context_exhausted', 'output_token_limit_exceeded'] as const)(
    'returns terminal without provider-health mutation for %s',
    (kind) => {
      expect(policy.decideFailure(new LlmRequestError({ kind, provider: 'openai-compatible', status: 400, message: 'structured limit failure' }), baseContext))
        .toEqual({ kind: 'terminal' });
    },
  );
});

function responsesFailure(payload: Record<string, unknown>): LlmRequestError {
  try {
    parseOpenAIResponsesJson(JSON.stringify(payload), { provider: 'openai-compatible', producerAccountId: 'a'.repeat(64), model: 'gpt-test', sourceInputId: 'input-1', responseStatus: 200 });
  } catch (error) {
    if (error instanceof LlmRequestError) return error;
    throw error;
  }
  throw new Error('Expected Responses payload to fail');
}
