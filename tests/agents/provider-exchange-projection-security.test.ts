import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { InvocationService } from '../../src/agents/invocation-service.js';
import { providerExchangePayloadSchema, type ProviderExchangeAttempt } from '../../src/contracts/provider-exchange.js';
import { providerExchangeLogId } from '../../src/contracts/provider-exchange-log.js';
import { providerExchangeFile } from '../../src/persistence/layout.js';
import { readProviderExchangeEntries, readLatestProviderExchangePayload } from '../../src/persistence/provider-exchange-log.js';
import { internalCompactionSummarySessionId } from '../../src/contracts/provider-exchange-log.js';
import { dirname } from 'node:path';
import type { ConversationSessionId } from '../../src/schemas/index.js';
import type { FreshnessEffects } from '../../src/contracts/index.js';
import { projectProviderExchangeForPublication } from '../../src/agents/provider-exchange-projection.js';
import { OUTBOUND_IDENTITY, OUTBOUND_RAW_MARKER } from '../helpers/outbound-identity-fixtures.js';

const roots: string[] = [];
const sessionId = 'agent:planner:project';
const sourceInputId = 'source-input-identity';
const startedAt = '2026-07-19T10:00:00.000Z';
const errorCompletedAt = '2026-07-19T10:00:01.000Z';
const successCompletedAt = '2026-07-19T10:00:02.000Z';
const noOutputs = { assistantOutputIds: [], terminalConversationOutputId: null } as const;

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('provider exchange publication security projection', () => {
  it('publishes summary usage through the same owner stream without replacing primary selection', () => {
    const root = projectRoot(); const service = invocationService(root, { llmExchangeChanged() {} });
    const base = providerAttempts()[1]!;
    if (base.status !== 'ok') throw new Error('Expected successful fixture');
    const token_usage = { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110, cached_input_tokens: 40, reasoning_output_tokens: 5 };
    service.projectProviderExchange(sessionId, 'primary', sourceInputId, { ...base, token_usage }, noOutputs);
    const primary = readLatestProviderExchangePayload(root, sessionId);
    service.projectProviderExchange(sessionId, 'internal-summary', 'summary-usage', { ...base, source_input_id: 'summary-usage', completed_at: '2026-07-19T10:00:03.000Z', token_usage: { cached_input_tokens: 0 } }, noOutputs);
    expect(primary).toMatchObject({ token_usage });
    expect(readProviderExchangeEntries(root, sessionId)[1]!.data.payload).toMatchObject({ token_usage: { cached_input_tokens: 0 } });
    expect(readLatestProviderExchangePayload(root, sessionId)).toEqual(primary);
  });
  it('keeps successful assistant ids disjoint from required nullable error terminal output identity', () => {
    const error = { ...providerAttempts()[0]!, terminal_conversation_output_id: null };
    expect(providerExchangePayloadSchema.parse(error)).toMatchObject({ status: 'error', terminal_conversation_output_id: null });
    expect(providerExchangePayloadSchema.safeParse(providerAttempts()[0]).success).toBe(false);
    expect(providerExchangePayloadSchema.safeParse({ ...error, assistant_output_ids: [] }).success).toBe(false);
    const ok = { ...providerAttempts()[1]!, attempt_index: 0, assistant_output_ids: ['assistant-id'] };
    expect(providerExchangePayloadSchema.parse(ok)).toMatchObject({ status: 'ok', assistant_output_ids: ['assistant-id'] });
    expect(providerExchangePayloadSchema.safeParse({ ...ok, terminal_conversation_output_id: null }).success).toBe(false);
  });
  it('publishes one post-append Agent hint per canonical-session exchange and none for other identities or failure', () => {
    const root = projectRoot();
    const readableCounts: number[] = [];
    const freshness: Pick<FreshnessEffects, 'llmExchangeChanged'> = {
      llmExchangeChanged: jest.fn((owner: ConversationSessionId) => {
        readableCounts.push(readProviderExchangeEntries(root, owner).length);
      }),
    };
    const service = invocationService(root, freshness);

    for (const attempt of providerAttempts())
      service.projectProviderExchange('agent:planner:project', 'primary', sourceInputId, attempt, noOutputs);
    expect(readableCounts).toEqual([1, 2]);
    expect(readProviderExchangeEntries(root, sessionId).map((row) => row.data.attempt_index)).toEqual([0, 1]);

    for (const [ordinal, session] of (['agent:analyst:global', 'agent:reviewer:project', 'agent:executor:project'] as const).entries()) {
      const input = `canonical-${ordinal}`;
      service.projectProviderExchange(session, 'primary', input, attemptFor(input, ordinal), noOutputs);
    }
    expect(readableCounts).toEqual([1, 2, 1, 1, 1]);

    for (const ordinal of [0, 1, 2]) {
      const input = `summary-${ordinal}`;
      service.projectProviderExchange(sessionId, 'internal-summary', input, attemptFor(input, ordinal), noOutputs);
    }
    expect(readProviderExchangeEntries(root, sessionId)).toHaveLength(5);
    expect(readableCounts).toEqual([1, 2, 1, 1, 1]);

    const [error, ok] = providerAttempts();
    expect(() => service.projectProviderExchange(sessionId, 'primary', sourceInputId, error!, { ...noOutputs, assistantOutputIds: ['wrong'] })).toThrow(/Assistant/);
    expect(() => service.projectProviderExchange(sessionId, 'primary', sourceInputId, ok!, { ...noOutputs, terminalConversationOutputId: 'wrong' })).toThrow(/terminal/);
    expect(() => service.projectProviderExchange(sessionId, 'primary', 'wrong', ok!, noOutputs)).toThrow(/source_input_id/);
    for (const attempt_index of [undefined, -1, 0.1, 2 ** 53])
      expect(() => service.projectProviderExchange(sessionId, 'primary', sourceInputId, { ...ok!, attempt_index }, noOutputs)).toThrow(/attempt_index/);
    expect(readableCounts).toHaveLength(5);
  });

  it('publishes a duplicate canonical exchange and then fails its post-commit complete read before later attempts', () => {
    const root = projectRoot();
    const llmExchangeChanged = jest.fn(() => {
      readProviderExchangeEntries(root, sessionId);
    });
    const changes = { llmExchangeChanged };
    const service = invocationService(root, changes);
    service.projectProviderExchange(sessionId, 'primary', sourceInputId, providerAttempts()[0]!, noOutputs);

    expect(() => service.projectProviderExchange(sessionId, 'primary', sourceInputId, providerAttempts()[0]!, noOutputs)).toThrow(/duplicate logical id/);
    const rows = rawProviderRows(root);
    expect(rows.map((row) => providerExchangeLogId(row.data))).toEqual([
      providerExchangeLogId({ session_id: sessionId, source_input_id: sourceInputId, attempt_index: 0 }),
      providerExchangeLogId({ session_id: sessionId, source_input_id: sourceInputId, attempt_index: 0 }),
    ]);
    expect(llmExchangeChanged).toHaveBeenCalledTimes(2);
    expect(() => readProviderExchangeEntries(root, sessionId)).toThrow(/duplicate logical id/);
  });

  it('publishes a duplicate summary exchange without an Agent hint and rejects the complete read', () => {
    const root = projectRoot();
    const llmExchangeChanged = jest.fn();
    const changes = { llmExchangeChanged };
    const service = invocationService(root, changes);
    const attempt = attemptFor('summary-input', 0);
    service.projectProviderExchange(sessionId, 'internal-summary', 'summary-input', attempt, noOutputs);
    expect(() => service.projectProviderExchange(sessionId, 'internal-summary', 'summary-input', attempt, noOutputs)).not.toThrow();
    expect(rawProviderRows(root).map((row) => providerExchangeLogId(row.data))).toEqual([
      providerExchangeLogId({ session_id: internalCompactionSummarySessionId(sessionId), source_input_id: 'summary-input', attempt_index: 0 }),
      providerExchangeLogId({ session_id: internalCompactionSummarySessionId(sessionId), source_input_id: 'summary-input', attempt_index: 0 }),
    ]);
    expect(llmExchangeChanged).not.toHaveBeenCalled();
    expect(() => readProviderExchangeEntries(root, sessionId)).toThrow(/duplicate logical id/);
  });

  it('projects the endpoint before append without changing diagnostic prose, identity or source attempts', () => {
    const root = projectRoot();
    const service = invocationService(root);
    const attempts = providerAttempts();
    const originalAttempts = structuredClone(attempts);
    const assistantOutputIds = ['assistant-output-identity'];

    service.projectProviderExchange(sessionId, 'primary', sourceInputId, attempts[0]!, noOutputs);
    service.projectProviderExchange(sessionId, 'primary', sourceInputId, attempts[1]!, { assistantOutputIds, terminalConversationOutputId: null });

    expect(attempts).toEqual(originalAttempts);
    const rows = readProviderExchangeEntries(root, sessionId);
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.data.attempt_index)).toEqual([0, 1]);
    expect(rows.map((row) => providerExchangeLogId(row.data))).toEqual([
      providerExchangeLogId({ session_id: sessionId, source_input_id: sourceInputId, attempt_index: 0 }),
      providerExchangeLogId({ session_id: sessionId, source_input_id: sourceInputId, attempt_index: 1 }),
    ]);

    for (const [index, row] of rows.entries()) {
      expect(row.data.session_id).toBe(sessionId);
      expect(row.data.source_input_id).toBe(sourceInputId);
      expect(row.data.payload.source_input_id).toBe(sourceInputId);
      expect(row.data.timestamp).toBe(index === 0 ? errorCompletedAt : successCompletedAt);
      expect(row.data.payload.started_at).toBe(startedAt);
      expect(row.data.payload.completed_at).toBe(row.data.timestamp);
      expect(row.data.payload.request_params).toEqual({
        endpoint: 'https://%5BREDACTED%5D:%5BREDACTED%5D@tok-provider.invalid/sk-model?[REDACTED]',
        method: 'POST',
        stream: false,
        offered_tools_count: 2,
        temperature: 0.7,
        max_tokens: 4096,
      });
    }

    const errorPayload = rows[0]!.data.payload;
    expect(errorPayload).toMatchObject({
      status: 'error',
      transport: 'generic',
      response_status: 401,
      latency_ms: 1000,
      terminal_tool_fired: null,
      error: { status: 401 },
    });
    if (errorPayload.status !== 'error') throw new Error('Expected error payload.');
    expect(errorPayload.error.name).toBe('SyntheticError tok_error_name_secret');
    expect(errorPayload.error.message).toBe('provider rejected tok_error_message_secret');

    const successPayload = rows[1]!.data.payload;
    expect(successPayload).toMatchObject({
      status: 'ok',
      contract_id: 'safe-contract.v1',
      contract_name: 'safe-contract',
      provider: 'safe-provider',
      model: 'safe-model',
      account: 'safe-account',
      response_status: 200,
      token_usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      latency_ms: 2000,
      assistant_output_ids: assistantOutputIds,
    });
    if (successPayload.status !== 'ok') throw new Error('Expected success payload.');
    expect(successPayload.finish_reason).toBe('safe-finish tok_finish_secret');
    expect(successPayload.terminal_tool_fired).toBe('safe-tool tok_tool_secret');

    const bytes = readFileSync(providerExchangeFile(root, sessionId), 'utf8');
    for (const secret of classifiedSecrets) expect(bytes).not.toContain(secret);
    expect(bytes).toContain('[REDACTED]');
    for (const identity of structuralIdentities) expect(bytes).toContain(identity);
  });

  it('preserves already presented provider error prose at the publication boundary', () => {
    const baseAttempt = providerAttempts()[0];
    if (baseAttempt?.status !== 'error') throw new Error('Expected error attempt.');
    const attempt: ProviderExchangeAttempt & { attempt_index: number } = {
      ...baseAttempt,
      attempt_index: 0,
      error: {
        name: 'SyntheticError',
        message: 'provider rejected {"apiKey":"pre${V}post"}',
        status: 401,
      },
    };

    const projected = projectProviderExchangeForPublication(attempt, noOutputs);
    if (projected.status !== 'error') throw new Error('Expected error payload.');
    expect(projected.error.message).toBe(attempt.error.message);
  });

  it('projects every transport request variant directly and rejects an unclassified adapter key', () => {
    const common = {
      contract_id: 'tok_contract', contract_name: 'sk-contract', provider: OUTBOUND_IDENTITY, model: 'rt_model',
      account: 'tok_account', source_input_id: 'tok_input', attempt_index: 0, started_at: startedAt,
      completed_at: successCompletedAt, status: 'ok' as const, terminal_tool_fired: 'tok_tool', assistant_output_ids: ['sk-output'],
    };
    const endpoint = `https://user:pass@${OUTBOUND_IDENTITY}.invalid/sk-model?token=${OUTBOUND_RAW_MARKER}#fragment-secret`;
    const cases: ProviderExchangeAttempt[] = [
      { ...common, transport: 'generic', request_params: { endpoint, method: 'POST', stream: false, offered_tools_count: 1, temperature: 0.2, max_tokens: 8 } },
      { ...common, transport: 'codex', request_params: { endpoint, method: 'POST', stream: true, offered_tools_count: 2 } },
      { ...common, transport: 'openai-responses', request_params: { endpoint, method: 'POST', stream: true, offered_tools_count: 3, max_output_tokens: 16, include: ['tok_include'], store: false, reasoning_keys: ['sk-reasoning'] } },
    ];

    for (const [attempt_index, attempt] of cases.entries()) {
      const projected = projectProviderExchangeForPublication({ ...attempt, attempt_index } as ProviderExchangeAttempt & { attempt_index: number }, { assistantOutputIds: ['sk-output'], terminalConversationOutputId: null });
      expect(projected.request_params.endpoint).toBe(`https://%5BREDACTED%5D:%5BREDACTED%5D@${OUTBOUND_IDENTITY}.invalid/sk-model?[REDACTED]`);
      expect(projected.contract_id).toBe('tok_contract');
      expect(projected.provider).toBe(OUTBOUND_IDENTITY);
      expect(projected.model).toBe('rt_model');
    }
    expect(cases[2]!.request_params).toMatchObject({ include: ['tok_include'], reasoning_keys: ['sk-reasoning'] });
    expect(() => projectProviderExchangeForPublication({
      ...cases[2]!, attempt_index: 2, request_params: { ...cases[2]!.request_params, reasoning_effort: 'max' },
    }, noOutputs)).toThrow(/unrecognized key/i);
    expect(JSON.stringify(cases.map((attempt, attempt_index) => projectProviderExchangeForPublication({ ...attempt, attempt_index }, noOutputs)))).not.toContain(OUTBOUND_RAW_MARKER);

    expect(() => projectProviderExchangeForPublication({
      ...cases[0]!, attempt_index: 4, request_params: { ...cases[0]!.request_params, new_adapter_member: 'unclassified' },
    } as ProviderExchangeAttempt & { attempt_index: number }, noOutputs)).toThrow(/unrecognized key/i);
  });

  it('rejects a source-input mismatch before appending that attempt', () => {
    const root = projectRoot();
    const service = invocationService(root);
    const attempt = { ...providerAttempts()[0]!, source_input_id: 'different-source-input' };

    let thrown: unknown;
    try { service.projectProviderExchange(sessionId, 'primary', sourceInputId, attempt, noOutputs); } catch (error) { thrown = error; }
    expect(thrown).toEqual(expect.objectContaining({ message: expect.stringMatching(/does not match/) }));
    expect(readProviderExchangeEntries(root, sessionId)).toEqual([]);
  });
});

