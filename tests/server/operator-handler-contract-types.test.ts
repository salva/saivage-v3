import { describe, expect, it } from '@jest/globals';
import type { FastifyReply, FastifyRequest } from 'fastify';

import type {
  OperatorApiBody,
  OperatorApiHandlerResult,
  OperatorApiParams,
  OperatorApiQuery,
  OperatorApiSuccess,
} from '../../src/contracts/index.js';
import {
  defineOperatorContractHandlers,
  type OperatorContractHandlerMap,
} from '../../src/server/routes/operator-handler-context.js';
import type { RuntimeApplication } from '../../src/application/runtime-composition.js';
import { buildChatOperatorContractHandlers } from '../../src/server/routes/operator-chat-handlers.js';
import { buildProcessOperatorContractHandlers } from '../../src/server/routes/operator-process-handlers.js';
import type { ProcessRunner } from '../../src/runtime/process-runner.js';
import { ContractRuntime, type ContractPreSendReply } from '../../src/server/contract-runtime.js';
import { testApplicationFatalPort } from '../helpers/test-application-fatal-port.js';
import { AuthPolicy } from '../../src/server/auth-policy.js';
import { buildRuntimeCardOperatorContractHandlers } from '../../src/server/routes/operator-runtime-card-handlers.js';
import { buildMcpOperatorContractHandlers } from '../../src/server/routes/operator-mcp-handlers.js';
import type { CardService } from '../../src/cards/store-api.js';
import type { McpToolsReadModelProvider } from '../../src/mcp/manager-api.js';
import { SAIVAGE_VERSION } from '../../src/version.js';
import { buildWorkGcOperatorContractHandlers } from '../../src/server/routes/operator-work-gc-handlers.js';

declare const runtimeApplication: RuntimeApplication;
declare const processRunner: ProcessRunner;
declare const cardStore: CardService;
declare const mcpToolsProvider: McpToolsReadModelProvider;
const serverAvailability = {
  generatedAt: '2026-01-01T00:00:00.000Z',
  components: {
    api: { state: 'available' as const, source: 'health-check' as const, checkedAt: '2026-01-01T00:00:00.000Z' },
    runtime: { state: 'degraded' as const, source: 'runtime-application' as const, checkedAt: '2026-01-01T00:00:00.000Z' },
    mcp: { state: 'idle' as const, source: 'mcp-manager' as const, checkedAt: '2026-01-01T00:00:00.000Z' },
  },
};
const actorRuntime = { pauseMode: 'idle' as const, cards: [] };

function chatFactoryDependencyTypeFixtures(): void {
  buildChatOperatorContractHandlers({ runtimeApplication, restartCapability: { available: false } });
  // @ts-expect-error Chat composition requires the runtime application.
  buildChatOperatorContractHandlers({ restartCapability: { available: false } });
  // @ts-expect-error Chat composition requires the restart capability.
  buildChatOperatorContractHandlers({ runtimeApplication });
}

function processFactoryDependencyTypeFixtures(): void {
  buildProcessOperatorContractHandlers({ projectRoot: '.', processRunner });
  // @ts-expect-error Process composition requires the application-owned runner.
  buildProcessOperatorContractHandlers({ projectRoot: '.' });
}

function runtimeAndMcpFactoryDependencyTypeFixtures(): void {
  const notice: OperatorApiBody<'notices.broadcast'> = { body: 'Project update' };
  const receipt: OperatorApiSuccess<'notices.broadcast'> = runtimeApplication.publishProjectNotice(notice.body);
  // @ts-expect-error A publication receipt has no message content.
  void receipt.body;
  const serverAvailabilityProvider = () => serverAvailability;
  buildRuntimeCardOperatorContractHandlers({ projectRoot: '.', cardStore, runtimeApplication, serverAvailabilityProvider, restartCapability: { available: false } });
  buildMcpOperatorContractHandlers({ mcpToolsProvider, mcpLifecycle: {} as never });
  // @ts-expect-error Runtime/card composition requires the card service.
  buildRuntimeCardOperatorContractHandlers({ projectRoot: '.', runtimeApplication, serverAvailabilityProvider, restartCapability: { available: false } });
  // @ts-expect-error Runtime/card composition requires the runtime application.
  buildRuntimeCardOperatorContractHandlers({ projectRoot: '.', cardStore, serverAvailabilityProvider, restartCapability: { available: false } });
  // @ts-expect-error Runtime/card composition requires the availability provider.
  buildRuntimeCardOperatorContractHandlers({ projectRoot: '.', cardStore, runtimeApplication, restartCapability: { available: false } });
  // @ts-expect-error MCP composition requires the tools read-model provider.
  buildMcpOperatorContractHandlers({});
}

