import { describe, expect, it } from '@jest/globals';
import * as contractsModule from '../../src/contracts/index.js';
import * as operatorApiModule from '../../src/contracts/operator-api.js';
import { AvailabilityComponentSourceSchema, AvailabilityStateSchema, EventsQuerySchema, operatorApiContracts, parseOperatorResponse, UnauthorizedErrorSchema, type OperatorApiBody, type OperatorApiResponse, type OperatorApiResponseStatus } from '../../src/contracts/operator-api.js';
import type { CardDiffRow as OperatorApiCardDiffRow } from '../../src/contracts/operator-api.js';
import type { CardDiffRow as IndexCardDiffRow } from '../../src/contracts/index.js';
import { positiveSafeIntegerSchema } from '../../src/schemas/index.js';
import { allRepresentativeLoggedEvents } from '../helpers/logged-events.js';
import {
  AuthoredRecordHistoricalVersionNotFoundSchema,
  ConversationHistoricalVersionNotFoundSchema,
  HistoricalVersionNotFoundErrorSchema,
  HistoricalVersionNotFoundSchema,
  HistoricalVersionSchema,
} from '../../src/contracts/historical-version-not-found.js';
import { WorkspaceHistoricalVersionNotFoundSchema } from '../../src/contracts/operator-api-files-debug.js';

it('admits only selected text and its source in an execution preview', () => {
  for (const source of ['capture', 'current'] as const) {
    const preview = { source, content: '\uFEFFoutput\r\napi_key: ordinary-fixture-lookalike\r\n' };
    expect(parseOperatorResponse('cards.executions.file', 200, preview)).toEqual(preview);
    expect(() =>
      parseOperatorResponse('cards.executions.file', 200, { ...preview, redacted: true }),
    ).toThrow();
  }
});

const timestamp = '2026-01-01T00:00:00.000Z';
it('pairs standalone Files text sensitivity with its explicit masking policy', () => {
  const schema = operatorApiContracts['files.content'].response[200];
  const base = { path: 'inert', size: 5, contentType: 'text/plain', content: 'exact' };
  for (const [sensitivity, redacted] of [
    ['normal', false], ['virtual-card', false], ['sensitive-redacted', true],
  ] as const) {
    expect(schema.parse({ ...base, sensitivity, redacted })).toEqual({ ...base, sensitivity, redacted });
    expect(schema.safeParse({ ...base, sensitivity, redacted: !redacted }).success).toBe(false);
  }
  for (const sensitivity of ['unknown', 'ordinary-image'])
    expect(schema.safeParse({ ...base, sensitivity, redacted: false }).success).toBe(false);
});
const serverAvailability = {
  generatedAt: timestamp,
  components: {
    api: { state: 'available' as const, source: 'health-check' as const, checkedAt: timestamp },
    runtime: { state: 'degraded' as const, source: 'runtime-application' as const, checkedAt: timestamp, diagnostic: { code: 'runtime-status-read-failed', summary: 'Runtime status read failed.' } },
    mcp: { state: 'idle' as const, source: 'mcp-manager' as const, checkedAt: timestamp },
  },
};

const runtimeState = {
  status: 'running',
  project_id: 'project',
  started_at: '2026-01-01T00:00:00.000Z',
  current_card_id: 'project',
  updated_at: '2026-01-01T00:00:01.000Z',
  pid: 123,
};

const canonicalCard = {
  id: 'project', type: 'project', child_membership: [], active_child_order: [], title: 'Project', created_by: 'analyst', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z', version_seq: 1,
  lifecycle: { status: 'backlog', result: null, error: null, completed_at: null },
  git: null, status_text: null, status_text_updated_at: null, pending_notifications: [],
} as const;
const oversight={agent_name:'oversight',session_id:'agent:oversight:global',enabled:true,eligible:true,eligibility_reason:null,state:'waiting',remaining_wait_ms:7_200_000,last_attempt:null,last_successful_at:null,service_epoch:'2026-01-01T00:00:00.000Z'} as const;
const { pending_notifications: _pendingNotifications, ...outboundCanonicalCard } = canonicalCard;
const canonicalCardDetail = { source:{mode:'off',facts:null},head_id:'11111111-1111-4111-8111-111111111111',id:'project',type:'project',title:'Project',lifecycle:canonicalCard.lifecycle,version_seq:1,created_at:canonicalCard.created_at,updated_at:canonicalCard.updated_at,allowedActions:[] } as const;
const canonicalHierarchyCard = { id:'project',type:'project',title:'Project',status:'backlog',permitted_child_types:['goal','code'] } as const;
const canonicalHierarchyChild = { id:'card-a',type:'code',title:'Card',status:'backlog',permitted_child_types:[] } as const;
const canonicalRecordDescriptors = [{ name: 'brief.md', format: 'markdown', schema: 'card-brief.v1', bootstrap: true, current: null }] as const;
const outboundCanonicalCardKeys = ['id', 'type', 'child_membership', 'active_child_order', 'title', 'created_by', 'created_at', 'updated_at', 'version_seq', 'lifecycle', 'status_text', 'status_text_updated_at'] as const;
const validOperatorApiRow: OperatorApiCardDiffRow = { field: 'title', before: null, after: 'new' };
// @ts-expect-error CardDiffRow requires before through operator-api.ts.
const missingBefore: OperatorApiCardDiffRow = { field: 'title', after: 'new' };
// @ts-expect-error CardDiffRow requires after through index.ts.
const missingAfter: IndexCardDiffRow = { field: 'title', before: null };
const validIndexRow: IndexCardDiffRow = validOperatorApiRow;

