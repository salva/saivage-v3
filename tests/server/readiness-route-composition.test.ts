import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import websocket from '@fastify/websocket';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';
import { WebSocket } from 'ws';

import type { RuntimeApplication } from '../../src/application/index.js';
import { operatorApiContracts, ServerEgressWsEnvelopeSchema } from '../../src/contracts/index.js';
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
  let liveSyncSocket: LiveSyncSocket;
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
    liveSyncSocket = new LiveSyncSocket();
    registerServerRoutes({
      fastify,
      projectRoot,
      cardStore,
      runtimeApplication,
      mcpManager,
      mcpLifecycleIngress: new McpLifecycleIngress(mcpManager, () => {}, testApplicationFatalPort),
      configAuthority: testConfigAuthority(projectRoot, {}),
      liveSyncSocket,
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

  it('admits a REST-issued WebSocket ticket once, even after normal client close', async () => {
    const add = jest.spyOn(liveSyncSocket, 'add');
    const clients: WebSocket[] = [];
    const waitFor = (socket: WebSocket, event: 'message' | 'close') =>
      once(socket, event, { signal: AbortSignal.timeout(2000) }).catch(() => {
        throw new Error(`WebSocket fixture did not receive ${event}`);
      });

    try {
      const origin = await fastify.listen({ host: '127.0.0.1', port: 0 });
      const ticketContract = operatorApiContracts['auth.wsTicket'];
      const { status, body } = await fetch(new URL(ticketContract.path, origin), {
        method: 'POST',
        headers: authorization,
        redirect: 'error',
        signal: AbortSignal.timeout(2000),
      })
        .then(async (response) => {
          const body: unknown = await response.json();
          return { status: response.status, body };
        })
        .catch(() => { throw new Error('WebSocket ticket fixture did not receive a JSON response'); });
      expect(status).toBe(200);
      const issued = ticketContract.success.safeParse(body);
      if (!issued.success) throw new Error('Invalid WebSocket ticket fixture response');

      const url = new URL('/ws', origin);
      url.protocol = 'ws:';
      url.searchParams.set('ticket', issued.data.ticket);
      const connect = () => {
        const client = new WebSocket(url, { handshakeTimeout: 2000 });
        clients.push(client);
        // Terminating an unfinished upgrade during cleanup can still emit an error.
        client.on('error', () => {});
        return client;
      };

      const admitted = connect();
      const [raw] = await waitFor(admitted, 'message');
      let frame: unknown;
      try {
        frame = JSON.parse(raw.toString());
      } catch {
        throw new Error('WebSocket fixture did not receive a JSON frame');
      }
      const connected = ServerEgressWsEnvelopeSchema.safeParse(frame);
      if (!connected.success) throw new Error('Invalid connected fixture frame');
      expect(connected.data).toEqual({
        type: 'status',
        content: { event: 'connected', timestamp: expect.any(String), clientCount: 1 },
      });
      const serverSocket = add.mock.calls[0]?.[0];
      if (!serverSocket) throw new Error('WebSocket fixture did not register the admitted client');
      const closed = Promise.all([waitFor(admitted, 'close'), waitFor(serverSocket, 'close')]);
      admitted.close(1000);
      const [[closeCode]] = await closed;
      expect(closeCode).toBe(1000);
      expect(liveSyncSocket.clientCount()).toBe(0);

      const denied = connect();
      let deniedFrames = 0;
      denied.on('message', () => { deniedFrames += 1; });
      const [deniedCode, deniedReason] = await waitFor(denied, 'close');
      expect(deniedCode).toBe(1008);
      expect(deniedReason.toString() === 'Authentication failed').toBe(true);
      expect(deniedFrames).toBe(0);
      expect(add.mock.calls.length).toBe(1);
      expect(liveSyncSocket.clientCount()).toBe(0);
    } finally {
      for (const client of clients) {
        if (client.readyState !== WebSocket.CLOSED) client.terminate();
      }
      add.mockRestore();
    }
  }, 12_000);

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
