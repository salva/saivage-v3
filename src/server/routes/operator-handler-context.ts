import type {
  OperatorApiContract,
  OperatorApiHandlerResult,
  OperatorApiOperationId,
} from '../../contracts/index.js';
import type { McpToolsReadModelProvider } from '../../mcp/manager-api.js';
import type { RuntimeApplication } from '../../application/index.js';
import type { ProviderRoutingReadModel } from '../../agents/execution-api.js';
import type { CardService } from '../../cards/store-api.js';
import type { buildServerAvailability, ServerAvailabilityAudience } from '../availability.js';
import type { ContractRequestContext } from '../contract-runtime.js';
import type { RestartCapability } from '../../contracts/index.js';
import type { ResolvedConfigAuthority } from '../../config/index.js';

export type OperatorContractHandler<K extends OperatorApiOperationId> = (
  context: ContractRequestContext<OperatorApiContract<K>>,
) => OperatorApiHandlerResult<K> | Promise<OperatorApiHandlerResult<K>>;
export type OperatorContractHandlerMap = {
  [K in OperatorApiOperationId]: OperatorContractHandler<K>;
};
export function defineOperatorContractHandlers<
  const TOperationId extends OperatorApiOperationId,
>(handlers: { [K in TOperationId]: OperatorContractHandler<K> }): {
  [K in TOperationId]: OperatorContractHandler<K>;
} {
  return handlers;
}
type OperatorServerAvailabilityProvider = (
  audience: ServerAvailabilityAudience,
) => ReturnType<typeof buildServerAvailability>;

export interface OperatorProjectContext {
  projectRoot: string;
}

export interface OperatorCardServiceContext {
  cardStore: CardService;
}

export interface OperatorRuntimeProviderContext {
  runtimeApplication: RuntimeApplication;
  restartCapability: RestartCapability;
}

export interface OperatorAvailabilityContext {
  serverAvailabilityProvider: OperatorServerAvailabilityProvider;
}

export interface OperatorMcpProviderContext {
  mcpToolsProvider: McpToolsReadModelProvider;
  mcpLifecycle: Pick<
    import('../composition/mcp-lifecycle-ingress.js').McpLifecycleIngress,
    'startServer' | 'stopServer' | 'restartServer' | 'setServerScope'
  >;
}

export interface OperatorConfigContext {
  configAuthority: ResolvedConfigAuthority;
  providerRoutingReadModelProvider: () => ProviderRoutingReadModel;
}
