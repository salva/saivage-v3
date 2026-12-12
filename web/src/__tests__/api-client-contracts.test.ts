import { afterEach, describe, expect, it, vi } from 'vitest';
import * as client from '../api/client';
import { AnalystTurnBusyErrorSchema, CardDiffRowSchema, parseOperatorResponse, type CardDiffRow, type ConversationSessionId, type OperatorApiSuccess } from '../api/contracts';
import type { CardChildrenResponse, ChatResponse, McpToolsResponse, RuntimeStateResponse } from '../api/types';

const validCardDiffRow: CardDiffRow = { field: 'title', before: null, after: 'new' };
// @ts-expect-error CardDiffRow requires before through the web contract boundary.
const cardDiffRowMissingBefore: CardDiffRow = { field: 'title', after: 'new' };
// @ts-expect-error CardDiffRow requires after through the web contract boundary.
const cardDiffRowMissingAfter: CardDiffRow = { field: 'title', before: null };

const removedMutationExports = [
  'createCard',
  'updateCard',
  'deleteCard',
  'startProject',
  'freezeRuntime',
  'resumeRuntimeFromFreeze',
  'acknowledgeNote',
  'deleteNote',
  'clearAllNotes',
  'acknowledgeNotification',
  'terminateProcess',
  'pauseRuntime',
  'resumeRuntime',
  'stopProject',
] as const;

const preservedReadAndBoundedWriteExports = [
  'getCardChildren',
  'getCard',
  'listCardRecords',
  'getCardRecord',
  'getRuntimeState',
  'getRuntimeStatus',
  'getAgentCurrentInstructions',
  'restartServer',
  'issueWebSocketTicket',
  'sendChatMessage',
] as const;

