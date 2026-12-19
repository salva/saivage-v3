import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import { createHash } from 'node:crypto';
import { buildScopedPathUrl } from '../../src/contracts/scoped-path-url.js';
import sharp from 'sharp';

import { CardService, TEST_RUNTIME_WORKFLOWS } from '../helpers/canonical-project.js';
import { DoctorResponseSchema, filesDebugOperatorApiContracts } from '../../src/contracts/operator-api-files-debug.js';
import { AuthPolicy } from '../../src/server/auth-policy.js';
import { ContractRuntime } from '../../src/server/contract-runtime.js';
import { testApplicationFatalPort } from '../helpers/test-application-fatal-port.js';
import { buildFilesDebugOperatorContractHandlers } from '../../src/server/routes/operator-files-debug-handlers.js';
import { buildEventsOperatorContractHandlers } from '../../src/server/routes/operator-events-handlers.js';
import { initProjectTree } from '../helpers/canonical-project.js';
import { appLogFile, cardNamespace, cardAcceptedRecordFile } from '../../src/persistence/layout.js';
import { CardsReadModelService } from '../../src/application/read-models/cards-read-model.js';
import { runtimeCardsOperatorApiContracts } from '../../src/contracts/operator-api-runtime-cards.js';
import { replacementTempPath } from '../../src/persistence/replace-file.js';
import { appendAppLogEntry } from '../../src/persistence/app-log.js';
import { createEventLog } from '../../src/observability/index.js';
import { createTestConfigAuthority } from '../helpers/project-config.js';
import { PublicationOutcomeUnknownError, type ApplicationFatalPort } from '../../src/contracts/publication-outcome.js';

