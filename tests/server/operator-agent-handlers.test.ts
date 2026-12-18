import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import Fastify from 'fastify';

import {
  AgentConversationResponseSchema,
  AgentCurrentInstructionsResponseSchema,
  AgentDetailResponseSchema,
  AgentListResponseSchema,
  AgentLlmExchangeResponseSchema,
  agentOperatorApiContracts,
  AgentSessionSummarySchema,
} from '../../src/contracts/operator-api-agents.js';
import { buildAgentOperatorContractHandlers } from '../../src/server/routes/operator-agent-handlers.js';
import { providerExchangeFile } from '../../src/persistence/layout.js';
import { appendProviderExchangeEntry } from '../../src/persistence/provider-exchange-log.js';
import { serializeGrowingEnvelope } from '../../src/persistence/growing-file.js';
import type { ProviderExchangePayload } from '../../src/contracts/provider-exchange.js';
import { internalCompactionSummarySessionId } from '../../src/contracts/provider-exchange-log.js';
import { ContractRuntime } from '../../src/server/contract-runtime.js';
import { testApplicationFatalPort } from '../helpers/test-application-fatal-port.js';
import { AuthPolicy } from '../../src/server/auth-policy.js';
import { createEventLog } from '../../src/observability/index.js';
import { CardService, initProjectTree, TEST_RUNTIME_WORKFLOWS } from '../helpers/canonical-project.js';
import { appendConversationBatch } from '../../src/persistence/conversation-file.js';
import { readCurrentConversationSegment } from '../../src/persistence/conversation-file.js';
import { cardConversationVersionFile } from '../../src/persistence/layout.js';
import { executingLlmSnapshots } from '../helpers/executing-llm-snapshot.js';
import { TEXT_ROW_POLICY } from '../helpers/row-policy-fixtures.js';
import { buildContentPolicyRefusalMessage } from '../../src/runtime/actors/content-policy-messages.js';

