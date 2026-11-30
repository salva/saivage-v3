import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import websocket from '@fastify/websocket';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';

import type { RuntimeApplication } from '../../src/application/index.js';
import type { McpManager } from '../../src/mcp/manager-api.js';
import { createEventLog } from '../../src/observability/index.js';
import type { RuntimeApi } from '../../src/runtime/runtime-api.js';
import { AuthPolicy } from '../../src/server/auth-policy.js';
import { McpLifecycleIngress } from '../../src/server/composition/mcp-lifecycle-ingress.js';
import { registerServerRoutes } from '../../src/server/composition/route-composition.js';
import { LiveSyncSocket } from '../../src/server/live-sync-socket.js';
import { CardService, initProjectTree, testConfigAuthority, TEST_RUNTIME_WORKFLOWS } from '../helpers/canonical-project.js';
import { testApplicationFatalPort } from '../helpers/test-application-fatal-port.js';

const fixtureToken = 'readiness-fixture-token';
const authorization = { authorization: `Bearer ${fixtureToken}` };
const runtimeDetail = 'runtime sample observation detail';
const mcpDetail = 'MCP sample observation detail';
const fixtureTime = '2026-07-18T00:00:00.000Z';

describe('readiness and operator availability through server route composition', () => {
  let projectRoot: string;
  let fastify: FastifyInstance;
  const getStatus = jest.fn<RuntimeApi['getStatus']>(() => ({
    status: 'stopped',
    currentCardId: null,
    pid: 4242,
    startedAt: fixtureTime,
  }));
  const getMcpStatus = jest.fn<McpManager['getStatus']>(() => { throw new Error(mcpDetail); });

  beforeEach(async () => {
    getStatus.mockClear();
    getMcpStatus.mockClear();
    projectRoot = mkdtempSync(join(tmpdir(), 'readiness-route-composition-'));
    fastify = Fastify({ logger: false });
    initProjectTree(projectRoot);
    await fastify.register(websocket);

    const cardStore = new CardService(projectRoot);
    const runtimeApplication = {
      cardStore,
      getOversightStatus: (): ReturnType<RuntimeApplication['getOversightStatus']> => ({
        agent_name: 'oversight',
        session_id: 'agent:oversight:global',
        enabled: true,
        eligible: false,
        eligibility_reason: 'stopped',
        state: 'unavailable',
        remaining_wait_ms: null,
        last_attempt: null,
        last_successful_at: null,
        service_epoch: fixtureTime,
      }),
      runtimeApi: {
        getStatus,
        getRuntimeState: () => null,
        getActorRuntimeReadModel: () => ({ pauseMode: 'idle', cards: [] }),
      },
    } as unknown as RuntimeApplication;
    const mcpManager = { getStatus: getMcpStatus } as unknown as McpManager;
    registerServerRoutes({
      fastify,
      projectRoot,
      cardStore,
      runtimeApplication,
      mcpManager,
      mcpLifecycleIngress: new McpLifecycleIngress(mcpManager, () => {}, testApplicationFatalPort),
      configAuthority: testConfigAuthority(projectRoot, {}),
      liveSyncSocket: new LiveSyncSocket(),
      restartCapability: { available: false },
      authPolicy: new AuthPolicy({ apiToken: fixtureToken }),
      eventLogger: createEventLog(projectRoot),
      workflows: TEST_RUNTIME_WORKFLOWS,
      fatalPort: testApplicationFatalPort,
    });
  });

  afterEach(async () => {
    try {
      await fastify.close();
    } finally {
      rmSync(projectRoot, { recursive: true, force: true });
    }
  });

  it('rejects unauthenticated runtime status before making either observation', async () => {
    const response = await fastify.inject({ method: 'GET', url: '/api/runtime/status' });
    expect(response.statusCode).toBe(401);
    expect(getStatus).not.toHaveBeenCalled();
    expect(getMcpStatus).not.toHaveBeenCalled();
  });

  it.each([
    { label: 'without authorization', headers: {} },
    { label: 'with authorization', headers: authorization },
  ])('keeps readiness public and its diagnostics fixed $label', async ({ headers }) => {
    getStatus.mockImplementationOnce(() => { throw new Error(runtimeDetail); });
    const response = await fastify.inject({ method: 'GET', url: '/health/ready', headers });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.status).toBe('ready');
    const { generatedAt, components } = body.serverAvailability;
    expect(components).toEqual({
      api: { state: 'available', source: 'health-check', checkedAt: generatedAt },
      runtime: {
        state: 'degraded',
        source: 'runtime-application',
        checkedAt: generatedAt,
        diagnostic: { code: 'runtime-status-read-failed', summary: 'Runtime status read failed.' },
      },
      mcp: {
        state: 'unknown',
        source: 'mcp-manager',
        checkedAt: generatedAt,
        diagnostic: { code: 'mcp-status-read-failed', summary: 'MCP status read failed.' },
      },
    });
    expect(response.body).not.toContain(runtimeDetail);
    expect(response.body).not.toContain(mcpDetail);
    expect(getStatus).toHaveBeenCalledTimes(1);
    expect(getMcpStatus).toHaveBeenCalledTimes(1);
  });

  it.each([
    { url: '/api/runtime/status', runtime: 'stopped', statusReads: 2 },
    { url: '/api/state', runtime: null, statusReads: 1 },
  ])('retains both operator diagnostics on $url', async ({ url, runtime, statusReads }) => {
    getStatus.mockImplementationOnce(() => { throw new Error(runtimeDetail); });
    const response = await fastify.inject({ method: 'GET', url, headers: authorization });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.runtime).toBe(runtime);
    expect(body.serverAvailability.components.runtime.diagnostic).toEqual({
      code: 'runtime-status-read-failed',
      summary: `Error: ${runtimeDetail}`,
    });
    expect(body.serverAvailability.components.mcp.diagnostic).toEqual({
      code: 'mcp-status-read-failed',
      summary: `Error: ${mcpDetail}`,
    });
    expect(getStatus).toHaveBeenCalledTimes(statusReads);
    expect(getMcpStatus).toHaveBeenCalledTimes(1);
  });
});
