import { afterEach, describe, expect, it } from '@jest/globals';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';

import {
  AgentConversationResponseSchema,
  ConversationVersionContentResponseSchema,
  ConversationVersionListResponseSchema,
  agentOperatorApiContracts,
} from '../../src/contracts/operator-api-agents.js';
import { createEventLog } from '../../src/observability/index.js';
import { AuthPolicy } from '../../src/server/auth-policy.js';
import { ContractRuntime } from '../../src/server/contract-runtime.js';
import { buildAgentOperatorContractHandlers } from '../../src/server/routes/operator-agent-handlers.js';
import { CardService, initProjectTree, TEST_RUNTIME_WORKFLOWS } from '../helpers/canonical-project.js';
import { restartConversation } from '../../src/persistence/session-api.js';
import { buildContentPolicyRefusalMessage } from '../../src/runtime/actors/content-policy-messages.js';
import {
  COMPACTED_FIXTURE_REFUSAL_METADATA, COMPACTED_FIXTURE_REFUSAL_PRIVATE,
  publishThreeGenerationCompactedConversation, requireCompacted,
} from '../helpers/compacted-conversation-fixture.js';
import { cardConversationVersionFile, cardConversationVersionIndexFile, conversationPreviousIndexFile } from '../../src/persistence/layout.js';
import { publishHeadFile } from '../../src/persistence/publish-head.js';
import { testApplicationFatalPort } from '../helpers/test-application-fatal-port.js';
import { executingLlmSnapshots } from '../helpers/executing-llm-snapshot.js';
import { RESPONSES_A, responsesBundle } from '../helpers/responses-producer-fixture.js';
import { responsesProducerAccountId } from '../../src/agents/llm-openai-responses-account.js';
import { appendConversationBatch, readHistoricalConversationSegment } from '../../src/persistence/conversation-file.js';
import { TEXT_ROW_POLICY, toolRowPolicies } from '../helpers/row-policy-fixtures.js';
import { projectConversationDiagnostic } from '../../src/application/read-models/agent-conversation-diagnostics.js';
import { currentConversationSegmentPath } from '../helpers/current-conversation-segment-path.js';
import { workspaceArgumentEgressRows, WORKSPACE_ARGUMENT_CANARY, WORKSPACE_ARGUMENT_PATH, WORKSPACE_ARGUMENT_SOURCE } from '../helpers/workspace-argument-egress-fixture.js';
import { buildGlobalAgentIngressRows } from '../../src/runtime/actors/conversation-session.js';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('mounted operator compacted Agent conversations', () => {
  it('distinguishes empty and notice-only restart selections from exact physical evidence', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-restart-api-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    const child = new CardService(projectRoot).create({ parent: 'project', type: 'code', title: 'Child', bootstrap_content: 'brief', created_by: 'analyst' });
    const sessionId = `agent:executor:${child.id}` as const;
    const sourceInputId = '11111111-1111-4111-8111-111111111111';
    const timestamp = '2026-08-11T00:00:00.000Z';
    appendConversationBatch({ projectRoot }, [{
      id: 'keep', role: 'user', session_id: sessionId, content: 'Keep this', kind: 'text',
      context_policy: { ...TEXT_ROW_POLICY, compactable: false }, instruction_origin: 'workflow_prompt',
      round_id: `r-user-${'0'.repeat(32)}`, message_index: 1, block_index: 0, timestamp,
    }]);
    const fastify = Fastify({ logger: false });
    new ContractRuntime({ authPolicy: new AuthPolicy(), eventLogger: createEventLog(projectRoot), fatalPort: testApplicationFatalPort })
      .mount(fastify, agentOperatorApiContracts, buildAgentOperatorContractHandlers({
        projectRoot, workflows: TEST_RUNTIME_WORKFLOWS, captureExecutingLlmSnapshots: () => executingLlmSnapshots([]),
      }));
    try {
      const base = `/api/agents/${encodeURIComponent(sessionId)}/conversation`;
      const current = async () => AgentConversationResponseSchema.parse((await fastify.inject(base)).json());
      const first = await current();
      restartConversation({ projectRoot }, sessionId);
      const empty = await current();
      expect(empty).toMatchObject({ entries: [], cursor: { message_id: null }, segment_version: 2,
        segment_context: { kind: 'restarted', source_version: 1, protected_prompts: [{ source: { segment_version: 1, row_index: 0 }, message: { id: 'keep' } }],
          timeline: { source_segment_id: first.segment_id, retained_entry_count: 0, notice_ids: [] } } });
      const refusal = buildContentPolicyRefusalMessage({ sessionId, sourceInputId, candidate: { provider: 'test', account: null, model: 'test' }, providerResponse: 'private-refusal-body' });
      appendConversationBatch({ projectRoot }, [{
        id: 'start', session_id: sessionId, role: 'system', kind: 'activity', context_policy: { kind: 'structural', behavior: 'activation_boundary' },
        content: JSON.stringify({ event: 'activation_open', instructions: { kind: 'unavailable', reason: 'not_recorded' }, agent_name: 'executor', card_id: child.id, input_id: sourceInputId, timestamp }),
        round_id: `r-pre-${sourceInputId.replaceAll('-', '')}`, message_index: 0, block_index: 0, timestamp,
      }, refusal]);
      restartConversation({ projectRoot }, sessionId);
      const page = await current();
      expect(page.entries.map(row => row.id)).toEqual([refusal.id]);
      expect(page.segment_context).toMatchObject({ kind: 'restarted', source_version: 2,
        timeline: { source_segment_id: empty.segment_id, retained_entry_count: 0, notice_ids: [refusal.id] },
        required_model_facts: { latestRecordObservations: [], latestContentPolicyRefusal: { markerId: refusal.id } } });
      for (const extra of [{ summary_text: 'old' }, { covered_through_message_id: refusal.id }, { continuation: { kind: 'between_rounds' } },
        { timeline: { ...page.segment_context!.timeline, retained_entry_count: 1 } }])
        expect(AgentConversationResponseSchema.safeParse({ ...page, segment_context: { ...page.segment_context, ...extra } }).success).toBe(false);
      const exact = async (version: number) => ConversationVersionContentResponseSchema.parse((await fastify.inject(`${base}/versions/${version}`)).json());
      expect(await exact(3)).toMatchObject({ entries: [], segment_context: { kind: 'restarted', timeline: { notice_ids: [] } } });
      const prior = await exact(2);
      expect(prior.entries.map(row => row.id)).toEqual(['start', refusal.id]);
      expect(JSON.stringify([prior, page])).not.toContain('private-refusal-body');
      const catalog = ConversationVersionListResponseSchema.parse((await fastify.inject(`${base}/versions`)).json());
      expect(catalog.versions.at(-1)).toMatchObject({ genesis_kind: 'restarted', source_version: 2, entry_id: page.segment_id });
      expect((await fastify.inject({ method: 'GET', url: base, query: { segment_version: '2', segment_id: empty.segment_id, since: 'unknown' } })).statusCode).toBe(409);
    } finally { await fastify.close(); }
  });
  it.each(['agent:analyst:global', 'agent:planner:project'] as const)('filters failed and unmatched %s current/history requests while preserving exact raw segment bytes', async (sessionId) => {
    for (const unmatched of [false, true]) {
      const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-mounted-location-egress-'));
      roots.push(projectRoot);
      initProjectTree(projectRoot);
      const rows = workspaceArgumentEgressRows(sessionId, unmatched);
      if (sessionId === 'agent:analyst:global') appendConversationBatch({ projectRoot }, buildGlobalAgentIngressRows(sessionId, WORKSPACE_ARGUMENT_SOURCE, 'Synthetic location question', { kind: 'unavailable', reason: 'not_recorded' }));
      appendConversationBatch({ projectRoot }, rows);
      const segmentPath = currentConversationSegmentPath(projectRoot, sessionId);
      const bytes = readFileSync(segmentPath);
      expect(bytes.toString()).toContain(WORKSPACE_ARGUMENT_CANARY);
      const stored = readHistoricalConversationSegment(projectRoot, sessionId, 1);
      const fastify = Fastify({ logger: false });
      new ContractRuntime({ authPolicy: new AuthPolicy(), eventLogger: createEventLog(projectRoot), fatalPort: testApplicationFatalPort }).mount(fastify, agentOperatorApiContracts, buildAgentOperatorContractHandlers({ projectRoot, workflows: TEST_RUNTIME_WORKFLOWS, captureExecutingLlmSnapshots: () => executingLlmSnapshots([]) }));
      try {
        const base = `/api/agents/${encodeURIComponent(sessionId)}/conversation`;
        const currentResponse = await fastify.inject({ method: 'GET', url: base });
        const historyResponse = await fastify.inject({ method: 'GET', url: `${base}/versions/1` });
        expect(currentResponse.statusCode).toBe(200);
        expect(historyResponse.statusCode).toBe(200);
        const current = AgentConversationResponseSchema.parse(currentResponse.json());
        const history = ConversationVersionContentResponseSchema.parse(historyResponse.json());
        expect(current.segment_id).toBe(stored.entry.entry_id);
        expect(history.entry_id).toBe(stored.entry.entry_id);
        expect(current.entries).toEqual(history.entries);
        for (const dto of [current, history]) {
          expect(dto.session_id).toBe(sessionId);
          expect(dto.entries.map(row => [row.id, row.tool_call_id, row.round_id, row.message_index])).toEqual(stored.rows.map(row => [row.id, row.tool_call_id, row.round_id, row.message_index]));
          expect(JSON.parse(JSON.parse(dto.entries.find(row => row.kind === 'tool_call')!.content).tool_calls[0].function.arguments)).toEqual({ path: WORKSPACE_ARGUMENT_PATH, metadata_only: true });
          expect(dto.entries.filter(row => row.kind === 'tool_result')).toHaveLength(unmatched ? 0 : 1);
        }
        expect(readFileSync(segmentPath)).toEqual(bytes);
      } finally { await fastify.close(); }
    }
  });
  it('projects real current and exact-history tool rows safely while preserving selected source identity and order', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-mounted-tool-egress-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    const sessionId = await publishThreeGenerationCompactedConversation(projectRoot, 'fixture summary token=summary-canary final-safe-character-Z', {
      first: { content: 'token=old-segment-canary', key: 'old-key' },
      replacement: { content: 'safe replacement', key: 'new-key' },
    });
    const source = '11111111-1111-4111-8111-111111111111';
    const argumentsJson = JSON.stringify({ url: 'https://example.test/path?token=request-canary' });
    const content = JSON.stringify({ success: false, error: 'token=result-canary', data: { partial_effect: 'retained', token: 'structured-canary' } });
    const [privateRow, call, result] = responsesBundle(sessionId, source, RESPONSES_A, content);
    const privateBody = JSON.parse(privateRow!.content);
    privateBody.output.at(-1).name = 'webfetch';
    privateBody.output.at(-1).arguments = argumentsJson;
    const callBody = JSON.parse(call!.content);
    callBody.tool_calls[0].function = { name: 'webfetch', arguments: argumentsJson };
    const secondId = `${source}:tool-call:skipped`;
    privateBody.projection_message_ids.push(secondId);
    privateBody.output.push({ ...privateBody.output.at(-1), call_id: 'skipped' });
    const first = JSON.stringify(callBody);
    callBody.tool_calls[0].id = 'skipped';
    const policy = call!.context_policy;
    if (policy.kind !== 'tool_call') throw new Error('Expected tool call.');
    const declaration = { ...call!, tool: 'webfetch', context_policy: { ...policy, batch_size: 2 } };
    const skipped = JSON.stringify({ success: false, error: 'Skipped' });
    appendConversationBatch({ projectRoot }, [
      { ...privateRow!, content: JSON.stringify(privateBody) },
      { ...declaration, content: first, model_spec: 'private-model-canary' },
      { ...declaration, id: secondId, tool_call_id: 'skipped', block_index: 1, content: JSON.stringify(callBody) },
      { ...result!, tool: 'webfetch' },
      { ...result!, id: `${source}:tool-result:skipped`, tool: 'webfetch', tool_call_id: 'skipped', block_index: 1,
        content: skipped, context_policy: toolRowPolicies({ content: skipped, settlementOrigin: 'rejected_before_execution' }).result },
      { ...call!, id: 'correction', kind: 'text', tool: undefined, tool_call_id: undefined, provider_projection: undefined, context_policy: TEXT_ROW_POLICY, content: 'Correction token=prose-canary' },
    ]);
    const stored = [1, 3].map(version => readHistoricalConversationSegment(projectRoot, sessionId, version));
    const fastify = Fastify({ logger: false });
    new ContractRuntime({
      authPolicy: new AuthPolicy(), eventLogger: createEventLog(projectRoot), fatalPort: testApplicationFatalPort,
    }).mount(fastify, agentOperatorApiContracts, buildAgentOperatorContractHandlers({
      projectRoot, workflows: TEST_RUNTIME_WORKFLOWS, captureExecutingLlmSnapshots: () => executingLlmSnapshots([]),
    }));
    try {
      const base = `/api/agents/${encodeURIComponent(sessionId)}/conversation`;
      const currentResponse = await fastify.inject({ method: 'GET', url: base });
      expect(currentResponse.statusCode).toBe(200);
      const current = AgentConversationResponseSchema.parse(currentResponse.json());
      const history = [];
      for (const segment of stored) {
        const response = await fastify.inject({ method: 'GET', url: `${base}/versions/${segment.entry.version}` });
        expect(response.statusCode).toBe(200);
        const projected = ConversationVersionContentResponseSchema.parse(response.json());
        expect(projected.entry_id).toBe(segment.entry.entry_id);
        expect(projected.entries.map(row => [row.id, row.timestamp, row.round_id, row.message_index, row.block_index]))
          .toEqual(segment.rows.filter(row => row.kind !== 'provider_private').map(row => [row.id, row.timestamp, row.round_id, row.message_index, row.block_index]));
        history.push(projected);
      }
      // Current additionally prepends covered required facts; history keeps exact physical rows.
      // Compare only selected source rows, without changing either consumption contract.
      const selectedIds = new Set(stored[1]!.rows.map(row => row.id));
      expect(current.entries.filter(row => selectedIds.has(row.id))).toEqual(history[1]!.entries);
      for (const projected of [current, ...history]) {
        const serialized = JSON.stringify(projected);
        for (const canary of ['request-canary', 'private-model-canary', 'producer_account_id', 'provider_projection', 'ciphertext-']) {
          expect(serialized).not.toContain(canary);
        }
      }
      for (const page of [current, history[1]!])
        expect(page.segment_context).toMatchObject({ kind: 'compacted', summary_text: 'fixture summary token=summary-canary final-safe-character-Z' });
      const tail = current.entries.slice(-5);
      expect(tail.map(row => row.id)).toEqual([call!.id, secondId, result!.id, `${source}:tool-result:skipped`, 'correction']);
      for (const row of tail.slice(0, 2)) {
        expect(row.context_policy).toEqual({ kind: 'tool_call' });
        expect(JSON.parse(JSON.parse(row.content).tool_calls[0].function.arguments)).toEqual({ url: 'https://example.test/path?[REDACTED]' });
      }
      const delta = await fastify.inject({ method: 'GET', url: base, query: {
        segment_id: current.segment_id, segment_version: String(current.segment_version), since: secondId,
      } });
      expect(delta.statusCode).toBe(200);
      expect(delta.json().entries).toEqual(tail.slice(2));
      expect(tail.map(projectConversationDiagnostic).slice(0, 4)).toMatchObject([
        { block_index: 0 }, { block_index: 1 }, { block_index: 0, settlement_origin: 'execution_failed' },
        { block_index: 1, tool_call_id: 'skipped', settlement_origin: 'rejected_before_execution' },
      ]);
      expect(tail[4]!.content).toBe('Correction token=prose-canary');
      expect(tail[2]!.content).toBe(content);
      expect(tail[2]!.context_policy).toEqual({ kind: 'tool_result', settlement_origin: 'execution_failed' });
      expect(stored.map(segment => readHistoricalConversationSegment(projectRoot, sessionId, segment.entry.version).rows))
        .toEqual(stored.map(segment => segment.rows));
    } finally {
      await fastify.close();
    }
  });

  it('returns strict current and selected ordinary/compacted v1/v2/v3 wire projections', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'saivage-mounted-compacted-conversation-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    const firstProtected = { content: 'token=first-protected-secret', key: 'api_key=shared-key-secret' };
    const replacementProtected = { content: 'token=replacement-protected-secret', key: 'api_key=shared-key-secret' };
    const sessionId = await publishThreeGenerationCompactedConversation(projectRoot, 'fixture compacted summary', {
      first: firstProtected,
      replacement: replacementProtected,
    }, RESPONSES_A);
    const indexPath = cardConversationVersionIndexFile(projectRoot, 'project', 'planner');
    const indexBytes = readFileSync(indexPath, 'utf8');
    const index = JSON.parse(indexBytes);
    const files = [1, 2, 3].map(version => {
      const path = cardConversationVersionFile(projectRoot, 'project', 'planner', index.versions[version - 1].filename);
      const bytes = readFileSync(path, 'utf8');
      const firstRows: { kind: string; id: string }[] = JSON.parse(bytes.split('\n')[0]!).rows.slice(1);
      return { path, bytes, firstRows };
    });
    const fastify = Fastify({ logger: false });
    const handlers = buildAgentOperatorContractHandlers({
      projectRoot,
      workflows: TEST_RUNTIME_WORKFLOWS,
      captureExecutingLlmSnapshots: () => executingLlmSnapshots([sessionId]),
    });
    new ContractRuntime({
      authPolicy: new AuthPolicy(),
      eventLogger: createEventLog(projectRoot),
      fatalPort: testApplicationFatalPort,
    }).mount(fastify, agentOperatorApiContracts, handlers);

    try {
      const encodedSessionId = encodeURIComponent(sessionId);
      const catalogResponse = await fastify.inject({
        method: 'GET',
        url: `/api/agents/${encodedSessionId}/conversation/versions`,
      });
      expect(catalogResponse.statusCode).toBe(200);
      const catalog = ConversationVersionListResponseSchema.parse(catalogResponse.json());
      expect(Object.keys(catalog).sort()).toEqual(['session_id', 'total', 'versions']);
      expect(catalog.versions.map((version) => version.version)).toEqual([1, 2, 3]);

      const currentResponse = await fastify.inject({
        method: 'GET',
        url: `/api/agents/${encodedSessionId}/conversation`,
      });
      expect(currentResponse.statusCode).toBe(200);
      const current = AgentConversationResponseSchema.parse(currentResponse.json());
      for (const field of ['source_kind', 'prior_genesis_id', 'prior_history_hash', 'covered_group_count', 'dispositions', 'coverage']) {
        expect(AgentConversationResponseSchema.safeParse({ ...current, segment_context: { ...current.segment_context, [field]: null } }).success).toBe(false);
      }
      expect(Object.keys(current).sort()).toEqual([
        'cursor',
        'entries',
        'segment_context',
        'segment_id',
        'segment_version',
        'session_id',
      ]);
      expect(current.segment_version).toBe(3);
      assertCompactedContext(current.segment_context, true);

      const historical: ReturnType<typeof ConversationVersionContentResponseSchema.parse>[] = [];
      for (const version of [1, 2, 3]) {
        const response = await fastify.inject({
          method: 'GET',
          url: `/api/agents/${encodedSessionId}/conversation/versions/${version}`,
        });
        expect(response.statusCode).toBe(200);
        const parsed = ConversationVersionContentResponseSchema.parse(response.json());
        expect(Object.keys(parsed).sort()).toEqual([
          'entries',
          'entry_id',
          'published_at',
          'segment_context',
          'session_id',
          'version',
        ]);
        historical.push(parsed);
      }
      expect(historical[0]!.segment_context).toBeNull();
      assertCompactedContext(historical[1]!.segment_context, false);
      assertCompactedContext(historical[2]!.segment_context, true);
      for (const i of [1, 2]) {
        const { firstRows } = files[i]!;
        const retained = firstRows.filter(row => row.kind !== 'provider_private');
        const page = historical[i]!;
        expect(page.segment_context!.timeline).toEqual({
          source_segment_id: historical[i - 1]!.entry_id,
          retained_entry_count: retained.length,
          notice_ids: [],
        });
        expect(page.entries.slice(0, retained.length).map(row => row.id)).toEqual(retained.map(row => row.id));
        expect(page.entries.length).toBeGreaterThan(retained.length);
      }
      const noticeIds = ['model_recovered', 'content_policy_refusal'].map(kind =>
        historical[0]!.entries.find(row => row.kind === kind)!.id);
      const { timeline } = current.segment_context;
      expect(timeline).toEqual({ ...historical[2]!.segment_context.timeline, notice_ids: noticeIds });
      expect(current.entries.slice(0, 2).map(row => row.id)).toEqual(noticeIds);
      expect(current.entries.slice(2)).toEqual(historical[2]!.entries);
      const delta = await fastify.inject({ method: 'GET', url: `/api/agents/${encodedSessionId}/conversation`, query: {
        segment_id: current.segment_id, segment_version: '3', since: current.entries.at(-1)!.id,
      } });
      expect(delta.statusCode).toBe(200);
      expect(AgentConversationResponseSchema.parse(delta.json())).toEqual({ ...current, entries: [] });
      for (const [schema, page] of [
        [AgentConversationResponseSchema, current],
        [ConversationVersionContentResponseSchema, historical[2]!],
      ] as const) {
        const context = page.segment_context!;
        const valid = context.timeline;
        for (const invalid of [
          undefined, null, { ...valid, extra: true }, { ...valid, source_segment_id: 'bad' },
          { ...valid, source_segment_id: undefined }, { ...valid, notice_ids: undefined },
          ...[undefined, -1, 0.5, Number.MAX_SAFE_INTEGER + 1].map(retained_entry_count => ({ ...valid, retained_entry_count })),
          ...[[''], ['a', 'a'], ['a', 'b', 'c']].map(notice_ids => ({ ...valid, notice_ids })),
        ]) {
          expect(schema.safeParse({ ...page, segment_context: { ...context, timeline: invalid } }).success).toBe(false);
        }
        for (const invalid of [null, { ...context, source_version: 1 }])
          expect(schema.safeParse({ ...page, segment_context: invalid }).success).toBe(false);
      }
      const exact = historical[2]!;
      for (const invalid of [timeline, { ...timeline, notice_ids: [], retained_entry_count: exact.entries.length + 1 }])
        expect(ConversationVersionContentResponseSchema.safeParse({
          ...exact, segment_context: { ...exact.segment_context, timeline: invalid },
        }).success).toBe(false);
      expect(historical[1]!.segment_context?.protected_prompts).toHaveLength(1);
      expect(historical[2]!.segment_context?.protected_prompts).toHaveLength(1);
      expect(historical[1]!.segment_context?.protected_prompts[0]!.message.id).toBe('protected-1');
      expect(historical[2]!.segment_context?.protected_prompts[0]!.message.id).toBe('protected-2');
      expect(current.segment_context?.protected_prompts).toEqual(historical[2]!.segment_context?.protected_prompts);
      for (const projected of [current, ...historical]) {
        expect(JSON.stringify(projected)).not.toContain('producer_account_id');
        expect(JSON.stringify(projected)).not.toContain(responsesProducerAccountId(RESPONSES_A));
        expect(JSON.stringify(projected)).not.toContain('ciphertext-');
        expect(JSON.stringify(projected)).not.toContain(COMPACTED_FIXTURE_REFUSAL_PRIVATE);
      }
      expect(historical[1]!.segment_context?.protected_prompts[0]?.message.content).toBe(firstProtected.content);
      expect(current.segment_context?.protected_prompts[0]?.message.content).toBe(replacementProtected.content);
      expect(JSON.stringify(current.entries)).toContain('retained-tool');
      expect(JSON.stringify(current.entries)).toContain('read_file');
      expect(JSON.stringify(historical[0]!.entries)).toContain('covered-tool');
      const refusal = historical[0]!.entries.find(row => row.kind === 'content_policy_refusal')!;
      expect(JSON.parse(refusal.content)).toEqual(COMPACTED_FIXTURE_REFUSAL_METADATA);

      // Model an explicit selector rollback without introducing a repair path here.
      // The v2 source already contains the rows retained by both incarnations of v3.
      expect(readFileSync(indexPath, 'utf8')).toBe(indexBytes);
      for (const file of files) expect(readFileSync(file.path, 'utf8')).toBe(file.bytes);
      const predecessor = index.versions[1];
      publishHeadFile(indexPath, conversationPreviousIndexFile(indexPath), Buffer.from(JSON.stringify({
        ...index, versions: index.versions.slice(0, 2), current_version: 2, current_filename: predecessor.filename,
      }) + '\n'), 'replacement');
      const rollback = await fastify.inject({ method: 'GET', url: `/api/agents/${encodedSessionId}/conversation` });
      expect(rollback.json().segment_version).toBe(2);
      expect(rollback.json().segment_id).toBe(predecessor.entry_id);
      expect(rollback.json().segment_context.timeline).toEqual({ ...historical[1]!.segment_context.timeline, notice_ids: noticeIds });
      await requireCompacted(projectRoot, 'authoritative_context_recovery', 'fixture compacted summary', 0.05);
      const recompacted = AgentConversationResponseSchema.parse((await fastify.inject({
        method: 'GET', url: `/api/agents/${encodedSessionId}/conversation`,
      })).json());
      expect(recompacted.segment_version).toBe(current.segment_version);
      expect(recompacted.segment_id).not.toBe(current.segment_id);
      const successor = readHistoricalConversationSegment(projectRoot, sessionId, 3);
      expect(successor.firstEnvelopeRowCount).toBe(successor.rows.length);
      const initial = successor.rows;
      expect(initial.some(row => row.kind === 'provider_private')).toBe(true);
      const publicInitial = initial.filter(row => row.kind !== 'provider_private');
      expect(publicInitial.length).toBeGreaterThan(0);
      expect(recompacted.segment_context?.timeline).toEqual({
        source_segment_id: predecessor.entry_id, retained_entry_count: publicInitial.length, notice_ids: noticeIds,
      });
      expect(recompacted.entries.map(row => row.id)).toEqual([...noticeIds, ...publicInitial.map(row => row.id)]);
      expect(JSON.stringify(recompacted)).not.toContain('ciphertext-');
      const endDelta = await fastify.inject({ method: 'GET', url: `/api/agents/${encodedSessionId}/conversation`, query: {
        segment_id: recompacted.segment_id, segment_version: '3', since: publicInitial.at(-1)!.id,
      } });
      expect(AgentConversationResponseSchema.parse(endDelta.json())).toEqual({ ...recompacted, entries: [] });
      // Select a cursor demonstrably retained in both generations, not a missing-row false positive.
      const retainedCursor = current.entries.find(row => recompacted.entries.some(next => next.id === row.id))!.id;
      for (const since of [retainedCursor, 'cursor-not-present']) {
        const stale = await fastify.inject({ method: 'GET', url: `/api/agents/${encodedSessionId}/conversation`, query: {
          segment_id: current.segment_id, segment_version: String(current.segment_version), since,
        } });
        expect(stale.statusCode).toBe(409);
        expect(stale.json()).toEqual({
          error: 'conversation_segment_changed', session_id: sessionId,
          requested_segment_id: current.segment_id, requested_segment_version: 3,
          current_segment_id: recompacted.segment_id, current_segment_version: 3,
        });
      }
      const tail = await fastify.inject({ method: 'GET', url: `/api/agents/${encodedSessionId}/conversation`, query: {
        segment_id: recompacted.segment_id, segment_version: '3', since: retainedCursor,
      } });
      expect(tail.statusCode).toBe(200);
      expect(tail.json().segment_id).toBe(recompacted.segment_id);
      const newCatalog = ConversationVersionListResponseSchema.parse((await fastify.inject({
        method: 'GET', url: `/api/agents/${encodedSessionId}/conversation/versions`,
      })).json());
      expect(newCatalog.versions[2]!.entry_id).toBe(recompacted.segment_id);
      expect(newCatalog.versions.some(entry => entry.entry_id === current.segment_id)).toBe(false);

      const text = readHistoricalConversationSegment(projectRoot, sessionId, 1).rows.find(row => row.id === 'text-1')!;
      appendConversationBatch({ projectRoot }, [{ ...text, id: 'before-empty' }]);
      const beforeEmpty = ConversationVersionContentResponseSchema.parse((await fastify.inject({
        method: 'GET', url: `/api/agents/${encodedSessionId}/conversation/versions/3`,
      })).json());
      expect(beforeEmpty.entry_id).toBe(recompacted.segment_id);
      expect(beforeEmpty.segment_context?.timeline).toEqual({ ...recompacted.segment_context!.timeline, notice_ids: [] });
      expect(beforeEmpty.entries.map(row => row.id)).toEqual([...publicInitial.map(row => row.id), 'before-empty']);
      await requireCompacted(projectRoot, 'local_exact_admission', 'empty retained suffix', 0);
      const base = `/api/agents/${encodedSessionId}/conversation`;
      const empty = ConversationVersionContentResponseSchema.parse((await fastify.inject({ method: 'GET', url: `${base}/versions/4` })).json());
      expect(empty.entries).toEqual([]);
      expect(empty.segment_context?.timeline).toEqual({
        source_segment_id: recompacted.segment_id, retained_entry_count: 0, notice_ids: [],
      });
      appendConversationBatch({ projectRoot }, [{ ...text, id: 'after-empty', content: 'new append' }]);
      const appended = AgentConversationResponseSchema.parse((await fastify.inject({ method: 'GET', url: base })).json());
      expect(appended.entries.map(row => row.id)).toEqual([...noticeIds, 'after-empty']);
      expect(appended.segment_context?.timeline).toEqual({ ...empty.segment_context!.timeline, notice_ids: noticeIds });
    } finally {
      await fastify.close();
    }
  });
});