function contractRuntimeDependencyTypeFixtures(): void {
  new ContractRuntime({ authPolicy: new AuthPolicy(), eventLogger: null as never, fatalPort: testApplicationFatalPort });
}

function workGcFactoryDependencyTypeFixtures(): void {
  buildWorkGcOperatorContractHandlers(runtimeApplication, true);
  // @ts-expect-error Status cannot infer auth mode from the runtime application.
  buildWorkGcOperatorContractHandlers(runtimeApplication);
  // @ts-expect-error The work-GC handler factory requires the application status getter.
  buildWorkGcOperatorContractHandlers({ collectWorkGarbage: runtimeApplication.collectWorkGarbage }, true);
}

const handlers = defineOperatorContractHandlers({
  'cards.history.get': ({ params }) => {
    const parsed: { id: string; version: number } = params;
    void parsed.version;
    return { statusCode: 500, body: { error: 'InternalServerError', message: 'Internal server error' } };
  },
  'cards.diff': ({ params, query }) => {
    const parsedParams: { id: string } = params;
    const parsedQuery: { from: number; to?: number | 'current' } = query;
    void `${parsedParams.id}:${String(parsedQuery.from)}`;
    return { statusCode: 500, body: { error: 'InternalServerError', message: 'Internal server error' } };
  },
  'chats.send': ({ body, request, reply }) => {
    const parsedBody: { content: string; workspaceContext?: { view: string | null; entityId: string | null; refinement: Record<string, string> | null } } = body;
    const rawRequest: FastifyRequest = request;
    const preSendReply: ContractPreSendReply = reply;
    preSendReply.header('x-type-fixture', 'ok');
    // @ts-expect-error Contract handlers cannot send responses directly.
    reply.send({});
    // @ts-expect-error Contract handlers cannot select response status directly.
    reply.status(500);
    // @ts-expect-error The narrowed capability is not a FastifyReply.
    const rawReply: FastifyReply = reply;
    void `${String(parsedBody.content)}:${rawRequest.id}:${String(rawReply)}`;
    return { statusCode: 500, body: { error: 'InternalServerError', message: 'Internal server error' } };
  },
});

const noParams: OperatorApiParams<'health.liveness'> = undefined;
const noQuery: OperatorApiQuery<'health.liveness'> = undefined;
const noBody: OperatorApiBody<'health.liveness'> = undefined;
// @ts-expect-error Operations without a params schema expose undefined.
const invalidNoParams: OperatorApiParams<'health.liveness'> = {};
// @ts-expect-error Operations without a query schema expose undefined.
const invalidNoQuery: OperatorApiQuery<'health.liveness'> = {};
// @ts-expect-error Operations without a body schema expose undefined.
const invalidNoBody: OperatorApiBody<'health.liveness'> = {};

const implicitSuccess: OperatorApiHandlerResult<'health.liveness'> = {
  body: { status: 'ok', version: SAIVAGE_VERSION, project: 'saivage-v3' },
};
const explicitSuccess: OperatorApiHandlerResult<'health.liveness'> = {
  statusCode: 200,
  body: { status: 'ok', version: SAIVAGE_VERSION, project: 'saivage-v3' },
};
const gcFinal: OperatorApiSuccess<'runtime.gcWork'> = { mode: 'dry_run', disposition: 'refused',
  reason: 'maintenance_refused', restoration: 'not_acquired', failure: { code: 'EIO', syscall: 'read' }, result: null };