const invalid = ['global', 'analyst:test', 'analyst:telegram-42', 'analyst:other'] as const;
const timestamp = '2026-07-17T00:00:00.000Z';
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('operator Agent exact identity contracts and handlers', () => {
  it('protects current and historical refusal metadata with operator authentication', async () => {
    const root = projectRoot(); initProjectTree(root);
    const sessionId = 'agent:planner:project';
    const sourceInputId = '00000000-0000-4000-8000-000000000001';
    const candidate = { provider: 'test', account: 'fixture-label', model: 'fixture-model' };
    const privateOnly = 'private-operator-test-refusal-body';
    const marker = buildContentPolicyRefusalMessage({ sessionId, sourceInputId, candidate, providerResponse: privateOnly });
    appendConversationBatch({ projectRoot: root }, [marker]);
    const fastify = Fastify({ logger: false });
    new ContractRuntime({ authPolicy: new AuthPolicy({ apiToken: 'fixture-token' }), eventLogger: createEventLog(root), fatalPort: testApplicationFatalPort }).mount(
      fastify, agentOperatorApiContracts, buildAgentOperatorContractHandlers({
        projectRoot: root, workflows: TEST_RUNTIME_WORKFLOWS, captureExecutingLlmSnapshots: () => new Map(),
      }),
    );
    try {
      const base = `/api/agents/${encodeURIComponent(sessionId)}/conversation`;
      for (const url of [base, `${base}/versions/1`]) {
        const denied = await fastify.inject({ method: 'GET', url });
        expect(denied.statusCode).toBe(401);
        expect(denied.body).not.toContain(marker.id);
        const allowed = await fastify.inject({ method: 'GET', url, headers: { authorization: 'Bearer fixture-token' } });
        expect(allowed.statusCode).toBe(200);
        expect(allowed.body).not.toContain(privateOnly);
        const [entry] = allowed.json().entries;
        expect(entry.id).toBe(marker.id);
        expect(JSON.parse(entry.content)).toEqual({ type: 'content_policy_refusal', source_input_id: sourceInputId, candidate });
      }
    } finally { await fastify.close(); }
  });

  it('enforces a singular current-instructions DTO with correlated scope and complete unique binding shape', () => {
    const global = { session_id: 'agent:analyst:global', basis: 'server_loaded_configuration', scope: { kind: 'global' }, bindings: [{ kind: 'global', instructions: 'Complete safe prose FINAL' }] };
    const card = { session_id: 'agent:planner:project', basis: 'server_loaded_configuration', scope: { kind: 'card', card_id: 'project', card_type: 'project', ownership: 'retained_tombstone' }, bindings: [{ kind: 'workflow_node', node_id: 'plan', instructions: 'One' }, { kind: 'workflow_node', node_id: 'retry', instructions: 'Two' }] };
    expect(AgentCurrentInstructionsResponseSchema.parse(global)).toEqual(global);
    expect(AgentCurrentInstructionsResponseSchema.parse(card)).toEqual(card);
    for (const invalid of [
      { ...global, segment_version: 1 }, { ...global, basis: 'disk' }, { ...global, bindings: [] },
      { ...global, bindings: [...global.bindings, ...global.bindings] },
      { ...global, scope: card.scope }, { ...card, scope: { ...card.scope, card_id: 'card-a' } },
      { ...card, bindings: global.bindings }, { ...card, bindings: [card.bindings[0], card.bindings[0]] },
      { ...card, scope: { ...card.scope, private: 'hidden' } },
      { ...global, bindings: [{ ...global.bindings[0], raw: 'hidden' }] },
    ]) expect(AgentCurrentInstructionsResponseSchema.safeParse(invalid).success).toBe(false);
  });

  it('routes authenticated pure loaded instructions with strict query rejection, 404, 503 and safe renderer failure', async () => {
    const root = projectRoot(); initProjectTree(root);
    const handlers = buildAgentOperatorContractHandlers({ projectRoot: root, workflows: TEST_RUNTIME_WORKFLOWS,
      captureExecutingLlmSnapshots: () => { throw new Error('Instructions must not observe execution'); } });
    const fastify = Fastify({ logger: false });
    new ContractRuntime({ authPolicy: new AuthPolicy({ apiToken: 'fixture-token' }), eventLogger: createEventLog(root), fatalPort: testApplicationFatalPort }).mount(
      fastify, { 'agents.currentInstructions': agentOperatorApiContracts['agents.currentInstructions'] },
      { 'agents.currentInstructions': handlers['agents.currentInstructions']! },
    );
    const url = '/api/agents/agent%3Aplanner%3Aproject/current-instructions';
    const headers = { authorization: 'Bearer fixture-token' };
    try {
      expect((await fastify.inject({ method: 'GET', url })).statusCode).toBe(401);
      for (const suffix of ['?segment=1', '?node=plan', '?input_id=x', '?version=1'])
        expect((await fastify.inject({ method: 'GET', url: url + suffix, headers })).statusCode).toBe(400);
      expect((await fastify.inject({ method: 'GET', url: '/api/agents/not-a-session/current-instructions', headers })).statusCode).toBe(400);
      const success = await fastify.inject({ method: 'GET', url, headers });
      expect(success.statusCode).toBe(200);
      expect(AgentCurrentInstructionsResponseSchema.parse(success.json()).scope).toEqual({ kind: 'card', card_id: 'project', card_type: 'project', ownership: 'active' });
      expect((await fastify.inject({ method: 'GET', url: '/api/agents/agent%3Aunconfigured%3Aglobal/current-instructions', headers })).json()).toEqual({ error: 'Agent session not found' });
      writeFileSync(join(root, '.saivage', 'cards', 'project', 'card-head.json'), '{broken');
      const damaged = await fastify.inject({ method: 'GET', url, headers });
      expect(damaged.statusCode).toBe(503);
      expect(damaged.json()).toEqual({ error: 'current_state_unavailable', resource: 'card', owner_id: 'project', restart_required: true });
    } finally { await fastify.close(); }

    const participant = TEST_RUNTIME_WORKFLOWS.selectedGlobalParticipants.get('analyst')!;
    const workflows = { ...TEST_RUNTIME_WORKFLOWS, selectedGlobalParticipants: new Map(TEST_RUNTIME_WORKFLOWS.selectedGlobalParticipants).set('analyst', {
      ...participant, prompt: { ...participant.prompt, compiled: { tokens: [{ kind: 'placeholder' as const, key: 'sk-renderer-private-canary' }] } },
    }) };
    const brokenHandlers = buildAgentOperatorContractHandlers({ projectRoot: root, workflows, captureExecutingLlmSnapshots: () => new Map() });
    const brokenServer = Fastify({ logger: false });
    new ContractRuntime({ authPolicy: new AuthPolicy(), eventLogger: createEventLog(root), fatalPort: testApplicationFatalPort }).mount(
      brokenServer, { 'agents.currentInstructions': agentOperatorApiContracts['agents.currentInstructions'] },
      { 'agents.currentInstructions': brokenHandlers['agents.currentInstructions']! },
    );
    try {
      const failure = await brokenServer.inject({ method: 'GET', url: '/api/agents/agent%3Aanalyst%3Aglobal/current-instructions' });
      expect(failure.statusCode).toBe(500);
      expect(failure.body).not.toContain('canary');
      expect(agentOperatorApiContracts['agents.currentInstructions'].response[500].parse(failure.json())).toEqual(failure.json());
    } finally { await brokenServer.close(); }
  });
  const variants: Array<[string, string, string | null]> = [
    ['agent:analyst:global', 'analyst', null],
    ['agent:planner:project', 'planner', 'project'],
    ['agent:reviewer:project', 'reviewer', 'project'],
    [
      'agent:executor:card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      'executor',
      'card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    ],
  ];
  it('keeps the checked-in agent session fixture on the strict current public vocabulary', () => {
    const fixture = JSON.parse(
      readFileSync(new URL('../../fixtures/valid/agent-session.json', import.meta.url), 'utf8'),
    );
    expect(AgentSessionSummarySchema.parse(fixture)).toEqual(fixture);
    expect(fixture).not.toHaveProperty('completed_at');
  });

  it('projects the same exact live session through list and detail handlers', async () => {
    const root = projectRoot();
    initProjectTree(root);
    populatePlannerConversation(root);
    const handlers = buildAgentOperatorContractHandlers({ projectRoot: root, workflows: TEST_RUNTIME_WORKFLOWS, captureExecutingLlmSnapshots: () => executingLlmSnapshots(['agent:planner:project'], null, { purpose: 'primary', reason: 'availability', reevaluateAt: timestamp, outage: null }) });
    const list = await handlers['agents.list']!({} as never);
    const detail = await handlers['agents.detail']!({ params: { id: 'agent:planner:project' } } as never);
    expect(AgentListResponseSchema.parse(list.body).sessions).toContainEqual(expect.objectContaining({ id: 'agent:planner:project', status: 'active', activity: 'busy' }));
    expect(AgentDetailResponseSchema.parse(detail.body)).toEqual({ session: expect.objectContaining({ id: 'agent:planner:project', status: 'active', activity: 'busy' }), provider_wait: { purpose: 'primary', reason: 'availability', reevaluate_at: timestamp, outage: null } });
  });

  it.each(variants)('parses correlated success variants for %s', (id, agentName, cardId) => {
    const session = {
      id,
      agent_name: agentName,
      session_scope: cardId === null ? 'global' : 'card',
      card_id: cardId,
      started_at: timestamp,
      status: 'inactive',
      activity: 'idle',
      compaction: null,
    };
    expect(AgentListResponseSchema.parse({ sessions: [session] }).sessions[0]!.id).toBe(id);
    expect(AgentDetailResponseSchema.parse({ session, provider_wait: null }).session.id).toBe(id);
    expect(
      AgentConversationResponseSchema.parse({ session_id: id, segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 1, segment_context: null, entries: [entry(id)], cursor: { segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 1, message_id: 'm1' } })
        .session_id,
    ).toBe(id);
    expect(
      AgentLlmExchangeResponseSchema.parse({ session_id: id, exchange: exchange() }).session_id,
    ).toBe(id);
  });

  it('rejects role, card ownership, entry, and LLM identity mismatches', () => {
    expect(
      AgentListResponseSchema.safeParse({
        sessions: [
          {
            id: 'agent:planner:project',
            agent_name: 'reviewer',
            session_scope: 'card',
            card_id: 'project',
            started_at: timestamp,
            status: 'inactive', activity: 'idle',
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      AgentListResponseSchema.safeParse({
        sessions: [
          {
            id: 'agent:planner:project',
            agent_name: 'planner',
            session_scope: 'card',
            card_id: 'card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa',
            started_at: timestamp,
            status: 'inactive', activity: 'idle',
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      AgentConversationResponseSchema.safeParse({
        session_id: 'agent:planner:project',
        entries: [entry('agent:reviewer:project')],
        cursor: 'm1',
      }).success,
    ).toBe(false);
    expect(
      AgentLlmExchangeResponseSchema.safeParse({ session_id: 'analyst:test', exchange: exchange() })
        .success,
    ).toBe(false);
    expect(
      AgentLlmExchangeResponseSchema.safeParse({
        sessionId: 'agent:planner:project',
        exchange: exchange(),
      }).success,
    ).toBe(false);
  });

  it('returns the exact contract-valid card-not-found body for absent card membership', async () => {
    const root = projectRoot();
    initProjectTree(root);
    const handlers = buildAgentOperatorContractHandlers({
      projectRoot: root,
      workflows: TEST_RUNTIME_WORKFLOWS,
      captureExecutingLlmSnapshots: () => new Map(),
    });

    const result = await handlers['agents.cardSessions']!({ params: { id: 'card-a' } } as never);

    expect(result).toEqual({
      statusCode: 404,
      body: { error: 'Card not found', cardId: 'card-a' },
    });
    expect(agentOperatorApiContracts['agents.cardSessions'].response[404].parse(result.body))
      .toEqual(result.body);
  });

  it('declares exact runtime, cursor, and route-owned Agent 400/404 bodies', () => {
    const runtimeValidation = {
      error: 'ValidationError',
      message: 'agents.conversation query did not match the operator API contract',
      issues: [{ path: 'since', message: 'Required' }],
    };
    const cursorValidation = { error: 'conversation_cursor_not_found', session_id: 'agent:planner:project', segment_id: '11111111-1111-4111-8111-111111111111', segment_version: 1, since: 'missing' };
    const sessionNotFound = { error: 'Agent session not found' };
    const exchangeNotFound = { error: 'llm_exchange_not_found' };

    expect(agentOperatorApiContracts['agents.detail'].response[400].parse(runtimeValidation)).toEqual(runtimeValidation);
    expect(agentOperatorApiContracts['agents.conversation'].response[400].parse(runtimeValidation)).toEqual(runtimeValidation);
    expect(agentOperatorApiContracts['agents.conversation'].response[400].parse(cursorValidation)).toEqual(cursorValidation);
    expect(agentOperatorApiContracts['agents.detail'].response[404].parse(sessionNotFound)).toEqual(sessionNotFound);
    expect(agentOperatorApiContracts['agents.conversation'].response[404].parse(sessionNotFound)).toEqual(sessionNotFound);
    expect(agentOperatorApiContracts['agents.llmExchange'].response[404].parse(exchangeNotFound)).toEqual(exchangeNotFound);

    for (const invalid of [
      { ...runtimeValidation, error: 'Request validation failed' },
      { error: 'ValidationError', issues: [] },
      { ...cursorValidation, since: '' },
      { ...cursorValidation, unexpected: true },
    ]) expect(agentOperatorApiContracts['agents.conversation'].response[400].safeParse(invalid).success).toBe(false);
    for (const invalid of [
      { error: 'missing' },
      { ...sessionNotFound, unexpected: true },
    ]) expect(agentOperatorApiContracts['agents.detail'].response[404].safeParse(invalid).success).toBe(false);
    expect(agentOperatorApiContracts['agents.llmExchange'].response[404].parse(sessionNotFound)).toEqual(sessionNotFound);
    expect(agentOperatorApiContracts['agents.llmExchange'].response[404].safeParse({ ...exchangeNotFound, unexpected: true }).success).toBe(false);
  });

  it.each(invalid)(
    'rejects every ID-bearing route before handler dependencies are used for %s',
    async (id) => {
      const fastify = Fastify({ logger: false });
      const handlers = buildAgentOperatorContractHandlers({
        projectRoot: '/nonexistent',
        workflows: TEST_RUNTIME_WORKFLOWS,
        captureExecutingLlmSnapshots: () => new Map(),
      });
      new ContractRuntime({
        authPolicy: new AuthPolicy(),
        eventLogger: createEventLog('/nonexistent'),
        fatalPort: testApplicationFatalPort,
      }).mount(fastify, agentOperatorApiContracts, handlers);
      try {
        for (const path of [
          `/api/agents/${encodeURIComponent(id)}`,
          `/api/agents/${encodeURIComponent(id)}/conversation`,
          `/api/agents/${encodeURIComponent(id)}/llm-exchange`,
        ]) {
          const response = await fastify.inject({ method: 'GET', url: path });
          expect(response.statusCode).toBe(400);
          expect(response.json()).toMatchObject({ error: 'ValidationError' });
        }
      } finally {
        await fastify.close();
      }
    },
  );

  it.each(['ok', 'error'] as const)(
    'independently projects the endpoint in canonical %s exchanges without rewriting persistence',
    async (status) => {
      const root = projectRoot();
      initProjectTree(root);
      populatePlannerConversation(root);
      const payload = sensitiveExchange(status);
      appendProviderExchangeEntry(root, 'agent:planner:project',
        providerExchangeEntry({
          session_id: 'agent:planner:project',
          source_input_id: payload.source_input_id,
          attempt_index: payload.attempt_index,
          timestamp: payload.completed_at,
          payload,
        }),
      );
      const summary = { ...payload, source_input_id: 'summary-private-sentinel', completed_at: '2026-07-18T00:00:00.000Z' };
      appendProviderExchangeEntry(root, 'agent:planner:project', providerExchangeEntry({
        session_id: internalCompactionSummarySessionId('agent:planner:project'),
        source_input_id: summary.source_input_id, attempt_index: summary.attempt_index,
        timestamp: summary.completed_at, payload: summary,
      }));
      const before = readFileSync(providerExchangeFile(root, 'agent:planner:project'), 'utf8');
      const request = { log: { error: jest.fn() } };
      const handlers = buildAgentOperatorContractHandlers({
        projectRoot: root,
        workflows: TEST_RUNTIME_WORKFLOWS,
        captureExecutingLlmSnapshots: () => executingLlmSnapshots(['agent:planner:project']),
      });

      const result = await handlers['agents.llmExchange']!({
        params: { id: 'agent:planner:project' },
        request,
      } as never);

      expect(result.statusCode).toBeUndefined();
      const response = AgentLlmExchangeResponseSchema.parse(result.body);
      const serialized = JSON.stringify(response);
      expect(serialized).not.toContain('summary-private-sentinel');
      for (const secret of operatorClassifiedSecrets[status])
        expect(serialized).not.toContain(secret);
      for (const identity of operatorStructuralIdentities[status])
        expect(serialized).toContain(identity);
      expect(serialized).toContain('[REDACTED]');
      expect(result.body).toEqual({
        session_id: 'agent:planner:project',
        exchange: response.exchange,
      });
      expect(response.session_id).toBe('agent:planner:project');
      expect(response.exchange.source_input_id).toBe('operator-source-identity');
      expect(response.exchange.started_at).toBe(timestamp);
      expect(response.exchange.completed_at).toBe('2026-07-17T00:00:01.000Z');
      expect(response.exchange.attempt_index).toBe(status === 'ok' ? 1 : 0);
      expect(response.exchange.request_params).toEqual({
        endpoint: 'https://provider.invalid/v1?[REDACTED]',
        method: 'POST',
        stream: false,
        offered_tools_count: 1,
        temperature: 0.7,
        max_tokens: 4096,
      });
      expect(response.exchange.response_status).toBe(status === 'ok' ? 200 : 401);
      if (status === 'ok') {
        expect(response.exchange.status).toBe('ok');
        if (response.exchange.status !== 'ok') throw new Error('Expected success response.');
        expect(response.exchange.assistant_output_ids).toEqual(['assistant-output-identity']);
        expect(response.exchange.token_usage).toEqual({ total_tokens: 12, cached_input_tokens: 0, reasoning_output_tokens: 5 });
      } else {
        expect(response.exchange.status).toBe('error');
        if (response.exchange.status !== 'error') throw new Error('Expected error response.');
        expect(response.exchange.error.status).toBe(401);
        expect(response.exchange.error.message).toContain('tok_operator_error_message');
      }
      expect(readFileSync(providerExchangeFile(root, 'agent:planner:project'), 'utf8')).toBe(before);
      expect(request.log.error).not.toHaveBeenCalled();
    },
  );

  it('returns only the exact no-exchange 404 for an absent latest exchange', async () => {
    const root = projectRoot();
    initProjectTree(root);
    populatePlannerConversation(root);
    const handlers = buildAgentOperatorContractHandlers({
      projectRoot: root,
      workflows: TEST_RUNTIME_WORKFLOWS,
      captureExecutingLlmSnapshots: () => new Map(),
    });

    await expect(
      handlers['agents.llmExchange']!({
        params: { id: 'agent:planner:project' },
      } as never),
    ).resolves.toEqual({
      statusCode: 404,
      body: { error: 'llm_exchange_not_found' },
    });
  });

  it('reads only the admitted exact evidence stream, not another provider stream or the app log', async () => {
    const root = projectRoot();
    initProjectTree(root);
    populatePlannerConversation(root);
    const selected = providerExchangeFile(root, 'agent:planner:project');
    const payload = sensitiveExchange('ok');
    appendProviderExchangeEntry(root, 'agent:planner:project', providerExchangeEntry({
      session_id: 'agent:planner:project', source_input_id: payload.source_input_id,
      attempt_index: payload.attempt_index, timestamp: payload.completed_at, payload,
    }));
    const unrelated = providerExchangeFile(root, 'agent:analyst:global');
    writeFileSync(unrelated, '{malformed}\n');
    const appLog = join(root, '.saivage', 'logs', 'app.jsonl');
    mkdirSync(dirname(appLog), { recursive: true });
    writeFileSync(appLog, '{malformed}\n');
    const handlers = buildAgentOperatorContractHandlers({ projectRoot: root, workflows: TEST_RUNTIME_WORKFLOWS, captureExecutingLlmSnapshots: () => new Map() });
    const fastify = Fastify({ logger: false });
    new ContractRuntime({ authPolicy: new AuthPolicy(), eventLogger: createEventLog(root), fatalPort: testApplicationFatalPort }).mount(
      fastify, { 'agents.llmExchange': agentOperatorApiContracts['agents.llmExchange'] }, { 'agents.llmExchange': handlers['agents.llmExchange']! },
    );
    try {
      const response = await fastify.inject({ method: 'GET', url: '/api/agents/agent%3Aplanner%3Aproject/llm-exchange' });
      expect(response.statusCode).toBe(200);
      expect(response.json().exchange.model).toBe(payload.model);
      expect(readFileSync(unrelated, 'utf8')).toBe('{malformed}\n');
      expect(readFileSync(appLog, 'utf8')).toBe('{malformed}\n');
      expect(readFileSync(selected).byteLength).toBeGreaterThan(0);
    } finally { await fastify.close(); }
  });

  it('admits exact retained tombstone evidence with strict redaction and distinct missing/corrupt results', async () => {
    const root = projectRoot();
    initProjectTree(root);
    const cards = new CardService(root);
    const child = cards.create({ type: 'code', parent: 'project', title: 'Retained child', bootstrap_content: 'Brief', created_by: 'analyst' });
    const session = `agent:executor:${child.id}` as const;
    appendConversationBatch({ projectRoot: root }, [{ ...entry(session), context_policy: TEXT_ROW_POLICY } as never]);
    cards.deleteSubtrees([child.id]);
    const handlers = buildAgentOperatorContractHandlers({ projectRoot: root, workflows: TEST_RUNTIME_WORKFLOWS, captureExecutingLlmSnapshots: () => new Map() });
    const fastify = Fastify({ logger: false });
    new ContractRuntime({ authPolicy: new AuthPolicy(), eventLogger: createEventLog(root), fatalPort: testApplicationFatalPort }).mount(
      fastify, { 'agents.llmExchange': agentOperatorApiContracts['agents.llmExchange'] }, { 'agents.llmExchange': handlers['agents.llmExchange']! },
    );
    const url = `/api/agents/${encodeURIComponent(session)}/llm-exchange`;
    const path = providerExchangeFile(root, session);
    try {
      const absent = await fastify.inject({ method: 'GET', url });
      expect(absent.statusCode).toBe(404);
      expect(absent.json()).toEqual({ error: 'llm_exchange_not_found' });
      const payload = sensitiveExchange('ok');
      appendProviderExchangeEntry(root, session, providerExchangeEntry({ session_id: session, source_input_id: payload.source_input_id, attempt_index: payload.attempt_index, timestamp: payload.completed_at, payload }));
      const published = await fastify.inject({ method: 'GET', url });
      expect(published.statusCode).toBe(200);
      expect(published.json()).toMatchObject({ session_id: session, exchange: { status: 'ok', source_input_id: payload.source_input_id } });
      expect(published.body).not.toContain('operator-endpoint-ok');
      expect(published.body).toContain('[REDACTED]');
      writeFileSync(path, '{malformed}\n');
      const unavailable = await fastify.inject({ method: 'GET', url });
      expect(unavailable.statusCode).toBe(503);
      expect(unavailable.json()).toEqual({ error: 'current_state_unavailable', resource: 'provider_exchange_log', owner_id: session, restart_required: true });
      expect(unavailable.body).not.toContain(root);
    } finally { await fastify.close(); }
  });

  it('returns the exact classified Agent conversation history unavailability body', () => {
    const root = projectRoot();
    initProjectTree(root);
    populatePlannerConversation(root);
    const segment = readCurrentConversationSegment(root, 'agent:planner:project')!;
    unlinkSync(cardConversationVersionFile(root, 'project', 'planner', segment.entry.filename));
    const handlers = buildAgentOperatorContractHandlers({ projectRoot: root, workflows: TEST_RUNTIME_WORKFLOWS, captureExecutingLlmSnapshots: () => new Map() });

    expect(handlers['agents.conversationVersions.get']!({ params: { id: 'agent:planner:project', version: 1 } } as never)).toEqual({
      statusCode: 404,
      body: { error: 'historical_version_content_unavailable', resource: 'conversation', owner_id: 'agent:planner:project', version: 1, reason: 'missing' },
    });
    expect(handlers['agents.conversationVersions.get']!({ params: { id: 'agent:planner:project', version: 2 } } as never)).toEqual({
      statusCode: 404,
      body: { error: 'historical_version_not_found', resource: 'conversation', owner_id: 'agent:planner:project', version: 2 },
    });
  });

  it('lets a canonical read failure reach ContractRuntime for one strict non-sensitive response', async () => {
    const secret = 'tok_malformed_duplicate_secret';
    const root = projectRoot('saivage-secret-project-path-');
    initProjectTree(root);
    populatePlannerConversation(root);
    const payload = { ...sensitiveExchange('ok'), source_input_id: secret, attempt_index: 0 };
    const entry = providerExchangeEntry({
      session_id: 'agent:planner:project',
      source_input_id: payload.source_input_id,
      attempt_index: payload.attempt_index,
      timestamp: payload.completed_at,
      payload,
    });
    const line = serializeGrowingEnvelope([entry]);
    mkdirSync(dirname(providerExchangeFile(root, 'agent:planner:project')), { recursive: true });
    writeFileSync(providerExchangeFile(root, 'agent:planner:project'), Buffer.concat([line, line]));
    const handlers = buildAgentOperatorContractHandlers({
      projectRoot: root,
      workflows: TEST_RUNTIME_WORKFLOWS,
      captureExecutingLlmSnapshots: () => new Map(),
    });
    const fastify = Fastify({ logger: false });
    new ContractRuntime({
      authPolicy: new AuthPolicy(),
      eventLogger: createEventLog(root),
      fatalPort: testApplicationFatalPort,
    }).mount(
      fastify,
      { 'agents.llmExchange': agentOperatorApiContracts['agents.llmExchange'] },
      { 'agents.llmExchange': handlers['agents.llmExchange']! },
    );

    try {
      await expect(handlers['agents.llmExchange']!({ params: { id: 'agent:planner:project' } } as never)).resolves.toEqual({ statusCode: 503, body: { error: 'current_state_unavailable', resource: 'provider_exchange_log', owner_id: 'agent:planner:project', restart_required: true } });
      const response = await fastify.inject({
        method: 'GET',
        url: '/api/agents/agent%3Aplanner%3Aproject/llm-exchange',
      });
      expect(response.statusCode).toBe(503);
      expect(response.json()).toEqual({
        error: 'current_state_unavailable',
        resource: 'provider_exchange_log',
        owner_id: 'agent:planner:project',
        restart_required: true,
      });
      const output = response.body;
      expect(output).not.toContain(secret);
      expect(output).not.toContain(root);
      expect(output).not.toContain('duplicate');
      expect(output).not.toContain('stack');
    } finally {
      await fastify.close();
    }
  });
});

function providerExchangeEntry(data: {
  session_id: string;
  source_input_id: string;
  attempt_index: number;
  timestamp: string;
  payload: ProviderExchangePayload;
}) {
  return { type: 'provider_exchange' as const, data };
}

function entry(session_id: string) {
  return {
    id: 'm1',
    session_id,
    role: 'user',
    kind: 'text',
    content: 'hello',
    context_policy: { kind: 'content', compactable: true },
    round_id: 'r-user-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    message_index: 0,
    block_index: 0,
    timestamp,
  };
}

function exchange() {
  return {
    contract_id: 'test.v1',
    contract_name: 'test',
    transport: 'generic',
    provider: 'test',
    model: 'model',
    source_input_id: 'input',
    attempt_index: 0,
    request_params: {},
    started_at: timestamp,
    completed_at: timestamp,
    status: 'ok',
    terminal_tool_fired: null,
    assistant_output_ids: [],
  };
}

const operatorClassifiedSecrets = {
  ok: ['operator-endpoint-ok'],
  error: ['operator-endpoint-error'],
};

const operatorStructuralIdentities = {
  ok: [
    'tok_operator_contract_id_ok',
    'tok_operator_contract_name_ok',
    'tok_operator_provider_ok',
    'tok_operator_model_ok',
    'tok_operator_account_ok',
    'tok_operator_finish_ok',
    'tok_operator_tool_ok',
  ],
  error: [
    'tok_operator_contract_id_error',
    'tok_operator_contract_name_error',
    'tok_operator_provider_error',
    'tok_operator_model_error',
    'tok_operator_account_error',
    'tok_operator_error_name',
  ],
};

function sensitiveExchange(status: 'ok' | 'error'): ProviderExchangePayload {
  const suffix = status;
  const base = {
    contract_id: `contract tok_operator_contract_id_${suffix}`,
    contract_name: `contract tok_operator_contract_name_${suffix}`,
    transport: 'generic' as const,
    provider: `provider tok_operator_provider_${suffix}`,
    model: `model tok_operator_model_${suffix}`,
    account: `account tok_operator_account_${suffix}`,
    source_input_id: 'operator-source-identity',
    attempt_index: status === 'ok' ? 1 : 0,
    request_params: {
      endpoint: `https://provider.invalid/v1?api_key=operator-endpoint-${suffix}`,
      method: 'POST',
      stream: false,
      offered_tools_count: 1,
      temperature: 0.7,
      max_tokens: 4096,
    },
    started_at: timestamp,
    completed_at: '2026-07-17T00:00:01.000Z',
    response_status: status === 'ok' ? 200 : 401,
    latency_ms: 1000,
  };
  return status === 'ok'
    ? {
        ...base,
        status,
        finish_reason: 'finish tok_operator_finish_ok',
        token_usage: { total_tokens: 12, cached_input_tokens: 0, reasoning_output_tokens: 5 },
        terminal_tool_fired: 'tool tok_operator_tool_ok',
        assistant_output_ids: ['assistant-output-identity'],
      }
    : {
        ...base,
        status,
        terminal_tool_fired: null,
        terminal_conversation_output_id: null,
        error: {
          name: 'Synthetic tok_operator_error_name',
          message: 'failure tok_operator_error_message',
          status: 401,
        },
      };
}

function projectRoot(prefix = 'saivage-operator-agent-handler-'): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function populatePlannerConversation(root: string): void {
  appendConversationBatch({ projectRoot: root }, [{ ...entry('agent:planner:project'), context_policy: TEXT_ROW_POLICY } as never]);
}
