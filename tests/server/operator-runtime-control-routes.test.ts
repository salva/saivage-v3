import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Mock } from 'jest-mock';

import type { RuntimeApplication } from '../../src/application/runtime-composition.js';
import { operatorApiContracts } from '../../src/contracts/operator-api.js';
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
  const resume = jest.fn();
  const stopProject = jest.fn(async () => ({ status: 'stopped' as const, contained: true }));
  const schedule = jest.fn();
  const acknowledge = jest.fn(async () => {});
  const serverAvailabilityProvider = jest.fn<OperatorAvailabilityContext['serverAvailabilityProvider']>(
    () => serverAvailability,
  );
  const observedHeaders: Array<Record<string, string | string[] | undefined>> = [];
  let projectRoot: string;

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
    const cardStore = new CardService(projectRoot);
    fastify = Fastify({ logger: false });
    fastify.addHook('onRequest', (request, _reply, done) => {
      observedHeaders.push(request.headers);
      done();
    });
    const runtimeApplication = {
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