type ConversationSegmentContext = ReturnType<typeof AgentConversationResponseSchema.parse>['segment_context'];

function assertCompactedContext(
  context: ConversationSegmentContext,
  expectLaterGeneration: boolean,
): asserts context is Extract<ConversationSegmentContext, { kind: 'compacted' }> {
  expect(context).not.toBeNull();
  if (context?.kind !== 'compacted') throw new Error('Expected compacted segment context.');
  expect(Object.keys(context).sort()).toEqual([
    'continuation',
    'covered_through_message_id',
    'kind',
    'protected_prompts',
    'required_model_facts',
    'source_version',
    'summary_text',
    'timeline',
  ]);
  for (const entry of context.protected_prompts) {
    expect(entry.message.content).toMatch(/^token=(?:first|replacement)-protected-secret$/);
    if (entry.message.context_policy.kind !== 'content') throw new Error('Expected protected content policy.');
    expect(entry.message.context_policy.compactable).toBe(false);
    expect(entry.message.context_policy.compaction_key).toBe('api_key=shared-key-secret');
  }
  expect(Object.keys(context.required_model_facts).sort()).toEqual([
    'latestContentPolicyRefusal',
    'latestRecordObservations',
    'latestRecovery',
  ]);
  expect(context.required_model_facts.latestRecovery).not.toBeNull();
  expect(Object.keys(context.required_model_facts.latestRecovery!).sort()).toEqual([
    'activationInputId',
    'sourceMessageId',
  ]);
  expect(context.required_model_facts.latestContentPolicyRefusal).not.toBeNull();
  expect(Object.keys(context.required_model_facts.latestContentPolicyRefusal!).sort()).toEqual([
    'activationInputId',
    'markerId',
  ]);
  expect(context.continuation.kind).toBe('inherited_open_round');
  if (context.continuation.kind !== 'inherited_open_round')
    throw new Error('Expected inherited open-round continuation.');
  expect(Object.keys(context.continuation).sort()).toEqual([
    'activation',
    'active_segment_kind',
    'kind',
  ]);
  expect(Object.keys(context.continuation.activation).sort()).toEqual(['input_id', 'marker_id']);
  expect(context.continuation.activation).not.toHaveProperty('inputId');
  expect(context.continuation.activation).not.toHaveProperty('markerId');
  if (expectLaterGeneration) {
    expect(context.source_version).toBeGreaterThan(1);
  } else {
    expect(context.source_version).toBe(1);
  }
}