describe('operator files and debug contract handlers', () => {
  let fastify: FastifyInstance;
  let projectRoot: string;
  let cards: CardService;
  let cardServiceProvider: jest.Mock<() => CardService>;
  const authHeaders = { authorization: 'Bearer route-token' };

  beforeEach(async () => {
    projectRoot = mkdtempSync(join(tmpdir(), 'saivage-files-routes-'));
    initProjectTree(projectRoot);
    cards = new CardService(projectRoot);
    cards.create({ type: 'code', parent: 'project', title: 'Child', bootstrap_content: 'Brief', created_by: 'analyst' });
    cardServiceProvider = jest.fn(() => cards);
    fastify = Fastify({ logger: false });
    new ContractRuntime({ authPolicy: new AuthPolicy({ apiToken: 'route-token' }), eventLogger: createEventLog(projectRoot), fatalPort: testApplicationFatalPort }).mount(
      fastify,
      filesDebugOperatorApiContracts,
      { ...buildEventsOperatorContractHandlers({ projectRoot }), ...buildFilesDebugOperatorContractHandlers({ projectRoot, cardServiceProvider, configAuthority: createTestConfigAuthority(projectRoot), workflows: TEST_RUNTIME_WORKFLOWS }) },
    );
    const records = new CardsReadModelService(projectRoot, cards, {
      getRuntimeState: () => { throw new Error('Records reads must not consume runtime state.'); },
    });
    new ContractRuntime({ authPolicy: new AuthPolicy({ apiToken: 'route-token' }), eventLogger: createEventLog(projectRoot), fatalPort: testApplicationFatalPort }).mount(
      fastify,
      {
        'cards.records.get': runtimeCardsOperatorApiContracts['cards.records.get'],
        'cards.records.versions.get': runtimeCardsOperatorApiContracts['cards.records.versions.get'],
      },
      {
        'cards.records.get': ({ params }) => records.getRecord(params.id, params.name),
        'cards.records.versions.get': ({ params }) => records.getRecordVersion(params.id, params.name, params.version),
      },
    );
    await fastify.ready();
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await fastify.close();
    rmSync(projectRoot, { recursive: true, force: true });
  });

  it('short-circuits authentication before CardService or Files work', async () => {
    const list = await fastify.inject({ method: 'GET', url: '/api/files?path=.saivage%2Fcards' });
    const content = await fastify.inject({ method: 'GET', url: '/api/files/content?path=.saivage%2Fcards%2Fproject%2Fcard.json' });

    expect(list.statusCode).toBe(401);
    expect(content.statusCode).toBe(401);
    expect(cardServiceProvider).not.toHaveBeenCalled();
  });

  it('does not return selected YAML or a raw fallback through a Files alias when parsing fails', async () => {
    const selected = '.saivage/config/files-test.yaml';
    const alias = 'selected-invalid-alias.yaml';
    const configAuthority = createTestConfigAuthority(projectRoot);
    const handler = buildFilesDebugOperatorContractHandlers({
      projectRoot, cardServiceProvider, configAuthority, workflows: TEST_RUNTIME_WORKFLOWS,
    })['files.content'];
    symlinkSync(selected, join(projectRoot, alias));
    const source = 'providers: {test: {apiKey: inert-files-value, apiKey: inert-files-value}}\n';
    writeFileSync(configAuthority.path, source);
    for (const path of [selected, alias]) {
      await expect(handler({ query: { path } } as never))
        .rejects.toThrow(/^Configuration YAML syntax invalid at line 1, column \d+\.$/);
      const response = await fastify.inject({
        method: 'GET', url: `/api/files/content?path=${encodeURIComponent(path)}`, headers: authHeaders,
      });
      expect(response.statusCode).toBe(500);
      expect(response.json()).toEqual({ error: 'InternalServerError', message: 'Internal server error' });
      expect(response.body).not.toContain('inert-files-value');
    }
    expect(readFileSync(configAuthority.path, 'utf8')).toBe(source);
  });

  it('declares exact status-local Files error structures', () => {
    const list = filesDebugOperatorApiContracts['files.list'].response;
    const content = filesDebugOperatorApiContracts['files.content'].response;
    const validation = { error: 'ValidationError', message: 'invalid query', issues: [{ path: 'path', message: 'Expected string' }] };
    const errorOnly = { error: 'Path cannot be resolved.' };
    const withPath = { error: 'File not found', path: 'missing.txt' };
    const tooLarge = { error: 'File exceeds maximum size.', path: 'large.txt', size: 2_000_000, maxSize: 1_048_576 };

    expect(list[400].parse(validation)).toEqual(validation);
    expect(list[400].parse(withPath)).toEqual(withPath);
    expect(list[403].parse(errorOnly)).toEqual(errorOnly);
    expect(list[404].parse(withPath)).toEqual(withPath);
    expect(content[400].parse(errorOnly)).toEqual(errorOnly);
    expect(content[400].parse(withPath)).toEqual(withPath);
    expect(content[403].parse(errorOnly)).toEqual(errorOnly);
    expect(content[403].parse(withPath)).toEqual(withPath);
    expect(content[404].parse(withPath)).toEqual(withPath);
    expect(content[413].parse(tooLarge)).toEqual(tooLarge);
    expect(content[415].parse(withPath)).toEqual(withPath);

    for (const schema of [list[400], list[403], list[404], content[400], content[403], content[404], content[413], content[415]]) {
      expect(schema.safeParse({ ...withPath, unexpected: true }).success).toBe(false);
    }
    expect(content[413].safeParse({ error: tooLarge.error, path: tooLarge.path, size: tooLarge.size }).success).toBe(false);
    expect(list[403].safeParse(withPath).success).toBe(false);
  });

  it('returns an exact empty Debug error projection when the log is missing', async () => {
    const errors = await fastify.inject({ method: 'GET', url: '/api/debug/errors', headers: authHeaders });
    expect(errors.statusCode).toBe(200);
    expect(errors.json()).toEqual({ errors: [], total: 0 });
  });

  it('registers Doctor and returns its exact ok projection', async () => {
    const response = await fastify.inject({ method: 'GET', url: '/api/debug/doctor', headers: authHeaders });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: 'ok',
      checks: [{ name: 'cards_loadable', passed: true, details: 'Cards loaded successfully.' }],
      issues: [],
    });
    expect(DoctorResponseSchema.parse(response.json())).toEqual(response.json());
  });

  it('authenticates Doctor before route work', async () => {
    cardServiceProvider.mockClear();
    const response = await fastify.inject({ method: 'GET', url: '/api/debug/doctor' });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: 'Unauthorized', statusCode: 401 });
    expect(cardServiceProvider).not.toHaveBeenCalled();
  });

  it('normalizes a Doctor authentication evaluation exception without route work', async () => {
    const authPolicy = new AuthPolicy();
    const validate = jest.spyOn(authPolicy, 'validateHttpRequest').mockImplementation(() => {
      throw new Error('Synthetic policy failure');
    });
    const error = jest.fn();
    const app = Fastify({ logger: { level: 'silent' } });
    try {
      app.setChildLoggerFactory((logger, bindings, options) => {
        const child = logger.child(bindings, options);
        child.error = error;
        return child;
      });
      const handlers = buildFilesDebugOperatorContractHandlers({
        projectRoot, cardServiceProvider, configAuthority: createTestConfigAuthority(projectRoot), workflows: TEST_RUNTIME_WORKFLOWS,
      });
      new ContractRuntime({
        authPolicy, eventLogger: createEventLog(projectRoot), fatalPort: testApplicationFatalPort,
      }).mount(app, { 'debug.doctor': filesDebugOperatorApiContracts['debug.doctor'] }, {
        'debug.doctor': handlers['debug.doctor'],
      });

      const response = await app.inject({ method: 'GET', url: '/api/debug/doctor' });

      expect(validate).toHaveBeenCalledTimes(1);
      expect(cardServiceProvider).not.toHaveBeenCalled();
      expect(response.statusCode).toBe(500);
      expect(response.json()).toEqual({ error: 'InternalServerError', message: 'Internal server error' });
      expect(error.mock.calls).toEqual([[
        { operation: 'debug.doctor', failureCode: 'auth_evaluation_failed' },
        'Operator contract operation failed',
      ]]);
    } finally {
      await app.close();
    }
  });

  it('accepts only the two coherent exact Doctor projections', () => {
    const failed = {
      status: 'issues_found',
      checks: [{ name: 'cards_loadable', passed: false, details: 'Cards failed to load.' }],
      issues: [{ severity: 'error', message: 'Cards failed to load.' }],
    } as const;
    expect(DoctorResponseSchema.parse(failed)).toEqual(failed);
    for (const invalid of [
      { status: 'ok', checks: failed.checks, issues: [] },
      { status: 'ok', checks: [{ name: 'cards_loadable', passed: true, details: 'Cards loaded successfully.' }], issues: failed.issues },
      { ...failed, unexpected: true },
      { ...failed, issues: [] },
    ]) expect(DoctorResponseSchema.safeParse(invalid).success).toBe(false);
  });

  it('keeps an ordinary Doctor list failure as one safe diagnostic and exact issues_found response', async () => {
    const marker = 'hostile-doctor-list';
    const list = jest.fn(() => { throw new Error(marker); });
    const { handler, request, reply } = mountedDoctorHandler({
      projectRoot,
      cardServiceProvider: () => ({ list } as unknown as CardService),
      fatalPort: testApplicationFatalPort,
    });

    await handler(request, reply.value);

    expect(reply.status).toHaveBeenCalledWith(200);
    expect(reply.send).toHaveBeenCalledWith({
      status: 'issues_found',
      checks: [{ name: 'cards_loadable', passed: false, details: 'Cards failed to load.' }],
      issues: [{ severity: 'error', message: 'Cards failed to load.' }],
    });
    expect(request.log.error).toHaveBeenCalledTimes(1);
    expect(request.log.error).toHaveBeenCalledWith(
      { operation: 'debug.doctor', failureCode: 'cards_load_failed' },
      'Operator Doctor card check failed',
    );
    expect(JSON.stringify(request.log.error.mock.calls)).not.toContain(marker);
  });

  it('delivers the same publication-unknown Doctor failure to the fatal port without response or ordinary diagnostics', async () => {
    const publicationError = new PublicationOutcomeUnknownError();
    const sentinel = new Error('fatal sentinel');
    const publicationOutcomeUnknown = jest.fn((_error: PublicationOutcomeUnknownError): never => { throw sentinel; });
    const { handler, request, reply, appendEventPrepared } = mountedDoctorHandler({
      projectRoot,
      cardServiceProvider: () => ({ list: () => { throw publicationError; } } as unknown as CardService),
      fatalPort: { publicationOutcomeUnknown } satisfies ApplicationFatalPort,
    });

    await expect(handler(request, reply.value)).rejects.toBe(sentinel);
    expect(publicationOutcomeUnknown).toHaveBeenCalledTimes(1);
    expect(publicationOutcomeUnknown).toHaveBeenCalledWith(publicationError);
    expect(reply.status).not.toHaveBeenCalled();
    expect(reply.send).not.toHaveBeenCalled();
    expect(request.log.error).not.toHaveBeenCalled();
    expect(appendEventPrepared).not.toHaveBeenCalled();
  });

  it('normalizes a Doctor outer failure once through ContractRuntime', async () => {
    const { handler, request, reply } = mountedDoctorHandler({
      projectRoot,
      cardServiceProvider: () => ({ list: () => { throw new Error('inner'); } } as unknown as CardService),
      fatalPort: testApplicationFatalPort,
    });
    const outerFailure = new Error('outer');
    request.log.error.mockImplementationOnce(() => { throw outerFailure; });

    await handler(request, reply.value);

    expect(reply.status).toHaveBeenCalledWith(500);
    expect(reply.send).toHaveBeenCalledWith({ error: 'InternalServerError', message: 'Internal server error' });
    expect(request.log.error).toHaveBeenCalledTimes(2);
    expect(request.log.error.mock.calls[1]?.[0]).toEqual({ operation: 'debug.doctor', failureCode: 'handler_failed' });
  });

  it('fails a malformed Doctor handler projection through response-contract validation', async () => {
    const { handler, request, reply, appendEventPrepared } = mountedDoctorHandler({
      projectRoot,
      cardServiceProvider: () => cards,
      fatalPort: testApplicationFatalPort,
      doctorHandler: () => ({ body: { status: 'ok', checks: [], issues: [] } }),
    });

    await handler(request, reply.value);

    expect(reply.status).toHaveBeenCalledWith(500);
    expect(reply.send).toHaveBeenCalledWith({ error: 'InternalServerError', message: 'Internal server error' });
    expect(appendEventPrepared).toHaveBeenCalledTimes(1);
    expect((appendEventPrepared.mock.calls[0]?.[0] as () => unknown)()).toEqual(expect.objectContaining({
      kind: 'runtime_actionable_error',
      actionable_error: expect.objectContaining({ code: 'contract_response_violation' }),
    }));
  });

  it('authenticates and returns the strict non-disclosing startup graph projection', async () => {
    const unauthorized = await fastify.inject({ method: 'GET', url: '/api/debug/graphs' });
    expect(unauthorized.statusCode).toBe(401);
    const response = await fastify.inject({ method: 'GET', url: '/api/debug/graphs', headers: authHeaders });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.global_agents.map((agent: { agent_name: string }) => agent.agent_name)).toEqual(['analyst', 'oversight']);
    expect(body.global_agents[0]).toMatchObject({ session: { scope: 'global', identity: 'agent:analyst:global' }, prompt: { declaration: { compactable: true } } });
    expect(body.graphs).toHaveLength(9);
    expect(body.graphs[0].nodes).toContainEqual(expect.objectContaining({
      node_id: 'review', descendant_context: expect.objectContaining({ delivery: 'on_demand' }),
    }));
    expect(body.graphs[1].nodes).toContainEqual(expect.objectContaining({
      node_id: 'review', descendant_context: { records: ['status.md'], require_unchanged_until_accept: true },
    }));
    expect(body.graphs.map((graph: { card_type: string }) => graph.card_type)).toEqual(['project', 'goal', 'architecture', 'code', 'test', 'doc', 'data', 'research', 'ops']);
    expect(body.graphs[0]).toEqual(expect.objectContaining({ entries: expect.arrayContaining([expect.objectContaining({ entry: 'STOPPED', node_id: 'recover' })]), terminals: [{ terminal: 'DONE' }, { terminal: 'BLOCKED' }, { terminal: 'FAILED' }] }));
    expect(body.graphs[0].nodes[0].execution.model.candidates[0]).toEqual({ provider: 'test', model: 'test-model' });
    expect(body.graphs[0].nodes[0].execution.model).not.toHaveProperty('reasoning_effort');
    const keys = (value: unknown): string[] => value && typeof value === 'object' ? Object.entries(value).flatMap(([key, child]) => [key, ...keys(child)]) : [];
    expect(keys(body)).not.toEqual(expect.arrayContaining(['account', 'text', 'path']));
    expect(JSON.stringify(body)).not.toMatch(/\.saivage|contractDescription/i);
  });

  it('returns exact canonical error events in physical order', async () => {
    const timestamp = '2026-01-01T00:00:00.000Z';
    const first = { id: 'event-1', timestamp, kind: 'runtime_diagnostic' as const, card_id: 'card-a', error_message: 'first' };
    const second = { id: 'event-2', timestamp: '2026-01-01T00:00:01.000Z', kind: 'mcp_tool_invocation' as const, server: 'tools', tool: 'inspect', success: false, duration_ms: 4, error: 'second' };
    appendAppLogEntry(projectRoot, 'event', () => ({ type: 'event', data: first }));
    appendAppLogEntry(projectRoot, 'event', () => ({ type: 'event', data: second }));

    const errors = await fastify.inject({ method: 'GET', url: '/api/debug/errors', headers: authHeaders });
    expect(errors.statusCode).toBe(200);
    expect(errors.json()).toEqual({ errors: [first, second], total: 2 });
  });

  it('fails each explicit Debug read on a complete malformed app-log row without changing bytes', async () => {
    const path = appLogFile(projectRoot);
    const malformed = '{"version":1,"type":"app_log","rows":[{"complete":"invalid"}]}\n';
    const timestamp = '2026-01-01T00:00:00.000Z';
    appendAppLogEntry(projectRoot, 'event', () => ({ type: 'event', data: { id: 'event-before-malformed', timestamp, kind: 'runtime_diagnostic', error_message: 'before' } }));
    writeFileSync(path, malformed, 'utf8');
    for (const url of ['/api/debug/errors']) {
      const response = await fastify.inject({ method: 'GET', url, headers: authHeaders });
      expect(response.statusCode).toBe(500);
      expect(response.json()).toEqual({ error: 'InternalServerError', message: 'Internal server error' });
      expect(readFileSync(path, 'utf8')).toBe(malformed);
    }
  });

  it('navigates from the generic metadata root through the canonical virtual card subtree', async () => {
    const request = async (path: string) => fastify.inject({ method: 'GET', url: `/api/files?path=${encodeURIComponent(path)}`, headers: authHeaders });
    const root = await request('.');
    const metadata = await request('.saivage');
    const cardsRoot = await request('.saivage/cards');
    const project = await request('.saivage/cards/project');
    const children = await request('.saivage/cards/project/children');
    const leafChildren = await request('.saivage/cards/project/children/a/children');

    for (const response of [root, metadata, cardsRoot, project, children, leafChildren]) expect(response.statusCode).toBe(200);
    expect(metadata.json().files).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'cards', path: '.saivage/cards', type: 'directory', modifiedAt: cards.read('project')!.updated_at }),
    ]));
    expect(cardsRoot.json()).toEqual({ path: '.saivage/cards', files: [expect.objectContaining({ name: 'project', path: '.saivage/cards/project' })] });
    expect(project.json().files).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'children', path: '.saivage/cards/project/children', type: 'directory' }),
      expect.objectContaining({ name: 'card.json', path: '.saivage/cards/project/card.json', type: 'file' }),
    ]));
    expect(children.json().files).toEqual([expect.objectContaining({ name: 'a', path: '.saivage/cards/project/children/a' })]);
    expect(leafChildren.json()).toEqual({ path: '.saivage/cards/project/children/a/children', files: [] });
  });

  it('returns declared content and opaque reserved-path envelopes', async () => {
    const content = await fastify.inject({ method: 'GET', url: '/api/files/content?path=.saivage%2Fcards%2Fproject%2Fbrief.md', headers: authHeaders });
    const malformedLayout = await fastify.inject({ method: 'GET', url: '/api/files?path=.saivage%2Fcards%2Fproject%2Fconversations', headers: authHeaders });
    const aliasSpelling = await fastify.inject({ method: 'GET', url: '/api/files?path=.%2F.saivage%2Fcards', headers: authHeaders });

    expect(content.statusCode).toBe(200);
    expect(content.json()).toEqual(expect.objectContaining({ path: '.saivage/cards/project/brief.md', contentType: 'text/markdown', redacted: false, sensitivity: 'normal', modifiedAt: expect.any(String) }));
    expect(malformedLayout.statusCode).toBe(404);
    expect(malformedLayout.json()).toEqual({ error: 'Path not found', path: '.saivage/cards/project/conversations' });
    expect(aliasSpelling.statusCode).toBe(404);
    expect(aliasSpelling.json()).toEqual({ error: 'Path not found', path: './.saivage/cards' });
  });

  it('projects selected config only, preserves work prose, and applies raw-only image refusal by spelling', async () => {
    const request = (route: string, path: string) => fastify.inject({
      method: 'GET', url: `/api/files/${route}?path=${encodeURIComponent(path)}`, headers: authHeaders,
    });
    const selected = '.saivage/config/files-test.yaml';
    symlinkSync(selected, join(projectRoot, 'selected-alias'));
    writeFileSync(join(projectRoot, '.saivage/saivage.yaml'), 'not the selected configuration');
    const direct = await request('content', selected);
    expect(direct.statusCode).toBe(200);
    const projected = direct.json();
    expect(projected).toMatchObject({ redacted: true, sensitivity: 'sensitive-redacted', contentType: 'application/json' });
    const alias = await request('content', 'selected-alias');
    expect(alias.json()).toEqual({ ...projected, path: 'selected-alias' });
    expect((await request('content', '.saivage/saivage.yaml')).statusCode).toBe(403);

    const work = join(projectRoot, '.saivage/work');
    mkdirSync(work, { recursive: true });
    const name = replacementTempPath('screen.dotted #.png', '12345678-1234-4abc-8def-123456789abc');
    const near = `${name}.ordinary`;
    const ordinary = 'apiKey: inert réplique\n';
    writeFileSync(join(work, 'ordinary.txt'), ordinary);
    const text = await request('content', 'work:///ordinary.txt');
    expect(text.json()).toEqual({ path: 'work:///ordinary.txt', size: Buffer.byteLength(ordinary),
      content: ordinary, contentType: 'text/plain', redacted: false, sensitivity: 'normal' });
    const raster = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#127abc' } }).png().toBuffer();
    writeFileSync(join(work, near), raster);
    expect((await request('image', buildScopedPathUrl('work', [name]))).statusCode).toBe(403);
    const image = await request('image', buildScopedPathUrl('work', [near]));
    expect(image.statusCode).toBe(200);
    expect(image.rawPayload).toEqual(raster);
  });

  it.each(['Ordinary café prose.', 'Ordinary café prose. token=synthetic_credential_longer_than_the_placeholder_123456789'])('projects document versions for current accepted, draft and accepted-only historical record URLs without changing canonical content: %s', async (source) => {
    const accepted = cards.acceptRecord('project', 'status.md', source, { kind: 'agent', agent: 'analyst' });
    const original = accepted.accepted!;
    const artifactPath = cardAcceptedRecordFile(projectRoot, 'project', original.source_entry_id);
    const artifactBytes = readFileSync(artifactPath);
    const request = (url: string) => fastify.inject({ method: 'GET', url, headers: authHeaders });
    const currentUrl = 'record:///status.md?card=project';
    const preview = async (path: string, raw: string, version: number, modifiedAt: string) => {
      const response = await request(`/api/files/content?path=${encodeURIComponent(path)}`);
      expect(response.statusCode).toBe(200);
      const body = filesDebugOperatorApiContracts['files.content'].response[200].parse(response.json());
      if (!('content' in body)) throw new Error('Expected record text.');
      expect(body).toEqual({ path, content: raw, size: Buffer.byteLength(raw), contentType: 'text/markdown', redacted: false, sensitivity: 'normal', version, modifiedAt });
    };
    const acceptedResponse = await request('/api/cards/project/records/status.md');
    expect(acceptedResponse.statusCode).toBe(200);
    runtimeCardsOperatorApiContracts['cards.records.get'].response[200].parse(acceptedResponse.json());
    await preview(currentUrl, source, original.source_version, original.committed_at);

    cards.openRecord('project', 'status.md');
    const draftSource = `Draft ${source}`;
    cards.editRecord('project', 'status.md', draftSource);
    const canonicalBefore = cards.readRecordCurrent('project', 'status.md');
    if (canonicalBefore.kind !== 'found' || !canonicalBefore.value.projection) throw new Error('Missing canonical test record.');
    const draft = canonicalBefore.value.projection;
    const draftResponse = await request('/api/cards/project/records/status.md');
    expect(draftResponse.statusCode).toBe(200);
    runtimeCardsOperatorApiContracts['cards.records.get'].response[200].parse(draftResponse.json());
    expect(draft.draft!.version).toBe(2); expect(draft.revision).toBe(3);
    await preview(currentUrl, draftSource, draft.draft!.version, draft.draft!.updated_at);
    await preview('.saivage/cards/project/status.md', draftSource, draft.draft!.version, draft.draft!.updated_at);

    const historicalResponse = await request(`/api/cards/project/records/status.md/versions/${original.source_version}`);
    expect(historicalResponse.statusCode).toBe(200);
    runtimeCardsOperatorApiContracts['cards.records.versions.get'].response[200].parse(historicalResponse.json());
    await preview(`${currentUrl}&v=${original.source_version}`, source, original.source_version, original.committed_at);

    for (const version of [draft.draft!.version,draft.revision]) {
      const absentPath = `${currentUrl}&v=${version}`;
      const absent = await request(`/api/files/content?path=${encodeURIComponent(absentPath)}`);
      expect(absent.statusCode).toBe(404);
      expect(filesDebugOperatorApiContracts['files.content'].response[404].parse(absent.json())).toEqual({ error: 'workspace_historical_version_not_found', path: absentPath, historical: { error: 'historical_version_not_found', resource: 'authored_record', owner_id: 'project/status.md', version } });
      expect(await request(`/api/cards/project/records/status.md/versions/${version}`)).toHaveProperty('statusCode', 404);
    }
    const malformedPath = `${currentUrl}&v=0`;
    const malformed = await request(`/api/files/content?path=${encodeURIComponent(malformedPath)}`);
    expect(malformed.statusCode).toBe(400);
    expect(filesDebugOperatorApiContracts['files.content'].response[400].parse(malformed.json())).toEqual({ path: malformedPath, error: 'Invalid record version.' });
    const denied = await fastify.inject({ method: 'GET', url: `/api/files/content?path=${encodeURIComponent(currentUrl)}` });
    expect(denied.statusCode).toBe(401);
    expect(denied.json()).toEqual({ error: 'Unauthorized', statusCode: 401 });

    expect(cards.readRecordCurrent('project', 'status.md')).toEqual(canonicalBefore);
    expect(readFileSync(artifactPath)).toEqual(artifactBytes);
    expect(original).toMatchObject({ content: source, size_bytes: Buffer.byteLength(source), content_sha256: createHash('sha256').update(source).digest('hex') });
  });

  it.each(['', '&v=7'])('returns strict card absence for record URLs with selector %s', async (selector) => {
    const path = `record:///status.md?card=card-b${selector}`;
    const response = await fastify.inject({ method: 'GET', url: `/api/files/content?path=${encodeURIComponent(path)}`, headers: authHeaders });
    const body = { error: 'workspace_card_not_found', path, card_id: 'card-b' };
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual(body);
    const schema = filesDebugOperatorApiContracts['files.content'].response[404];
    expect(schema.parse(response.json())).toEqual(body);
    expect(schema.safeParse({ error: body.error, path }).success).toBe(false);
    expect(schema.safeParse({ ...body, card_id: 'invalid' }).success).toBe(false);
    expect(schema.safeParse({ ...body, unexpected: true }).success).toBe(false);
  });

  it('preserves existing-card record/content misses', async () => {
    const path = 'record:///status.md?card=project';
    const request = () => fastify.inject({ method: 'GET', url: `/api/files/content?path=${encodeURIComponent(path)}`, headers: authHeaders });
    const absent = await request();
    expect(absent.statusCode).toBe(404);
    expect(absent.json()).toEqual({ error: 'Closed record not found.', path });
    cards.openRecord('project', 'status.md');
    cards.discardRecord('project', 'status.md');
    const empty = await request();
    expect(empty.statusCode).toBe(404);
    expect(empty.json()).toEqual({ error: 'Record content not found.', path });
  });

  it.each(['', '&v=1'])('keeps consumed record corruption as server failure for selector %s', async (selector) => {
    const accepted = cards.acceptRecord('project', 'status.md', 'Status', { kind: 'agent', agent: 'analyst' });
    const artifact = cardAcceptedRecordFile(projectRoot, 'project', accepted.accepted!.source_entry_id);
    writeFileSync(artifact, '{}');
    const path = `record:///status.md?card=project${selector}`;
    const response = await fastify.inject({ method: 'GET', url: `/api/files/content?path=${encodeURIComponent(path)}`, headers: authHeaders });
    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({ error: 'InternalServerError', message: 'Internal server error' });
    expect(readFileSync(artifact, 'utf8')).toBe('{}');
  });

  it('preserves uncapped record-URL content and the separate raw-source virtual-record preview cap', async () => {
    const source = `${'Ordinary prose. '.repeat(70_000)}token=synthetic_long_credential_123456789`;
    cards.acceptRecord('project', 'status.md', source, { kind: 'agent', agent: 'analyst' });
    const path = 'record:///status.md?card=project';
    const response = await fastify.inject({ method: 'GET', url: `/api/files/content?path=${encodeURIComponent(path)}`, headers: authHeaders });
    expect(response.statusCode).toBe(200);
    const body = filesDebugOperatorApiContracts['files.content'].response[200].parse(response.json());
    expect(body).toMatchObject({ path, size: Buffer.byteLength(source), content: source, redacted: false, sensitivity: 'normal' });
    expect(body.size).toBeGreaterThan(1_048_576);
    const virtualPath = '.saivage/cards/project/status.md';
    const capped = await fastify.inject({ method: 'GET', url: `/api/files/content?path=${encodeURIComponent(virtualPath)}`, headers: authHeaders });
    expect(capped.statusCode).toBe(413);
    expect(filesDebugOperatorApiContracts['files.content'].response[413].parse(capped.json())).toEqual({ path: virtualPath, size: Buffer.byteLength(source), maxSize: 1_048_576, error: 'File exceeds maximum size of 1048576 bytes.' });
  });

  it('wraps semantic current and explicit card-version documents without exposing physical layout', async () => {
    const current = await fastify.inject({ method: 'GET', url: `/api/files/content?path=${encodeURIComponent('.saivage/cards/project/card.json')}`, headers: authHeaders });
    const historical = await fastify.inject({ method: 'GET', url: `/api/files/content?path=${encodeURIComponent('.saivage/cards/project/card.json?v=1')}`, headers: authHeaders });
    for (const [response,version] of [[current,2],[historical,1]] as const) {
      expect(response.statusCode).toBe(200); const body=response.json(); const document=JSON.parse(body.content);
      expect(body).toMatchObject({contentType:'application/json',redacted:false,sensitivity:'virtual-card',version,size:Buffer.byteLength(body.content)});
      expect(document).toMatchObject(version === 2 ? {kind:'card-current',card_id:'project',version_seq:2,history_version:2} : {format_version:8,kind:'card-version',card_id:'project',version:1});
      expect(document.card).toMatchObject({ child_membership: expect.any(Array), active_child_order: expect.any(Array) });
      expect(document.card).not.toHaveProperty('children');
      expect(body.content.endsWith('\n')).toBe(true); expect(body.content).not.toContain('filename');
      expect(Object.keys(document)).toEqual(Object.keys(document).sort());
    }
  });

  it.each([
    ['empty', ''],
    ['short all-Unicode line', '你好\n'],
    ['dense CJK', '你好世界'.repeat(100)],
    ['dense emoji', '🌍🚀😀'.repeat(100)],
    [
      'literal BOM, CRLF, TAB, combining marks and terminal escape',
      '\uFEFF你好\r\n\tCafe\u0301 🌍\u001b[32m绿色\u001b[0m\r\n',
    ],
    ['scalar crossing old sample boundary', `${'a'.repeat(4095)}🌍你好\r\n`],
    [
      'control-heavy prefix diluted by the complete text',
      `${'\u0001'.repeat(1300)}${'a'.repeat(4000)}`,
    ],
    ['exactly thirty percent scalar controls', `${'🌍'.repeat(7)}\u0001\u007f\u0085`],
  ])(
    'preserves bounded physical UTF-8 text and raw byte metadata: %s',
    async (_name, content) => {
      const path = 'unicode.txt';
      writeFileSync(join(projectRoot, path), content);
      const response = await fastify.inject({
        method: 'GET',
        url: `/api/files/content?path=${path}`,
        headers: authHeaders,
      });
      expect(response.statusCode).toBe(200);
      expect(
        filesDebugOperatorApiContracts['files.content'].response[200].parse(response.json()),
      ).toEqual({
        path,
        content,
        size: Buffer.byteLength(content),
        contentType: 'text/plain',
        redacted: false,
        sensitivity: 'normal',
      });
    },
  );

  it.each([
    ['NUL', Buffer.from('hello\u0000world')],
    ['NUL after old sample', Buffer.from(`${'a'.repeat(4096)}\u0000`)],
    ['C0 dominated', Buffer.from('\u0001\u0002\u0003x')],
    [
      'control-dominated tail beyond old sample',
      Buffer.from(`${'a'.repeat(4096)}${'\u0001'.repeat(2048)}`),
    ],
    ['DEL/C1 dominated', Buffer.from('\u007f\u0080\u009fx')],
    [
      'over thirty percent scalar controls despite emoji surrogate pairs',
      Buffer.from(`${'🌍'.repeat(6)}\u0001\u0002\u007f\u0085`),
    ],
    [
      'illegal continuation amidst ASCII',
      Buffer.concat([Buffer.from('ordinary prose '), Buffer.from([0x80]), Buffer.from(' tail')]),
    ],
    [
      'malformed tail beyond old sample',
      Buffer.concat([Buffer.alloc(4096, 0x61), Buffer.from([0xff])]),
    ],
    [
      'overlong scalar',
      Buffer.concat([Buffer.from('ordinary prose '), Buffer.from([0xc0, 0xaf])]),
    ],
    [
      'encoded surrogate',
      Buffer.concat([Buffer.from('ordinary prose '), Buffer.from([0xed, 0xa0, 0x80])]),
    ],
    [
      'EOF-truncated scalar',
      Buffer.concat([Buffer.from('ordinary prose '), Buffer.from([0xf0, 0x9f, 0x8c])]),
    ],
    [
      'ordinary non-text binary',
      Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]),
    ],
  ])('refuses the complete non-text physical buffer: %s', async (_name, bytes) => {
    const path = 'unsupported.bin';
    writeFileSync(join(projectRoot, path), bytes);
    const response = await fastify.inject({
      method: 'GET',
      url: `/api/files/content?path=${path}`,
      headers: authHeaders,
    });
    expect(response.statusCode).toBe(415);
    expect(response.json()).toEqual({ error: 'Binary or non-text file cannot be previewed.', path });
  });

  it.each([1_048_576, 1_048_577])('bounds physical UTF-8 text by raw bytes: %i', async (size) => {
    const content = '🌍'.repeat(1_048_576 / 4) + (size > 1_048_576 ? 'a' : '');
    expect(Buffer.byteLength(content)).toBe(size);
    const path = 'large-unicode.txt';
    writeFileSync(join(projectRoot, path), content);
    const response = await fastify.inject({
      method: 'GET',
      url: `/api/files/content?path=${path}`,
      headers: authHeaders,
    });
    expect(response.statusCode).toBe(size === 1_048_576 ? 200 : 413);
    if (size === 1_048_576) {
      expect(response.json()).toEqual({
        path,
        content,
        size,
        contentType: 'text/plain',
        redacted: false,
        sensitivity: 'normal',
      });
    } else {
      expect(response.json()).toMatchObject({ path, size, maxSize: 1_048_576 });
      expect(response.json()).not.toHaveProperty('content');
    }
  });

  it('lists and reads adjacent-dot filenames while rejecting exact parent segments', async () => {
    mkdirSync(join(projectRoot, 'docs'));
    writeFileSync(join(projectRoot, 'docs', 'v1..v2.md'), 'adjacent dots\n', 'utf8');

    const listing = await fastify.inject({ method: 'GET', url: `/api/files?path=${encodeURIComponent('docs')}`, headers: authHeaders });
    const content = await fastify.inject({ method: 'GET', url: `/api/files/content?path=${encodeURIComponent('docs/v1..v2.md')}`, headers: authHeaders });
    expect(listing.statusCode).toBe(200);
    expect(listing.json().files).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'v1..v2.md', path: 'docs/v1..v2.md', type: 'file' }),
    ]));
    expect(content.statusCode).toBe(200);
    expect(content.json()).toEqual(expect.objectContaining({ path: 'docs/v1..v2.md', content: 'adjacent dots\n' }));

    for (const path of ['..', '../x', 'a/../b']) {
      for (const endpoint of ['/api/files', '/api/files/content']) {
        const response = await fastify.inject({ method: 'GET', url: `${endpoint}?path=${encodeURIComponent(path)}`, headers: authHeaders });
        expect(response.statusCode).toBe(403);
      }
    }
  });

  it('ignores a noncanonical legacy record file in listing and explicit semantic reads', async () => {
    writeFileSync(join(cardNamespace(projectRoot, 'project'), 'status.jsonl'), 'complete malformed envelope\n', 'utf8');
    const listing = await fastify.inject({ method: 'GET', url: '/api/files?path=.saivage%2Fcards%2Fproject', headers: authHeaders });
    const content = await fastify.inject({ method: 'GET', url: '/api/files/content?path=.saivage%2Fcards%2Fproject%2Fstatus.md', headers: authHeaders });

    expect(listing.statusCode).toBe(200);
    expect(listing.json().files).not.toEqual(expect.arrayContaining([expect.objectContaining({ name: 'status.md', type: 'file' })]));
    expect(content.statusCode).toBe(404);
  });

  it('refuses private notices and session progress by name and resolved alias, including listings', async () => {
    const request = (path: string, route = '') => fastify.inject({
      method: 'GET', url: `/api/files${route}?path=${encodeURIComponent(path)}`, headers: authHeaders,
    });
    for (const [i, path] of [
      '.saivage/agents/project-notices.jsonl',
      '.saivage/agents/conversations/analyst/notice-cursor.json',
      '.saivage/cards/project/conversations/planner/notice-cursor.json',
    ].entries()) {
      const parent = path.slice(0, path.lastIndexOf('/'));
      mkdirSync(join(projectRoot, parent), { recursive: true });
      writeFileSync(join(projectRoot, path), 'private-test-notice');
      const alias = `notice-alias-${i}`;
      symlinkSync(join(projectRoot, path), join(projectRoot, '.saivage/work', alias));
      for (const route of ['', '/content']) {
        expect((await request(path, route)).statusCode).toBe(403);
        const response = await request(`work:///${alias}`, route);
        expect(response.statusCode).toBe(path.startsWith('.saivage/cards/') ? 404 : 403);
        expect(response.body).not.toContain('private-test-notice');
      }
      if (!path.startsWith('.saivage/cards/')) {
        const list = await request(parent);
        expect(list.statusCode).toBe(200);
        expect(list.body).not.toContain(path.split('/').at(-1)!);
      }
    }
    const work = await request('work:///');
    expect(work.statusCode).toBe(200);
    expect(work.body).not.toContain('notice-alias-');
  });

  it('keeps project and work card aliases opaque while lexical blocked aliases retain 403 and omission', async () => {
    const cardsRoot = join(projectRoot, '.saivage', 'cards');
    symlinkSync(cardsRoot, join(projectRoot, '.saivage', 'card-alias'), 'dir');
    symlinkSync(cardsRoot, join(projectRoot, '.saivage', 'saivage.json'), 'dir');
    symlinkSync(cardsRoot, join(projectRoot, '.saivage', 'work', 'card-alias'), 'dir');
    symlinkSync(cardsRoot, join(projectRoot, '.saivage', 'work', '.env'), 'dir');

    const request = async (path: string) => fastify.inject({ method: 'GET', url: `/api/files?path=${encodeURIComponent(path)}`, headers: authHeaders });
    expect((await request('.saivage/card-alias')).statusCode).toBe(404);
    expect((await request('work:///card-alias')).statusCode).toBe(404);
    expect((await request('.saivage/saivage.json')).statusCode).toBe(403);
    expect((await request('work:///.env')).statusCode).toBe(403);
    expect(cardServiceProvider).not.toHaveBeenCalled();

    const metadataNames = (await request('.saivage')).json().files.map(({ name }: { name: string }) => name);
    expect(metadataNames).toContain('cards');
    expect(metadataNames).not.toContain('card-alias');
    expect(metadataNames).not.toContain('saivage.json');
    const workNames = (await request('.saivage/work')).json().files.map(({ name }: { name: string }) => name);
    expect(workNames).not.toContain('card-alias');
    expect(workNames).not.toContain('.env');
    expect(cardServiceProvider).toHaveBeenCalledTimes(1);
  });
});