describe('operator API runtime contract without runtime ledgers', () => {
  it('accepts only the current finite nonnegative sampled Oversight wait contract', () => {
    const body = (diagnostic: unknown) => ({
      runtime: 'running', currentCardId: null, started_at: timestamp, pid: 123,
      restart_server_available: false, actorRuntime: { pauseMode: 'running', cards: [] },
      oversight: diagnostic, serverAvailability,
    });
    for (const sample of [null, 0, 0.25, 542_000.5]) {
      expect(parseOperatorResponse('runtime.status', 200, body({ ...oversight, remaining_wait_ms: sample })).oversight.remaining_wait_ms).toBe(sample);
    }
    for (const sample of [-1, NaN, Infinity, -Infinity]) {
      expect(() => parseOperatorResponse('runtime.status', 200, body({ ...oversight, remaining_wait_ms: sample }))).toThrow();
    }
    const { remaining_wait_ms: _sample, ...withoutSample } = oversight;
    expect(() => parseOperatorResponse('runtime.status', 200, body({ ...withoutSample, next_nominal_due: timestamp }))).toThrow();
    expect(() => parseOperatorResponse('runtime.status', 200, body({ ...oversight, next_nominal_due: timestamp }))).toThrow();
  });
  it('reserves public contracts for the exact health probes and authenticates every operator API route', () => {
    const contracts = Object.values(operatorApiContracts);
    const publicContracts = contracts.filter((contract) => contract.auth === 'public');

    expect(publicContracts.map(({ operationId, path }) => ({ operationId, path }))).toEqual([
      { operationId: 'health.liveness', path: '/health' },
      { operationId: 'health.readiness', path: '/health/ready' },
    ]);

    for (const contract of contracts) {
      if (contract.path.startsWith('/api/')) {
        expect(contract.auth).toBe('operator-session');
      }
      if (contract.auth === 'operator-session') expect(contract.response[401]).toBe(UnauthorizedErrorSchema);
    }

    for (const contract of publicContracts) expect(contract.response).not.toHaveProperty('401');
  });

  it('declares exact wire and logical success authorities for each response encoding', () => {
    const streamed: string[] = [];
    for (const contract of Object.values(operatorApiContracts)) {
      expect(contract.response).toHaveProperty('200');
      if ('responseEncoding' in contract && contract.responseEncoding === 'ndjson') {
        streamed.push(contract.operationId);
        expect(contract.response[200]).toBe(contractsModule.WorkGcFrameSchema);
        expect(contract.success).toBe(contractsModule.WorkGcResponseSchema);
      } else {
        // Ordinary JSON and binary success retain one schema for wire and logical values.
        expect(contract.response[200]).toBe(contract.success);
      }
      expect(Object.hasOwn(contract, 'error')).toBe(false);
      expect(Object.hasOwn(contract, 'permissions')).toBe(false);
      expect(Object.hasOwn(contract, 'audit')).toBe(false);
    }
    expect(streamed).toEqual(['runtime.gcWork']);
  });

  it('parses GC success only as strict wire frames, keeping the final logical response distinct', () => {
    const contract = operatorApiContracts['runtime.gcWork'];
    const response = { mode: 'dry_run', disposition: 'refused', reason: 'maintenance_refused',
      restoration: 'not_acquired', failure: { code: 'EIO', syscall: 'read' }, result: null };
    const progress = { type: 'progress', progress: { phase: 'inventory', elapsed_ms: 0, observed_count: 0, first_global_protection: null } };
    const terminal = { type: 'result', response };
    expect(contract.success.parse(response)).toEqual(response);
    expect(parseOperatorResponse('runtime.gcWork', 200, progress)).toEqual(progress);
    expect(parseOperatorResponse('runtime.gcWork', 200, terminal)).toEqual(terminal);
    expect(() => parseOperatorResponse('runtime.gcWork', 200, response)).toThrow();
    expect(() => contract.success.parse(terminal)).toThrow();
    expect(() => contract.success.parse(progress)).toThrow();
    for (const invalid of [
      { ...terminal, extra: true },
      { type: 'result', response: { ...response, failure: null } },
      { type: 'progress', progress: { ...progress.progress, path: 'not-an-observation' } },
      { type: 'progress', progress: { ...progress.progress, reference_visits: 256 } },
    ]) expect(() => parseOperatorResponse('runtime.gcWork', 200, invalid)).toThrow();
  });

  it('declares a strict authenticated JSON status with bounded counters and no request inputs', () => {
    const id = 'runtime.gcWorkStatus';
    const status = operatorApiContracts[id];
    expect(status).toMatchObject({ method: 'GET', path: '/api/runtime/gc-work/status', auth: 'operator-session' });
    for (const field of ['body', 'params', 'query', 'responseEncoding']) expect(status).not.toHaveProperty(field);
    expect(Object.keys(status.response)).toEqual(['200', '400', '401', '403', '500']);
    expect(status.success).toBe(contractsModule.WorkGcStatusSchema);
    expect(parseOperatorResponse(id, 200, { active: null })).toEqual({ active: null });
    const active = { mode: 'dry_run', phase: 'retention_marking', substep: 'record_projection',
      elapsed_ms: 1, step_elapsed_ms: 0, last_checkpoint_elapsed_ms: 1,
      counters: { reference_visits: 256, inspected_records: 0 },
      first_global_protection: { reason: 'operational_root', source: 'operational_input' } };
    expect(parseOperatorResponse(id, 200, { active })).toEqual({ active });
    for (const invalid of [
      {}, { active: null, extra: true }, { active: { ...active, mode: 'wrong' } },
      { active: { ...active, substep: 'private-record-name' } },
      { active: { ...active, phase: 'replaying' } },
      { active: { ...active, elapsed_ms: -1 } },
      { active: { ...active, step_elapsed_ms: NaN } },
      { active: { ...active, last_checkpoint_elapsed_ms: 1.5 } },
      { active: { ...active, counters: { unexpected_count: 10 } } },
      { active: { ...active, counters: { reference_visits: Number.MAX_SAFE_INTEGER + 1 } } },
      { active: { ...active, first_global_protection: { ...active.first_global_protection, path: 'private' } } },
      { active: { ...active, path: 'private' } },
    ]) expect(() => parseOperatorResponse(id, 200, invalid)).toThrow();
    expect(() => parseOperatorResponse(id, 403, { error: 'Forbidden', message: 'arbitrary text' })).toThrow();
  });

  it('registers only the exact mounted HTTP methods', () => {
    expect(new Set(Object.values(operatorApiContracts).map(({ method }) => method))).toEqual(new Set(['GET', 'POST']));
  });

  it('parses only the exact schema declared for the operation and status', () => {
    const success = parseOperatorResponse('providers.list', 200, {
      availabilityScope: 'process_local_reset_on_restart',
      providers: {},
    });
    expect(success.availabilityScope).toBe('process_local_reset_on_restart');

    const unauthorized: OperatorApiResponse<'providers.list', 401> = parseOperatorResponse(
      'providers.list',
      401,
      { error: 'Unauthorized', statusCode: 401 },
    );
    expect(unauthorized).toEqual({ error: 'Unauthorized', statusCode: 401 });

    const dynamicStatus: number = 200;
    const dynamicResponse: OperatorApiResponse<
      'providers.list',
      OperatorApiResponseStatus<'providers.list'>
    > = parseOperatorResponse('providers.list', dynamicStatus, success);
    expect(dynamicResponse).toEqual(success);

    expect(() => parseOperatorResponse('providers.list', 401, {
      error: 'Unauthorized',
    })).toThrow();
    expect(() => parseOperatorResponse('providers.list', 418, {
      error: 'Unauthorized',
      statusCode: 401,
    })).toThrow('does not declare response status 418');
  });

  it('exports one strict recursive card diff row contract through both backend public paths', () => {
    const recursiveRow = {
      field: 'metadata',
      before: { active: true, count: 3, note: 'old', nested: [null, [], {}] },
      after: { active: false, count: 4.5, nested: [{ label: 'new' }] },
    };

    expect(operatorApiModule.CardDiffRowSchema.parse(recursiveRow)).toEqual(recursiveRow);
    expect(contractsModule.CardDiffRowSchema.parse(recursiveRow)).toEqual(recursiveRow);
    expect([validOperatorApiRow, missingBefore, missingAfter, validIndexRow]).toEqual([
      validOperatorApiRow,
      { field: 'title', after: 'new' },
      { field: 'title', before: null },
      validOperatorApiRow,
    ]);
  });

  it('parses card diff status 200 only when every strict row contains recursive JSON values', () => {
    const payload = {
      card_id: 'card-a',
      from: 2,
      to: { kind: 'version', version: 3 },
      diff: [{
        field: 'metadata',
        before: null,
        after: {
          boolean: true,
          string: 'value',
          finite: -2.5,
          array: [false, 'nested', 0, null, [], {}],
          object: { nested: { values: [1, 2, 3] } },
        },
      }],
    };

    expect(parseOperatorResponse('cards.diff', 200, payload)).toEqual(payload);

    const invalidPayloads = [
      { ...payload, diff: {} },
      { ...payload, diff: [{ before: null, after: 'new' }] },
      { ...payload, diff: [{ field: 'title', after: 'new' }] },
      { ...payload, diff: [{ field: 'title', before: null }] },
      { ...payload, diff: [{ field: '', before: null, after: 'new' }] },
      { ...payload, diff: [{ field: 1, before: null, after: 'new' }] },
      { ...payload, diff: [{ field: 'title', before: null, after: 'new', extra: true }] },
      { ...payload, diff: [{ field: 'metadata', before: { nested: undefined }, after: null }] },
      { ...payload, diff: [{ field: 'metadata', before: [null, undefined], after: null }] },
    ];
    for (const invalid of invalidPayloads) {
      expect(() => parseOperatorResponse('cards.diff', 200, invalid)).toThrow();
    }
  });

  it('rejects every non-JSON JavaScript value through the shared card diff row schema', () => {
    const invalidValues = [
      undefined,
      () => 'value',
      Symbol('value'),
      1n,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      { nested: undefined },
      [null, undefined],
    ];

    for (const value of invalidValues) {
      expect(operatorApiModule.CardDiffRowSchema.safeParse({
        field: 'metadata',
        before: value,
        after: null,
      }).success).toBe(false);
    }
  });

  it('declares strict authenticated configured MCP lifecycle contracts', () => {
    for (const operationId of ['mcp.start', 'mcp.stop', 'mcp.restart'] as const) {
      const contract = operatorApiContracts[operationId];
      expect(contract.auth).toBe('operator-session');
      expect(contract.method).toBe('POST');
      expect(contract.body.safeParse({}).success).toBe(true);
      expect(contract.body.safeParse({ command: 'untrusted' }).success).toBe(false);
      expect(contract.params.safeParse({ name: '' }).success).toBe(false);
      expect(contract.success.safeParse({ serverName: 'browser', status: 'running', toolCount: 1 }).success).toBe(true);
      expect(contract.success.safeParse({ serverName: 'browser', status: 'installed', toolCount: 0 }).success).toBe(false);
    }
  });

  it('exposes only exact chat operations and no aggregate chat contract', () => {
    expect(Object.keys(operatorApiContracts)).not.toContain('chats.list');
    expect(Object.values(operatorApiContracts)).toEqual(expect.arrayContaining([
      expect.objectContaining({ operationId: 'chats.get', method: 'GET', path: '/api/chat' }),
      expect.objectContaining({ operationId: 'chats.send', method: 'POST', path: '/api/chat' }),
    ]));
    expect(Object.values(operatorApiContracts)).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ method: 'GET', path: '/api/chats' }),
    ]));
    expect(operatorApiModule).not.toHaveProperty('ChatListResponseSchema');
    expect(contractsModule).not.toHaveProperty('ChatListResponseSchema');
  });

  it('bounds REST Analyst content in UTF-16 code units', () => {
    const content = '😀' + 'a'.repeat(contractsModule.MAX_INBOUND_ANALYST_TEXT_CHARS - 2);
    expect(content.length).toBe(contractsModule.MAX_INBOUND_ANALYST_TEXT_CHARS);
    expect(operatorApiModule.ChatSendRequestSchema.safeParse({ content }).success).toBe(true);

    const aboveLimit = operatorApiModule.ChatSendRequestSchema.safeParse({ content: `${content}a` });
    if (aboveLimit.success) throw new Error('Expected oversized REST Analyst content to fail validation.');
    expect(aboveLimit.error.issues).toContainEqual(expect.objectContaining({
      code: 'too_big',
      path: ['content'],
      maximum: contractsModule.MAX_INBOUND_ANALYST_TEXT_CHARS,
    }));
  });

  it('requires exact broadcast text and a publication-only project notice receipt', () => {
    const contract = operatorApiContracts['notices.broadcast'];
    expect(contract).toMatchObject({ method: 'POST', path: '/api/notices', auth: 'operator-session' });
    expect(Object.keys(contract.response)).toEqual(['200', '400', '401', '409', '500']);
    const body = '😀'.repeat(512);
    expect(contract.body.parse({ body })).toEqual({ body });
    for (const invalid of [{ body: body + 'x' }, { body: '\ud800' }, { body: '\t' },
      { body, target: 'project' }, { body, urgent: true }, { body, source: 'operator' }]) {
      expect(contract.body.safeParse(invalid).success).toBe(false);
    }
    const receipt = { published: true, notice_id: 'fa804111-c154-4139-8c48-6a634f201026', created_at: timestamp };
    expect(contract.success.parse(receipt)).toEqual(receipt);
    expect(contract.success.safeParse({ ...receipt, body }).success).toBe(false);
    expect(contract.success.safeParse({ ...receipt, delivered: 1 }).success).toBe(false);
  });

  it('registers Doctor as an authenticated files/debug contract operation', () => {
    expect(Object.values(operatorApiContracts)).toEqual(expect.arrayContaining([
      expect.objectContaining({ operationId: 'debug.doctor', method: 'GET', path: '/api/debug/doctor', auth: 'operator-session' }),
    ]));
    expect(operatorApiContracts['debug.doctor'].response).toEqual({
      200: contractsModule.DoctorResponseSchema,
      401: contractsModule.UnauthorizedErrorSchema,
      500: contractsModule.UnexpectedInternalServerErrorSchema,
    });
  });

  it('registers the authenticated content-policy high-water operation with one strict response', () => {
    expect(Object.values(operatorApiContracts)).toEqual(expect.arrayContaining([
      expect.objectContaining({ operationId: 'runtime.contentPolicy', method: 'GET', path: '/api/runtime/content-policy', auth: 'operator-session' }),
    ]));
    const body = { refusal_high_water: 1, latest: { card_id: 'card-a', session_id: 'agent:executor:card-a', marker_id: 'marker', evidence_url: '/agents/agent%3Aexecutor%3Acard-a?entry=marker', blocked_at: timestamp } };
    expect(contractsModule.ContentPolicyRuntimeResponseSchema.parse(body)).toEqual(body);
    expect(contractsModule.ContentPolicyRuntimeResponseSchema.safeParse({ ...body, latest: { ...body.latest, provider_response: 'forbidden' } }).success).toBe(false);
  });

  it('uses one strict unexpected-500 schema for every mounted operation', () => {
    const body = { error: 'InternalServerError', message: 'Internal server error' };
    expect(contractsModule.UNEXPECTED_INTERNAL_SERVER_ERROR).toEqual(body);
    expect(Object.isFrozen(contractsModule.UNEXPECTED_INTERNAL_SERVER_ERROR)).toBe(true);
    for (const contract of Object.values(operatorApiContracts)) {
      expect(contract.response[500]).toBe(contractsModule.UnexpectedInternalServerErrorSchema);
      expect(contract.response[500].parse(body)).toEqual(body);
      expect(contract.response[500].safeParse({ ...body, diagnostic: 'secret' }).success).toBe(false);
      expect(contract.response[500].safeParse({ error: 'anything', message: 'secret' }).success).toBe(false);
    }
  });

  it('uses exact strict runtime-generated 4xx bodies', () => {
    const validation = {
      error: 'ValidationError',
      message: 'request failed validation',
      issues: [{ path: 'query.path', message: 'Expected string' }],
    };
    expect(contractsModule.ValidationErrorSchema.parse(validation)).toEqual(validation);
    expect(contractsModule.ValidationErrorSchema.safeParse({ ...validation, unexpected: true }).success).toBe(false);
    expect(contractsModule.ValidationErrorSchema.safeParse({ ...validation, issues: [{ ...validation.issues[0], unexpected: true }] }).success).toBe(false);
    expect(contractsModule.ValidationErrorSchema.safeParse({ error: 'Request validation failed', message: validation.message, issues: [] }).success).toBe(false);
    expect(contractsModule.ValidationErrorSchema.safeParse({ error: 'ValidationError', issues: [] }).success).toBe(false);

    expect(contractsModule.UnauthorizedErrorSchema.parse({ error: 'Unauthorized', statusCode: 401 })).toEqual({ error: 'Unauthorized', statusCode: 401 });
    expect(contractsModule.UnauthorizedErrorSchema.safeParse({ error: 'Unauthorized' }).success).toBe(false);
  });

  it('rejects representative top-level and nested extras in every REST contract family', () => {
    const availability = {
      generatedAt: '2026-01-01T00:00:00.000Z',
      components: {
        api: { state: 'available', source: 'health-check', checkedAt: '2026-01-01T00:00:00.000Z' },
        runtime: { state: 'idle', source: 'runtime-application', checkedAt: '2026-01-01T00:00:00.000Z' },
        mcp: { state: 'unknown', source: 'mcp-manager', checkedAt: '2026-01-01T00:00:00.000Z' },
      },
    };
    expect(contractsModule.ServerAvailabilitySchema.safeParse({ ...availability, unexpected: true }).success).toBe(false);
    expect(contractsModule.ServerAvailabilitySchema.safeParse({ ...availability, components: { ...availability.components, api: { ...availability.components.api, unexpected: true } } }).success).toBe(false);

    expect(operatorApiModule.WebSocketTicketResponseSchema.safeParse({ ticket: 'ticket', expiresAt: timestamp, unexpected: true }).success).toBe(false);
    expect(contractsModule.HealthLivenessResponseSchema.safeParse({ status: 'ok', version: '1', project: 'project', unexpected: true }).success).toBe(false);

    const session = { id: 'agent:planner:project', agent_name: 'planner', session_scope: 'card', card_id: 'project', started_at: timestamp, status: 'inactive', activity: 'idle', compaction: null };
    expect(operatorApiModule.AgentListResponseSchema.safeParse({ sessions: [session], unexpected: true }).success).toBe(false);
    expect(operatorApiModule.AgentListResponseSchema.safeParse({ sessions: [{ ...session, unexpected: true }] }).success).toBe(false);
    const detail = operatorApiModule.operatorApiContracts['agents.detail'].success;
    expect(detail.parse({ session, provider_wait: null })).toEqual({ session, provider_wait: null });
    expect(detail.safeParse({ session }).success).toBe(false);
    expect(detail.safeParse({ session, provider_wait: null, unexpected: true }).success).toBe(false);
    expect(operatorApiModule.ChatSendRequestSchema.safeParse({ content: 'hello', unexpected: true }).success).toBe(false);
    expect(operatorApiModule.ChatSendRequestSchema.safeParse({ content: 'hello', workspaceContext: { view: null, entityId: null, refinement: null, unexpected: true } }).success).toBe(false);

    const file = { name: 'README.md', path: 'README.md', type: 'file', size: 10, modifiedAt: timestamp };
    expect(operatorApiModule.WorkspaceFilesListResponseSchema.safeParse({ path: '.', files: [file], unexpected: true }).success).toBe(false);
    expect(operatorApiModule.WorkspaceFilesListResponseSchema.safeParse({ path: '.', files: [{ ...file, unexpected: true }] }).success).toBe(false);
    expect(operatorApiModule.ProcessListResponseSchema.safeParse({ processes: [], unexpected: true }).success).toBe(false);
    expect(operatorApiModule.EventsListResponseSchema.safeParse({ events: [], total: 0, unexpected: true }).success).toBe(false);

    const candidate = { provider: 'provider', account: null, model: 'model' };
    const capabilities = {
      transportProtocol: 'openai-responses',
      toolsMode: 'native',
      imageInput: false,
      exclusiveToolChoiceSupport: 'parallel_off',
      responsesReasoning: { effort: 'high' },
      contextWindowTokens: 128000,
      maxOutputTokens: 16000,
      quirks: ['strict-output'],
    };
    const provider = {
      priority: 1,
      models: ['model'],
      candidateCount: 3,
      availableCandidateCount: 1,
      capabilitiesByModel: { model: capabilities },
      availability: [
        { candidate, state: 'HEALTHY' },
        { candidate: { ...candidate, account: 'blocked' }, state: 'BLOCKED_UNTIL', untilMs: 1000, reason: 'rate_limit' },
        { candidate: { ...candidate, account: 'cooling' }, state: 'COOLING', untilMs: 2000 },
      ],
    };
    expect(operatorApiModule.ProviderSummarySchema.parse(provider)).toEqual(provider);
    expect(operatorApiModule.ProviderSummarySchema.safeParse({ ...provider, unexpected: true }).success).toBe(false);
    expect(operatorApiModule.ProviderSummarySchema.safeParse({ ...provider, availability: [{ ...provider.availability[0], unexpected: true }] }).success).toBe(false);
    expect(operatorApiModule.ProviderSummarySchema.safeParse({ ...provider, availability: [{ ...provider.availability[0], candidate: { ...provider.availability[0]!.candidate, unexpected: true } }] }).success).toBe(false);
    for (const invalid of [
      { ...provider, capabilitiesByModel: { model: { deliberatelyOpaque: true } } },
      { ...provider, capabilitiesByModel: { model: { ...capabilities, streaming: true } } },
      { ...provider, capabilitiesByModel: { model: { ...capabilities, unexpected: true } } },
      { ...provider, capabilitiesByModel: { model: { ...capabilities, responsesReasoning: { effort: 'high', unexpected: true } } } },
      { ...provider, availability: [{ candidate, state: 'available' }] },
      { ...provider, availability: [{ candidate, state: 'HEALTHY', untilMs: 1000 }] },
      { ...provider, availability: [{ candidate, state: 'BLOCKED_UNTIL' }] },
      { ...provider, availability: [{ candidate, state: 'BLOCKED_UNTIL', untilMs: 0 }] },
      { ...provider, availability: [{ candidate, state: 'COOLING', untilMs: Number.POSITIVE_INFINITY }] },
      { ...provider, baseUrl: 'https://provider.example' },
    ]) expect(operatorApiModule.ProviderSummarySchema.safeParse(invalid).success).toBe(false);

    const mcp = { servers: [{ name: 'server', transport: 'stdio', status: 'running', toolCount: 1, tools: [{ name: 'tool', stats: { total: 1, success: 1, error: 0 } }] }] };
    expect(operatorApiModule.McpToolsResponseSchema.safeParse({ ...mcp, unexpected: true }).success).toBe(false);
    expect(operatorApiModule.McpToolsResponseSchema.safeParse({ servers: [{ ...mcp.servers[0], tools: [{ ...mcp.servers[0]!.tools[0], unexpected: true }] }] }).success).toBe(false);
  });

  it('declares failure identities only for canonical session and card parameters', () => {
    const identities = Object.values(operatorApiContracts)
      .filter((contract) => 'failureIdentity' in contract)
      .map((contract) => ({ operationId: contract.operationId, identity: contract.failureIdentity }));
    expect(identities).toEqual([
      { operationId: 'cards.children', identity: { kind: 'card', parameter: 'id' } },
      { operationId: 'cards.get', identity: { kind: 'card', parameter: 'id' } },
      { operationId: 'cards.records.list', identity: { kind: 'card', parameter: 'id' } },
      { operationId: 'cards.records.get', identity: { kind: 'card', parameter: 'id' } },
      { operationId: 'cards.records.history.list', identity: { kind: 'card', parameter: 'id' } },
      { operationId: 'cards.records.versions.get', identity: { kind: 'card', parameter: 'id' } },
      { operationId: 'cards.records.diff', identity: { kind: 'card', parameter: 'id' } },
      { operationId: 'cards.history.list', identity: { kind: 'card', parameter: 'id' } },
      { operationId: 'cards.history.get', identity: { kind: 'card', parameter: 'id' } },
      { operationId: 'cards.diff', identity: { kind: 'card', parameter: 'id' } },
      { operationId: 'agents.conversationImage', identity: { kind: 'session', parameter: 'id' } },
      { operationId: 'agents.currentInstructions', identity: { kind: 'session', parameter: 'id' } },
      { operationId: 'agents.detail', identity: { kind: 'session', parameter: 'id' } },
      { operationId: 'agents.conversationVersions.list', identity: { kind: 'session', parameter: 'id' } },
      { operationId: 'agents.conversationVersions.get', identity: { kind: 'session', parameter: 'id' } },
      { operationId: 'agents.cardSessions', identity: { kind: 'card', parameter: 'id' } },
      { operationId: 'agents.conversation', identity: { kind: 'session', parameter: 'id' } },
      { operationId: 'agents.llmExchange', identity: { kind: 'session', parameter: 'id' } },
    ]);
  });

  it('declares Pause, Resume, and Stop as bodyless while Restart retains exact confirmation', () => {
    expect(operatorApiContracts['runtime.pause']).not.toHaveProperty('body');
    expect(operatorApiContracts['runtime.resume']).not.toHaveProperty('body');
    expect(operatorApiContracts.stop_project).not.toHaveProperty('body');
    expect(operatorApiContracts.restart_server.body.parse({ confirmation: 'RESTART SERVER' })).toEqual({ confirmation: 'RESTART SERVER' });

    const pauseBody: OperatorApiBody<'runtime.pause'> = undefined;
    const resumeBody: OperatorApiBody<'runtime.resume'> = undefined;
    const stopBody: OperatorApiBody<'stop_project'> = undefined;
    // @ts-expect-error Bodyless runtime control operations do not admit an empty object.
    const invalidPauseBody: OperatorApiBody<'runtime.pause'> = {};
    expect([pauseBody, resumeBody, stopBody, invalidPauseBody]).toEqual([undefined, undefined, undefined, {}]);
  });

  it('keeps Stop contained success and removes the application-close conflict response', () => {
    expect(operatorApiContracts.stop_project.success.parse({ status: 'stopped', contained: true })).toEqual({ status: 'stopped', contained: true });
    expect(operatorApiContracts.stop_project.success.parse({ status: 'stopped', contained: false })).toEqual({ status: 'stopped', contained: false });
    expect(operatorApiContracts.stop_project.response).not.toHaveProperty('409');
    expect(operatorApiModule).not.toHaveProperty('RuntimeControlConflictSchema');
  });

  it('parses runtime state/status without command/run/activation projections', () => {
    expect(parseOperatorResponse('runtime.getState', 200, { projectId: 'test', runtime: runtimeState, serverAvailability }).runtime).toEqual(runtimeState);
    const status = parseOperatorResponse('runtime.status', 200, {
      runtime: 'running',
      currentCardId: 'card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      started_at: '2026-01-01T00:00:00.000Z',
      restart_server_available: false,
      pid: 123,
      actorRuntime: { pauseMode: 'running', cards: [] },
      oversight,
      serverAvailability,
    });
    expect(status).not.toHaveProperty('lastCommand');
    expect(status).not.toHaveProperty('activeRun');
    expect(status).not.toHaveProperty('latestRun');
    expect(() => parseOperatorResponse('runtime.status', 200, { ...status, actorRuntime: { ...status.actorRuntime, agents: [] } })).toThrow();
  });

  it('rejects removed runtime ledger fields and public schema exports are absent', () => {
    expect(() => parseOperatorResponse('runtime.getState', 200, { projectId: 'test', runtime: { ...runtimeState, runtime_commands: [], runtime_runs: [], runtime_activations: [] }, serverAvailability })).toThrow();
    expect(() => parseOperatorResponse('runtime.getState', 200, { projectId: 'test', runtime: runtimeState, serverAvailability, cardIndex: { total: 0, byStatus: {}, byType: {} } })).toThrow();
    for (const removed of ['active_card_run', 'last_tick_at']) expect(() => parseOperatorResponse('runtime.getState', 200, { projectId: 'test', runtime: { ...runtimeState, [removed]: null }, serverAvailability })).toThrow();
    const validStatus = { runtime: 'running', currentCardId: 'project', started_at: '2026-01-01T00:00:00.000Z', restart_server_available: false, pid: 123, actorRuntime: { pauseMode: 'running', cards: [] },oversight, serverAvailability };
    for (const removed of ['goalCount', 'lastTickAt']) expect(() => parseOperatorResponse('runtime.status', 200, { ...validStatus, [removed]: null })).toThrow();
    for (const removed of ['activeWork', 'diagnostics']) expect(() => parseOperatorResponse('runtime.status', 200, { ...validStatus, actorRuntime: { ...validStatus.actorRuntime, [removed]: removed === 'diagnostics' ? [] : 'none' } })).toThrow();
  });

  it('requires strict live process state and a nonnegative safe node ordinal', () => {
    const base = { runtime: 'running', currentCardId: 'project', started_at: '2026-01-01T00:00:00.000Z', restart_server_available: false, pid: 123, actorRuntime: { pauseMode: 'running', cards: [{ cardId: 'project', actorState: 'running', processState: { cardType: 'project', stateId: 'node:plan', kind: 'node', nodeId: 'plan', executionOrdinal: 0 } }] },oversight, serverAvailability };
    expect(parseOperatorResponse('runtime.status', 200, base)).toEqual(base);
    expect(() => parseOperatorResponse('runtime.status', 200, { ...base, actorRuntime: { ...base.actorRuntime, cards: [{ cardId: 'project', actorState: 'running' }] } })).toThrow();
    for (const executionOrdinal of [-1, Number.MAX_SAFE_INTEGER + 1, 0.5]) expect(() => parseOperatorResponse('runtime.status', 200, { ...base, actorRuntime: { ...base.actorRuntime, cards: [{ ...base.actorRuntime.cards[0], processState: { ...base.actorRuntime.cards[0]!.processState, executionOrdinal } }] } })).toThrow();
  });

  it('removes audited dead operator routes and their public schema exports', () => {
    const operationIds = Object.keys(operatorApiContracts);
    for (const operationId of ['runtime.cardRuns', 'processes.get', 'mcp.status']) {
      expect(operationIds).not.toContain(operationId);
    }
    const paths = Object.values(operatorApiContracts).map(({ path }) => path);
    for (const path of ['/api/runtime/card-runs', '/api/processes/:id', '/api/mcp/status']) {
      expect(paths).not.toContain(path);
    }
    for (const schema of ['RuntimeCardRunsResponseSchema', 'ProcessDetailResponseSchema', 'McpStatusResponseSchema']) {
      expect(operatorApiModule).not.toHaveProperty(schema);
      expect(contractsModule).not.toHaveProperty(schema);
    }
  });

  it('retains concrete runtime response schemas without a runtime summary contract', () => {
    expect(operatorApiModule).not.toHaveProperty('RuntimeSummarySchema');
    expect(contractsModule).not.toHaveProperty('RuntimeSummarySchema');

    const stateSchema = operatorApiContracts['runtime.getState'].success;
    expect(stateSchema.keyof().options).toEqual(['projectId', 'runtime', 'serverAvailability']);
    expect(stateSchema.shape).not.toHaveProperty('summary');
    expect(stateSchema.shape).not.toHaveProperty('runtimeSummary');

    const statusSchema = operatorApiContracts['runtime.status'].success;
    expect(statusSchema.keyof().options).toEqual(['runtime', 'currentCardId', 'started_at', 'restart_server_available', 'pid', 'actorRuntime','oversight', 'serverAvailability']);
    expect(statusSchema.shape).not.toHaveProperty('summary');
    expect(statusSchema.shape).not.toHaveProperty('runtimeSummary');
  });

  it('requires concrete availability while preserving degraded, null, and stopped domain values', () => {
    const state = { projectId: 'test', runtime: null, serverAvailability };
    const status = { runtime: 'stopped', currentCardId: null, started_at: timestamp, restart_server_available: false, pid: 123, actorRuntime: { pauseMode: 'idle', cards: [] },oversight:{...oversight,eligible:false,eligibility_reason:'stopped' as const,state:'unavailable' as const,remaining_wait_ms:null}, serverAvailability };
    expect(parseOperatorResponse('health.readiness', 200, { status: 'ready', serverAvailability })).toEqual({ status: 'ready', serverAvailability });
    expect(parseOperatorResponse('runtime.getState', 200, state)).toEqual(state);
    expect(parseOperatorResponse('runtime.status', 200, status)).toEqual(status);
    expect(() => parseOperatorResponse('health.readiness', 200, { status: 'ready' })).toThrow();
    expect(operatorApiContracts['health.readiness'].response).not.toHaveProperty('503');
    expect(() => parseOperatorResponse('runtime.getState', 200, { projectId: 'test', runtime: null })).toThrow();
    expect(() => parseOperatorResponse('runtime.status', 200, { ...status, serverAvailability: undefined })).toThrow();
    expect(() => parseOperatorResponse('runtime.status', 200, { ...status, oversight: { ...status.oversight, eligibility_reason: 'running' } })).toThrow();
  });

  it('does not expose the removed debug state operation or response schemas', () => {
    expect(Object.keys(operatorApiContracts)).not.toContain('debug.state');
    expect(Object.values(operatorApiContracts)).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ method: 'GET', path: '/api/debug/state' }),
    ]));
    expect(operatorApiModule).not.toHaveProperty('DebugRuntimeStateSchema');
    expect(operatorApiModule).not.toHaveProperty('DebugStateResponseSchema');
    expect(contractsModule).not.toHaveProperty('DebugStateResponseSchema');
  });

  it('accepts only exact canonical event and Debug error rows with matching totals', () => {
    const error = allRepresentativeLoggedEvents[0]!;
    expect(parseOperatorResponse('debug.errors', 200, { errors: [error], total: 1 })).toEqual({ errors: [error], total: 1 });
    expect(parseOperatorResponse('events.list', 200, { events: allRepresentativeLoggedEvents, total: 4 }).events).toHaveLength(4);

    for (const invalid of [
      { errors: [{ ...error, error_message: 1 }], total: 1 },
      { errors: [{ ...error, extra: true }], total: 1 },
    ]) expect(() => parseOperatorResponse('debug.errors', 200, invalid)).toThrow();

    const event = allRepresentativeLoggedEvents[0]!;
    for (const invalid of [
      { events: [{ ...event, id: undefined }], total: 1 },
      { events: [{ ...event, extra: true }], total: 1 },
      { events: [{ ...event, kind: 'obsolete_event' }], total: 1 },
      { events: [{ ...event, error_message: 1 }], total: 1 },
    ]) expect(() => parseOperatorResponse('events.list', 200, invalid)).toThrow();
  });

  it('keeps the operator card route inventory read-only', () => {
    const cardRoutes = Object.values(operatorApiContracts).filter(({ path }) => path.startsWith('/api/cards'));

    expect(cardRoutes).toEqual([
      expect.objectContaining({ operationId: 'cards.executions.list', method: 'GET', path: '/api/cards/:id/executions' }),
      expect.objectContaining({ operationId: 'cards.executions.get', method: 'GET', path: '/api/cards/:id/executions/:invocationId' }),
      expect.objectContaining({ operationId: 'cards.executions.file', method: 'GET', path: '/api/cards/:id/executions/:invocationId/files/:fileKey' }),
      expect.objectContaining({ operationId: 'cards.executions.download', method: 'GET', path: '/api/cards/:id/executions/:invocationId/files/:fileKey/download' }),
      expect.objectContaining({ operationId: 'cards.children', method: 'GET', path: '/api/cards/:id/children' }),
      expect.objectContaining({ operationId: 'cards.get', method: 'GET', path: '/api/cards/:id' }),
      expect.objectContaining({ operationId: 'cards.records.list', method: 'GET', path: '/api/cards/:id/records' }),
      expect.objectContaining({ operationId: 'cards.records.get', method: 'GET', path: '/api/cards/:id/records/:name' }),
      expect.objectContaining({ operationId: 'cards.records.history.list', method: 'GET', path: '/api/cards/:id/records/:name/history' }),
      expect.objectContaining({ operationId: 'cards.records.versions.get', method: 'GET', path: '/api/cards/:id/records/:name/versions/:version' }),
      expect.objectContaining({ operationId: 'cards.records.diff', method: 'GET', path: '/api/cards/:id/records/:name/diff' }),
      expect.objectContaining({ operationId: 'cards.history.list', method: 'GET', path: '/api/cards/:id/history' }),
      expect.objectContaining({ operationId: 'cards.history.get', method: 'GET', path: '/api/cards/:id/history/:version' }),
      expect.objectContaining({ operationId: 'cards.diff', method: 'GET', path: '/api/cards/:id/diff' }),
      expect.objectContaining({ operationId: 'agents.cardSessions', method: 'GET', path: '/api/cards/:id/agent-sessions' }),
    ]);
    expect(cardRoutes.every(({ method }) => method === 'GET')).toBe(true);
  });

  it('keeps hierarchy, displayed detail, records, and history as distinct exact shapes', () => {
    expect(parseOperatorResponse('cards.get', 200, { card: canonicalCardDetail }).card).toEqual(canonicalCardDetail);
    expect(() => parseOperatorResponse('cards.get', 200, canonicalCardDetail)).toThrow();
    expect(() => parseOperatorResponse('cards.get', 200, { card: canonicalCardDetail, extra: true })).toThrow();
    for (const head_id of [undefined, null, 'not-a-uuid']) {
      expect(() => parseOperatorResponse('cards.get', 200, { card: { ...canonicalCardDetail, head_id } })).toThrow();
    }
    expect(parseOperatorResponse('cards.get',200,{card:{...canonicalCardDetail,id:'card-a',type:'custom-leaf'}}).card.type).toBe('custom-leaf');
    expect(()=>parseOperatorResponse('cards.get',200,{card:{...canonicalCardDetail,id:'card-a',type:'Not Valid'}})).toThrow();
    expect(parseOperatorResponse('cards.children', 200, { parent: canonicalHierarchyCard, children: [] }).parent).toEqual(canonicalHierarchyCard);
    expect(parseOperatorResponse('cards.records.list', 200, { card_id:'project',records:canonicalRecordDescriptors }).records).toEqual(canonicalRecordDescriptors);
    const record = parseOperatorResponse('cards.records.get', 200, { card_id:'project',record:{head_id:canonicalCardDetail.head_id,name:'brief.md',revision:1,current_url:'record:///brief.md?card=project',accepted_version_url:'record:///brief.md?card=project&v=1',state:'closed',baseline:null,accepted:{source_version:1,source_entry_id:'11111111-1111-4111-8111-111111111111',committed_at:canonicalCard.created_at,author:{kind:'runtime',purpose:'bootstrap'},card_version_seq:1,card_history_version:1,card_history_entry_id:'22222222-2222-4222-8222-222222222222',content:'Brief',content_sha256:'a'.repeat(64),size_bytes:5},draft:null,effective_content_source:'accepted'} }).record;
    expect(record.accepted?.content).toBe('Brief');
    for (const stamp of [{revision:null}, {head_id:null}]) expect(() => parseOperatorResponse('cards.records.get',200,{card_id:'project',record:{...record,...stamp}})).toThrow();
    for (const forbidden of ['children','depends_on','assigned_to','started_at','records','operator_summary']) expect(() => parseOperatorResponse('cards.get', 200, { card: { ...canonicalCardDetail, [forbidden]: null } })).toThrow();
    for (const forbidden of ['children','has_children','descendant_count']) expect(() => parseOperatorResponse('cards.children', 200, { parent: canonicalHierarchyCard, children: [{ ...canonicalHierarchyChild,[forbidden]:[] }] })).toThrow();
    expect(() => parseOperatorResponse('cards.children', 200, { parent: canonicalHierarchyCard, children: [canonicalHierarchyChild,canonicalHierarchyChild] })).toThrow();
    const missingPolicy={...canonicalHierarchyChild} as Record<string,unknown>;delete missingPolicy.permitted_child_types;
    expect(()=>parseOperatorResponse('cards.children',200,{parent:canonicalHierarchyCard,children:[missingPolicy]})).toThrow();
    const missingParentPolicy={...canonicalHierarchyCard} as Record<string,unknown>;delete missingParentPolicy.permitted_child_types;
    expect(()=>parseOperatorResponse('cards.children',200,{parent:missingParentPolicy,children:[]})).toThrow();
    expect(()=>parseOperatorResponse('cards.children',200,{parent:{...canonicalHierarchyCard,permitted_child_types:['unknown']},children:[]})).not.toThrow();
    expect(()=>parseOperatorResponse('cards.children',200,{parent:canonicalHierarchyCard,children:[{...canonicalHierarchyChild,permitted_child_types:['unknown']}]})).not.toThrow();
    expect(()=>parseOperatorResponse('cards.children',200,{parent:{...canonicalHierarchyCard,permitted_child_types:['Not Valid']},children:[]})).toThrow();
    expect(() => parseOperatorResponse('cards.records.list', 200, { card_id:'project',records:[...canonicalRecordDescriptors,...canonicalRecordDescriptors] })).toThrow();
    expect(() => parseOperatorResponse('cards.records.list', 200, { card_id:'project',records:[{...canonicalRecordDescriptors[0],writers:['analyst']}] })).toThrow();
    expect(() => parseOperatorResponse('cards.records.list', 200, { card_id:'project',records:[{...canonicalRecordDescriptors[0],bootstrap:false}] })).toThrow();
    const record404 = operatorApiContracts['cards.records.get'].response[404];
    for (const body of [
      {error:'Card not found',cardId:'project'},
      {error:'Card record definition not found',cardId:'project',name:'brief.md'},
      {error:'card_record_not_found',cardId:'project',name:'brief.md'},
    ]) expect(record404.parse(body)).toEqual(body);
    expect(() => record404.parse({error:'card_record_not_found',cardId:'project',name:'brief.md',extra:true})).toThrow();
    expect(() => record404.parse({error:'Card record not found',cardId:'project',name:'brief.md'})).toThrow();
    const entry = { card_id: 'project', version: 1, entry_id: '11111111-1111-4111-8111-111111111111', published_at: '2026-01-01T00:00:00.000Z', artifact: { kind: 'card-version', card: outboundCanonicalCard, change: null } } as const;
    expect((parseOperatorResponse('cards.history.get', 200, entry) as any).artifact.card).toEqual(outboundCanonicalCard);
    expect(() => parseOperatorResponse('cards.history.get', 200, { ...entry, artifact: { ...entry.artifact, card: canonicalCard } })).toThrow();
    expect(() => parseOperatorResponse('cards.history.get', 200, { ...entry, artifact: { ...entry.artifact, card: { ...outboundCanonicalCard, depends_on: [] } } })).toThrow();
    for (const change of [{ actor: 'runtime' }, { kind: 'update', changed_at: canonicalCard.created_at }, ...['pending_notifications', 'depends_on'].map((field) => ({ summary: 'changed', changed_fields: [field], actor: null }))]) expect(() => parseOperatorResponse('cards.history.get', 200, { ...entry, artifact: { ...entry.artifact, change } })).toThrow();
    const tombstone = { ...entry, version: 2, artifact: { kind: 'card-tombstone' as const, final_card: outboundCanonicalCard, change: { summary: 'card deleted', changed_fields: ['deleted'] as const, actor: 'analyst' as const } } };
    expect((parseOperatorResponse('cards.history.get', 200, tombstone) as any).artifact).toEqual(tombstone.artifact);
    expect(() => parseOperatorResponse('cards.history.get', 200, { ...tombstone, artifact: { ...tombstone.artifact, change: { summary: 'card deleted', changed_fields: ['deleted'], actor: 'Runtime' } } })).toThrow();
    expect(() => parseOperatorResponse('cards.history.get', 200, { ...tombstone, artifact: { ...tombstone.artifact, final_card: canonicalCard } })).toThrow();
    expect(() => parseOperatorResponse('cards.history.get', 200, { ...tombstone, artifact: { ...tombstone.artifact, final_card: { ...outboundCanonicalCard, depends_on: [] } } })).toThrow();

    for (const key of outboundCanonicalCardKeys) {
      const incompleteSnapshot = { ...outboundCanonicalCard } as Record<string, unknown>;
      delete incompleteSnapshot[key];
      expect(() => parseOperatorResponse('cards.history.get', 200, { ...entry, artifact: { ...entry.artifact, card: incompleteSnapshot } })).toThrow();
    }
  });

  it('strictly distinguishes absent exchange from absent session with a machine discriminator', () => {
    for (const body of [{ error: 'llm_exchange_not_found' }, { error: 'Agent session not found' }]) {
      expect(parseOperatorResponse('agents.llmExchange', 404, body)).toEqual(body);
    }
    expect(() => parseOperatorResponse('agents.llmExchange', 404, { error: 'No LLM exchange recorded for this session yet.' })).toThrow();
    expect(() => parseOperatorResponse('agents.llmExchange', 404, { error: 'llm_exchange_not_found', extra: true })).toThrow();
  });

  it('uses resulting-version metadata and rejects embedded prior-snapshot history rows', () => {
    const version = { entry_id: '11111111-1111-4111-8111-111111111111', version: 1, published_at: '2026-01-01T00:00:00.000Z', artifact_kind: 'card-version', change: null };
    expect((parseOperatorResponse('cards.history.list', 200, { card_id: 'project', versions: [version], total: 1 }) as any).versions[0]).toEqual(version);
    expect(() => parseOperatorResponse('cards.history.list', 200, { card_id: 'project', versions: [{ ...version, change: { summary: 'title updated', changed_fields: ['title'], actor: 'planner' } }], total: 1 })).not.toThrow();
    const withoutChange = { ...version } as Record<string, unknown>; delete withoutChange.change;
    expect(() => parseOperatorResponse('cards.history.list', 200, { card_id: 'project', versions: [withoutChange], total: 1 })).toThrow();
    expect(() => parseOperatorResponse('cards.history.list', 200, { history: [{ ...version, version_seq: 1, snapshot: canonicalCard }], total: 1 })).toThrow();
  });

  it('rejects pending notification rows from the card diff contract', () => {
    expect(contractsModule.CardDiffRowSchema.safeParse({ field: 'pending_notifications', before: [], after: [] }).success).toBe(false);
    expect(contractsModule.CardDiffRowSchema.parse({ field: 'title', before: 'before', after: 'after' })).toEqual({ field: 'title', before: 'before', after: 'after' });
  });

  it('uses one canonical positive safe integer wire grammar', () => {
    for (const value of [1, Number.MAX_SAFE_INTEGER]) expect(positiveSafeIntegerSchema.parse(value)).toBe(value);
    for (const value of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) expect(positiveSafeIntegerSchema.safeParse(value).success).toBe(false);
    const accepted = ['1', String(Number.MAX_SAFE_INTEGER)];
    for (const raw of accepted) {
      expect(contractsModule.canonicalPositiveSafeIntegerStringSchema.parse(raw)).toBe(Number(raw));
      expect(contractsModule.CardHistoryEntryParamsSchema.parse({ id: 'project', version: raw }).version).toBe(Number(raw));
      expect(contractsModule.CardDiffQuerySchema.parse({ from: raw, to: raw })).toEqual({ from: Number(raw), to: Number(raw) });
    }
    for (const raw of ['', '0', '+1', '-1', '1.0', '1.5', '1suffix', ' 1', '1 ', '01', '1e2', '１', '9007199254740992']) {
      expect(contractsModule.canonicalPositiveSafeIntegerStringSchema.safeParse(raw).success).toBe(false);
      expect(contractsModule.CardHistoryEntryParamsSchema.safeParse({ id: 'project', version: raw }).success).toBe(false);
      expect(contractsModule.CardDiffQuerySchema.safeParse({ from: raw }).success).toBe(false);
      expect(contractsModule.CardDiffQuerySchema.safeParse({ to: raw }).success).toBe(false);
    }
    expect(contractsModule.CardDiffQuerySchema.parse({ from: '1', to: 'current' })).toEqual({ from: 1, to: 'current' });
  });

  it('keeps card, history-entry, and diff-source 404 contracts exact and disjoint', () => {
    const card = { error: 'Card not found', cardId: 'project' };
    const entry = { error: 'historical_version_not_found', resource: 'card', owner_id: 'project', version: 1 };
    const diff = { error: 'historical_version_not_found', resource: 'card', owner_id: 'project', version: 2 };
    expect(contractsModule.CardNotFoundErrorSchema.parse(card)).toEqual(card);
    expect(contractsModule.CardHistoryEntryNotFoundUnionSchema.parse(entry)).toEqual(entry);
    expect(contractsModule.CardDiffNotFoundUnionSchema.parse(diff)).toEqual(diff);
    expect(contractsModule.CardHistoryEntryNotFoundUnionSchema.parse(diff)).toEqual(diff);
    expect(contractsModule.CardDiffNotFoundUnionSchema.parse(entry)).toEqual(entry);
    for (const invalid of [{ error: 'Card not found' }, { ...card, message: 'missing' }, { error: 'anything', message: 'missing' }]) {
      expect(contractsModule.CardNotFoundErrorSchema.safeParse(invalid).success).toBe(false);
    }
  });

  it('correlates every historical-version-not-found resource with its exact owner grammar', () => {
    const card = { error: 'historical_version_not_found', resource: 'card', owner_id: 'card-a-b', version: 1 } as const;
    const record = { error: 'historical_version_not_found', resource: 'authored_record', owner_id: 'card-a/status.md', version: 2 } as const;
    const conversation = { error: 'historical_version_not_found', resource: 'conversation', owner_id: 'agent:executor:card-a', version: 3 } as const;

    expect(operatorApiModule.HistoricalVersionNotFoundErrorSchema).toBe(HistoricalVersionNotFoundErrorSchema);
    expect(contractsModule.HistoricalVersionNotFoundErrorSchema).toBe(HistoricalVersionNotFoundErrorSchema);
    expect(HistoricalVersionNotFoundErrorSchema.parse(card)).toEqual(card);
    expect(AuthoredRecordHistoricalVersionNotFoundSchema.parse(record)).toEqual(record);
    expect(ConversationHistoricalVersionNotFoundSchema.parse(conversation)).toEqual(conversation);
    for (const body of [card, record, conversation]) expect(HistoricalVersionNotFoundSchema.parse(body)).toEqual(body);
    expect(WorkspaceHistoricalVersionNotFoundSchema.parse({ error: 'workspace_historical_version_not_found', path: 'project:///card-a/status.md?v=2', historical: record }).historical).toEqual(record);

    for (const invalid of [
      { ...card, owner_id: 'anything' },
      { ...record, owner_id: 'card-a/not/a-record.md' },
      { ...record, owner_id: 'agent:executor:card-a/status.md' },
      { ...conversation, owner_id: 'card-a' },
      { ...conversation, resource: 'card' },
    ]) expect(HistoricalVersionNotFoundSchema.safeParse(invalid).success).toBe(false);

    for (const version of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(HistoricalVersionSchema.safeParse(version).success).toBe(false);
      expect(HistoricalVersionNotFoundSchema.safeParse({ ...card, version }).success).toBe(false);
    }
  });

  it('uses the exact card-not-found contract for card Agent sessions', () => {
    const contract = operatorApiContracts['agents.cardSessions'];
    const body = { error: 'Card not found', cardId: 'project' };
    expect(contract.response[404]).toBe(contractsModule.CardNotFoundErrorSchema);
    expect(contract.response[404].parse(body)).toEqual(body);
    for (const invalid of [
      { error: 'missing' },
      { error: 'Card not found', cardId: 'project', message: 'missing' },
    ]) expect(contract.response[404].safeParse(invalid).success).toBe(false);
  });

  it('accepts only current availability component sources', () => {
    for (const source of ['health-check', 'runtime-application', 'mcp-manager']) expect(AvailabilityComponentSourceSchema.safeParse(source).success).toBe(true);
    for (const source of ['startup', 'unknown', 'runtime-state']) expect(AvailabilityComponentSourceSchema.safeParse(source).success).toBe(false);
    for (const state of ['available', 'degraded', 'idle', 'unknown']) expect(AvailabilityStateSchema.safeParse(state).success).toBe(true);
    expect(AvailabilityStateSchema.safeParse('unavailable').success).toBe(false);
  });

  it('labels provider availability as process-local and resettable', () => {
    expect(parseOperatorResponse('providers.list', 200, { availabilityScope: 'process_local_reset_on_restart', providers: {} }))
      .toEqual({ availabilityScope: 'process_local_reset_on_restart', providers: {} });
    expect(() => parseOperatorResponse('providers.list', 200, { providers: {} })).toThrow();
  });

  it('validates event card identity and pagination parameters', () => {
    expect(EventsQuerySchema.safeParse({}).success).toBe(true);
    expect(EventsQuerySchema.safeParse({ card_id: 'project' }).success).toBe(true);
    expect(EventsQuerySchema.safeParse({ card_id: 'card-a-b' }).success).toBe(true);
    expect(EventsQuerySchema.safeParse({ card_id: 'not-a-card' }).success).toBe(false);
    expect(EventsQuerySchema.safeParse({ card_id: 'card-a-b-c-d-e-f-g-h-i-j-k-l-m' }).success).toBe(false);
    expect(EventsQuerySchema.safeParse({ card_id: 'card-a--b' }).success).toBe(false);
    expect(EventsQuerySchema.safeParse({ limit: '1', offset: '10' }).success).toBe(true);
    expect(EventsQuerySchema.safeParse({ limit: '0' }).success).toBe(false);
    expect(EventsQuerySchema.safeParse({ limit: '1.5' }).success).toBe(false);
    expect(EventsQuerySchema.safeParse({ offset: '-1' }).success).toBe(false);
  });
});