const classifiedSecrets = [
  'endpoint-user-secret',
  'endpoint-password-secret',
  'endpoint-query-secret',
];

const structuralIdentities = ['tok_contract_id_secret', 'tok_contract_name_secret', 'tok_provider_secret', 'tok_model_secret', 'tok_account_secret', 'tok_finish_secret', 'tok_tool_secret', 'tok_error_name_secret'];

function providerAttempts(): ProviderExchangeAttempt[] {
  const requestParams = {
    endpoint: 'https://endpoint-user-secret:endpoint-password-secret@tok-provider.invalid/sk-model?api_key=endpoint-query-secret#fragment-secret',
    method: 'POST',
    stream: false,
    offered_tools_count: 2,
    temperature: 0.7,
    max_tokens: 4096,
  };
  return [
    {
      contract_id: 'diagnostic tok_contract_id_secret',
      contract_name: 'diagnostic tok_contract_name_secret',
      transport: 'generic',
      provider: 'diagnostic tok_provider_secret',
      model: 'diagnostic tok_model_secret',
      account: 'diagnostic tok_account_secret',
      source_input_id: sourceInputId,
      attempt_index: 0,
      request_params: structuredClone(requestParams),
      started_at: startedAt,
      completed_at: errorCompletedAt,
      status: 'error',
      response_status: 401,
      latency_ms: 1000,
      terminal_tool_fired: null,
      error: { name: 'SyntheticError tok_error_name_secret', message: 'provider rejected tok_error_message_secret', status: 401 },
    },
    {
      contract_id: 'safe-contract.v1',
      contract_name: 'safe-contract',
      transport: 'generic',
      provider: 'safe-provider',
      model: 'safe-model',
      account: 'safe-account',
      source_input_id: sourceInputId,
      attempt_index: 1,
      request_params: structuredClone(requestParams),
      started_at: startedAt,
      completed_at: successCompletedAt,
      status: 'ok',
      response_status: 200,
      finish_reason: 'safe-finish tok_finish_secret',
      token_usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      latency_ms: 2000,
      terminal_tool_fired: 'safe-tool tok_tool_secret',
    },
  ];
}