const gcStream: OperatorApiHandlerResult<'runtime.gcWork'> = { stream: (async function* () { yield new Uint8Array(); })() };
// @ts-expect-error Streamed success cannot return the logical final response as JSON 200.
const gcJsonSuccess: OperatorApiHandlerResult<'runtime.gcWork'> = { body: gcFinal };
const gcStatusInputs: [
  OperatorApiParams<'runtime.gcWorkStatus'>, OperatorApiQuery<'runtime.gcWorkStatus'>,
  OperatorApiBody<'runtime.gcWorkStatus'>,
] = [undefined, undefined, undefined];
// @ts-expect-error GC status does not accept a request body.
const gcStatusRequest: OperatorApiBody<'runtime.gcWorkStatus'> = { mode: 'dry_run' };
const gcStatus: OperatorApiHandlerResult<'runtime.gcWorkStatus'> = { body: { active: null } };
const gcStatusDisabled: OperatorApiHandlerResult<'runtime.gcWorkStatus'> = {
  statusCode: 403, body: { error: 'Forbidden', message: 'Work garbage collection status requires operator authentication.' },
};
// @ts-expect-error GC status success is JSON, never a stream.
const gcStatusStream: OperatorApiHandlerResult<'runtime.gcWorkStatus'> = gcStream;
// @ts-expect-error GC status does not declare busy refusal.
const gcStatusBusy: OperatorApiHandlerResult<'runtime.gcWorkStatus'> = { statusCode: 409, body: { error: 'WorkGcBusy', message: 'Work garbage collection is busy.' } };
const readinessReady: OperatorApiHandlerResult<'health.readiness'> = { body: { status: 'ready', serverAvailability } };
const nullRuntimeState: OperatorApiHandlerResult<'runtime.getState'> = { body: { projectId: 'project', runtime: null, serverAvailability } };
const stoppedRuntimeStatus: OperatorApiHandlerResult<'runtime.status'> = { body: { runtime: 'stopped', currentCardId: null, started_at: '2026-01-01T00:00:00.000Z', restart_server_available: false, pid: 1, actorRuntime, serverAvailability,oversight:{agent_name:'oversight',session_id:'agent:oversight:global',enabled:true,eligible:false,eligibility_reason:'stopped',state:'unavailable',remaining_wait_ms:null,last_attempt:null,last_successful_at:null,service_epoch:'2026-01-01T00:00:00.000Z'} } };
// @ts-expect-error Readiness requires concrete availability.
const readinessWithoutAvailability: OperatorApiHandlerResult<'health.readiness'> = { body: { status: 'ready' } };
// @ts-expect-error Runtime get-state requires concrete availability even when runtime state is null.
const stateWithoutAvailability: OperatorApiHandlerResult<'runtime.getState'> = { body: { projectId: 'project', runtime: null } };
// @ts-expect-error Runtime status requires concrete availability even when runtime is stopped.
const statusWithoutAvailability: OperatorApiHandlerResult<'runtime.status'> = { body: { runtime: 'stopped', currentCardId: null, started_at: '2026-01-01T00:00:00.000Z', restart_server_available: false, pid: 1, actorRuntime } };
// @ts-expect-error 418 is not declared by the readiness operation.
const undeclaredStatus: OperatorApiHandlerResult<'health.readiness'> = { statusCode: 418, body: { error: 'teapot' } };
// @ts-expect-error cards.get does not declare the history-entry 404 body.
const wrongNotFoundBody: OperatorApiHandlerResult<'cards.get'> = { statusCode: 404, body: { error: 'Card history entry not found', cardId: 'project', version_seq: 1 } };
// @ts-expect-error A success payload cannot be returned under a declared 404 status.
const successUnderNotFound: OperatorApiHandlerResult<'files.content'> = { statusCode: 404, body: { path: 'README.md', content: '', size: 0, contentType: 'text/plain', redacted: false, sensitivity: 'public' } };
// @ts-expect-error Every handler result has a response body.
const missingBody: OperatorApiHandlerResult<'health.liveness'> = {};

// @ts-expect-error A complete assembly cannot omit registry operations.
const incompleteAssembly: OperatorContractHandlerMap = handlers;

describe('operator handler contract type fixtures', () => {
  it('retains only compile-time contract fixtures at runtime', () => {
    expect(Object.keys(handlers)).toEqual(['cards.history.get', 'cards.diff', 'chats.send']);
    expect([
      noParams,
      noQuery,
      noBody,
      invalidNoParams,
      invalidNoQuery,
      invalidNoBody,
      implicitSuccess.statusCode,
      gcStream, gcJsonSuccess,
      gcStatusInputs, gcStatusRequest, gcStatus, gcStatusDisabled, gcStatusStream, gcStatusBusy,
      explicitSuccess.statusCode,
      readinessReady.statusCode,
      nullRuntimeState,
      stoppedRuntimeStatus,
      readinessWithoutAvailability,
      stateWithoutAvailability,
      statusWithoutAvailability,
      undeclaredStatus.statusCode,
      wrongNotFoundBody.statusCode,
      successUnderNotFound.statusCode,
      missingBody,
      incompleteAssembly,
      chatFactoryDependencyTypeFixtures,
      processFactoryDependencyTypeFixtures,
      runtimeAndMcpFactoryDependencyTypeFixtures,
      contractRuntimeDependencyTypeFixtures,
      workGcFactoryDependencyTypeFixtures,
    ]).toBeDefined();
  });
});