function mountedDoctorHandler(options: {
  projectRoot: string;
  cardServiceProvider: () => CardService;
  fatalPort: ApplicationFatalPort;
  doctorHandler?: () => { body: unknown };
}) {
  let handler: ((request: unknown, reply: FastifyReply) => Promise<unknown>) | undefined;
  const fastify = {
    route: (route: { url: string; handler: unknown }) => {
      if (route.url === '/api/debug/doctor') handler = route.handler as typeof handler;
    },
  } as unknown as FastifyInstance;
  const appendEventPrepared = jest.fn();
  const handlers = {
    ...buildEventsOperatorContractHandlers({ projectRoot: options.projectRoot }),
    ...buildFilesDebugOperatorContractHandlers({
      projectRoot: options.projectRoot,
      cardServiceProvider: options.cardServiceProvider,
      configAuthority: createTestConfigAuthority(options.projectRoot),
      workflows: TEST_RUNTIME_WORKFLOWS,
    }),
    ...(options.doctorHandler ? { 'debug.doctor': options.doctorHandler } : {}),
  };
  new ContractRuntime({ authPolicy: new AuthPolicy(), eventLogger: { appendEventPrepared } as never, fatalPort: options.fatalPort }).mount(
    fastify,
    filesDebugOperatorApiContracts,
    handlers as never,
  );
  if (!handler) throw new Error('Doctor contract handler was not mounted.');
  const send = jest.fn();
  const status = jest.fn((_statusCode: number) => ({ send }));
  const reply = { value: { status, send, raw: { once: jest.fn() }, header: jest.fn() } as unknown as FastifyReply, status, send };
  const request = { params: {}, query: {}, body: {}, headers: {}, log: { error: jest.fn() } };
  return { handler, request, reply, appendEventPrepared };
}