function attemptFor(input: string, attemptIndex: number): ProviderExchangeAttempt {
  return { ...providerAttempts()[1]!, source_input_id: input, attempt_index: attemptIndex, completed_at: `2026-07-19T10:01:${String(attemptIndex).padStart(2, '0')}.000Z` };
}

function projectRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'saivage-provider-exchange-security-'));
  roots.push(root);
  mkdirSync(dirname(providerExchangeFile(root, sessionId)), { recursive: true });
  for (const agent of ['analyst', 'reviewer', 'executor']) mkdirSync(dirname(providerExchangeFile(root, `agent:${agent}:${agent === 'analyst' ? 'global' : 'project'}`)), { recursive: true });
  return root;
}

function rawProviderRows(root: string): Array<{ type: 'provider_exchange'; data: Parameters<typeof providerExchangeLogId>[0] }> {
  return readFileSync(providerExchangeFile(root, sessionId), 'utf8').trim().split('\n').flatMap((line) => (JSON.parse(line) as { rows: Array<{ type: 'provider_exchange'; data: Parameters<typeof providerExchangeLogId>[0] }> }).rows);
}

function invocationService(
  root: string,
  freshness: Pick<FreshnessEffects, 'llmExchangeChanged'> = { llmExchangeChanged() {} },
): InvocationService {
  return new InvocationService({
    projectRoot: root,
    freshness,
    registry: {} as never,
    candidateAvailability: {} as never,
  });
}
