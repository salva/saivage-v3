import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Mock } from 'jest-mock';

import type { RuntimeApplication } from '../../src/application/runtime-composition.js';
import { operatorApiContracts } from '../../src/contracts/operator-api.js';
import { WorkGcBusyError } from '../../src/contracts/index.js';
import { AuthPolicy } from '../../src/server/auth-policy.js';
import { ContractRuntime } from '../../src/server/contract-runtime.js';
import { testApplicationFatalPort } from '../helpers/test-application-fatal-port.js';
import type { OperatorAvailabilityContext } from '../../src/server/routes/operator-handler-context.js';
import { buildRuntimeCardOperatorContractHandlers } from '../../src/server/routes/operator-runtime-card-handlers.js';
import { createEventLog } from '../../src/observability/index.js';
import { EventQueryService } from '../../src/application/event-query-service.js';
import { CardService, initProjectTree } from '../helpers/canonical-project.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const serverAvailability = { generatedAt: '2026-01-01T00:00:00.000Z', components: { api: { state: 'available' as const, source: 'health-check' as const, checkedAt: '2026-01-01T00:00:00.000Z' }, runtime: { state: 'degraded' as const, source: 'runtime-application' as const, checkedAt: '2026-01-01T00:00:00.000Z', diagnostic: { code: 'runtime-status-read-failed', summary: 'Runtime status read failed.' } }, mcp: { state: 'idle' as const, source: 'mcp-manager' as const, checkedAt: '2026-01-01T00:00:00.000Z' } } };
const oversightStatus=()=>({agent_name:'oversight',session_id:'agent:oversight:global',enabled:true,eligible:false,eligibility_reason:'stopped' as const,state:'unavailable' as const,remaining_wait_ms:null,last_attempt:null,last_successful_at:null,service_epoch:'2026-07-18T00:00:00.000Z'});

