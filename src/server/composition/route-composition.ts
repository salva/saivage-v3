import type { FastifyInstance } from 'fastify';
import type { RuntimeApplication } from '../../application/index.js';
import type { CardService } from '../../cards/store-api.js';
import type { McpManager } from '../../mcp/manager-api.js';
import type { LiveSyncSocket } from '../live-sync-socket.js';
import type { RestartCapability } from '../../contracts/index.js';
import { buildServerAvailability, type ServerAvailabilityAudience } from '../availability.js';
import { registerOperatorContractRoutes } from '../routes/operator-contracts.js';
import { registerWebSocket } from '../websocket.js';
import type { AuthPolicy } from '../auth-policy.js';
import type { ResolvedConfigAuthority } from '../../config/index.js';
import type { EventLog } from '../../observability/index.js';
import type { CompiledRuntimeWorkflows } from '../../runtime/runtime-api.js';
import type { ApplicationFatalPort } from '../../contracts/index.js';
import type { McpLifecycleIngress } from './mcp-lifecycle-ingress.js';

export function registerServerRoutes(options: {
  fastify: FastifyInstance;
  projectRoot: string;
  cardStore: CardService;
  runtimeApplication: RuntimeApplication;
  mcpManager: McpManager;
  mcpLifecycleIngress: McpLifecycleIngress;
  configAuthority: ResolvedConfigAuthority;
  liveSyncSocket: LiveSyncSocket;
  restartCapability: RestartCapability;
  authPolicy: AuthPolicy;
  eventLogger: EventLog;
  workflows: CompiledRuntimeWorkflows;
  fatalPort: ApplicationFatalPort;
}): void {
  const serverAvailabilityProvider = (audience: ServerAvailabilityAudience) =>
    buildServerAvailability(
      {
        projectRoot: options.projectRoot,
        runtimeApplication: options.runtimeApplication,
        mcpManager: options.mcpManager,
      },
      audience,
    );

  registerOperatorContractRoutes({
    fastify: options.fastify,
    projectRoot: options.projectRoot,
    cardStore: options.cardStore,
    runtimeApplication: options.runtimeApplication,
    mcpManager: options.mcpManager,
    serverAvailabilityProvider,
    mcpLifecycleIngress: options.mcpLifecycleIngress,
    configAuthority: options.configAuthority,
    providerRoutingReadModelProvider: () =>
      options.runtimeApplication.getProviderRoutingReadModel(),
    restartCapability: options.restartCapability,
    authPolicy: options.authPolicy,
    eventLogger: options.eventLogger,
    workflows: options.workflows,
    fatalPort: options.fatalPort,
  });
  registerWebSocket(options.fastify, {
    authPolicy: options.authPolicy,
    liveSyncSocket: options.liveSyncSocket,
  });
}