describe('operator API client contracts after S06 mutation removal', () => {
  it('uses shared route effort validation for installed global declarations', async () => {
    const response = (reasoning_effort?: string) => new Response(JSON.stringify({
      graphs: [],
      global_agents: [{
        agent_name: 'analyst', session: { scope: 'global', identity: 'agent:analyst:global' },
        prompt: { source: 'bundled-shared', declaration: { reference: 'analyst', compactable: true } },
        model: { route: 'analyst', candidates: [], temperature: 0.2, max_tokens: 200, reasoning_effort },
        skills: false, capabilities: { format_version: 3, grants: [] },
      }],
    }));
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(response('max'))
      .mockResolvedValueOnce(response())
      .mockResolvedValueOnce(response('minimal')));
    expect((await client.getDebugGraphs()).global_agents[0]!.model.reasoning_effort).toBe('max');
    expect((await client.getDebugGraphs()).global_agents[0]!.model).not.toHaveProperty('reasoning_effort');
    await expect(client.getDebugGraphs()).rejects.toThrow();
  });
  it('fetches bounded image blobs with bearer headers and exact locators, retaining typed failures and abort', async () => {
    window.localStorage.setItem('saivage_api_token', 'synthetic-image-token');
    const fetch = vi.fn().mockResolvedValue(new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'image/png' } }));
    vi.stubGlobal('fetch', fetch);
    const controller = new AbortController();
    const locator = { session_id: 'agent:analyst:global' as const, segment_version: 2, segment_id: '00000000-0000-4000-8000-000000000001', message_id: 'exact-result', content_index: 3, image_id: '00000000-0000-4000-8000-000000000002' };
    const blob = await client.getConversationImage(locator, controller.signal);
    expect(blob.type).toBe('image/png'); expect(blob.size).toBe(3);
    const [url, init] = fetch.mock.calls[0]!;
    expect(new URL(url).searchParams.get('content_index')).toBe('3');
    expect(new URL(url).pathname).toBe('/api/agents/agent%3Aanalyst%3Aglobal/conversation/images');
    expect(url).not.toContain('synthetic-image-token'); expect(new URL(url).searchParams.has('session_id')).toBe(false);
    expect(init).toMatchObject({ signal: controller.signal, headers: { Authorization: 'Bearer synthetic-image-token' } });
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Unauthorized', statusCode: 401 }), { status: 401 }));
    await expect(client.getFileImage('fresh.png')).rejects.toMatchObject({ operationId: 'files.image', status: 401, isUnauthorized: true });
    fetch.mockResolvedValueOnce(new Response('text', { status: 200, headers: { 'content-type': 'text/plain' } }));
    await expect(client.getFileImage('fake.png')).rejects.toThrow('Invalid image response');
    window.localStorage.removeItem('saivage_api_token');
  });
  it('uses the singular encoded current-instructions operation, abort signal and strict shared response', async () => {
    const body = { session_id: 'agent:analyst:global', basis: 'server_loaded_configuration', scope: { kind: 'global' }, bindings: [{ kind: 'global', instructions: 'Complete safe FINAL' }] };
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    const controller = new AbortController();
    expect(await client.getAgentCurrentInstructions('agent:analyst:global', controller.signal)).toEqual(body);
    expect(new URL(fetch.mock.calls[0]![0]).pathname).toBe('/api/agents/agent%3Aanalyst%3Aglobal/current-instructions');
    expect(fetch.mock.calls[0]![1]).toEqual(expect.objectContaining({ signal: controller.signal }));
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ ...body, provider: 'private' }), { status: 200 }));
    await expect(client.getAgentCurrentInstructions('agent:analyst:global')).rejects.toThrow();
  });
  afterEach(() => vi.unstubAllGlobals());
  it('uses the shared execution preview shape and separately validates the bounded text attachment', async () => {
    const preview = { source: 'capture', content: '\uFEFFapi_key: ordinary-execution-canary\r\n' };
    const bytes = new TextEncoder().encode(preview.content);
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(preview)))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ...preview, redacted: true })))
      .mockResolvedValueOnce(new Response(bytes, { headers: { 'content-type': 'text/plain; charset=utf-8' } }))
      .mockResolvedValueOnce(new Response(bytes, { headers: { 'content-type': 'application/octet-stream' } }))
      .mockResolvedValueOnce(new Response(new Uint8Array(4 * 1024 * 1024 + 1), { headers: { 'content-type': 'text/plain' } }));
    vi.stubGlobal('fetch', fetch);
    const controller = new AbortController();
    const selection = ['project', 'invocation', 'row:0', controller.signal] as const;

    await expect(client.getCardExecutionFile(...selection)).resolves.toEqual(preview);
    await expect(client.getCardExecutionFile(...selection)).rejects.toThrow();
    const download = await client.downloadCardExecutionFile(...selection);
    expect(Array.from(new Uint8Array(await download.arrayBuffer()))).toEqual(Array.from(bytes));
    await expect(client.downloadCardExecutionFile(...selection)).rejects.toThrow('Invalid execution download');
    await expect(client.downloadCardExecutionFile(...selection)).rejects.toThrow('Invalid execution download');
    expect(fetch.mock.calls.map(([url, init]) => [new URL(url).pathname, init.signal])).toEqual(
      ['', '', '/download', '/download', '/download'].map(suffix => [
        `/api/cards/project/executions/invocation/files/row%3A0${suffix}`, controller.signal,
      ]),
    );
  });

  it.each([
    { redacted: true, sensitivity: 'normal' },
    { redacted: true, sensitivity: 'virtual-card' },
    { redacted: false, sensitivity: 'sensitive-redacted' },
    { redacted: false, sensitivity: 'ordinary-image' },
  ])('rejects impossible standalone Files text metadata %j', async (metadata) => {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      path: 'ordinary.txt', content: 'x', size: 1, contentType: 'text/plain', ...metadata,
    })));
    vi.stubGlobal('fetch', fetch);
    await expect(client.getFileContent('ordinary.txt')).rejects.toThrow();
  });

  it('does not export removed operator-side mutation helpers', () => {
    for (const name of removedMutationExports) {
      expect(client).not.toHaveProperty(name);
    }
  });

  it('preserves read clients plus bounded bootstrap and analyst chat writes', () => {
    for (const name of preservedReadAndBoundedWriteExports) {
      expect(client).toHaveProperty(name);
      expect(typeof client[name]).toBe('function');
    }
  });

  it('uses shared operator contract aliases for approved public responses', () => {
    const cards = null as unknown as CardChildrenResponse;
    const runtime = null as unknown as RuntimeStateResponse;
    const mcp = null as unknown as McpToolsResponse;
    const chat = null as unknown as ChatResponse;

    const cardsContract: OperatorApiSuccess<'cards.children'> = cards;
    const runtimeContract: OperatorApiSuccess<'runtime.getState'> = runtime;
    const mcpContract: OperatorApiSuccess<'mcp.tools'> = mcp;
    const chatContract: OperatorApiSuccess<'chats.send'> = chat;

    expect(cardsContract).toBeNull();
    expect(runtimeContract).toBeNull();
    expect(mcpContract).toBeNull();
    expect(chatContract).toBeNull();
  });

  it('shares the exact strict Analyst busy response contract', () => {
    const busy = {
      error: 'analyst_turn_busy',
      message: 'Another Analyst turn is active. Retry after it finishes.',
    };
    expect(AnalystTurnBusyErrorSchema.parse(busy)).toEqual(busy);
    expect(AnalystTurnBusyErrorSchema.safeParse({ ...busy, retryAfter: 1 }).success).toBe(false);
    expect(AnalystTurnBusyErrorSchema.safeParse({ ...busy, message: 'busy' }).success).toBe(false);
  });

  it('accepts the new blocked lifecycle result only in its strict BLOCKED shape', () => {
    const summary = 'Internal conversation summarization was blocked by the provider after bounded recovery. No further automatic retry was attempted.';
    const card = {
      head_id: '11111111-1111-4111-8111-111111111111',
      id: 'card-a', title: 'Blocked summary', type: 'code', version_seq: 2,
      source: { mode: 'off', facts: null }, created_at: '2026-09-21T00:00:00.000Z', updated_at: '2026-09-21T00:01:00.000Z', allowedActions: ['card.start'],
      lifecycle: { status: 'blocked', result: { kind: 'compaction-summary-blocked', summary, session_id: 'agent:executor:card-a', summary_input_id: '00000000-0000-4000-8000-000000000099' }, error: summary, completed_at: null },
    };
    expect(parseOperatorResponse('cards.get', 200, { card })).toEqual({ card });
    expect(() => parseOperatorResponse('cards.get', 200, { card: { ...card, lifecycle: { ...card.lifecycle, status: 'done', completed_at: '2026-09-21T00:01:00.000Z', error: null } } })).toThrow();
    expect(() => parseOperatorResponse('cards.get', 200, { card: { ...card, lifecycle: { ...card.lifecycle, result: { ...card.lifecycle.result, summary_input_id: 'not-a-uuid' } } } })).toThrow();
    expect(() => parseOperatorResponse('cards.get', 200, { card: { ...card, lifecycle: { ...card.lifecycle, result: { ...card.lifecycle.result, legacy: true } } } })).toThrow();
  });

  it('re-exports the strict recursive card diff row contract', () => {
    const nestedRow: CardDiffRow = {
      field: 'metadata',
      before: { nested: [null, true, 1, 'old', [], {}] },
      after: { nested: [{ value: 'new' }] },
    };

    expect(CardDiffRowSchema.parse(nestedRow)).toEqual(nestedRow);
    expect(CardDiffRowSchema.safeParse({ field: 'title', after: 'new' }).success).toBe(false);
    expect([validCardDiffRow, cardDiffRowMissingBefore, cardDiffRowMissingAfter]).toEqual([
      validCardDiffRow,
      { field: 'title', after: 'new' },
      { field: 'title', before: null },
    ]);
  });

  it('accepts only the displayed MCP server/tool hierarchy', () => {
    const stat = { total: 11, success: 9, error: 2, lastInvokedAt: '2026-07-22T12:34:56.000Z' };
    expect(() => parseOperatorResponse('mcp.tools', 200, {
      servers: [{ name: 'ghu_server', transport: 'stdio', status: 'running',
            definitionSource: 'agent',
             policy: { controllerCardId: 'project', exposure: 'subtree' }, availableActions: [], ready: true, containment: 'open', failureReason: null, containmentBoundary: 'local_process_group',
            processId: 'launch-1',
            bindingId: '11111111-1111-4111-8111-111111111111', toolCount: 1, tools: [{ name: 'tok_tool', description: 'nested-opaque-marker', inputSchema: { type: 'object' }, stats: stat }] }],
    })).toThrow();
    const parsed = parseOperatorResponse('mcp.tools', 200, {
      servers: [{ name: 'ghu_server', transport: 'stdio', status: 'running',
          definitionSource: 'agent',
           policy: { controllerCardId: 'project', exposure: 'subtree' }, availableActions: [], ready: true, containment: 'open', failureReason: null, containmentBoundary: 'local_process_group',
          processId: 'launch-1',
          bindingId: '11111111-1111-4111-8111-111111111111', toolCount: 1, tools: [{ name: 'tok_tool', stats: stat }] }],
    });
    expect(parsed).toEqual({
      servers: [{ name: 'ghu_server', transport: 'stdio', status: 'running',
          definitionSource: 'agent',
           policy: { controllerCardId: 'project', exposure: 'subtree' }, availableActions: [], ready: true, containment: 'open', failureReason: null, containmentBoundary: 'local_process_group',
          processId: 'launch-1',
          bindingId: '11111111-1111-4111-8111-111111111111', toolCount: 1, tools: [{ name: 'tok_tool', stats: stat }] }],
    });
    expect(JSON.stringify(parsed)).not.toMatch(/opaque|description|inputSchema|annotations|_meta/);
  });

  it('uses the shared strict operator scope contract without a topology UI', async () => {
    const policy = { controllerCardId: 'card-a', exposure: 'card' as const };
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ serverName: 'peer', policy, updated: true }), { status: 200, headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetch);
    await expect(client.setMcpServerScope('peer', policy)).resolves.toEqual({ serverName: 'peer', policy, updated: true });
    expect(new URL(fetch.mock.calls[0]![0]).pathname).toBe('/api/mcp/servers/peer/scope');
    expect(JSON.parse(fetch.mock.calls[0]![1].body)).toEqual({ policy });
    expect(() => parseOperatorResponse('mcp.scope', 200, { serverName: 'peer', updated: true })).toThrow();
  });

  it('returns exact shared Debug operation promises and rejects malformed Debug JSON', async () => {
    const errorsClient: () => Promise<OperatorApiSuccess<'debug.errors'>> = client.getDebugErrors;
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ errors: [{ source: 'legacy' }], total: 1 }), { status: 200, headers: { 'content-type': 'application/json' } })));
    await expect(errorsClient()).rejects.toThrow();
  });

  it('turns a validated declared failure into the operation/status-typed error', async () => {
    const data = {
      error: 'analyst_turn_busy' as const,
      message: 'Another Analyst turn is active. Retry after it finishes.' as const,
    };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(data), {
      status: 409,
      headers: { 'content-type': 'application/json' },
    })));

    const failure = await client.sendChatMessage('question').catch((error: unknown) => error);

    expect(client.isOperatorApiError(failure, 'chats.send', 409)).toBe(true);
    expect(failure).toMatchObject({ operationId: 'chats.send', status: 409, data });
    expect((failure as Error).message).toBe(data.message);
  });

  it.each([
    ['malformed declared body', new Response(JSON.stringify({ error: 'analyst_turn_busy', message: 'Another Analyst turn is active. Retry after it finishes.', extra: true }), { status: 409 })],
    ['invalid JSON', new Response('{', { status: 409 })],
  ])('rejects %s before creating an OperatorApiError', async (_case, response) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));

    const failure = await client.sendChatMessage('question').catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(Error);
    expect(failure).not.toBeInstanceOf(client.OperatorApiError);
  });

  it('rejects an undeclared 204 by status before decoding or returning data', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })));

    const failure = await client.getRuntimeState().catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(Error);
    expect(failure).not.toBeInstanceOf(client.OperatorApiError);
    expect((failure as Error).message).toContain('does not declare response status 204');
  });

  it('classifies a validated declared 401 without any browser event side channel', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Unauthorized', statusCode: 401 }), { status: 401 })));
    const validated = await client.getRuntimeState().catch((error: unknown) => error);
    expect(client.isOperatorApiError(validated, 'runtime.getState', 401)).toBe(true);

    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 })));
    const malformed = await client.getRuntimeState().catch((error: unknown) => error);
    expect(malformed).not.toBeInstanceOf(client.OperatorApiError);
  });

  it('does not narrow a valid same-status error from the wrong operation', () => {
    const detailFailure = new client.OperatorApiError('agents.detail', 404, {
      error: 'Agent session not found',
    });

    expect(client.isOperatorApiError(detailFailure, 'agents.llmExchange', 404)).toBe(false);
  });

  it('retains exact Agent identities', () => {
    const agentId: Parameters<typeof client.getAgentConversation>[0] = 'agent:planner:project';
    const llmId: Parameters<typeof client.getAgentLlmExchange>[0] = agentId;
    const exact: ConversationSessionId = llmId;
    expect(exact).toBe('agent:planner:project');
  });

  it('serializes the literal current diff key and forwards record cancellation', async () => {
    const diffResponse = {
      card_id: 'card-a',
      from: 2,
      to: { kind: 'current', head_id: '11111111-1111-4111-8111-111111111111', version_seq: 7, history_version: 4 },
      diff: [{ field: 'metadata', before: { nested: [null, true] }, after: ['new', 3] }],
    };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(diffResponse), { status: 200, headers: { 'content-type': 'application/json' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ path: 'record:///brief.md', size: 1, contentType: 'text/markdown', content: 'x', redacted: false, sensitivity: 'normal' }), { status: 200, headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(client.getCardDiff({ cardId: 'card-a', fromSeq: 2, to: 'current' })).resolves.toEqual(diffResponse);
    const controller = new AbortController();
    await client.getFileContent('record:///brief.md?card=card-a', controller.signal);
    expect(new URL(fetchMock.mock.calls[0]![0]).searchParams.get('to')).toBe('current');
    expect(new URL(fetchMock.mock.calls[0]![0]).searchParams.get('from')).toBe('2');
    expect(fetchMock.mock.calls[1]![1].signal).toBe(controller.signal);
  });

  it('rejects malformed declared-200 card diff JSON before creating an OperatorApiError', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      card_id: 'card-a',
      from: 2,
      to: { kind: 'current', version_seq: 7, history_version: 4 },
      diff: [{ field: 'title', after: 'new' }],
    }), { status: 200, headers: { 'content-type': 'application/json' } })));

    const failure = await client.getCardDiff({ cardId: 'card-a', fromSeq: 2, to: 'current' })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(Error);
    expect(failure).not.toBeInstanceOf(client.OperatorApiError);
  });
});