describe('runtime-control route request contracts', () => {
  let fastify: FastifyInstance;
  const pause = jest.fn();
  const publishProjectNotice = jest.fn<RuntimeApplication['publishProjectNotice']>();
  const resume = jest.fn();
  const stopProject = jest.fn(async () => ({ status: 'stopped' as const, contained: true }));
  const schedule = jest.fn();
  const acknowledge = jest.fn(async () => {});
  const serverAvailabilityProvider = jest.fn<OperatorAvailabilityContext['serverAvailabilityProvider']>(
    () => serverAvailability,
  );
  const observedHeaders: Array<Record<string, string | string[] | undefined>> = [];
  let projectRoot: string;
  let cardStore: CardService;

  beforeEach(async () => {
    pause.mockClear();
    resume.mockClear();
    stopProject.mockClear();
    schedule.mockClear();
    acknowledge.mockClear();
    serverAvailabilityProvider.mockClear();
    observedHeaders.length = 0;
    projectRoot = mkdtempSync(join(tmpdir(), 'operator-runtime-routes-'));
    initProjectTree(projectRoot);
    cardStore = new CardService(projectRoot);
    fastify = Fastify({ logger: false });
    fastify.addHook('onRequest', (request, _reply, done) => {
      observedHeaders.push(request.headers);
      done();
    });
    const runtimeApplication = {
      publishProjectNotice,
      cardStore,getOversightStatus:oversightStatus,
      runtimeApi: {
        pause,
        resume,
        stopProject,
        startProject: jest.fn(),
        cancelCard: jest.fn(),
        getStatus: jest.fn(() => ({ status: 'stopped', currentCardId: null, pid: 4242, startedAt: '2026-07-18T00:00:00.000Z' })),
        getActorRuntimeReadModel: jest.fn(() => ({ pauseMode: 'idle', cards: [] })),
      },
    } as unknown as RuntimeApplication;
    const handlers = buildRuntimeCardOperatorContractHandlers({
      projectRoot,
      cardStore,
      runtimeApplication,
      serverAvailabilityProvider,
      restartCapability: { available: true, port: { schedule, acknowledge } },
    });
    new ContractRuntime({ authPolicy: new AuthPolicy({ apiToken: 'route-token' }), eventLogger: createEventLog(projectRoot), fatalPort: testApplicationFatalPort }).mount(fastify, operatorApiContracts, handlers);
    await fastify.ready();
  });

  afterEach(async () => {
    await fastify.close();
    rmSync(projectRoot, { recursive: true, force: true });
  });

  it('maps notice hold and application failures without reflecting text or invoking controls', async () => {
    publishProjectNotice.mockImplementationOnce(() => { throw new WorkGcBusyError(); })
      .mockImplementationOnce(body => { throw new Error(body); });
    const send = () => fastify.inject({
      method: 'POST', url: '/api/notices', headers: { authorization: 'Bearer route-token' },
      payload: { body: 'private-test-message' },
    });
    const busy = await send();
    expect(busy.statusCode).toBe(409);
    expect(busy.json()).toEqual({ error: 'WorkGcBusy', message: 'Work garbage collection is busy.' });
    const failure = await send();
    expect(failure.statusCode).toBe(500);
    expect(failure.json()).toEqual({ error: 'InternalServerError', message: 'Internal server error' });
    expect(serverAvailabilityProvider).not.toHaveBeenCalled();
    expect(pause).not.toHaveBeenCalled();
    expect(resume).not.toHaveBeenCalled();
    expect(stopProject).not.toHaveBeenCalled();
    expect(new EventQueryService(projectRoot).queryEvents().total).toBe(0);
  });

  const getCardResource = (path: string) => fastify.inject({
    method: 'GET', url: `/api/cards/${path}`, headers: { authorization: 'Bearer route-token' },
  });

  it('rejects invalid history and diff numbers before calling either card service method', async () => {
    const read = jest.spyOn(cardStore, 'readCardVersion');
    const diff = jest.spyOn(cardStore, 'diffCardVersions');
    for (const [resource, subject, path] of [
      ['history/01', 'cards.history.get params', 'version'],
      ['diff', 'cards.diff query', 'from'],
      ['diff?from=0', 'cards.diff query', 'from'],
      ['diff?from=current', 'cards.diff query', 'from'],
      ['diff?from=1&to=9007199254740992', 'cards.diff query', 'to'],
    ] as const) {
      const response = await getCardResource(`project/${resource}`);
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({
        error: 'ValidationError',
        message: `${subject} did not match the operator API contract`,
        issues: expect.arrayContaining([{ path, message: expect.any(String) }]),
      });
    }
    expect(read).not.toHaveBeenCalled();
    expect(diff).not.toHaveBeenCalled();
  });

  it('forwards numeric versions and distinguishes the equal historical and current targets', async () => {
    const read = jest.spyOn(cardStore, 'readCardVersion');
    const diff = jest.spyOn(cardStore, 'diffCardVersions');
    const initial = cardStore.getCardDetail('project');
    if (initial.kind !== 'found') throw new Error('Expected initial project');
    const history = await getCardResource('project/history/1');
    expect(history.statusCode).toBe(200);
    expect(read.mock.calls).toEqual([['project', 1]]);
    expect(history.json()).toMatchObject({
      card_id: 'project', version: 1, entry_id: initial.value.artifact.entry_id,
      artifact: { kind: 'card-version', card: { id: 'project', version_seq: 1 } },
    });
    expect(history.json().artifact.card).not.toHaveProperty('pending_notifications');

    const numeric = await getCardResource('project/diff?from=1&to=1');
    const omitted = await getCardResource('project/diff?from=1');
    const current = await getCardResource('project/diff?from=1&to=current');
    expect([numeric.statusCode, omitted.statusCode, current.statusCode]).toEqual([200, 200, 200]);
    expect(diff.mock.calls).toStrictEqual([
      ['project', { fromVersion: 1, toVersion: 1 }],
      ['project', { fromVersion: 1, toVersion: undefined }],
      ['project', { fromVersion: 1, toVersion: 'current' }],
    ]);
    const unchanged = { card_id: 'project', from: 1, diff: [] };
    expect(numeric.json()).toEqual({ ...unchanged, to: { kind: 'version', version: 1 } });
    expect(current.json()).toEqual({
      ...unchanged,
      to: { kind: 'current', head_id: initial.value.headId, version_seq: 1, history_version: 1 },
    });
    expect(omitted.json()).toEqual(current.json());
  });

  it('checks card existence before reversal and reversal before historical selection', async () => {
    const missing = await getCardResource('card-a/diff?from=2&to=1');
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toEqual({ error: 'Card not found', cardId: 'card-a' });
    for (const target of ['1', 'current']) {
      const reversed = await getCardResource(`project/diff?from=2&to=${target}`);
      expect(reversed.statusCode).toBe(400);
      expect(reversed.json()).toEqual({ error: 'Invalid diff pivots', from: 2, to: 1 });
    }
    for (const resource of ['history/2', 'diff?from=1&to=2', 'diff?from=2&to=3']) {
      const absent = await getCardResource(`project/${resource}`);
      expect(absent.statusCode).toBe(404);
      expect(absent.json()).toEqual({
        error: 'historical_version_not_found', resource: 'card', owner_id: 'project', version: 2,
      });
    }
  });

  const routes: Array<[string, Mock]> = [
    ['/api/runtime/pause', pause],
    ['/api/runtime/resume', resume],
    ['/api/runtime/stop-project', stopProject as Mock],
  ];
  const suppliedBodies: Array<{ label: string; payload: string }> = [
    { label: 'empty object', payload: '{}' },
    { label: 'id', payload: '{"id":"card"}' },
    { label: 'request ID', payload: '{"requestId":"request"}' },
    { label: 'reason', payload: '{"reason":"because"}' },
    { label: 'null', payload: 'null' },
    { label: 'arbitrary array', payload: '["payload"]' },
  ];

  it('projects concrete degraded availability through ready and stopped-independent runtime responses', async () => {
    const readiness = await fastify.inject({ method: 'GET', url: '/health/ready' });
    expect(readiness.statusCode).toBe(200);
    expect(readiness.json()).toEqual({ status: 'ready', serverAvailability });
    const status = await fastify.inject({ method: 'GET', url: '/api/runtime/status', headers: { authorization: 'Bearer route-token' } });
    expect(status.statusCode).toBe(200);
    expect(status.json()).toMatchObject({ runtime: 'stopped', restart_server_available: true, serverAvailability });
    expect(new EventQueryService(projectRoot).queryEvents().total).toBe(0);
  });

  it('does not record requests denied by authentication', async () => {
    for (const url of [...routes.map(([url]) => url), '/api/runtime/restart-server']) {
      expect((await fastify.inject({ method: 'POST', url })).statusCode).toBe(401);
    }
    expect(new EventQueryService(projectRoot).queryEvents().total).toBe(0);
    expect(pause).not.toHaveBeenCalled(); expect(resume).not.toHaveBeenCalled(); expect(stopProject).not.toHaveBeenCalled(); expect(schedule).not.toHaveBeenCalled();
  });

  it.each(routes)('accepts an absent body for %s', async (url, control) => {
    const response = await fastify.inject({
      method: 'POST',
      url,
      headers: { authorization: 'Bearer route-token', accept: 'application/json', 'x-runtime-test': 'ordinary' },
    });

    expect(response.statusCode).toBe(200);
    expect(control).toHaveBeenCalledWith();
    if (url === '/api/runtime/stop-project') {
      expect(serverAvailabilityProvider).not.toHaveBeenCalled();
    } else {
      expect(serverAvailabilityProvider.mock.calls).toEqual([['operator']]);
    }
    expect(new EventQueryService(projectRoot).queryEvents().events).toEqual([expect.objectContaining({ kind: 'operator_runtime_control', result: expect.objectContaining({ outcome: 'returned' }) })]);
    expect(observedHeaders.at(-1)).toMatchObject({ authorization: 'Bearer route-token', accept: 'application/json', 'x-runtime-test': 'ordinary' });
    expect(observedHeaders.at(-1)).not.toHaveProperty('content-type');
  });

  it.each(routes.flatMap(([url, control]) => suppliedBodies.map(({ label, payload }) => [url, label, payload, control] as const)))(
    'rejects a supplied body for %s: %s',
    async (url, _label, payload, control) => {
      const response = await fastify.inject({
        method: 'POST',
        url,
        headers: { authorization: 'Bearer route-token', 'content-type': 'application/json' },
        payload,
      });

      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: 'ValidationError' });
      expect(control).not.toHaveBeenCalled();
      expect(new EventQueryService(projectRoot).queryEvents().events).toEqual([expect.objectContaining({ kind: 'operator_runtime_control', result: expect.objectContaining({ outcome: 'rejected', reason: 'body_not_allowed' }) })]);
    },
  );

  it('rejects an empty request advertised as JSON before Stop mutation', async () => {
    const response = await fastify.inject({
      method: 'POST',
      url: '/api/runtime/stop-project',
      headers: { authorization: 'Bearer route-token', 'content-type': 'application/json' },
    });

    expect(response.statusCode).toBe(400);
    expect(stopProject).not.toHaveBeenCalled();
  });

  it('retains strict Restart body validation and JSON transport', async () => {
    for (const request of [
      { headers: { authorization: 'Bearer route-token' } },
      { headers: { authorization: 'Bearer route-token', 'content-type': 'application/json' }, payload: '{"confirmation":"wrong"}' },
      { headers: { authorization: 'Bearer route-token', 'content-type': 'application/json' }, payload: '{"confirmation":"RESTART SERVER","extra":true}' },
    ]) {
      const response = await fastify.inject({ method: 'POST', url: '/api/runtime/restart-server', ...request });
      expect(response.statusCode).toBe(400);
    }
    expect(schedule).not.toHaveBeenCalled();

    expect(new EventQueryService(projectRoot).queryEvents().total).toBe(0);

    const response = await fastify.inject({
      method: 'POST',
      url: '/api/runtime/restart-server',
      headers: { authorization: 'Bearer route-token', accept: 'application/json', 'content-type': 'application/json' },
      payload: '{"confirmation":"RESTART SERVER"}',
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'restart_scheduled' });
    expect(schedule).toHaveBeenCalledTimes(1);
    expect(observedHeaders.at(-1)).toMatchObject({ authorization: 'Bearer route-token', accept: 'application/json', 'content-type': 'application/json' });
  });

  it('projects and enforces an unavailable restart capability without a port', async () => {
    const unavailable = Fastify({ logger: false });
    try {
      const cardStore = new CardService(projectRoot);
      const runtimeApplication = {
        cardStore,getOversightStatus:oversightStatus,
        runtimeApi: {
          pause,
          resume,
          stopProject,
          getStatus: jest.fn(() => ({ status: 'stopped', currentCardId: null, pid: 4242, startedAt: '2026-07-18T00:00:00.000Z' })),
          getActorRuntimeReadModel: jest.fn(() => ({ pauseMode: 'idle', cards: [] })),
        },
      } as unknown as RuntimeApplication;
      const handlers = buildRuntimeCardOperatorContractHandlers({
        projectRoot,
        cardStore,
        runtimeApplication,
        serverAvailabilityProvider: () => serverAvailability,
        restartCapability: { available: false },
      });
      new ContractRuntime({ authPolicy: new AuthPolicy(), eventLogger: createEventLog(projectRoot), fatalPort: testApplicationFatalPort }).mount(unavailable, operatorApiContracts, handlers);
      await unavailable.ready();

      const status = await unavailable.inject({ method: 'GET', url: '/api/runtime/status' });
      expect(status.json()).toMatchObject({ restart_server_available: false });
      const restart = await unavailable.inject({ method: 'POST', url: '/api/runtime/restart-server', headers: { 'content-type': 'application/json' }, payload: { confirmation: 'RESTART SERVER' } });
      expect(restart.statusCode).toBe(403);
      expect(restart.json()).toEqual({ code: 'restart_unavailable', message: 'restart unavailable: operator authentication disabled' });
      expect(schedule).not.toHaveBeenCalled();
    } finally {
      await unavailable.close();
    }
  });
});
